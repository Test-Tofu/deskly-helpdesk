import type { FastifyInstance } from "fastify";
import { forOrg, findOwnedOrNull, rawDb } from "../db.js";
import { authenticate } from "../middleware/authenticate.js";
import { withOrgLock } from "../invites/service.js";
import { recordEvent } from "../lib/auditLog.js";
import { getProvider, AiNotConfiguredError } from "./provider.js";
import { buildDraftPrompt } from "./prompt.js";
import { countedDraftsWhere } from "./usage.js";
import { computeCostMicroUsd } from "./cost.js";
import { draftParamsSchema } from "./schemas.js";
import type { Ticket } from "@prisma/client";
import { DEFAULT_AI_MODEL, DEFAULT_AI_PROVIDER } from "./models.js";

const DEFAULT_SETTINGS = {
  aiEnabled: true,
  aiProvider: DEFAULT_AI_PROVIDER,
  aiModel: DEFAULT_AI_MODEL,
  aiInputPriceMicroUsdPerMTok: 250_000,
  aiOutputPriceMicroUsdPerMTok: 1_500_000
};

/**
 * POST /tickets/:id/draft: suggest a reply for a ticket. Returns text only;
 * the agent edits it and posts it as an ordinary comment. Nothing is saved
 * or sent here.
 *
 * Quota: the limit check and the reservation of one usage row happen
 * together under the per-organization advisory lock (the same lock seat
 * checks use), so N parallel clicks at "1 draft left" cannot all pass. The
 * model call itself runs OUTSIDE the lock (it takes seconds). A call that
 * fails deletes its reservation, so a provider outage never burns quota.
 */
export async function registerAiRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", authenticate);

  app.post("/tickets/:id/draft", async (req, reply) => {
    const parsedParams = draftParamsSchema.safeParse(req.params);
    if (!parsedParams.success) {
      return reply.code(404).send({ error: "Ticket not found" });
    }
    const { id } = parsedParams.data;
    const { organizationId } = req.tenantUser!;
    const db = forOrg(organizationId);

    const settings = (await rawDb.platformSetting.findUnique({ where: { id: "singleton" } })) ?? DEFAULT_SETTINGS;
    if (!settings.aiEnabled) {
      return reply.code(503).send({ error: "AI drafts are turned off for now." });
    }

    // Ownership first: an id from the URL proves nothing (AGENTS.md rule 2).
    const owned = await findOwnedOrNull<Ticket>(db, "ticket", organizationId, id);
    if (!owned) {
      return reply.code(404).send({ error: "Ticket not found" });
    }

    let provider;
    try {
      provider = getProvider(settings.aiProvider);
    } catch (err) {
      if (err instanceof AiNotConfiguredError) {
        await recordEvent({ level: "warn", message: "AI draft requested but provider unsupported", organizationId });
        return reply.code(503).send({ error: "AI drafts aren't available right now." });
      }
      throw err;
    }
    if (!provider.isConfigured()) {
      await recordEvent({ level: "warn", message: "AI draft requested but provider has no credentials", organizationId });
      return reply.code(503).send({ error: "AI drafts aren't available right now." });
    }

    // Reserve a quota slot (check + insert under the org lock).
    const reservation = await withOrgLock(organizationId, async (tx) => {
      const org = await tx.organization.findUnique({ where: { id: organizationId }, select: { aiDraftLimit: true } });
      if (!org) return { ok: false as const, limit: 0, used: 0 };
      const used = await tx.aiUsageEvent.count({ where: { organizationId, ...countedDraftsWhere() } });
      if (used >= org.aiDraftLimit) return { ok: false as const, limit: org.aiDraftLimit, used };
      const event = await tx.aiUsageEvent.create({
        data: { organizationId, ticketId: id, provider: provider.name, model: settings.aiModel, succeeded: false }
      });
      return { ok: true as const, eventId: event.id, limit: org.aiDraftLimit, used: used + 1 };
    });

    if (!reservation.ok) {
      return reply.code(403).send({
        error: `This organization has used all ${reservation.limit} AI drafts for this month.`,
        limit: reservation.limit,
        used: reservation.used
      });
    }

    try {
      const ticket = await db.ticket.findFirst({
        where: { id, organizationId },
        include: {
          comments: { orderBy: { createdAt: "asc" }, include: { author: { select: { email: true, role: true } } } },
          createdBy: { select: { email: true, role: true } },
          assignedTo: { select: { email: true, role: true } }
        }
      });
      if (!ticket) throw new Error("ticket vanished between ownership check and draft");

      const prompt = buildDraftPrompt({
        subject: ticket.subject,
        description: ticket.description,
        status: ticket.status,
        priority: ticket.priority,
        createdAt: ticket.createdAt,
        updatedAt: ticket.updatedAt,
        createdBy: ticket.createdBy,
        assignee: ticket.assignedTo,
        comments: ticket.comments.map((c) => ({ author: c.author, body: c.body, createdAt: c.createdAt }))
      });
      const result = await provider.generate(prompt, settings.aiModel);

      await db.aiUsageEvent.update({
        where: { id: reservation.eventId },
        data: {
          succeeded: true,
          promptTokens: result.promptTokens,
          completionTokens: result.completionTokens,
          estimatedCostMicroUsd: computeCostMicroUsd(result.promptTokens, result.completionTokens, settings)
        }
      });

      return reply.send({ draft: result.text, used: reservation.used, limit: reservation.limit });
    } catch (err) {
      // Give the slot back. Detail goes to the audit log (never the prompt or
      // the ticket text); the client gets a generic message (AGENTS.md rule 6).
      await db.aiUsageEvent.delete({ where: { id: reservation.eventId } }).catch(() => undefined);
      await recordEvent({
        level: "error",
        message: "AI draft failed",
        organizationId,
        context: { err: err instanceof Error ? err.message : String(err), provider: provider.name, model: settings.aiModel }
      });
      return reply.code(502).send({ error: "Couldn't generate a draft right now. Please try again." });
    }
  });
}
