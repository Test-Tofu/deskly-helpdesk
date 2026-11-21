import type { PrismaClient, OrgRole } from "@prisma/client";
import { rawDb } from "../db.js";
import { generateOpaqueToken } from "../auth/password.js";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days — long enough to reach someone over email/Slack

export type Tx = Omit<PrismaClient, "$connect" | "$disconnect" | "$on" | "$transaction" | "$use" | "$extends">;

/**
 * Runs `fn` inside a transaction holding a Postgres advisory lock keyed on
 * the organization, so every seat-affecting operation for one org (sending
 * an invite from either the tenant or the admin side, or accepting one) is
 * fully serialized against every other one for that same org — nothing
 * else in the database locks on seat count, since it's a derived number
 * across the User and Invite tables, not a single row. Without this, two
 * concurrent requests that both read "1 seat left" can both pass their
 * check and both write, overselling the plan. An advisory lock (not a row
 * lock) because there's no one row that represents "this org's seat
 * count" to lock.
 */
export async function withOrgLock<T>(organizationId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return rawDb.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId}))`;
    return fn(tx);
  });
}

/**
 * A seat is "in use" if it's a real user OR a pending (unexpired,
 * unaccepted) invite — not just existing users. Without counting pending
 * invites, an owner at a 3-seat limit could fire off five invites in a row
 * (each individually passes the check) and have all five accepted,
 * overselling the plan the moment the second one lands.
 *
 * `excludeInviteId` matters only at ACCEPT time: that invite already
 * reserved its seat the moment it was sent, so re-counting it as "pending"
 * while also checking whether accepting it fits would double-count the
 * exact same seat against itself — accepting an invite converts a reserved
 * seat from pending to confirmed, it doesn't claim a new one. Omitted when
 * creating a new invite, where there is no such invite yet to exclude.
 */
export async function countSeatsInUse(tx: Tx, organizationId: string, excludeInviteId?: string): Promise<number> {
  const [userCount, pendingInviteCount] = await Promise.all([
    tx.user.count({ where: { organizationId } }),
    tx.invite.count({
      where: {
        organizationId,
        acceptedAt: null,
        expiresAt: { gt: new Date() },
        ...(excludeInviteId ? { id: { not: excludeInviteId } } : {})
      }
    })
  ]);
  return userCount + pendingInviteCount;
}

export interface InviteSummary {
  id: string;
  email: string;
  role: string;
  expiresAt: Date;
  createdAt: Date;
}

export type CreateInviteOutcome =
  | { ok: true; invite: InviteSummary; token: string }
  | { ok: false; status: 403 | 404 | 409; error: string };

/**
 * The one place an Invite row actually gets created — shared by the
 * tenant-side `POST /invites` (owner/admin inviting into their own org)
 * and the platform-admin `POST /admin/organizations/:id/invites` (admin
 * creating a user directly in ANY org, as the platform's highest
 * authority). Both need the identical seat-limit/duplicate-member/
 * duplicate-invite checks run atomically under the same per-org lock —
 * duplicating that here would mean the next person to touch one copy
 * forgets the other. Privilege rules (can this ROLE be granted by THIS
 * caller) are each caller's own responsibility, checked before calling
 * this — a platform admin can grant OWNER, a tenant owner/admin cannot,
 * and that distinction doesn't belong inside the shared seat/duplicate
 * logic.
 */
export async function createInvite(params: {
  organizationId: string;
  email: string;
  role: OrgRole;
  invitedBy: { userId: string } | { adminId: string };
}): Promise<CreateInviteOutcome> {
  const { organizationId, email, role, invitedBy } = params;
  const { token, tokenHash } = generateOpaqueToken();

  return withOrgLock<CreateInviteOutcome>(organizationId, async (tx) => {
    const org = await tx.organization.findUnique({ where: { id: organizationId } });
    if (!org) {
      return { ok: false, status: 404, error: "Organization not found" };
    }

    const seatsInUse = await countSeatsInUse(tx, organizationId);
    if (seatsInUse >= org.seatLimit) {
      return {
        ok: false,
        status: 403,
        error: `This organization is at its seat limit (${org.seatLimit}). Raise the limit or free up a seat to invite another teammate.`
      };
    }

    const existingUser = await tx.user.findFirst({ where: { organizationId, email } });
    if (existingUser) {
      return { ok: false, status: 409, error: "That email already has an account in this organization" };
    }
    const existingInvite = await tx.invite.findFirst({
      where: { organizationId, email, acceptedAt: null, expiresAt: { gt: new Date() } }
    });
    if (existingInvite) {
      return { ok: false, status: 409, error: "That email already has a pending invite" };
    }

    const invite = await tx.invite.create({
      data: {
        organizationId,
        email,
        role,
        tokenHash,
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
        invitedByUserId: "userId" in invitedBy ? invitedBy.userId : null,
        invitedByAdminId: "adminId" in invitedBy ? invitedBy.adminId : null
      }
    });

    return {
      ok: true,
      invite: { id: invite.id, email: invite.email, role: invite.role, expiresAt: invite.expiresAt, createdAt: invite.createdAt },
      token
    };
  });
}
