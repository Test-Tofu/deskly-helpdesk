import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../../src/app.js";
import { authenticate } from "../../src/middleware/authenticate.js";
import { resetDatabase } from "./helpers.js";
import { rawDb } from "../../src/db.js";
import { hashPassword } from "../../src/auth/password.js";

// Only the outbound call is replaced; the real handler wiring runs.
const mocks = vi.hoisted(() => ({ captureServerError: vi.fn() }));
vi.mock("../../src/lib/sentry.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/lib/sentry.js")>();
  return { ...actual, captureServerError: (...args: unknown[]) => mocks.captureServerError(...args) };
});

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp();
  // Routes that fail on purpose, registered before the app is ready. They sit on
  // the root instance, so they hit the same central error handler as real routes.
  app.get("/test-boom", async () => {
    throw new Error("boom: secret-detail Bearer abc.def.ghi");
  });
  app.get("/test-boom-auth", { preHandler: authenticate }, async () => {
    throw new Error("boom in an authenticated route");
  });
  app.get("/test-client-error", async () => {
    const err = new Error("that is not allowed") as Error & { statusCode: number };
    err.statusCode = 403;
    throw err;
  });
  await app.ready();
});
beforeEach(async () => {
  await resetDatabase();
  mocks.captureServerError.mockReset();
});
afterAll(async () => {
  await app.close();
  await rawDb.$disconnect();
});

describe("server errors reach the alerting channel exactly once, without leaking", () => {
  it("a 500 returns a generic body, is reported once with route pattern and method, and is stored in the audit log", async () => {
    const res = await app.inject({ method: "GET", url: "/test-boom" });

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: "Something went wrong. Please try again." });
    expect(res.body).not.toContain("secret-detail");

    expect(mocks.captureServerError).toHaveBeenCalledTimes(1);
    const [error, ctx] = mocks.captureServerError.mock.calls[0] as [Error, { method: string; route: string }];
    expect(error.message).toContain("boom");
    expect(ctx).toMatchObject({ method: "GET", route: "/test-boom" });

    const log = await rawDb.auditLog.findFirst({ where: { level: "error" } });
    expect(log).not.toBeNull();
    // The audit log row (what the admin Errors page shows) has the secret scrubbed from the message.
    expect(JSON.stringify(log)).not.toContain("abc.def.ghi");
  });

  it("includes who it happened to (organization and user ids, never email) when the caller was signed in", async () => {
    const signup = await app.inject({
      method: "POST",
      url: "/auth/signup",
      payload: { organizationName: "Alert Org", email: "owner@alert.test", password: "Correct-Horse-Battery-9" }
    });
    const { accessToken, organization, user } = signup.json();

    const res = await app.inject({ method: "GET", url: "/test-boom-auth", headers: { authorization: `Bearer ${accessToken}` } });

    expect(res.statusCode).toBe(500);
    const [, ctx] = mocks.captureServerError.mock.calls[0] as [Error, Record<string, unknown>];
    expect(ctx).toMatchObject({ organizationId: organization.id, userId: user.id, actor: "tenant" });
    expect(JSON.stringify(ctx)).not.toContain("owner@alert.test");
  });

  it("a client error (4xx) is NOT reported: only the server's own failures page anyone", async () => {
    const res = await app.inject({ method: "GET", url: "/test-client-error" });
    expect(res.statusCode).toBe(403);
    expect(mocks.captureServerError).not.toHaveBeenCalled();

    const notFound = await app.inject({ method: "GET", url: "/no/such/route" });
    expect(notFound.statusCode).toBe(404);
    expect(mocks.captureServerError).not.toHaveBeenCalled();
  });

  it("ordinary validation failures do not alert either", async () => {
    await app.inject({ method: "POST", url: "/auth/login", payload: { email: "nope" } });
    await app.inject({ method: "POST", url: "/auth/login", headers: { "content-type": "application/json" }, payload: "{not json" });
    expect(mocks.captureServerError).not.toHaveBeenCalled();
  });
});

describe("POST /admin/diagnostics/sentry-test", () => {
  async function adminToken() {
    await rawDb.platformAdmin.create({ data: { email: "admin@alert.test", passwordHash: await hashPassword("Admin-Pass-123456") } });
    const res = await app.inject({ method: "POST", url: "/admin/auth/login", payload: { email: "admin@alert.test", password: "Admin-Pass-123456" } });
    return res.json().accessToken as string;
  }

  it("with no SENTRY_DSN configured, says so (enabled: false) instead of pretending to send", async () => {
    const token = await adminToken();
    const res = await app.inject({ method: "POST", url: "/admin/diagnostics/sentry-test", headers: { authorization: `Bearer ${token}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ enabled: false });
  });

  it("is admin-only: no token and a tenant token are both refused", async () => {
    expect((await app.inject({ method: "POST", url: "/admin/diagnostics/sentry-test" })).statusCode).toBe(401);

    const signup = await app.inject({
      method: "POST",
      url: "/auth/signup",
      payload: { organizationName: "Tenant Org", email: "owner@tenant.test", password: "Correct-Horse-Battery-9" }
    });
    const res = await app.inject({
      method: "POST",
      url: "/admin/diagnostics/sentry-test",
      headers: { authorization: `Bearer ${signup.json().accessToken}` }
    });
    expect(res.statusCode).toBe(401);
  });

  it("the test is recorded in the audit log", async () => {
    const token = await adminToken();
    await app.inject({ method: "POST", url: "/admin/diagnostics/sentry-test", headers: { authorization: `Bearer ${token}` } });
    expect(await rawDb.auditLog.count({ where: { message: "Platform admin sent a Sentry test alert" } })).toBe(1);
  });
});
