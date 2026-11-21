import type { FastifyInstance } from "fastify";
import { forOrg, findOwnedOrNull, rawDb } from "../db.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireRole } from "../middleware/requireRole.js";
import { createInviteSchema, acceptInviteSchema } from "./schemas.js";
import { withOrgLock, countSeatsInUse, createInvite, type InviteSummary } from "./service.js";
import { hashOpaqueToken, hashPassword } from "../auth/password.js";
import { signTenantAccessToken, signTenantRefreshToken } from "../auth/jwt.js";
import { recordEvent } from "../lib/auditLog.js";
import { authRouteRateLimit } from "../lib/rateLimit.js";
import { env } from "../env.js";

type AcceptInviteOutcome =
  | {
      ok: true;
      user: { id: string; email: string; role: string; organizationId: string };
      organization: { id: string; name: string; slug: string };
    }
  | { ok: false; status: 403 | 404 | 410; error: string };

/**
 * Invites, per feature list item 3 and definition-of-done.md #11 ("As an
 * agent, try owner or admin actions ... and be refused"). Two halves:
 *   - Owner/admin management (create/list/revoke): authenticated, role-gated,
 *     tenant-scoped via forOrg(), nested in its own `app.register()` so the
 *     authenticate + requireRole preHandlers can never leak onto the public
 *     routes below (same reasoning as registerAdminRoutes in app.ts).
 *   - The accept flow: necessarily public — the invitee has no account (and
 *     so no tenant token) yet. Its only trust anchor is the opaque invite
 *     token, exactly like password-reset confirm.
 */
