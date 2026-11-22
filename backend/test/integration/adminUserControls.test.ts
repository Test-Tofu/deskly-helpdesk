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

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

async function createAdmin() {
  await rawDb.platformAdmin.create({ data: { email: "admin@deskly.test", passwordHash: await hashPassword("Admin-Pass-123456") } });
  const res = await app.inject({ method: "POST", url: "/admin/auth/login", payload: { email: "admin@deskly.test", password: "Admin-Pass-123456" } });
  return res.json().accessToken as string;
}

async function signup(email: string, orgName: string) {
  const res = await app.inject({ method: "POST", url: "/auth/signup", payload: { organizationName: orgName, email, password: PASSWORD } });
  return res.json() as { accessToken: string; refreshToken: string; organization: { id: string }; user: { id: string } };
}

async function addUser(orgId: string, email: string, role: "OWNER" | "AGENT" = "AGENT") {
  return rawDb.user.create({ data: { organizationId: orgId, email, passwordHash: await hashPassword(PASSWORD), role } });
}

async function login(email: string) {
  const res = await app.inject({ method: "POST", url: "/auth/login", payload: { email, password: PASSWORD } });
  return { status: res.statusCode, body: res.json() as { accessToken: string; refreshToken: string; error?: string } };
}

const suspend = (adminToken: string, orgId: string, userId: string, suspended: boolean) =>
  app.inject({
    method: "PATCH",
    url: `/admin/organizations/${orgId}/users/${userId}/suspension`,
    headers: auth(adminToken),
    payload: { suspended }
  });

const deleteUser = (adminToken: string, orgId: string, userId: string) =>
  app.inject({ method: "DELETE", url: `/admin/organizations/${orgId}/users/${userId}`, headers: auth(adminToken) });

describe("PATCH /admin/organizations/:id/users/:userId/suspension", () => {
  it("a suspended user is refused immediately on an already-issued token, at login (after a correct password), and at refresh; resuming restores access", async () => {
    const org = await signup("owner@u1.test", "User Org 1");
    const agent = await addUser(org.organization.id, "agent@u1.test");
    const session = (await login("agent@u1.test")).body;
    const admin = await createAdmin();

    // Works before suspension.
    expect((await app.inject({ method: "GET", url: "/tickets", headers: auth(session.accessToken) })).statusCode).toBe(200);

    expect((await suspend(admin, org.organization.id, agent.id, true)).statusCode).toBe(200);

    const withOldToken = await app.inject({ method: "GET", url: "/tickets", headers: auth(session.accessToken) });
    expect(withOldToken.statusCode).toBe(403);
    expect(withOldToken.json().error).toBe("This account is suspended");

    const correct = await login("agent@u1.test");
    expect(correct.status).toBe(403);
    expect(correct.body.error).toBe("This account is suspended");

    const refresh = await app.inject({ method: "POST", url: "/auth/refresh", payload: { refreshToken: session.refreshToken } });
    expect(refresh.statusCode).toBe(401); // suspending also revoked the refresh token

    // The owner of the same organization is unaffected.
    expect((await login("owner@u1.test")).status).toBe(200);

    expect((await suspend(admin, org.organization.id, agent.id, false)).statusCode).toBe(200);
    expect((await login("agent@u1.test")).status).toBe(200);
  });

  it("a wrong password for a suspended user still says 'incorrect', never confirming the account exists", async () => {
    const org = await signup("owner@u2.test", "User Org 2");
    const agent = await addUser(org.organization.id, "agent@u2.test");
    const admin = await createAdmin();
    await suspend(admin, org.organization.id, agent.id, true);

    const res = await app.inject({ method: "POST", url: "/auth/login", payload: { email: "agent@u2.test", password: "wrong-password-123" } });
    expect(res.statusCode).toBe(401);
    expect(res.json().error).toBe("Incorrect email or password");
  });

  it("404 for a user of a different organization, 400 for a malformed id, 401 for a tenant token", async () => {
    const a = await signup("owner@u3a.test", "User Org 3A");
    const b = await signup("owner@u3b.test", "User Org 3B");
    const admin = await createAdmin();

    expect((await suspend(admin, a.organization.id, b.user.id, true)).statusCode).toBe(404);
    expect((await suspend(admin, a.organization.id, "not-a-uuid", true)).statusCode).toBe(400);
    const tenant = await app.inject({
      method: "PATCH",
      url: `/admin/organizations/${a.organization.id}/users/${a.user.id}/suspension`,
      headers: auth(a.accessToken),
      payload: { suspended: true }
    });
    expect(tenant.statusCode).toBe(401);
  });

  it("the admin users list and organization detail report each user's suspended flag", async () => {
    const org = await signup("owner@u4.test", "User Org 4");
    const agent = await addUser(org.organization.id, "agent@u4.test");
    const admin = await createAdmin();
    await suspend(admin, org.organization.id, agent.id, true);

    const list = await app.inject({ method: "GET", url: "/admin/users", headers: auth(admin) });
    const row = list.json().users.find((u: { email: string }) => u.email === "agent@u4.test");
    expect(row.suspended).toBe(true);

    const detail = await app.inject({ method: "GET", url: `/admin/organizations/${org.organization.id}`, headers: auth(admin) });
    const user = detail.json().organization.users.find((u: { email: string }) => u.email === "agent@u4.test");
    expect(user.suspended).toBe(true);
  });
});

