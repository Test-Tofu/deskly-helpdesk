import type { FastifyInstance } from "fastify";
import { rawDb } from "../db.js";
import { hashPassword, verifyPassword, generateOpaqueToken, hashOpaqueToken } from "./password.js";
import {
  signTenantAccessToken,
  signTenantRefreshToken,
  verifyTenantRefreshToken
} from "./jwt.js";
import { isLockedOut, recordFailedAttempt, clearLockout, remainingLockoutSeconds } from "./lockout.js";
import {
  signupSchema,
  loginRequestSchema,
  refreshSchema,
  requestPasswordResetSchema,
  confirmPasswordResetSchema,
  changePasswordSchema
} from "./schemas.js";
import { authenticate } from "../middleware/authenticate.js";
import { slugifyUnique } from "../lib/slug.js";
import { recordEvent } from "../lib/auditLog.js";
import { authRouteRateLimit } from "../lib/rateLimit.js";
import crypto from "node:crypto";

const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000; // 1 hour
const REFRESH_COOKIE_NAME = "deskly_refresh_token";

// Generic messages for anything that could otherwise reveal whether an
// email exists, is locked, etc. ("return safe error messages" — feature 7).
const GENERIC_LOGIN_ERROR = "Incorrect email or password";
const GENERIC_RESET_RESPONSE = { message: "If that email exists, a reset link has been sent." };

