import type { FastifyReply, FastifyRequest } from "fastify";
import type { OrgRole } from "@prisma/client";

/**
 * Org-role guard, used AFTER authenticate(). e.g. requireRole("OWNER") for
 * invite/billing routes — definition-of-done.md #11: "As an agent, try
 * owner ... actions ... and be refused." OWNER is the only role above
 * AGENT within an organization (decision #11) — there is no org-scoped
 * "admin"; the platform admin sits above every org, not inside one.
 */
export function requireRole(...allowed: OrgRole[]) {
  return async function (req: FastifyRequest, reply: FastifyReply): Promise<void> {
    if (!req.tenantUser) {
      // Programmer error if this ever fires: requireRole must run after
      // authenticate in the route's preHandler chain.
      reply.code(401).send({ error: "Not authenticated" });
      return reply;
    }
    if (!allowed.includes(req.tenantUser.role)) {
      reply.code(403).send({ error: "You do not have permission to do that" });
      return reply;
    }
  };
}
