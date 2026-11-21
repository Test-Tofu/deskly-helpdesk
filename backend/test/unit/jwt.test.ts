import { describe, it, expect } from "vitest";
import {
  signTenantAccessToken,
  verifyTenantAccessToken,
  signTenantRefreshToken,
  verifyTenantRefreshToken,
  signAdminAccessToken,
  verifyAdminAccessToken,
  signAdminRefreshToken,
  verifyAdminRefreshToken
} from "../../src/auth/jwt.js";
import jwt from "jsonwebtoken";

describe("tenant access tokens", () => {
  it("round-trips the claims it was signed with", () => {
    const token = signTenantAccessToken({ sub: "user-1", orgId: "org-1", role: "OWNER" });
    const claims = verifyTenantAccessToken(token);
    expect(claims).toMatchObject({ sub: "user-1", orgId: "org-1", role: "OWNER", typ: "tenant_access" });
  });

  it("rejects a token signed with the wrong secret", () => {
    const forged = jwt.sign({ sub: "user-1", orgId: "org-1", role: "OWNER", typ: "tenant_access" }, "wrong-secret-at-least-32-characters-long");
    expect(() => verifyTenantAccessToken(forged)).toThrow();
  });

  it("rejects a tenant REFRESH token presented as an access token, even if signed with the access secret by mistake", () => {
    // Regression guard for the exact bug class the `typ` claim exists to
    // catch: same secret, wrong token family.
    const wrongShape = jwt.sign({ sub: "user-1", typ: "tenant_refresh" }, process.env.JWT_TENANT_ACCESS_SECRET!);
    expect(() => verifyTenantAccessToken(wrongShape)).toThrow();
  });

  it("an admin access token is rejected by the tenant verifier (different secret)", () => {
    const adminToken = signAdminAccessToken("admin-1");
    expect(() => verifyTenantAccessToken(adminToken)).toThrow();
  });
});

describe("tenant refresh tokens", () => {
  it("round-trips the subject and sets a future expiry", () => {
    const { token, expiresAt } = signTenantRefreshToken("user-1");
    expect(verifyTenantRefreshToken(token)).toEqual({ sub: "user-1" });
    expect(expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it("regression: two tokens signed for the same user in the same second are never identical", () => {
    // jsonwebtoken's `iat` has one-second resolution, so without a random
    // jti, signing the same claims twice within one second produces a
    // byte-identical token — which, once hashed for DB storage, collided on
    // the unique index in practice (signup immediately followed by login).
    const results = new Set<string>();
    for (let i = 0; i < 20; i++) {
      results.add(signTenantRefreshToken("same-user-id").token);
    }
    expect(results.size).toBe(20);
  });

  it("regression: the same guarantee holds for access tokens", () => {
    const results = new Set<string>();
    for (let i = 0; i < 20; i++) {
      results.add(signTenantAccessToken({ sub: "same-user-id", orgId: "org-1", role: "OWNER" }));
    }
    expect(results.size).toBe(20);
  });
});

describe("admin tokens are isolated from tenant tokens", () => {
  it("a tenant access token is rejected by the admin verifier", () => {
    const tenantToken = signTenantAccessToken({ sub: "user-1", orgId: "org-1", role: "OWNER" });
    expect(() => verifyAdminAccessToken(tenantToken)).toThrow();
  });

  it("admin refresh round-trips", () => {
    const { token } = signAdminRefreshToken("admin-1");
    expect(verifyAdminRefreshToken(token)).toEqual({ sub: "admin-1" });
  });
});