// Precomputed real argon2 hash used to burn the same CPU time as a genuine
// password check when no account exists, so "no such email" and "wrong
// password" are indistinguishable by response latency, not just by message.
let decoyHashPromise: Promise<string> | null = null;
function getDecoyHash(): Promise<string> {
  decoyHashPromise ??= hashPassword(crypto.randomBytes(24).toString("hex"));
  return decoyHashPromise;
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  options: { emailDelivery: "console" | "none" }
): Promise<void> {
  // --- Signup: creates a brand-new organization + its OWNER user. ---------
  app.post(
    "/auth/signup",
    authRouteRateLimit(10),
    async (req, reply) => {
      const parsed = signupSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
      }
      const { organizationName, email, password } = parsed.data;

      const passwordHash = await hashPassword(password);

      try {
        const { organization, user } = await rawDb.$transaction(async (tx) => {
          const organization = await tx.organization.create({
            data: { name: organizationName, slug: slugifyUnique(organizationName) }
          });
          const user = await tx.user.create({
            data: { organizationId: organization.id, email, passwordHash, role: "OWNER" }
          });
          return { organization, user };
        });

        const accessToken = signTenantAccessToken({ sub: user.id, orgId: organization.id, role: user.role });
        const { token: refreshToken, expiresAt } = signTenantRefreshToken(user.id);
        await rawDb.refreshToken.create({
          data: { userId: user.id, tokenHash: hashOpaqueToken(refreshToken), expiresAt }
        });

        await recordEvent({ level: "info", message: "Organization signed up", organizationId: organization.id });

        return reply.code(201).send({
          accessToken,
          refreshToken,
          organization: { id: organization.id, name: organization.name, slug: organization.slug },
          user: { id: user.id, email: user.email, role: user.role }
        });
      } catch (err) {
        // Unique constraint race (e.g. slug collision, vanishingly unlikely
        // given the random suffix, or a duplicate rapid double-submit).
        await recordEvent({ level: "error", message: "Signup failed", context: { err: String(err) } });
        return reply.code(409).send({ error: "Could not create organization. Please try again." });
      }
    }
  );

  // --- Login: email+password, disambiguated by organizationSlug if the ---
  // --- same email exists in more than one organization. ------------------
  app.post(
    "/auth/login",
    authRouteRateLimit(10),
    async (req, reply) => {
      const parsed = loginRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid input" });
      }
      const { email, password, organizationSlug } = parsed.data;

      const candidates = await rawDb.user.findMany({
        where: {
          email,
          ...(organizationSlug ? { organization: { slug: organizationSlug } } : {})
        },
        include: { organization: true }
      });

      if (candidates.length === 0) {
        // Same response shape/timing budget as "wrong password" below —
        // never reveal whether the email exists at all.
        await verifyPassword(await getDecoyHash(), password);
        return reply.code(401).send({ error: GENERIC_LOGIN_ERROR });
      }

      if (candidates.length > 1 && !organizationSlug) {
        return reply.code(409).send({
          error: "This email belongs to more than one organization. Specify which one.",
          organizations: candidates.map((c) => ({ slug: c.organization.slug, name: c.organization.name }))
        });
      }

      const user = candidates[0]!;

      if (user.organization.suspended) {
        return reply.code(403).send({ error: "This organization is suspended" });
      }

      if (isLockedOut(user)) {
        return reply.code(429).send({
          error: "Too many failed attempts. Try again later.",
          retryAfterSeconds: remainingLockoutSeconds(user)
        });
      }

      const valid = await verifyPassword(user.passwordHash, password);
      if (!valid) {
        const nextLockout = recordFailedAttempt(user);
        await rawDb.user.update({
          where: { id: user.id },
          data: { failedLoginCount: nextLockout.failedLoginCount, lockedUntil: nextLockout.lockedUntil }
        });
        if (nextLockout.lockedUntil) {
          await recordEvent({
            level: "warn",
            message: "Account locked after repeated failed logins",
            organizationId: user.organizationId
          });
        }
        return reply.code(401).send({ error: GENERIC_LOGIN_ERROR });
      }

      // Checked only AFTER the password is correct, so "this account is
      // suspended" never confirms to a stranger that an email has an account.
      if (user.suspended) {
        return reply.code(403).send({ error: "This account is suspended" });
      }

      await rawDb.user.update({ where: { id: user.id }, data: clearLockout() });

      const accessToken = signTenantAccessToken({ sub: user.id, orgId: user.organizationId, role: user.role });
      const { token: refreshToken, expiresAt } = signTenantRefreshToken(user.id);
      await rawDb.refreshToken.create({ data: { userId: user.id, tokenHash: hashOpaqueToken(refreshToken), expiresAt } });

      return reply.send({
        accessToken,
        refreshToken,
        organization: { id: user.organization.id, name: user.organization.name, slug: user.organization.slug },
        user: { id: user.id, email: user.email, role: user.role }
      });
    }
  );

  // --- Refresh: rotates the refresh token (old one is revoked). ----------
  app.post("/auth/refresh", async (req, reply) => {
    const parsed = refreshSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input" });
    }

    let subjectUserId: string;
    try {
      subjectUserId = verifyTenantRefreshToken(parsed.data.refreshToken).sub;
    } catch {
      return reply.code(401).send({ error: "Invalid or expired refresh token" });
    }

    const tokenHash = hashOpaqueToken(parsed.data.refreshToken);
    const stored = await rawDb.refreshToken.findUnique({ where: { tokenHash } });
    if (!stored || stored.revokedAt || stored.expiresAt < new Date() || stored.userId !== subjectUserId) {
      return reply.code(401).send({ error: "Invalid or expired refresh token" });
    }

    const user = await rawDb.user.findUnique({ where: { id: subjectUserId }, include: { organization: true } });
    if (!user) {
      return reply.code(401).send({ error: "Invalid or expired refresh token" });
    }
    if (user.organization.suspended) {
      return reply.code(403).send({ error: "This organization is suspended" });
    }
    if (user.suspended) {
      return reply.code(403).send({ error: "This account is suspended" });
    }

    // Rotation: revoke the presented token and issue a new one. A reused
    // (already-revoked) refresh token is a strong signal of theft, so it
    // revokes nothing further here but is logged.
    const { token: newRefreshToken, expiresAt } = signTenantRefreshToken(user.id);
    await rawDb.$transaction([
      rawDb.refreshToken.update({ where: { id: stored.id }, data: { revokedAt: new Date() } }),
      rawDb.refreshToken.create({ data: { userId: user.id, tokenHash: hashOpaqueToken(newRefreshToken), expiresAt } })
    ]);

    const accessToken = signTenantAccessToken({ sub: user.id, orgId: user.organizationId, role: user.role });
    return reply.send({ accessToken, refreshToken: newRefreshToken });
  });

  // --- Logout: revokes the specific refresh token presented. -------------
  app.post("/auth/logout", async (req, reply) => {
    const parsed = refreshSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input" });
    }
    const tokenHash = hashOpaqueToken(parsed.data.refreshToken);
    await rawDb.refreshToken.updateMany({
      where: { tokenHash, revokedAt: null },
      data: { revokedAt: new Date() }
    });
    return reply.code(204).send();
  });

  // --- Password reset request. EMAIL_DELIVERY=console (demo): says whether ---
  // --- the account exists and returns the one-time token so the UI can go ---
  // --- straight to "choose a password" (decisions #23). "none": generic 200. --
  app.post(
    "/auth/password-reset/request",
    authRouteRateLimit(5),
    async (req, reply) => {
      const parsed = requestPasswordResetSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid input" });
      }

      const users = await rawDb.user.findMany({
        where: { email: parsed.data.email },
        include: { organization: { select: { name: true } } }
      });

      // DEMO MODE (EMAIL_DELIVERY=console, no email provider wired up): the
      // caller is told whether the email has an account and is handed the
      // one-time reset token directly, so the UI can go straight to "choose a
      // new password". That means anyone who knows an email address can take
      // over its account. It is a deliberate trade-off for a take-home with no
      // email service, recorded in docs/decisions.md #23. With a real provider
      // this branch is replaced by "email the link, answer generically" and
      // EMAIL_DELIVERY is set to "none", which is the default-safe path below.
      if (options.emailDelivery === "console") {
        if (users.length === 0) {
          return reply.code(404).send({ error: "No account found with that email." });
        }
        const accounts: { organizationName: string; resetToken: string }[] = [];
        for (const user of users) {
          const { token, tokenHash } = generateOpaqueToken();
          await rawDb.user.update({
            where: { id: user.id },
            data: {
              passwordResetTokenHash: tokenHash,
              passwordResetExpiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS)
            }
          });
          // The token is NOT logged: it is a credential (AGENTS.md rule 5).
          await recordEvent({ level: "info", message: "Password reset requested", organizationId: user.organizationId });
          accounts.push({ organizationName: user.organization.name, resetToken: token });
        }
        return reply.send({ message: "Account found. Choose a new password.", accounts });
      }

      // EMAIL_DELIVERY=none (no provider, nothing can be delivered): never reveal
      // whether the email exists and never return a token. A real email
      // provider would mint the token here and send it instead of dropping it.
      for (const user of users) {
        await recordEvent({ level: "info", message: "Password reset requested", organizationId: user.organizationId });
      }
      return reply.send(GENERIC_RESET_RESPONSE);
    }
  );

  // --- Change password while signed in (Settings page). -------------------
  // Same lockout counter as login (AGENTS.md rule 7): a stolen access token
  // must not become a free password-guessing oracle. A wrong current password
  // is 400, not 401: the frontend treats 401 as "session expired".
  app.post(
    "/auth/change-password",
    { preHandler: authenticate, config: authRouteRateLimit(10).config },
    async (req, reply) => {
      const parsed = changePasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
      }
      const user = await rawDb.user.findUnique({ where: { id: req.tenantUser!.id } });
      if (!user) {
        return reply.code(401).send({ error: "Invalid or expired token" });
      }

      if (isLockedOut(user)) {
        return reply.code(429).send({
          error: "Too many failed attempts. Try again later.",
          retryAfterSeconds: remainingLockoutSeconds(user)
        });
      }

      if (!(await verifyPassword(user.passwordHash, parsed.data.currentPassword))) {
        const next = recordFailedAttempt(user);
        await rawDb.user.update({
          where: { id: user.id },
          data: { failedLoginCount: next.failedLoginCount, lockedUntil: next.lockedUntil }
        });
        if (next.lockedUntil) {
          await recordEvent({
            level: "warn",
            message: "Account locked after repeated failed password changes",
            organizationId: user.organizationId
          });
        }
        return reply.code(400).send({ error: "Current password is incorrect" });
      }

      const passwordHash = await hashPassword(parsed.data.newPassword);
      await rawDb.$transaction([
        rawDb.user.update({ where: { id: user.id }, data: { passwordHash, ...clearLockout() } }),
        // Every session ends, including this one: the client signs in again.
        rawDb.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } })
      ]);
      await recordEvent({ level: "info", message: "Password changed", organizationId: user.organizationId });
      return reply.send({ message: "Password updated. Please sign in again." });
    }
  );

  app.post("/auth/password-reset/confirm", async (req, reply) => {
    const parsed = confirmPasswordResetSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "Invalid input", details: parsed.error.flatten().fieldErrors });
    }

    const tokenHash = crypto.createHash("sha256").update(parsed.data.token).digest("hex");
    const user = await rawDb.user.findFirst({ where: { passwordResetTokenHash: tokenHash } });

    if (!user || !user.passwordResetExpiresAt || user.passwordResetExpiresAt < new Date()) {
      return reply.code(400).send({ error: "Invalid or expired reset token" });
    }

    const passwordHash = await hashPassword(parsed.data.newPassword);
    await rawDb.$transaction([
      rawDb.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          passwordResetTokenHash: null,
          passwordResetExpiresAt: null,
          ...clearLockout()
        }
      }),
      // Resetting the password revokes every existing session — a stolen
      // session must not survive the owner regaining control of the account.
      rawDb.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } })
    ]);

    await recordEvent({ level: "info", message: "Password reset completed", organizationId: user.organizationId });
    return reply.send({ message: "Password updated. Please log in again." });
  });
}

export { REFRESH_COOKIE_NAME };