describe("DELETE /admin/organizations/:id/users/:userId", () => {
  it("deletes the user: their token stops working at once, their seat is freed, and the tickets and comments they wrote stay", async () => {
    const org = await signup("owner@d1.test", "Delete Org 1");
    const agent = await addUser(org.organization.id, "agent@d1.test");
    const session = (await login("agent@d1.test")).body;
    const ticketRes = await app.inject({ method: "POST", url: "/tickets", headers: auth(session.accessToken), payload: { subject: "Written by the agent" } });
    const ticketId = ticketRes.json().ticket.id as string;
    await app.inject({ method: "POST", url: `/tickets/${ticketId}/comments`, headers: auth(session.accessToken), payload: { body: "agent comment" } });
    const admin = await createAdmin();

    const res = await deleteUser(admin, org.organization.id, agent.id);
    expect(res.statusCode).toBe(204);

    // Token dead immediately; login impossible.
    expect((await app.inject({ method: "GET", url: "/tickets", headers: auth(session.accessToken) })).statusCode).toBe(401);
    expect((await login("agent@d1.test")).status).toBe(401);
    expect(await rawDb.user.count({ where: { organizationId: org.organization.id } })).toBe(1);

    // History survives; the author is just gone.
    const detail = await app.inject({ method: "GET", url: `/tickets/${ticketId}`, headers: auth(org.accessToken) });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().ticket.subject).toBe("Written by the agent");
    expect(detail.json().ticket.createdBy).toBeNull();
    expect(detail.json().ticket.comments[0].body).toBe("agent comment");
    expect(detail.json().ticket.comments[0].author).toBeNull();
  });

  it("refuses to delete an organization's only owner (409), but allows it once another owner exists", async () => {
    const org = await signup("owner@d2.test", "Delete Org 2");
    const admin = await createAdmin();

    const blocked = await deleteUser(admin, org.organization.id, org.user.id);
    expect(blocked.statusCode).toBe(409);
    expect(await rawDb.user.count({ where: { organizationId: org.organization.id } })).toBe(1);

    await addUser(org.organization.id, "owner2@d2.test", "OWNER");
    expect((await deleteUser(admin, org.organization.id, org.user.id)).statusCode).toBe(204);
  });

  it("two concurrent deletes of the last two owners leave exactly one owner (race condition regression)", async () => {
    const org = await signup("owner@d3.test", "Delete Org 3");
    const second = await addUser(org.organization.id, "owner2@d3.test", "OWNER");
    const admin = await createAdmin();

    const results = await Promise.all([deleteUser(admin, org.organization.id, org.user.id), deleteUser(admin, org.organization.id, second.id)]);

    expect(results.map((r) => r.statusCode).sort()).toEqual([204, 409]);
    expect(await rawDb.user.count({ where: { organizationId: org.organization.id, role: "OWNER" } })).toBe(1);
  });

  it("404 for another organization's user and 400 for a malformed id; a tenant token is refused", async () => {
    const a = await signup("owner@d4a.test", "Delete Org 4A");
    const b = await signup("owner@d4b.test", "Delete Org 4B");
    const admin = await createAdmin();

    expect((await deleteUser(admin, a.organization.id, b.user.id)).statusCode).toBe(404);
    expect(await rawDb.user.count({ where: { id: b.user.id } })).toBe(1);
    expect((await deleteUser(admin, a.organization.id, "nope")).statusCode).toBe(400);
    const tenant = await app.inject({ method: "DELETE", url: `/admin/organizations/${a.organization.id}/users/${a.user.id}`, headers: auth(a.accessToken) });
    expect(tenant.statusCode).toBe(401);
  });
});

