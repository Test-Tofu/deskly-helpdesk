import jwt from "jsonwebtoken";
import crypto from "node:crypto";
import { env } from "../env.js";
import type { OrgRole } from "@prisma/client";

const TENANT_ACCESS_TTL = "15m";
const TENANT_REFRESH_TTL_DAYS = 30;
const ADMIN_ACCESS_TTL = "15m";
const ADMIN_REFRESH_TTL_DAYS = 7; // shorter: platform-admin sessions are higher blast radius

export interface TenantAccessClaims {
  typ: "tenant_access";
  sub: string; // userId
  orgId: string;
  role: OrgRole;
}

export interface AdminAccessClaims {
  typ: "admin_access";
  sub: string; // platformAdminId
}

/**
 * `typ` is deliberately checked on every verify below, in addition to using
 * a different secret per token family. Belt-and-suspenders: even if a
 * future refactor ever shared a secret by mistake, a tenant access token
 * presented to an admin route (or a refresh token presented as an access
 * token) is still rejected on the claim shape alone.
 *
 * Every sign*() call also sets `jwtid` to a random value. `jsonwebtoken`'s
 * `iat` claim only has one-second resolution, so two tokens signed for the
 * same subject with identical claims within the same second are byte-for-
 * byte identical strings — which, once hashed for storage (refresh tokens
 * are stored as a SHA-256 hash, see auth/password.ts), collided on the
 * database's unique index in testing (a signup immediately followed by a
 * login reliably hit this). The random `jti` guarantees every signed token
 * is unique regardless of timing, independent of whatever else changes.
 */

function randomJti(): string {
  return crypto.randomBytes(16).toString("hex");
}

export function signTenantAccessToken(claims: Omit<TenantAccessClaims, "typ">): string {
  return jwt.sign({ ...claims, typ: "tenant_access" } satisfies TenantAccessClaims, env.JWT_TENANT_ACCESS_SECRET, {
    expiresIn: TENANT_ACCESS_TTL,
    jwtid: randomJti()
  });
}

export function verifyTenantAccessToken(token: string): TenantAccessClaims {
  const decoded = jwt.verify(token, env.JWT_TENANT_ACCESS_SECRET) as TenantAccessClaims;
  if (decoded.typ !== "tenant_access") {
    throw new Error("Unexpected token type");
  }
  return decoded;
}

export function signTenantRefreshToken(userId: string): { token: string; expiresAt: Date } {
  const expiresAt = new Date(Date.now() + TENANT_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);
  const token = jwt.sign({ sub: userId, typ: "tenant_refresh" }, env.JWT_TENANT_REFRESH_SECRET, {
    expiresIn: `${TENANT_REFRESH_TTL_DAYS}d`,
    jwtid: randomJti()
  });
  return { token, expiresAt };
}

export function verifyTenantRefreshToken(token: string): { sub: string } {
  const decoded = jwt.verify(token, env.JWT_TENANT_REFRESH_SECRET) as { sub: string; typ: string };
  if (decoded.typ !== "tenant_refresh") {
    throw new Error("Unexpected token type");
  }
  return { sub: decoded.sub };
}

export function signAdminAccessToken(adminId: string): string {
  return jwt.sign({ sub: adminId, typ: "admin_access" } satisfies AdminAccessClaims, env.JWT_ADMIN_ACCESS_SECRET, {
    expiresIn: ADMIN_ACCESS_TTL,
    jwtid: randomJti()
  });
}

export function verifyAdminAccessToken(token: string): AdminAccessClaims {
  const decoded = jwt.verify(token, env.JWT_ADMIN_ACCESS_SECRET) as AdminAccessClaims;
  if (decoded.typ !== "admin_access") {
    throw new Error("Unexpected token type");
  }
  return decoded;
}

export function signAdminRefreshToken(adminId: string): { token: string; expiresAt: Date } {
  const expiresAt = new Date(Date.now() + ADMIN_REFRESH_TTL_DAYS * 24 * 60 * 60 * 1000);
  const token = jwt.sign({ sub: adminId, typ: "admin_refresh" }, env.JWT_ADMIN_REFRESH_SECRET, {
    expiresIn: `${ADMIN_REFRESH_TTL_DAYS}d`,
    jwtid: randomJti()
  });
  return { token, expiresAt };
}

export function verifyAdminRefreshToken(token: string): { sub: string } {
  const decoded = jwt.verify(token, env.JWT_ADMIN_REFRESH_SECRET) as { sub: string; typ: string };
  if (decoded.typ !== "admin_refresh") {
    throw new Error("Unexpected token type");
  }
  return { sub: decoded.sub };
}
