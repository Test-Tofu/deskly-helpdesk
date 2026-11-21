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

    // Re-check the organization isn't suspended on every request, not just
    // at login — a platform admin suspending an org mid-session must take
    // effect immediately (definition-of-done.md #16: "Suspended users
    // cannot use the app"), not after the access token happens to expire.
    const org = await rawDb.organization.findUnique({
      where: { id: claims.orgId },
      select: { suspended: true }
    });
    if (!org || org.suspended) {
      reply.code(403).send({ error: "This organization is suspended" });
      return reply;
    }

    req.tenantUser = { id: claims.sub, organizationId: claims.orgId, role: claims.role };
  } catch {
    reply.code(401).send({ error: "Invalid or expired token" });
    return reply;
  }
}
