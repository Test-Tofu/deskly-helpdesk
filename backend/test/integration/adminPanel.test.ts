import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildTestApp, resetDatabase } from "./helpers.js";
import { rawDb } from "../../src/db.js";
import { hashPassword } from "../../src/auth/password.js";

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

async function createAdmin(email = "admin@deskly.test", password = "Admin-Pass-123456") {
  await rawDb.platformAdmin.create({ data: { email, passwordHash: await hashPassword(password) } });
  const res = await app.inject({ method: "POST", url: "/admin/auth/login", payload: { email, password } });
  return res.json().accessToken as string;
}

async function signup(email: string, orgName: string) {
  const res = await app.inject({
    method: "POST",
    url: "/auth/signup",
    payload: { organizationName: orgName, email, password: PASSWORD }
  });
  return res.json();
}

describe("platform admin login is separate from customer login (DoD #12)", () => {
  it("a tenant user's credentials do not work on the admin login route", async () => {
    await signup("owner@tenant.test", "Tenant Org");
    const res = await app.inject({
      method: "POST",
      url: "/admin/auth/login",
      payload: { email: "owner@tenant.test", password: PASSWORD }
    });
    expect(res.statusCode).toBe(401);
  });

  it("a platform admin's credentials do not work on the customer login route", async () => {
    await rawDb.platformAdmin.create({ data: { email: "admin@deskly.test", passwordHash: await hashPassword("Admin-Pass-123456") } });
    const res = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "admin@deskly.test", password: "Admin-Pass-123456" }
    });
    expect(res.statusCode).toBe(401);
  });

  it("admin routes reject a request with no token", async () => {
    const res = await app.inject({ method: "GET", url: "/admin/organizations" });
    expect(res.statusCode).toBe(401);
  });

  it("admin routes reject a tenant access token", async () => {
    const signed = await signup("owner@tenant2.test", "Tenant Org 2");
    const res = await app.inject({
      method: "GET",
      url: "/admin/organizations",
      headers: { authorization: `Bearer ${signed.accessToken}` }
    });
    expect(res.statusCode).toBe(401);
  });
});

describe("admin panel organization management (DoD #13-16, #18)", () => {
  it("lists every organization with plan, seats, usage and status", async () => {
    await signup("owner1@a.test", "Org One");
    await signup("owner2@b.test", "Org Two");
    const token = await createAdmin();

    const res = await app.inject({
      method: "GET",
      url: "/admin/organizations",
      headers: { authorization: `Bearer ${token}` }
    });
    expect(res.statusCode).toBe(200);
    const orgs = res.json().organizations;
    expect(orgs).toHaveLength(2);
    expect(orgs[0]).toHaveProperty("seatsUsed");
    expect(orgs[0]).toHaveProperty("aiDraftsUsedThisMonth");
    expect(orgs[0]).toHaveProperty("subscriptionStatus");
  });

  it("opens one organization and sees its users", async () => {
    const signed = await signup("owner3@c.test", "Org Three");
    const token = await createAdmin();

    const res = await app.inject({
      method: "GET",
      url: `/admin/organizations/${signed.organization.id}`,
      headers: { authorization: `Bearer ${token}` }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().organization.users).toHaveLength(1);
    expect(res.json().organization.users[0].email).toBe("owner3@c.test");
  });

  it("changes a plan's limits and the change takes effect", async () => {
    const signed = await signup("owner4@d.test", "Org Four");
    const token = await createAdmin();

    const patchRes = await app.inject({
      method: "PATCH",
      url: `/admin/organizations/${signed.organization.id}/limits`,
      headers: { authorization: `Bearer ${token}` },
      payload: { aiDraftLimit: 5000 }
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().organization.aiDraftLimit).toBe(5000);

    const refetch = await rawDb.organization.findUnique({ where: { id: signed.organization.id } });
    expect(refetch!.aiDraftLimit).toBe(5000);
  });

  it("suspends an organization, which then blocks its users from logging in", async () => {
    const signed = await signup("owner5@e.test", "Org Five");
    const token = await createAdmin();

    const suspendRes = await app.inject({
      method: "PATCH",
      url: `/admin/organizations/${signed.organization.id}/suspension`,
      headers: { authorization: `Bearer ${token}` },
      payload: { suspended: true }
    });
    expect(suspendRes.statusCode).toBe(200);
    expect(suspendRes.json().organization.suspended).toBe(true);

    const loginRes = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "owner5@e.test", password: PASSWORD }
    });
    expect(loginRes.statusCode).toBe(403);
  });

  it("suspending mid-session immediately blocks an already-issued access token, not just new logins", async () => {
    const signed = await signup("owner6@f.test", "Org Six");
    const token = await createAdmin();

    await app.inject({
      method: "PATCH",
      url: `/admin/organizations/${signed.organization.id}/suspension`,
      headers: { authorization: `Bearer ${token}` },
      payload: { suspended: true }
    });

    const res = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${signed.accessToken}` }
    });
    expect(res.statusCode).toBe(403);
  });

  it("re-enabling an organization restores access", async () => {
    const signed = await signup("owner7@g.test", "Org Seven");
    const token = await createAdmin();
    const orgId = signed.organization.id;

    await app.inject({
      method: "PATCH",
      url: `/admin/organizations/${orgId}/suspension`,
      headers: { authorization: `Bearer ${token}` },
      payload: { suspended: true }
    });
    await app.inject({
      method: "PATCH",
      url: `/admin/organizations/${orgId}/suspension`,
      headers: { authorization: `Bearer ${token}` },
      payload: { suspended: false }
    });

    const loginRes = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { email: "owner7@g.test", password: PASSWORD }
    });
    expect(loginRes.statusCode).toBe(200);
  });

  it("surfaces recorded server errors for the admin's error view", async () => {
    const token = await createAdmin();
    await rawDb.auditLog.create({ data: { level: "error", message: "Simulated downstream failure" } });

    const res = await app.inject({
      method: "GET",
      url: "/admin/errors",
      headers: { authorization: `Bearer ${token}` }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().errors.some((e: { message: string }) => e.message === "Simulated downstream failure")).toBe(true);
  });
});

describe("admin account lockout (feature 1 applies to admin too)", () => {
  it("locks the platform admin account after repeated failed logins", async () => {
    await rawDb.platformAdmin.create({ data: { email: "lockme@deskly.test", passwordHash: await hashPassword("Real-Pass-123456") } });

    for (let i = 0; i < 5; i++) {
      await app.inject({ method: "POST", url: "/admin/auth/login", payload: { email: "lockme@deskly.test", password: "wrong" } });
    }
    const res = await app.inject({
      method: "POST",
      url: "/admin/auth/login",
      payload: { email: "lockme@deskly.test", password: "Real-Pass-123456" }
    });
    expect(res.statusCode).toBe(429);
  });
});
