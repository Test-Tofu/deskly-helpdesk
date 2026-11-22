import type { FastifyInstance } from "fastify";
import { forOrg, rawDb } from "../db.js";
import { authenticate } from "../middleware/authenticate.js";
import { recordEvent } from "../lib/auditLog.js";
import { authRouteRateLimit } from "../lib/rateLimit.js";
import { createSupportMessageSchema } from "./schemas.js";

const SUMMARY_SELECT = { id: true, subject: true, body: true, createdAt: true, resolvedAt: true } as const;

/**
 * "Contact Deskly" from an organization's Settings page. Any signed-in user
 * of the organization can write to the platform admin and see what their
 * own organization has sent. Tenant-scoped through forOrg like everything
 * else: an organization never sees another's messages.
 */
export async function registerSupportRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", authenticate);

  app.post("/support/messages", authRouteRateLimit(5), async (req, reply) => {
    const parsed = createSupportMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
    }
    const { organizationId, id: userId } = req.tenantUser!;

    // fromEmail is read from the account, never from the request body, so a
    // message can't claim to come from someone else.
    const user = await rawDb.user.findUnique({ where: { id: userId }, select: { email: true } });
    if (!user) {
      return reply.code(401).send({ error: "Invalid or expired token" });
    }

    const message = await forOrg(organizationId).supportMessage.create({
      data: { organizationId, userId, fromEmail: user.email, subject: parsed.data.subject, body: parsed.data.body },
      select: SUMMARY_SELECT
    });
    await recordEvent({ level: "info", message: "Support message sent to Deskly", organizationId });
    return reply.code(201).send({ message });
  });

  app.get("/support/messages", async (req, reply) => {
    const { organizationId } = req.tenantUser!;
    const messages = await forOrg(organizationId).supportMessage.findMany({
      select: SUMMARY_SELECT,
      orderBy: { createdAt: "desc" },
      take: 50
    });
    return reply.send({ messages });
  });
}
