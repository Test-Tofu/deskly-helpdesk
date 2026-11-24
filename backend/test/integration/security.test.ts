import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildTestApp, resetDatabase } from "./helpers.js";
import { buildApp } from "../../src/app.js";
import { rawDb } from "../../src/db.js";
import { hashPassword } from "../../src/auth/password.js";

// Feature 7 ("Security"), as repeatable checks rather than claims:
// input validation, safe errors, headers, CORS, least privilege.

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

const PASSWORD = "Correct-Horse-Battery-9";
const ALLOWED_ORIGIN = "http://localhost:5173"; // CORS_ORIGIN in test/integration/setupEnv.ts

const auth = (token: string) => ({ authorization: `Bearer ${token}` });

async function signup(email: string, orgName: string) {
  const res = await app.inject({ method: "POST", url: "/auth/signup", payload: { organizationName: orgName, email, password: PASSWORD } });
  return res.json() as { accessToken: string; refreshToken: string; organization: { id: string }; user: { id: string } };
}

async function addAgent(orgId: string, email: string) {
  await rawDb.user.create({ data: { organizationId: orgId, email, passwordHash: await hashPassword(PASSWORD), role: "AGENT" } });
  const res = await app.inject({ method: "POST", url: "/auth/login", payload: { email, password: PASSWORD } });
  return res.json() as { accessToken: string };
}

async function adminToken() {
  await rawDb.platformAdmin.create({ data: { email: "admin@deskly.test", passwordHash: await hashPassword("Admin-Pass-123456") } });
  const res = await app.inject({ method: "POST", url: "/admin/auth/login", payload: { email: "admin@deskly.test", password: "Admin-Pass-123456" } });
  return res.json().accessToken as string;
}

