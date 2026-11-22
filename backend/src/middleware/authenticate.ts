import type { FastifyReply, FastifyRequest } from "fastify";
import { verifyTenantAccessToken } from "../auth/jwt.js";
import { rawDb } from "../db.js";

/**
 * Verifies the tenant access JWT and attaches `req.tenantUser`. This is the
 * single place that turns "a bearer token" into "a trusted organizationId",
 * and every tenant-scoped route handler gets its organizationId from here —
 * never from a request body/query param, which an attacker controls.
 */
export async function authenticate(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    reply.code(401).send({ error: "Missing or malformed Authorization header" });
    return reply;
  }

  const token = header.slice("Bearer ".length);
  try {
    const claims = verifyTenantAccessToken(token);

    // Re-check the account on every request, not just at login: a platform
    // admin suspending an organization or a user, or deleting a user, must
    // take effect immediately (definition-of-done.md #16: "Suspended users
    // cannot use the app"), not when the 15-minute access token happens to
    // expire. One query covers the user and their organization.
    const account = await rawDb.user.findUnique({
      where: { id: claims.sub },
      select: { suspended: true, role: true, organizationId: true, organization: { select: { suspended: true } } }
    });
    // A deleted user's still-valid token, or a token whose organization claim
    // doesn't match the user's real organization, is simply not a session.
    if (!account || account.organizationId !== claims.orgId) {
      reply.code(401).send({ error: "Invalid or expired token" });
      return reply;
    }
    if (account.organization.suspended) {
      reply.code(403).send({ error: "This organization is suspended" });
      return reply;
    }
    if (account.suspended) {
      reply.code(403).send({ error: "This account is suspended" });
      return reply;
    }

    // The role comes from the database, not the token: a demotion by the platform
    // admin must apply now, not when the token (which carries the old role) expires.
    req.tenantUser = { id: claims.sub, organizationId: account.organizationId, role: account.role };
  } catch {
    reply.code(401).send({ error: "Invalid or expired token" });
    return reply;
  }
}
