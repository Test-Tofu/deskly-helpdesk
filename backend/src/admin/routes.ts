import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { rawDb } from "../db.js";
import { authenticateAdmin } from "../middleware/authenticateAdmin.js";
import { recordEvent } from "../lib/auditLog.js";
import { idParamSchema } from "../lib/params.js";
import { countedDraftsWhere } from "../ai/usage.js";
import { startOfCurrentMonth } from "../lib/time.js";
import { sendTestAlert } from "../lib/sentry.js";
import { createInvite, withOrgLock } from "../invites/service.js";
import { env } from "../env.js";
import { PLAN_LIMITS } from "../billing/plans.js";
import { DEFAULT_AI_MODEL, DEFAULT_AI_PROVIDER, aiSettingsOptions, isKnownModel, isKnownProvider } from "../ai/models.js";

const uuid = z.string().uuid();
const adminUsersQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  limit: z.coerce.number().int().positive().max(500).default(200)
});
const adminErrorsQuerySchema = z.object({
  level: z.enum(["error", "warn", "info"]).default("error"),
  limit: z.coerce.number().int().positive().max(500).default(100)
});
const adminSupportQuerySchema = z.object({ status: z.enum(["open", "resolved", "all"]).default("open") });

/**
 * Platform admin panel API. Every route here legitimately needs
 * cross-organization access (that's the point of this panel), so these
 * use `rawDb` directly rather than `forOrg()` — this file is one of the
 * two call sites allowed to, per the comment on rawDb in src/db.ts.
 */