export async function registerInviteRoutes(app: FastifyInstance): Promise<void> {
  // --- Public: look up an invite by token, and accept it. -----------------
  app.get("/invites/by-token/:token", async (req, reply) => {
    const { token } = req.params as { token: string };
    const invite = await rawDb.invite.findUnique({
      where: { tokenHash: hashOpaqueToken(token) },
      include: { organization: { select: { name: true } } }
    });
    if (!invite || invite.acceptedAt) {
      return reply.code(404).send({ error: "Invite not found" });
    }
    if (invite.expiresAt < new Date()) {
      return reply.code(410).send({ error: "This invite has expired. Ask for a new one." });
    }
    return reply.send({ email: invite.email, role: invite.role, organizationName: invite.organization.name });
  });

  app.post("/invites/accept", authRouteRateLimit(10), async (req, reply) => {
    const parsed = acceptInviteSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
    }

    // Cheap fast-path lookup to find which org's lock to take and to reject
    // an obviously bad token without paying for a lock acquisition. The
    // authoritative check is the re-fetch INSIDE the lock below — this one
    // can be stale the instant another request revokes/accepts it.
    const tokenHash = hashOpaqueToken(parsed.data.token);
    const firstLook = await rawDb.invite.findUnique({ where: { tokenHash } });
    if (!firstLook) {
      return reply.code(404).send({ error: "Invite not found" });
    }

    const passwordHash = await hashPassword(parsed.data.password);

    const outcome = await withOrgLock<AcceptInviteOutcome>(firstLook.organizationId, async (tx) => {
      const invite = await tx.invite.findUnique({ where: { tokenHash }, include: { organization: true } });
      if (!invite || invite.acceptedAt) {
        return { ok: false, status: 404, error: "Invite not found" };
      }
      if (invite.expiresAt < new Date()) {
        return { ok: false, status: 410, error: "This invite has expired. Ask for a new one." };
      }
      if (invite.organization.suspended) {
        return { ok: false, status: 403, error: "This organization is suspended" };
      }

      // Re-check the seat limit at ACCEPT time, not just when the invite
      // was sent — seatLimit could have been lowered, or another invite
      // accepted, in the meantime. Inside the same locked transaction as
      // the write below, so nothing can slip in between this check and the
      // user actually being created.
      const seatsInUse = await countSeatsInUse(tx, invite.organizationId, invite.id);
      if (seatsInUse >= invite.organization.seatLimit) {
        return {
          ok: false,
          status: 403,
          error: "This organization has reached its seat limit. Ask an owner or admin to free up a seat."
        };
      }

      const user = await tx.user.create({
        data: { organizationId: invite.organizationId, email: invite.email, passwordHash, role: invite.role }
      });
      await tx.invite.update({ where: { id: invite.id }, data: { acceptedAt: new Date() } });

      return {
        ok: true,
        user: { id: user.id, email: user.email, role: user.role, organizationId: user.organizationId },
        organization: { id: invite.organization.id, name: invite.organization.name, slug: invite.organization.slug }
      };
    }).catch(async (err: unknown) => {
      // Unique constraint race (e.g. the same invite link submitted twice
      // concurrently from two tabs, both past the lock before either
      // committed — vanishingly unlikely now that both go through the
      // same org lock, but the lock protects seat COUNTING, not every
      // possible constraint violation).
      await recordEvent({
        level: "error",
        message: "Invite acceptance failed",
        organizationId: firstLook.organizationId,
        context: { err: String(err) }
      });
      return { ok: false, status: 409, error: "This account could not be created. Please contact your organization." } as const;
    });

    if (!outcome.ok) {
      return reply.code(outcome.status).send({ error: outcome.error });
    }

    const accessToken = signTenantAccessToken({
      sub: outcome.user.id,
      orgId: outcome.user.organizationId,
      role: outcome.user.role as "ADMIN" | "AGENT" | "OWNER"
    });
    const { token: refreshToken, expiresAt } = signTenantRefreshToken(outcome.user.id);
    await rawDb.refreshToken.create({
      data: { userId: outcome.user.id, tokenHash: hashOpaqueToken(refreshToken), expiresAt }
    });

    await recordEvent({
      level: "info",
      message: `Invite accepted by ${outcome.user.email}`,
      organizationId: outcome.user.organizationId
    });

    return reply.code(201).send({
      accessToken,
      refreshToken,
      organization: outcome.organization,
      user: { id: outcome.user.id, email: outcome.user.email, role: outcome.user.role }
    });
  });

  // --- Owner/admin: create, list, revoke invites for their own org. -------
  await app.register(async (scoped) => {
    scoped.addHook("preHandler", authenticate);
    scoped.addHook("preHandler", requireRole("OWNER", "ADMIN"));

    scoped.post("/invites", async (req, reply) => {
      const parsed = createInviteSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
      }
      const { organizationId, role: callerRole, id: callerId } = req.tenantUser!;
      const { email, role } = parsed.data;

      // Privilege-escalation guard: an ADMIN can staff the team with AGENTs
      // but cannot mint another ADMIN — only the OWNER grants that role.
      // Enforced here (not in the zod schema) because it depends on who's
      // calling, not on the shape of the body alone. The invite's role is
      // immutable after creation (no edit-invite route exists), so there's
      // no later window where this could be escalated between send and
      // accept.
      if (role === "ADMIN" && callerRole !== "OWNER") {
        return reply.code(403).send({ error: "Only an owner can invite someone as an admin" });
      }

      // Seat-limit check, duplicate-member/duplicate-invite check, and the
      // insert all happen inside one locked transaction — see
      // src/invites/service.ts's withOrgLock. Without the lock, two
      // concurrent sends for the same org (or the same email) could each
      // read "no conflict yet" and both write.
      const outcome = await createInvite({ organizationId, email, role, invitedBy: { userId: callerId } });

      if (!outcome.ok) {
        return reply.code(outcome.status).send({ error: outcome.error });
      }

      await recordEvent({ level: "info", message: `Invite sent to ${email} as ${role}`, organizationId });

      const response: { invite: InviteSummary; devInviteLink?: string } = {
        invite: outcome.invite
      };

      // Same no-email-provider situation as password reset (see env.ts) —
      // return the link directly instead of silently dropping it.
      const link = `${env.CORS_ORIGIN.split(",")[0]}/accept-invite?token=${outcome.token}`;
      if (env.EMAIL_DELIVERY === "console") {
        scoped.log.info({ inviteLink: link }, "Invite link (no email provider configured)");
        response.devInviteLink = link;
      }

      return reply.code(201).send(response);
    });

    scoped.get("/invites", async (req, reply) => {
      const { organizationId } = req.tenantUser!;
      const invites = await forOrg(organizationId).invite.findMany({
        where: { acceptedAt: null },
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

    scoped.delete("/invites/:id", async (req, reply) => {
      const { id } = req.params as { id: string };
      const { organizationId } = req.tenantUser!;
      const db = forOrg(organizationId);

      const invite = await findOwnedOrNull(db, "invite", organizationId, id);
      if (!invite) {
        return reply.code(404).send({ error: "Invite not found" });
      }
      await db.invite.delete({ where: { id } });
      return reply.code(204).send();
    });
  });
}