describe("DELETE /admin/organizations/:id/invites/:inviteId", () => {
  async function adminInvite(adminToken: string, orgId: string, email: string) {
    const res = await app.inject({ method: "POST", url: `/admin/organizations/${orgId}/invites`, headers: auth(adminToken), payload: { email, role: "AGENT" } });
    return { status: res.statusCode, body: res.json() };
  }

  it("cancels a pending invite: it leaves the list and its link can no longer be used", async () => {
    const org = await signup("owner@c1.test", "Cancel Org 1");
    const admin = await createAdmin();
    const created = await adminInvite(admin, org.organization.id, "pending@c1.test");
    expect(created.status).toBe(201);
    const token = new URL(created.body.devInviteLink).searchParams.get("token")!;

    const res = await app.inject({ method: "DELETE", url: `/admin/organizations/${org.organization.id}/invites/${created.body.invite.id}`, headers: auth(admin) });
    expect(res.statusCode).toBe(204);

    const list = await app.inject({ method: "GET", url: `/admin/organizations/${org.organization.id}/invites`, headers: auth(admin) });
    expect(list.json().invites).toHaveLength(0);
    const accept = await app.inject({ method: "POST", url: "/invites/accept", payload: { token, password: "Some-Password-9-Xx" } });
    expect(accept.statusCode).toBe(404);
  });

  it("404 for an invite that belongs to a different organization, or one already accepted", async () => {
    const a = await signup("owner@c2a.test", "Cancel Org 2A");
    const b = await signup("owner@c2b.test", "Cancel Org 2B");
    const admin = await createAdmin();
    const inviteOfB = await adminInvite(admin, b.organization.id, "x@c2b.test");

    const wrongOrg = await app.inject({ method: "DELETE", url: `/admin/organizations/${a.organization.id}/invites/${inviteOfB.body.invite.id}`, headers: auth(admin) });
    expect(wrongOrg.statusCode).toBe(404);

    const accepted = await rawDb.invite.update({ where: { id: inviteOfB.body.invite.id }, data: { acceptedAt: new Date() } });
    const alreadyAccepted = await app.inject({ method: "DELETE", url: `/admin/organizations/${b.organization.id}/invites/${accepted.id}`, headers: auth(admin) });
    expect(alreadyAccepted.statusCode).toBe(404);
  });

  it("a tenant token is refused", async () => {
    const org = await signup("owner@c3.test", "Cancel Org 3");
    const admin = await createAdmin();
    const created = await adminInvite(admin, org.organization.id, "p@c3.test");
    const res = await app.inject({ method: "DELETE", url: `/admin/organizations/${org.organization.id}/invites/${created.body.invite.id}`, headers: auth(org.accessToken) });
    expect(res.statusCode).toBe(401);
  });
});

describe("admin creating a user when the org has pending invites (seat regression)", () => {
  it("2 users + 1 pending invite on a 3-seat plan: the admin can still create another user", async () => {
    const org = await signup("owner@s1.test", "Seat Org 1");
    await addUser(org.organization.id, "agent@s1.test");
    const admin = await createAdmin();
    const first = await app.inject({ method: "POST", url: `/admin/organizations/${org.organization.id}/invites`, headers: auth(admin), payload: { email: "pending@s1.test", role: "AGENT" } });
    expect(first.statusCode).toBe(201);

    const second = await app.inject({ method: "POST", url: `/admin/organizations/${org.organization.id}/invites`, headers: auth(admin), payload: { email: "another@s1.test", role: "AGENT" } });
    expect(second.statusCode).toBe(201);
  });
});

describe("least privilege: the role comes from the database, not the token", () => {
  it("an owner demoted by the platform admin loses owner actions immediately, even with a token that still says OWNER", async () => {
    const org = await signup("owner@r1.test", "Role Org 1");
    const second = await addUser(org.organization.id, "owner2@r1.test", "OWNER");
    const session = (await login("owner2@r1.test")).body;
    const admin = await createAdmin();

    const before = await app.inject({ method: "POST", url: "/invites", headers: auth(session.accessToken), payload: { email: "new1@r1.test" } });
    expect(before.statusCode).toBe(201);

    const demote = await app.inject({
      method: "PATCH",
      url: `/admin/organizations/${org.organization.id}/users/${second.id}/role`,
      headers: auth(admin),
      payload: { role: "AGENT" }
    });
    expect(demote.statusCode).toBe(200);

    const after = await app.inject({ method: "POST", url: "/invites", headers: auth(session.accessToken), payload: { email: "new2@r1.test" } });
    expect(after.statusCode).toBe(403);
  });
});

describe("admin query validation", () => {
  it("rejects malformed query parameters with 400 instead of silently coercing them", async () => {
    const admin = await createAdmin();
    expect((await app.inject({ method: "GET", url: "/admin/users?limit=abc", headers: auth(admin) })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/admin/users?limit=9999", headers: auth(admin) })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/admin/errors?level=bogus", headers: auth(admin) })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/admin/errors?level=warn&limit=5", headers: auth(admin) })).statusCode).toBe(200);
  });
});
