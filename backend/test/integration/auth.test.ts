import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildTestApp, resetDatabase } from "./helpers.js";
import { buildApp } from "../../src/app.js";
import { rawDb } from "../../src/db.js";
import { MAX_FAILED_ATTEMPTS } from "../../src/auth/lockout.js";

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp();
});
beforeEach(async () => {
  await resetDatabase();
});
afterAll(async () => {
  await app.close();
  await rawDb.$disconnect();
});

const STRONG_PASSWORD = "Correct-Horse-Battery-9";

async function signup(email: string, organizationName = "Acme Inc") {
  return app.inject({
    method: "POST",
    url: "/auth/signup",
    payload: { organizationName, email, password: STRONG_PASSWORD }
  });
}

describe("POST /auth/signup", () => {
  it("creates a new organization and returns tokens", async () => {
    const res = await signup("owner@acme.test");
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.user.role).toBe("OWNER");
    expect(body.organization.name).toBe("Acme Inc");
    expect(typeof body.accessToken).toBe("string");
    expect(typeof body.refreshToken).toBe("string");
  });

  it("rejects a weak password", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/auth/signup",
      payload: { organizationName: "Acme", email: "weak@acme.test", password: "short" }
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects a malformed email", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/auth/signup",
      payload: { organizationName: "Acme", email: "not-an-email", password: STRONG_PASSWORD }
    });
    expect(res.statusCode).toBe(400);
  });

  it("a second signup with the same email creates a fully separate organization (DoD #10)", async () => {
    const first = await signup("dual@example.test", "First Co");
    const second = await signup("dual@example.test", "Second Co");
    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(first.json().organization.id).not.toBe(second.json().organization.id);

    // And they must be independently loggable-into by organization slug.
    const loginFirst = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "dual@example.test", password: STRONG_PASSWORD, organizationSlug: first.json().organization.slug }
    });
    expect(loginFirst.statusCode).toBe(200);
    expect(loginFirst.json().organization.id).toBe(first.json().organization.id);
  });
});

describe("POST /auth/login", () => {
  it("logs in with correct credentials", async () => {
    await signup("login@acme.test");
    const res = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "login@acme.test", password: STRONG_PASSWORD }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.email).toBe("login@acme.test");
  });

  it("rejects an incorrect password with a generic message", async () => {
    await signup("wrongpass@acme.test");
    const res = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "wrongpass@acme.test", password: "totally-wrong-password-123" }
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe("Incorrect email or password");
  });

  it("rejects a non-existent email with the SAME generic message (no enumeration)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "nobody@nowhere.test", password: "whatever-123456" }
    });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe("Incorrect email or password");
  });

  it("locks the account after repeated failed attempts and returns 429", async () => {
    await signup("lockout@acme.test");
    let last;
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) {
      last = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: "lockout@acme.test", password: "wrong-every-time" }
      });
    }
    expect(last!.statusCode).toBe(401); // the attempt that crosses the threshold still reports as a failed login

    const nextAttempt = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "lockout@acme.test", password: STRONG_PASSWORD } // even the RIGHT password, now locked out
    });
    expect(nextAttempt.statusCode).toBe(429);
    expect(nextAttempt.json().retryAfterSeconds).toBeGreaterThan(0);
  });

  it("returns 409 with organization choices when email is ambiguous across two orgs", async () => {
    await signup("ambiguous@example.test", "Org One");
    await signup("ambiguous@example.test", "Org Two");
    const res = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "ambiguous@example.test", password: STRONG_PASSWORD }
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().organizations).toHaveLength(2);
  });

  it("rejects login for a suspended organization", async () => {
    const signed = await signup("suspended@acme.test");
    await rawDb.organization.update({ where: { id: signed.json().organization.id }, data: { suspended: true } });

    const res = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "suspended@acme.test", password: STRONG_PASSWORD }
    });
    expect(res.statusCode).toBe(403);
  });
});

