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

describe("platform admin manages organization membership (admin as the platform's highest authority)", () => {
  async function addAgent(orgId: string, email: string) {
    return rawDb.user.create({ data: { organizationId: orgId, email, passwordHash: await hashPassword(PASSWORD), role: "AGENT" } });
  }

  it("promotes an existing user to OWNER and can later demote the original owner (as long as someone else is still OWNER)", async () => {
    const signed = await signup("owner1h@h.test", "Org H1");
    const agent = await addAgent(signed.organization.id, "agent1h@h.test");
    const token = await createAdmin();

    const promote = await app.inject({
      method: "PATCH",
      url: `/admin/organizations/${signed.organization.id}/users/${agent.id}/role`,
      headers: { authorization: `Bearer ${token}` },
      payload: { role: "OWNER" }
    });
    expect(promote.statusCode).toBe(200);
    expect(promote.json().user.role).toBe("OWNER");

    const demote = await app.inject({
      method: "PATCH",
      url: `/admin/organizations/${signed.organization.id}/users/${signed.user.id}/role`,
      headers: { authorization: `Bearer ${token}` },
      payload: { role: "AGENT" }
    });
    expect(demote.statusCode).toBe(200);
    expect(demote.json().user.role).toBe("AGENT");
  });

  it("refuses to demote the sole owner, leaving the organization with none", async () => {
    const signed = await signup("owner2h@h.test", "Org H2");
    const token = await createAdmin();

    const res = await app.inject({
      method: "PATCH",
      url: `/admin/organizations/${signed.organization.id}/users/${signed.user.id}/role`,
      headers: { authorization: `Bearer ${token}` },
      payload: { role: "AGENT" }
    });
    expect(res.statusCode).toBe(409);

    const user = await rawDb.user.findUniqueOrThrow({ where: { id: signed.user.id } });
    expect(user.role).toBe("OWNER");
  });

  it("never leaves an org with zero owners under concurrent demotions (race condition regression)", async () => {
    // Two owners, A and B. Demoting A alone is fine (B remains), and
    // demoting B alone is fine (A remains) — but firing both at once is
    // exactly the TOCTOU race a naive read-count-then-write misses: each
    // request independently counts "the other owner" as still OWNER and
    // both can pass before either commits. Exactly one must win.
    const signed = await signup("owner8h@h.test", "Org H8");
    const ownerB = await addAgent(signed.organization.id, "ownerB8h@h.test");
    await rawDb.user.update({ where: { id: ownerB.id }, data: { role: "OWNER" } });
    const token = await createAdmin();

    const [resA, resB] = await Promise.all([
      app.inject({
        method: "PATCH",
        url: `/admin/organizations/${signed.organization.id}/users/${signed.user.id}/role`,
        headers: { authorization: `Bearer ${token}` },
        payload: { role: "AGENT" }
      }),
      app.inject({
        method: "PATCH",
        url: `/admin/organizations/${signed.organization.id}/users/${ownerB.id}/role`,
        headers: { authorization: `Bearer ${token}` },
        payload: { role: "AGENT" }
      })
    ]);

    const statuses = [resA.statusCode, resB.statusCode].sort();
    expect(statuses).toEqual([200, 409]);

    const remainingOwners = await rawDb.user.count({ where: { organizationId: signed.organization.id, role: "OWNER" } });
    expect(remainingOwners).toBe(1);
  });

  it("returns 404 for a user that doesn't belong to the given organization", async () => {
    const signedA = await signup("ownerA3h@h.test", "Org H3A");
    const signedB = await signup("ownerB3h@h.test", "Org H3B");
    const token = await createAdmin();

    const res = await app.inject({
      method: "PATCH",
      url: `/admin/organizations/${signedA.organization.id}/users/${signedB.user.id}/role`,
      headers: { authorization: `Bearer ${token}` },
      payload: { role: "AGENT" }
    });
    expect(res.statusCode).toBe(404);
  });

  it("creates a user directly inside any organization (admin can grant OWNER, unlike a tenant owner who can only invite agents)", async () => {
    const signed = await signup("owner4h@h.test", "Org H4");
    const token = await createAdmin();

    const res = await app.inject({
      method: "POST",
      url: `/admin/organizations/${signed.organization.id}/invites`,
      headers: { authorization: `Bearer ${token}` },
      payload: { email: "newowner4h@h.test", role: "OWNER" }
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().invite.role).toBe("OWNER");
    expect(typeof res.json().devInviteLink).toBe("string");

    const list = await app.inject({
      method: "GET",
      url: `/admin/organizations/${signed.organization.id}/invites`,
      headers: { authorization: `Bearer ${token}` }
    });
    expect(list.json().invites).toHaveLength(1);
    expect(list.json().invites[0].email).toBe("newowner4h@h.test");
  });

  it("still enforces the organization's seat limit for an admin-created invite", async () => {
    const signed = await signup("owner5h@h.test", "Org H5");
    await rawDb.organization.update({ where: { id: signed.organization.id }, data: { seatLimit: 1 } }); // owner alone already fills it
    const token = await createAdmin();

    const res = await app.inject({
      method: "POST",
      url: `/admin/organizations/${signed.organization.id}/invites`,
      headers: { authorization: `Bearer ${token}` },
      payload: { email: "toomany5h@h.test", role: "AGENT" }
    });
    expect(res.statusCode).toBe(403);
  });

  it("an admin-created invite accepts through the exact same flow as a tenant-sent one", async () => {
    const signed = await signup("owner6h@h.test", "Org H6");
    const token = await createAdmin();

    const create = await app.inject({
      method: "POST",
      url: `/admin/organizations/${signed.organization.id}/invites`,
      headers: { authorization: `Bearer ${token}` },
      payload: { email: "viaadmin6h@h.test", role: "AGENT" }
    });
    const inviteToken = new URL(create.json().devInviteLink).searchParams.get("token")!;

    const accept = await app.inject({
      method: "POST",
      url: "/invites/accept",
      payload: { token: inviteToken, password: "A-Perfectly-Fine-Password-9" }
    });
    expect(accept.statusCode).toBe(201);
    expect(accept.json().user.email).toBe("viaadmin6h@h.test");
    expect(accept.json().organization.id).toBe(signed.organization.id);
  });

  it("role-change and admin-invite routes reject a tenant access token (same separation as every other admin route)", async () => {
    const signed = await signup("owner7h@h.test", "Org H7");
    const roleRes = await app.inject({
      method: "PATCH",
      url: `/admin/organizations/${signed.organization.id}/users/${signed.user.id}/role`,
      headers: { authorization: `Bearer ${signed.accessToken}` },
      payload: { role: "AGENT" }
    });
    expect(roleRes.statusCode).toBe(401);

    const inviteRes = await app.inject({
      method: "POST",
      url: `/admin/organizations/${signed.organization.id}/invites`,
      headers: { authorization: `Bearer ${signed.accessToken}` },
      payload: { email: "x@h.test", role: "AGENT" }
    });
    expect(inviteRes.statusCode).toBe(401);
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
