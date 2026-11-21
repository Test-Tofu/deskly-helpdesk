import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { rawDb } from "../db.js";
import { authenticateAdmin } from "../middleware/authenticateAdmin.js";
import { recordEvent } from "../lib/auditLog.js";

/**
 * Platform admin panel API. Every route here legitimately needs
 * cross-organization access (that's the point of this panel), so these
 * use `rawDb` directly rather than `forOrg()` — this file is one of the
 * two call sites allowed to, per the comment on rawDb in src/db.ts.
 */
export async function registerAdminRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", authenticateAdmin);

  // DoD #13: every organization with plan, seats, usage, subscription status.
  app.get("/admin/organizations", async (_req, reply) => {
    const orgs = await rawDb.organization.findMany({
      orderBy: { createdAt: "desc" },
      include: {
        _count: { select: { users: true } }
      }
    });

    const usageByOrg = await rawDb.aiUsageEvent.groupBy({
      by: ["organizationId"],
      _count: { _all: true },
      where: { createdAt: { gte: startOfCurrentMonth() } }
    });
    const usageMap = new Map(usageByOrg.map((u) => [u.organizationId, u._count._all]));

    return reply.send({
      organizations: orgs.map((org) => ({
        id: org.id,
        name: org.name,
        slug: org.slug,
        plan: org.plan,
        subscriptionStatus: org.subscriptionStatus,
        suspended: org.suspended,
        seatLimit: org.seatLimit,
        seatsUsed: org._count.users,
        aiDraftLimit: org.aiDraftLimit,
        aiDraftsUsedThisMonth: usageMap.get(org.id) ?? 0,
        createdAt: org.createdAt
      }))
    });
  });

  // DoD #14: open one organization, see its users and recent activity.
  app.get("/admin/organizations/:id", async (req, reply) => {
    const { id } = req.params as { id: string };
    const org = await rawDb.organization.findUnique({
      where: { id },
      include: { users: { select: { id: true, email: true, role: true, createdAt: true, lockedUntil: true } } }
    });
    if (!org) {
      return reply.code(404).send({ error: "Organization not found" });
    }
    const recentActivity = await rawDb.auditLog.findMany({
      where: { organizationId: id },
      orderBy: { createdAt: "desc" },
      take: 50
    });
    return reply.send({ organization: org, recentActivity });
  });

  // DoD #15: change a plan's limits and see the change take effect.
  const updateLimitsSchema = z.object({
    seatLimit: z.number().int().positive().max(10_000).optional(),
    aiDraftLimit: z.number().int().nonnegative().max(1_000_000).optional()
  });
  app.patch("/admin/organizations/:id/limits", async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = updateLimitsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
    }
    const org = await rawDb.organization.update({ where: { id }, data: parsed.data }).catch(() => null);
    if (!org) {
      return reply.code(404).send({ error: "Organization not found" });
    }
    await recordEvent({
      level: "info",
      message: "Platform admin changed organization limits",
      organizationId: id,
      context: { changes: parsed.data, adminId: req.platformAdmin?.id }
    });
    return reply.send({ organization: org });
  });

  // DoD #16: suspend and re-enable an organization.
  const suspendSchema = z.object({ suspended: z.boolean() });
  app.patch("/admin/organizations/:id/suspension", async (req, reply) => {
    const { id } = req.params as { id: string };
    const parsed = suspendSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input" });
    }
    const org = await rawDb.organization.update({ where: { id }, data: { suspended: parsed.data.suspended } }).catch(
      () => null
    );
    if (!org) {
      return reply.code(404).send({ error: "Organization not found" });
    }
    await recordEvent({
      level: "warn",
      message: parsed.data.suspended ? "Organization suspended by platform admin" : "Organization re-enabled by platform admin",
      organizationId: id,
      context: { adminId: req.platformAdmin?.id }
    });
    return reply.send({ organization: org });
  });

  // DoD #18: recent errors and alerts.
  app.get("/admin/errors", async (req, reply) => {
    const query = req.query as { level?: string; limit?: string };
    const take = Math.min(Number(query.limit) || 100, 500);
    const errors = await rawDb.auditLog.findMany({
      where: { level: query.level ?? "error" },
      orderBy: { createdAt: "desc" },
      take
    });
    return reply.send({ errors });
  });
}

function startOfCurrentMonth(): Date {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1);
}
