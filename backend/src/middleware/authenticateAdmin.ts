import type { FastifyReply, FastifyRequest } from "fastify";
import { verifyAdminAccessToken } from "../auth/jwt.js";

/**
 * Admin-panel equivalent of authenticate.ts, kept as a SEPARATE function
 * (not a flag/option on authenticate()) so there is no code path where a
 * typo'd boolean quietly turns a customer-auth check into an admin-auth
 * check. See prisma/schema.prisma for the full rationale.
 */
export async function authenticateAdmin(req: FastifyRequest, reply: FastifyReply): Promise<void> {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    reply.code(401).send({ error: "Missing or malformed Authorization header" });
    return reply;
  }

  const token = header.slice("Bearer ".length);
  try {
    const claims = verifyAdminAccessToken(token);
    req.platformAdmin = { id: claims.sub };
  } catch {
    reply.code(401).send({ error: "Invalid or expired token" });
    return reply;
  }
}
