import { buildApp } from "../../src/app.js";
import { rawDb } from "../../src/db.js";
import type { FastifyInstance } from "fastify";

export async function buildTestApp(): Promise<FastifyInstance> {
  const app = await buildApp();
  await app.ready();
  return app;
}

/** Truncates every table so each test starts from a known-empty state. */
export async function resetDatabase(): Promise<void> {
  await rawDb.$transaction([
    rawDb.comment.deleteMany(),
    rawDb.aiUsageEvent.deleteMany(),
    rawDb.supportMessage.deleteMany(),
    rawDb.platformSetting.deleteMany(),
    rawDb.auditLog.deleteMany(),
    rawDb.ticket.deleteMany(),
    rawDb.invite.deleteMany(),
    rawDb.refreshToken.deleteMany(),
    rawDb.adminRefreshToken.deleteMany(),
    rawDb.user.deleteMany(),
    rawDb.platformAdmin.deleteMany(),
    rawDb.organization.deleteMany()
  ]);
}