describe("security headers", () => {
  it("sets helmet's headers and a deny-everything CSP, and does not advertise the framework", async () => {
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.headers["x-frame-options"]).toBeDefined();
    expect(res.headers["strict-transport-security"]).toBeDefined();
    expect(res.headers["cross-origin-resource-policy"]).toBe("same-site");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});

describe("CORS", () => {
  it("allows the configured frontend origin on a preflight, with the methods the API uses", async () => {
    const res = await app.inject({
      method: "OPTIONS",
      url: "/tickets",
      headers: { origin: ALLOWED_ORIGIN, "access-control-request-method": "POST", "access-control-request-headers": "authorization,content-type" }
    });
    expect(res.statusCode).toBeLessThan(300);
    expect(res.headers["access-control-allow-origin"]).toBe(ALLOWED_ORIGIN);
    expect(res.headers["access-control-allow-methods"]).toContain("PATCH");
  });

  it("does not allow any other origin: no Access-Control-Allow-Origin is sent, so the browser blocks the response", async () => {
    for (const origin of ["https://evil.example", "http://localhost:5174", "null"]) {
      const res = await app.inject({ method: "GET", url: "/health", headers: { origin } });
      expect(res.headers["access-control-allow-origin"], `origin ${origin}`).toBeUndefined();

      const preflight = await app.inject({
        method: "OPTIONS",
        url: "/tickets",
        headers: { origin, "access-control-request-method": "GET" }
      });
      expect(preflight.headers["access-control-allow-origin"], `preflight ${origin}`).toBeUndefined();
    }
  });
});

describe("input validation", () => {
  it("rejects a non-uuid id in the URL with 404 and never reaches the database", async () => {
    const s = await signup("owner@sec1.test", "Sec Org 1");
    for (const bad of ["not-a-uuid", "1", "' OR 1=1 --", "../../etc/passwd"]) {
      const res = await app.inject({ method: "GET", url: `/tickets/${encodeURIComponent(bad)}`, headers: auth(s.accessToken) });
      expect(res.statusCode, bad).toBe(404);
    }
    const patch = await app.inject({ method: "PATCH", url: "/tickets/nope", headers: auth(s.accessToken), payload: { status: "OPEN" } });
    expect(patch.statusCode).toBe(404);
  });

  it("rejects malformed and oversized bodies with 400, not a crash", async () => {
    const s = await signup("owner@sec2.test", "Sec Org 2");
    const cases: [string, unknown][] = [
      ["/tickets", { subject: "" }],
      ["/tickets", { subject: "x".repeat(10_000) }],
      ["/tickets", { subject: "ok", priority: "SUPER" }],
      ["/tickets", { subject: 123 }],
      ["/invites", { email: "not-an-email" }]
    ];
    for (const [url, payload] of cases) {
      const res = await app.inject({ method: "POST", url, headers: auth(s.accessToken), payload: payload as object });
      expect(res.statusCode, JSON.stringify(payload).slice(0, 40)).toBe(400);
    }
  });

  it("login validates its whole body, including organizationSlug, and survives a missing or non-object body", async () => {
    for (const payload of [{ email: "a@a.test", password: "x", organizationSlug: 42 }, { email: "a@a.test" }, { password: "x" }, {}]) {
      const res = await app.inject({ method: "POST", url: "/auth/login", payload });
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
    }
    const noBody = await app.inject({ method: "POST", url: "/auth/login" });
    expect(noBody.statusCode).toBeLessThan(500);
  });

  it("rejects weak signup passwords and bad emails", async () => {
    const weak = await app.inject({ method: "POST", url: "/auth/signup", payload: { organizationName: "X Org", email: "a@a.test", password: "short" } });
    expect(weak.statusCode).toBe(400);
    const badEmail = await app.inject({ method: "POST", url: "/auth/signup", payload: { organizationName: "X Org", email: "nope", password: PASSWORD } });
    expect(badEmail.statusCode).toBe(400);
  });

  it("a mass-assignment attempt cannot set fields the schema does not allow (organizationId, role, createdByUserId)", async () => {
    const a = await signup("owner@sec3a.test", "Sec Org 3A");
    const b = await signup("owner@sec3b.test", "Sec Org 3B");
    const res = await app.inject({
      method: "POST",
      url: "/tickets",
      headers: auth(a.accessToken),
      payload: { subject: "mine", organizationId: b.organization.id, createdByUserId: b.user.id, status: "CLOSED" }
    });
    expect(res.statusCode).toBe(201);
    const stored = await rawDb.ticket.findUniqueOrThrow({ where: { id: res.json().ticket.id } });
    expect(stored.organizationId).toBe(a.organization.id);
    expect(stored.createdByUserId).toBe(a.user.id);
    expect(stored.status).toBe("OPEN");
  });
});

describe("safe error messages", () => {
  it("malformed JSON yields a short 400 with no stack, path or library detail", async () => {
    const res = await app.inject({ method: "POST", url: "/auth/login", headers: { "content-type": "application/json" }, payload: "{not json" });
    expect(res.statusCode).toBe(400);
    const text = res.body;
    expect(text).not.toMatch(/at .*\.(ts|js):\d+/);
    expect(text).not.toMatch(/node_modules|prisma|fastify/i);
  });

  it("an unknown route is a plain JSON 404", async () => {
    const res = await app.inject({ method: "GET", url: "/definitely/not/a/route" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: "Not found" });
  });

  it("login says the same thing for an unknown email and a wrong password", async () => {
    await signup("owner@sec4.test", "Sec Org 4");
    const unknown = await app.inject({ method: "POST", url: "/auth/login", payload: { email: "nobody@sec4.test", password: "Whatever-123456" } });
    const wrong = await app.inject({ method: "POST", url: "/auth/login", payload: { email: "owner@sec4.test", password: "Whatever-123456" } });
    expect(unknown.statusCode).toBe(401);
    expect(wrong.statusCode).toBe(401);
    expect(unknown.json()).toEqual(wrong.json());
  });

  // Account enumeration through password reset. In demo mode (EMAIL_DELIVERY=
  // console, no email provider) the endpoint deliberately says whether an email
  // has an account and returns the token (docs/decisions.md #23), so this
  // property is asserted for the mode a real email provider would use.
  it("with no demo shortcut (EMAIL_DELIVERY=none), password reset answers identically for an existing and a missing email", async () => {
    await signup("owner@sec5.test", "Sec Org 5");
    const quiet = await buildApp({ emailDelivery: "none" });
    await quiet.ready();
    try {
      const real = await quiet.inject({ method: "POST", url: "/auth/password-reset/request", payload: { email: "owner@sec5.test" } });
      const missing = await quiet.inject({ method: "POST", url: "/auth/password-reset/request", payload: { email: "ghost@sec5.test" } });
      expect(real.statusCode).toBe(missing.statusCode);
      expect(real.body).toBe(missing.body);
    } finally {
      await quiet.close();
    }
  });
});

describe("secrets stay out of stored data and responses", () => {
  it("passwords, refresh tokens and reset tokens are stored hashed, never raw", async () => {
    const s = await signup("owner@sec6.test", "Sec Org 6");
    const user = await rawDb.user.findUniqueOrThrow({ where: { id: s.user.id } });
    expect(user.passwordHash).toMatch(/^\$argon2/);
    expect(user.passwordHash).not.toContain(PASSWORD);

    const tokens = await rawDb.refreshToken.findMany({ where: { userId: s.user.id } });
    for (const t of tokens) expect(t.tokenHash).not.toBe(s.refreshToken);

    const reset = await app.inject({ method: "POST", url: "/auth/password-reset/request", payload: { email: "owner@sec6.test" } });
    const rawToken: string = reset.json().accounts[0].resetToken;
    const after = await rawDb.user.findUniqueOrThrow({ where: { id: s.user.id } });
    expect(after.passwordResetTokenHash).not.toBe(rawToken);
    expect(after.passwordResetTokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("no API response ever includes a password hash", async () => {
    const s = await signup("owner@sec7.test", "Sec Org 7");
    const admin = await adminToken();
    const bodies = [
      (await app.inject({ method: "GET", url: "/me", headers: auth(s.accessToken) })).body,
      (await app.inject({ method: "GET", url: "/tickets/assignable-users", headers: auth(s.accessToken) })).body,
      (await app.inject({ method: "GET", url: "/admin/users", headers: auth(admin) })).body,
      (await app.inject({ method: "GET", url: `/admin/organizations/${s.organization.id}`, headers: auth(admin) })).body
    ];
    for (const body of bodies) {
      expect(body).not.toMatch(/passwordHash|argon2|tokenHash/);
    }
  });

  it("the audit log (what the admin panel reads) never stores a raw secret", async () => {
    const s = await signup("owner@sec8.test", "Sec Org 8");
    await app.inject({ method: "POST", url: "/auth/change-password", headers: auth(s.accessToken), payload: { currentPassword: "wrong-password-123", newPassword: "A-Brand-New-Password-9" } });
    await app.inject({ method: "POST", url: "/auth/password-reset/request", payload: { email: "owner@sec8.test" } });
    const logs = JSON.stringify(await rawDb.auditLog.findMany());
    expect(logs).not.toContain(PASSWORD);
    expect(logs).not.toContain("A-Brand-New-Password-9");
    expect(logs).not.toContain(s.accessToken);
    expect(logs).not.toContain(s.refreshToken);
  });
});

describe("least privilege", () => {
  it("an agent is refused every owner-only action", async () => {
    const owner = await signup("owner@sec9.test", "Sec Org 9");
    const agent = await addAgent(owner.organization.id, "agent@sec9.test");
    const attempts = [
      app.inject({ method: "POST", url: "/invites", headers: auth(agent.accessToken), payload: { email: "x@sec9.test" } }),
      app.inject({ method: "GET", url: "/invites", headers: auth(agent.accessToken) }),
      app.inject({ method: "POST", url: "/billing/checkout-session", headers: auth(agent.accessToken) }),
      app.inject({ method: "POST", url: "/billing/downgrade", headers: auth(agent.accessToken) })
    ];
    for (const res of await Promise.all(attempts)) expect(res.statusCode).toBe(403);
  });

  it("the two auth systems do not cross: a tenant token cannot reach /admin, an admin token cannot reach tenant routes", async () => {
    const s = await signup("owner@sec10.test", "Sec Org 10");
    const admin = await adminToken();

    for (const url of ["/admin/organizations", "/admin/users", "/admin/errors", "/admin/settings/ai", "/admin/support-messages"]) {
      expect((await app.inject({ method: "GET", url, headers: auth(s.accessToken) })).statusCode, url).toBe(401);
    }
    for (const url of ["/tickets", "/me", "/invites", "/billing/plan", "/support/messages"]) {
      expect((await app.inject({ method: "GET", url, headers: auth(admin) })).statusCode, url).toBe(401);
    }
  });

  it("every tenant and admin route refuses a request with no token", async () => {
    const tenantRoutes = ["/tickets", "/me", "/invites", "/billing/plan", "/support/messages"];
    const adminRoutes = ["/admin/organizations", "/admin/users", "/admin/errors", "/admin/settings/ai", "/admin/support-messages"];
    for (const url of [...tenantRoutes, ...adminRoutes]) {
      expect((await app.inject({ method: "GET", url })).statusCode, url).toBe(401);
    }
  });

  it("an organization can never read or change another's data by id (the multitenancy guarantee)", async () => {
    const a = await signup("owner@sec11a.test", "Sec Org 11A");
    const b = await signup("owner@sec11b.test", "Sec Org 11B");
    const created = await app.inject({ method: "POST", url: "/tickets", headers: auth(a.accessToken), payload: { subject: "A's private ticket" } });
    const ticketId = created.json().ticket.id as string;

    expect((await app.inject({ method: "GET", url: `/tickets/${ticketId}`, headers: auth(b.accessToken) })).statusCode).toBe(404);
    expect((await app.inject({ method: "PATCH", url: `/tickets/${ticketId}`, headers: auth(b.accessToken), payload: { status: "CLOSED" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/tickets/${ticketId}/comments`, headers: auth(b.accessToken), payload: { body: "hi" } })).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: `/tickets/${ticketId}/draft`, headers: auth(b.accessToken) })).statusCode).toBe(404);
    const list = await app.inject({ method: "GET", url: "/tickets", headers: auth(b.accessToken) });
    expect(list.json().total).toBe(0);
  });
});