describe("refresh token rotation", () => {
  it("issues a new access+refresh token pair and revokes the old refresh token", async () => {
    const signed = await signup("refresh@acme.test");
    const { refreshToken } = signed.json();

    const res = await app.inject({ method: "POST", url: "/auth/refresh", payload: { refreshToken } });
    expect(res.statusCode).toBe(200);
    const newRefresh = res.json().refreshToken;
    expect(newRefresh).not.toBe(refreshToken);

    // The OLD refresh token must now be rejected (rotation, not reuse).
    const reuse = await app.inject({ method: "POST", url: "/auth/refresh", payload: { refreshToken } });
    expect(reuse.statusCode).toBe(401);
  });
});

describe("logout", () => {
  it("revokes the refresh token so it can no longer be used to refresh", async () => {
    const signed = await signup("logout@acme.test");
    const { refreshToken } = signed.json();

    const logoutRes = await app.inject({ method: "POST", url: "/auth/logout", payload: { refreshToken } });
    expect(logoutRes.statusCode).toBe(204);

    const refreshAttempt = await app.inject({ method: "POST", url: "/auth/refresh", payload: { refreshToken } });
    expect(refreshAttempt.statusCode).toBe(401);
  });
});

describe("password reset (demo mode: no email provider, EMAIL_DELIVERY=console)", () => {
  async function requestReset(email: string) {
    return app.inject({ method: "POST", url: "/auth/password-reset/request", payload: { email } });
  }

  it("full round trip: email -> account found -> new password -> old one stops working", async () => {
    await signup("resetme@acme.test");

    const requestRes = await requestReset("resetme@acme.test");
    expect(requestRes.statusCode).toBe(200);
    const { accounts } = requestRes.json();
    expect(accounts).toHaveLength(1);
    expect(accounts[0].organizationName).toBe("Acme Inc");
    const token: string = accounts[0].resetToken;
    expect(token).toBeTruthy();

    const newPassword = "A-Brand-New-Passw0rd";
    const confirmRes = await app.inject({
      method: "POST",
      url: "/auth/password-reset/confirm",
      payload: { token, newPassword }
    });
    expect(confirmRes.statusCode).toBe(200);

    const oldLogin = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "resetme@acme.test", password: STRONG_PASSWORD }
    });
    expect(oldLogin.statusCode).toBe(401);

    const newLogin = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "resetme@acme.test", password: newPassword }
    });
    expect(newLogin.statusCode).toBe(200);
  });

  it("tells the caller when the email has no account (404), by design in demo mode", async () => {
    const res = await requestReset("doesnotexist@nowhere.test");
    expect(res.statusCode).toBe(404);
    expect(res.json().error).toBe("No account found with that email.");
    expect(res.json().accounts).toBeUndefined();
  });

  it("one email in two organizations returns both, and each token resets only its own account", async () => {
    await signup("shared@both.test", "Org One");
    await signup("shared@both.test", "Org Two");

    const { accounts } = (await requestReset("shared@both.test")).json() as {
      accounts: { organizationName: string; resetToken: string }[];
    };
    expect(accounts.map((a) => a.organizationName).sort()).toEqual(["Org One", "Org Two"]);

    const two = accounts.find((a) => a.organizationName === "Org Two")!;
    const newPassword = "Only-Org-Two-Passw0rd";
    const confirm = await app.inject({
      method: "POST",
      url: "/auth/password-reset/confirm",
      payload: { token: two.resetToken, newPassword }
    });
    expect(confirm.statusCode).toBe(200);

    const orgs = await rawDb.organization.findMany({ select: { name: true, slug: true } });
    const slugOf = (name: string) => orgs.find((o) => o.name === name)!.slug;
    const loginTo = (name: string, password: string) =>
      app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { email: "shared@both.test", password, organizationSlug: slugOf(name) }
      });
    expect((await loginTo("Org Two", newPassword)).statusCode).toBe(200);
    expect((await loginTo("Org One", STRONG_PASSWORD)).statusCode).toBe(200); // untouched
    expect((await loginTo("Org One", newPassword)).statusCode).toBe(401);
  });

  it("a reset token works once, and an expired one is refused", async () => {
    await signup("once@acme.test");
    const token: string = (await requestReset("once@acme.test")).json().accounts[0].resetToken;
    const first = await app.inject({
      method: "POST",
      url: "/auth/password-reset/confirm",
      payload: { token, newPassword: "First-Use-Passw0rd" }
    });
    expect(first.statusCode).toBe(200);
    const second = await app.inject({
      method: "POST",
      url: "/auth/password-reset/confirm",
      payload: { token, newPassword: "Second-Use-Passw0rd" }
    });
    expect(second.statusCode).toBe(400);

    const again: string = (await requestReset("once@acme.test")).json().accounts[0].resetToken;
    await rawDb.user.updateMany({
      where: { email: "once@acme.test" },
      data: { passwordResetExpiresAt: new Date(Date.now() - 1000) }
    });
    const expired = await app.inject({
      method: "POST",
      url: "/auth/password-reset/confirm",
      payload: { token: again, newPassword: "Too-Late-Passw0rd1" }
    });
    expect(expired.statusCode).toBe(400);
  });

  it("the reset token is never written to the audit log", async () => {
    await signup("audit@acme.test");
    const token: string = (await requestReset("audit@acme.test")).json().accounts[0].resetToken;
    const logs = JSON.stringify(await rawDb.auditLog.findMany());
    expect(logs).not.toContain(token);
  });

  it("rejects an expired/invalid reset token", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/auth/password-reset/confirm",
      payload: { token: "not-a-real-token", newPassword: "whatever-new-pass-123" }
    });
    expect(res.statusCode).toBe(400);
  });

  it("resetting the password revokes all existing sessions", async () => {
    const signed = await signup("sessionkill@acme.test");
    const { refreshToken } = signed.json();

    const token: string = (await requestReset("sessionkill@acme.test")).json().accounts[0].resetToken;
    await app.inject({
      method: "POST",
      url: "/auth/password-reset/confirm",
      payload: { token, newPassword: "Another-New-Passw0rd" }
    });

    const refreshAttempt = await app.inject({ method: "POST", url: "/auth/refresh", payload: { refreshToken } });
    expect(refreshAttempt.statusCode).toBe(401);
  });
});

