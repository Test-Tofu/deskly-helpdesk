import type { FastifyInstance } from "fastify";
import { rawDb } from "../db.js";
import { hashPassword, verifyPassword, hashOpaqueToken } from "../auth/password.js";
import { signAdminAccessToken, signAdminRefreshToken, verifyAdminRefreshToken } from "../auth/jwt.js";
import { isLockedOut, recordFailedAttempt, clearLockout, remainingLockoutSeconds } from "../auth/lockout.js";
import { adminLoginSchema, refreshSchema, changePasswordSchema } from "../auth/schemas.js";
import { authenticateAdmin } from "../middleware/authenticateAdmin.js";
import { recordEvent } from "../lib/auditLog.js";
import { authRouteRateLimit } from "../lib/rateLimit.js";
import crypto from "node:crypto";

const GENERIC_LOGIN_ERROR = "Incorrect email or password";

let decoyHashPromise: Promise<string> | null = null;
function getDecoyHash(): Promise<string> {
  decoyHashPromise ??= hashPassword(crypto.randomBytes(24).toString("hex"));
  return decoyHashPromise;
}

/**
 * Platform-admin login — intentionally a completely separate route, table,
 * and token family from /auth/login (see prisma/schema.prisma). There is
 * no signup endpoint for this: platform admins are provisioned via the
 * seed script / a future internal-only CLI, never through a public route.
 */
export async function registerAdminAuthRoutes(app: FastifyInstance): Promise<void> {
  app.post(
    "/admin/auth/login",
    authRouteRateLimit(10),
    async (req, reply) => {
      const parsed = adminLoginSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid input" });
      }
      const { email, password } = parsed.data;

      const admin = await rawDb.platformAdmin.findUnique({ where: { email } });
      if (!admin) {
        await verifyPassword(await getDecoyHash(), password);
        return reply.code(401).send({ error: GENERIC_LOGIN_ERROR });
      }

      if (isLockedOut(admin)) {
        return reply
          .code(429)
          .send({ error: "Too many failed attempts. Try again later.", retryAfterSeconds: remainingLockoutSeconds(admin) });
      }

      const valid = await verifyPassword(admin.passwordHash, password);
      if (!valid) {
        const next = recordFailedAttempt(admin);
        await rawDb.platformAdmin.update({
          where: { id: admin.id },
          data: { failedLoginCount: next.failedLoginCount, lockedUntil: next.lockedUntil }
        });
        if (next.lockedUntil) {
          await recordEvent({ level: "warn", message: "Platform admin account locked after repeated failed logins" });
        }
        return reply.code(401).send({ error: GENERIC_LOGIN_ERROR });
      }

      await rawDb.platformAdmin.update({ where: { id: admin.id }, data: clearLockout() });

      const accessToken = signAdminAccessToken(admin.id);
      const { token: refreshToken, expiresAt } = signAdminRefreshToken(admin.id);
      await rawDb.adminRefreshToken.create({
        data: { adminId: admin.id, tokenHash: hashOpaqueToken(refreshToken), expiresAt }
      });

      await recordEvent({ level: "info", message: "Platform admin logged in" });

      return reply.send({ accessToken, refreshToken, admin: { id: admin.id, email: admin.email } });
    }
  );

  app.post("/admin/auth/refresh", async (req, reply) => {
    const parsed = refreshSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input" });
    }

    let adminId: string;
    try {
      adminId = verifyAdminRefreshToken(parsed.data.refreshToken).sub;
    } catch {
      return reply.code(401).send({ error: "Invalid or expired refresh token" });
    }

    const tokenHash = hashOpaqueToken(parsed.data.refreshToken);
    const stored = await rawDb.adminRefreshToken.findUnique({ where: { tokenHash } });
    if (!stored || stored.revokedAt || stored.expiresAt < new Date() || stored.adminId !== adminId) {
      return reply.code(401).send({ error: "Invalid or expired refresh token" });
    }

    const { token: newRefreshToken, expiresAt } = signAdminRefreshToken(adminId);
    await rawDb.$transaction([
      rawDb.adminRefreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } }),
      rawDb.adminRefreshToken.create({ data: { adminId, tokenHash: hashOpaqueToken(newRefreshToken), expiresAt } })
    ]);

    return reply.send({ accessToken: signAdminAccessToken(adminId), refreshToken: newRefreshToken });
  });

  // Settings page: the platform admin changes their own password. Same rules
  // as the tenant version in auth/routes.ts (current password re-checked,
  // shared lockout counter, 400 not 401 on a wrong one, all sessions revoked).
  app.post(
    "/admin/auth/change-password",
    { preHandler: authenticateAdmin, config: authRouteRateLimit(10).config },
    async (req, reply) => {
      const parsed = changePasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
      }
      const admin = await rawDb.platformAdmin.findUnique({ where: { id: req.platformAdmin!.id } });
      if (!admin) {
        return reply.code(401).send({ error: "Invalid or expired token" });
      }

      if (isLockedOut(admin)) {
        return reply
          .code(429)
          .send({ error: "Too many failed attempts. Try again later.", retryAfterSeconds: remainingLockoutSeconds(admin) });
      }

      if (!(await verifyPassword(admin.passwordHash, parsed.data.currentPassword))) {
        const next = recordFailedAttempt(admin);
        await rawDb.platformAdmin.update({
          where: { id: admin.id },
          data: { failedLoginCount: next.failedLoginCount, lockedUntil: next.lockedUntil }
        });
        if (next.lockedUntil) {
          await recordEvent({ level: "warn", message: "Platform admin account locked after repeated failed password changes" });
        }
        return reply.code(400).send({ error: "Current password is incorrect" });
      }

      const passwordHash = await hashPassword(parsed.data.newPassword);
      await rawDb.$transaction([
        rawDb.platformAdmin.update({ where: { id: admin.id }, data: { passwordHash, ...clearLockout() } }),
        rawDb.adminRefreshToken.updateMany({ where: { adminId: admin.id, revokedAt: null }, data: { revokedAt: new Date() } })
      ]);
      await recordEvent({ level: "info", message: "Platform admin password changed" });
      return reply.send({ message: "Password updated. Please sign in again." });
    }
  );

  app.post("/admin/auth/logout", async (req, reply) => {
    const parsed = refreshSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input" });
    }
    const tokenHash = hashOpaqueToken(parsed.data.refreshToken);
    await rawDb.adminRefreshToken.updateMany({ where: { tokenHash, revokedAt: null }, data: { revokedAt: new Date() } });
    return reply.code(204).send();
  });
}