/** Platform-wide AI usage and estimated cost for the current month (successful drafts only). */
async function aiUsageThisMonth() {
  const sum = await rawDb.aiUsageEvent.aggregate({
    where: { succeeded: true, createdAt: { gte: startOfCurrentMonth() } },
    _count: { _all: true },
    _sum: { estimatedCostMicroUsd: true, promptTokens: true, completionTokens: true }
  });
  return {
    drafts: sum._count._all,
    costMicroUsd: sum._sum.estimatedCostMicroUsd ?? 0,
    promptTokens: sum._sum.promptTokens ?? 0,
    completionTokens: sum._sum.completionTokens ?? 0
  };
}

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
      _sum: { estimatedCostMicroUsd: true },
      where: countedDraftsWhere()
    });
    const usageMap = new Map(usageByOrg.map((u) => [u.organizationId, u._count._all]));
    const costMap = new Map(usageByOrg.map((u) => [u.organizationId, u._sum.estimatedCostMicroUsd ?? 0]));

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
        aiCostThisMonthMicroUsd: costMap.get(org.id) ?? 0,
        createdAt: org.createdAt
      }))
    });
  });

  // DoD #14: open one organization, see its users and recent activity.
  app.get("/admin/organizations/:id", async (req, reply) => {
    const idParams = idParamSchema.safeParse(req.params);
    if (!idParams.success) {
      return reply.code(404).send({ error: "Not found" });
    }
    const { id } = idParams.data;
    const org = await rawDb.organization.findUnique({
      where: { id },
      include: { users: { select: { id: true, email: true, role: true, suspended: true, createdAt: true, lockedUntil: true } } }
    });
    if (!org) {
      return reply.code(404).send({ error: "Organization not found" });
    }
    const recentActivity = await rawDb.auditLog.findMany({
      where: { organizationId: id },
      orderBy: { createdAt: "desc" },
      take: 50
    });
    const aiDraftsUsedThisMonth = await rawDb.aiUsageEvent.count({
      where: { organizationId: id, ...countedDraftsWhere() }
    });
    const cost = await rawDb.aiUsageEvent.aggregate({
      where: { organizationId: id, succeeded: true, createdAt: { gte: startOfCurrentMonth() } },
      _sum: { estimatedCostMicroUsd: true }
    });
    const aiCostThisMonthMicroUsd = cost._sum.estimatedCostMicroUsd ?? 0;
    return reply.send({ organization: { ...org, aiDraftsUsedThisMonth, aiCostThisMonthMicroUsd }, recentActivity });
  });

  // DoD #15: change a plan's limits and see the change take effect.
  const updateLimitsSchema = z.object({
    seatLimit: z.number().int().positive().max(10_000).optional(),
    aiDraftLimit: z.number().int().nonnegative().max(1_000_000).optional()
  });
  app.patch("/admin/organizations/:id/limits", async (req, reply) => {
    const idParams = idParamSchema.safeParse(req.params);
    if (!idParams.success) {
      return reply.code(404).send({ error: "Not found" });
    }
    const { id } = idParams.data;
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
    const idParams = idParamSchema.safeParse(req.params);
    if (!idParams.success) {
      return reply.code(404).send({ error: "Not found" });
    }
    const { id } = idParams.data;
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

  // Platform admin is the platform's highest authority over organization
  // membership: it can promote/demote OWNER itself (no one inside an org
  // can do that to themselves or each other — OWNER is the org's highest
  // role, decision #11) and can create a user directly inside ANY
  // organization, not just its own. These two routes are the admin
  // panel's answer to "an admin can grant owners and take away owners"
  // and "an admin can create an agent for that organization" — see
  // docs/decisions.md.
  const changeRoleSchema = z.object({ role: z.enum(["OWNER", "AGENT"]) });
  app.patch("/admin/organizations/:id/users/:userId/role", async (req, reply) => {
    const roleParams = z.object({ id: uuid, userId: uuid }).safeParse(req.params);
    if (!roleParams.success) {
      return reply.code(400).send({ error: "Invalid input" });
    }
    const { id, userId } = roleParams.data;
    const parsed = changeRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
    }

    // The "zero owners" check below and the write must be atomic against
    // every OTHER concurrent role change for this org, not just this one
    // request's own two steps — two owners A and B each being demoted at
    // the same moment would each independently count "the other one" as
    // still OWNER and both pass, leaving zero. Same class of race as
    // invites' seat-limit check (decision #9), same fix: one Postgres
    // advisory lock per organization, via the shared withOrgLock() —
    // caught in review, not caught by the first version of this route.
    const outcome = await withOrgLock(id, async (tx) => {
      const user = await tx.user.findFirst({ where: { id: userId, organizationId: id } });
      if (!user) {
        return { ok: false as const, status: 404 as const, error: "User not found in this organization" };
      }

      // An organization must always have at least one OWNER — demoting
      // the last one would leave owner-only actions (billing, inviting
      // teammates) with no one able to perform them. Promoting someone
      // else to OWNER in the same request isn't required here: just
      // demote a DIFFERENT user, or promote a new owner first.
      if (user.role === "OWNER" && parsed.data.role !== "OWNER") {
        const otherOwners = await tx.user.count({ where: { organizationId: id, role: "OWNER", id: { not: userId } } });
        if (otherOwners === 0) {
          return {
            ok: false as const,
            status: 409 as const,
            error: "This organization would be left with no owner. Promote someone else to owner first."
          };
        }
      }

      const updated = await tx.user.update({ where: { id: userId }, data: { role: parsed.data.role } });
      return { ok: true as const, previousRole: user.role, updated };
    });

    if (!outcome.ok) {
      return reply.code(outcome.status).send({ error: outcome.error });
    }

    await recordEvent({
      level: "info",
      message: `Platform admin changed ${outcome.updated.email}'s role from ${outcome.previousRole} to ${outcome.updated.role}`,
      organizationId: id,
      context: { adminId: req.platformAdmin?.id, userId }
    });

    return reply.send({ user: { id: outcome.updated.id, email: outcome.updated.email, role: outcome.updated.role } });
  });

  // Suspend / resume one user. Works like organization suspension (decision
  // #11): the account keeps its data, but is refused at login, at refresh and
  // on every API call (middleware/authenticate.ts) until resumed.
  app.patch("/admin/organizations/:id/users/:userId/suspension", async (req, reply) => {
    const params = z.object({ id: uuid, userId: uuid }).safeParse(req.params);
    const body = z.object({ suspended: z.boolean() }).safeParse(req.body);
    if (!params.success || !body.success) {
      return reply.code(400).send({ error: "Invalid input" });
    }
    const { id, userId } = params.data;

    const user = await rawDb.user.findFirst({ where: { id: userId, organizationId: id } });
    if (!user) {
      return reply.code(404).send({ error: "User not found in this organization" });
    }

    const updated = await rawDb.user.update({ where: { id: userId }, data: { suspended: body.data.suspended } });
    if (body.data.suspended) {
      // End their sessions too, so a refresh token can't outlive the suspension.
      await rawDb.refreshToken.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    await recordEvent({
      level: "info",
      message: `Platform admin ${body.data.suspended ? "suspended" : "resumed"} user ${updated.email}`,
      organizationId: id,
      context: { adminId: req.platformAdmin?.id, userId }
    });
    return reply.send({ user: { id: updated.id, email: updated.email, role: updated.role, suspended: updated.suspended } });
  });

  // Permanently delete one user. Their tickets and comments stay (author
  // becomes "deleted user"), their sessions are removed with them, and their
  // seat is freed. An organization must keep at least one owner, enforced
  // under the same per-organization lock as role changes (same race, same fix).
  app.delete("/admin/organizations/:id/users/:userId", async (req, reply) => {
    const params = z.object({ id: uuid, userId: uuid }).safeParse(req.params);
    if (!params.success) {
      return reply.code(400).send({ error: "Invalid input" });
    }
    const { id, userId } = params.data;

    const outcome = await withOrgLock(id, async (tx) => {
      const user = await tx.user.findFirst({ where: { id: userId, organizationId: id } });
      if (!user) {
        return { ok: false as const, status: 404 as const, error: "User not found in this organization" };
      }
      if (user.role === "OWNER") {
        const otherOwners = await tx.user.count({ where: { organizationId: id, role: "OWNER", id: { not: userId } } });
        if (otherOwners === 0) {
          return {
            ok: false as const,
            status: 409 as const,
            error: "This is the organization's only owner. Promote someone else to owner first."
          };
        }
      }
      await tx.user.delete({ where: { id: userId } });
      return { ok: true as const, email: user.email };
    });

    if (!outcome.ok) {
      return reply.code(outcome.status).send({ error: outcome.error });
    }
    await recordEvent({
      level: "info",
      message: `Platform admin deleted user ${outcome.email}`,
      organizationId: id,
      context: { adminId: req.platformAdmin?.id, userId }
    });
    return reply.code(204).send();
  });

  // Cancel a pending invite on any organization's behalf (the tenant owner
  // has DELETE /invites/:id for their own). Only a still-pending invite can
  // be canceled: an accepted one is already a user.
  app.delete("/admin/organizations/:id/invites/:inviteId", async (req, reply) => {
    const params = z.object({ id: uuid, inviteId: uuid }).safeParse(req.params);
    if (!params.success) {
      return reply.code(400).send({ error: "Invalid input" });
    }
    const { id, inviteId } = params.data;

    const invite = await rawDb.invite.findFirst({ where: { id: inviteId, organizationId: id, acceptedAt: null } });
    if (!invite) {
      return reply.code(404).send({ error: "Pending invite not found in this organization" });
    }
    await rawDb.invite.delete({ where: { id: inviteId } });
    await recordEvent({
      level: "info",
      message: `Platform admin canceled the pending invite for ${invite.email}`,
      organizationId: id,
      context: { adminId: req.platformAdmin?.id, inviteId }
    });
    return reply.code(204).send();
  });

  const adminCreateInviteSchema = z.object({
    email: z.string().trim().toLowerCase().email().max(254),
    role: z.enum(["OWNER", "AGENT"])
  });
  app.post("/admin/organizations/:id/invites", async (req, reply) => {
    const idParams = idParamSchema.safeParse(req.params);
    if (!idParams.success) {
      return reply.code(404).send({ error: "Not found" });
    }
    const { id } = idParams.data;
    const parsed = adminCreateInviteSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
    }

    const org = await rawDb.organization.findUnique({ where: { id } });
    if (!org) {
      return reply.code(404).send({ error: "Organization not found" });
    }

    // Same seat-limit/duplicate-member/duplicate-invite checks, same
    // per-org lock, as the tenant-side invite flow (src/invites/service.ts)
    // — a platform admin creating a user still occupies a real seat, it
    // doesn't bypass the org's plan. If the org is already full, the
    // admin's existing "raise seatLimit" route handles that first.
    const outcome = await createInvite({
      organizationId: id,
      email: parsed.data.email,
      role: parsed.data.role,
      invitedBy: { adminId: req.platformAdmin!.id }
    });

    if (!outcome.ok) {
      return reply.code(outcome.status).send({ error: outcome.error });
    }

    await recordEvent({
      level: "info",
      message: `Platform admin invited ${parsed.data.email} as ${parsed.data.role}`,
      organizationId: id,
      context: { adminId: req.platformAdmin?.id }
    });

    const response: { invite: typeof outcome.invite; devInviteLink?: string } = { invite: outcome.invite };
    const link = `${env.CORS_ORIGIN.split(",")[0]}/accept-invite?token=${outcome.token}`;
    if (env.EMAIL_DELIVERY === "console") {
      app.log.info({ inviteLink: link }, "Invite link (no email provider configured)");
      response.devInviteLink = link;
    }

    return reply.code(201).send(response);
  });

  app.get("/admin/organizations/:id/invites", async (req, reply) => {
    const idParams = idParamSchema.safeParse(req.params);
    if (!idParams.success) {
      return reply.code(404).send({ error: "Not found" });
    }
    const { id } = idParams.data;
    const invites = await rawDb.invite.findMany({
      where: { organizationId: id, acceptedAt: null },
      orderBy: { createdAt: "desc" }
    });
    return reply.send({
      invites: invites.map((i) => ({
        id: i.id,
        email: i.email,
        role: i.role,
        expiresAt: i.expiresAt,
        createdAt: i.createdAt,
        expired: i.expiresAt < new Date()
      }))
    });
  });

  // Feature 6: "users" — every user across every organization, searchable.
  app.get("/admin/users", async (req, reply) => {
    const parsedQuery = adminUsersQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return reply.code(400).send({ error: "Invalid query" });
    }
    const { q, limit: take } = parsedQuery.data;
    const users = await rawDb.user.findMany({
      where: q
        ? {
            OR: [
              { email: { contains: q, mode: "insensitive" } },
              { organization: { name: { contains: q, mode: "insensitive" } } }
            ]
          }
        : undefined,
      orderBy: { createdAt: "desc" },
      take,
      select: {
        id: true,
        email: true,
        role: true,
        suspended: true,
        createdAt: true,
        lockedUntil: true,
        organization: { select: { id: true, name: true, suspended: true } }
      }
    });
    return reply.send({ users });
  });

  // Feature 6: "plans" — platform admin sets an org's plan directly (e.g. a
  // comped Pro account, or undoing a billing mistake). Applies that plan's
  // standard limits; the existing /limits route can still fine-tune after.
  // Does not touch Stripe — a Stripe-managed subscription is still canceled
  // through the org's own downgrade or the Stripe dashboard.
  const setPlanSchema = z.object({
    plan: z.enum(["FREE", "PRO"]),
    subscriptionStatus: z.enum(["ACTIVE", "PAST_DUE", "CANCELED"]).optional()
  });
  app.patch("/admin/organizations/:id/plan", async (req, reply) => {
    const idParams = idParamSchema.safeParse(req.params);
    if (!idParams.success) {
      return reply.code(404).send({ error: "Not found" });
    }
    const { id } = idParams.data;
    const parsed = setPlanSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
    }
    const limits = PLAN_LIMITS[parsed.data.plan];
    const org = await rawDb.organization
      .update({
        where: { id },
        data: {
          plan: parsed.data.plan,
          subscriptionStatus: parsed.data.subscriptionStatus ?? "ACTIVE",
          seatLimit: limits.seatLimit,
          aiDraftLimit: limits.aiDraftLimit
        }
      })
      .catch(() => null);
    if (!org) {
      return reply.code(404).send({ error: "Organization not found" });
    }
    await recordEvent({
      level: "info",
      message: `Platform admin set plan to ${parsed.data.plan}`,
      organizationId: id,
      context: { adminId: req.platformAdmin?.id }
    });
    return reply.send({ organization: org });
  });

  // Feature 6: "AI settings" — one platform-wide row (see PlatformSetting).
  app.get("/admin/settings/ai", async (_req, reply) => {
    const settings = await rawDb.platformSetting.upsert({ where: { id: "singleton" }, update: {}, create: { id: "singleton" } });
    return reply.send({ settings, options: aiSettingsOptions(), usageThisMonth: await aiUsageThisMonth() });
  });
  const aiSettingsSchema = z.object({
    aiEnabled: z.boolean().optional(),
    aiProvider: z.string().trim().min(1).max(60).refine(isKnownProvider, "Unknown provider").optional(),
    aiModel: z.string().trim().min(1).max(120).optional(),
    // micro-USD per 1M tokens; the UI edits dollars and converts. Capped at $1000 per 1M tokens.
    aiInputPriceMicroUsdPerMTok: z.number().int().min(0).max(1_000_000_000).optional(),
    aiOutputPriceMicroUsdPerMTok: z.number().int().min(0).max(1_000_000_000).optional()
  });
  app.patch("/admin/settings/ai", async (req, reply) => {
    const parsed = aiSettingsSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
    }
    // The provider and model must be a pair from the fixed list (ai/models.ts):
    // a typed-in name nothing serves would make every draft fail for everyone.
    // Checked on the RESULT of the change, so switching the provider alone is
    // refused when the stored model does not belong to the new provider.
    if (parsed.data.aiProvider !== undefined || parsed.data.aiModel !== undefined) {
      const current = await rawDb.platformSetting.findUnique({ where: { id: "singleton" } });
      const provider = parsed.data.aiProvider ?? current?.aiProvider ?? DEFAULT_AI_PROVIDER;
      const model = parsed.data.aiModel ?? current?.aiModel ?? DEFAULT_AI_MODEL;
      if (!isKnownModel(provider, model)) {
        return reply.code(400).send({
          error: "Invalid input",
          details: { aiModel: [`"${model}" is not an available model for ${provider}`] }
        });
      }
    }
    const settings = await rawDb.platformSetting.upsert({
      where: { id: "singleton" },
      update: parsed.data,
      create: { id: "singleton", ...parsed.data }
    });
    await recordEvent({
      level: "info",
      message: "Platform admin changed AI settings",
      context: { changes: parsed.data, adminId: req.platformAdmin?.id }
    });
    return reply.send({ settings, options: aiSettingsOptions(), usageThisMonth: await aiUsageThisMonth() });
  });

  // Proves the Sentry DSN works: sends one clearly labeled test error and
  // reports whether Sentry is configured. Never throttled, never a real 5xx.
  app.post("/admin/diagnostics/sentry-test", async (req, reply) => {
    const result = await sendTestAlert();
    await recordEvent({ level: "info", message: "Platform admin sent a Sentry test alert", context: { adminId: req.platformAdmin?.id, enabled: result.enabled } });
    return reply.send(result);
  });

  // Messages organizations send from their Settings page ("contact Deskly").
  // The admin answers by email; resolving just clears it from the open list.
  app.get("/admin/support-messages", async (req, reply) => {
    const parsed = adminSupportQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid query" });
    }
    const messages = await rawDb.supportMessage.findMany({
      where: parsed.data.status === "all" ? {} : parsed.data.status === "resolved" ? { resolvedAt: { not: null } } : { resolvedAt: null },
      orderBy: { createdAt: "desc" },
      take: 200,
      include: { organization: { select: { id: true, name: true } } }
    });
    return reply.send({ messages });
  });

  app.patch("/admin/support-messages/:id", async (req, reply) => {
    const params = z.object({ id: z.string().uuid() }).safeParse(req.params);
    const body = z.object({ resolved: z.boolean() }).safeParse(req.body);
    if (!params.success || !body.success) {
      return reply.code(400).send({ error: "Invalid input" });
    }
    const existing = await rawDb.supportMessage.findUnique({ where: { id: params.data.id } });
    if (!existing) {
      return reply.code(404).send({ error: "Message not found" });
    }
    const message = await rawDb.supportMessage.update({
      where: { id: params.data.id },
      data: { resolvedAt: body.data.resolved ? new Date() : null },
      include: { organization: { select: { id: true, name: true } } }
    });
    return reply.send({ message });
  });

  // DoD #18: recent errors and alerts.
  app.get("/admin/errors", async (req, reply) => {
    const parsedQuery = adminErrorsQuerySchema.safeParse(req.query);
    if (!parsedQuery.success) {
      return reply.code(400).send({ error: "Invalid query" });
    }
    const { level, limit: take } = parsedQuery.data;
    const errors = await rawDb.auditLog.findMany({
      where: { level },
      orderBy: { createdAt: "desc" },
      take
    });
    return reply.send({ errors });
  });
}