describe("password reset when no token can be delivered (EMAIL_DELIVERY=none)", () => {
  // The path a real email provider would take: generic answer, no token in the
  // response, no difference between an existing and an unknown email.
  let quiet: FastifyInstance;
  beforeAll(async () => {
    quiet = await buildApp({ emailDelivery: "none" });
    await quiet.ready();
  });
  afterAll(async () => {
    await quiet.close();
  });

  it("answers identically for a known and an unknown email and never returns a token", async () => {
    await signup("known@acme.test");
    const known = await quiet.inject({ method: "POST", url: "/auth/password-reset/request", payload: { email: "known@acme.test" } });
    const unknown = await quiet.inject({ method: "POST", url: "/auth/password-reset/request", payload: { email: "unknown@acme.test" } });
    expect(known.statusCode).toBe(200);
    expect(unknown.statusCode).toBe(200);
    expect(known.json()).toEqual(unknown.json());
    expect(known.body).not.toMatch(/token|accounts/i);
  });
});

describe("GET /me (authenticate middleware)", () => {
  it("rejects with no token", async () => {
    const res = await app.inject({ method: "GET", url: "/me" });
    expect(res.statusCode).toBe(401);
  });

  it("returns the user for a valid access token", async () => {
    const signed = await signup("me@acme.test");
    const res = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${signed.json().accessToken}` }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().user.email).toBe("me@acme.test");
  });

  it("an admin access token is rejected on a tenant route", async () => {
    const { hashPassword } = await import("../../src/auth/password.js");
    await rawDb.platformAdmin.create({
      data: { email: "admin@deskly.test", passwordHash: await hashPassword("Admin-Pass-123456") }
    });
    const loginRes = await app.inject({
      method: "POST",
      url: "/admin/auth/login",
      payload: { email: "admin@deskly.test", password: "Admin-Pass-123456" }
    });
    const res = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${loginRes.json().accessToken}` }
    });
    expect(res.statusCode).toBe(401);
  });
});
