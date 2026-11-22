import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildTestApp, resetDatabase } from "./helpers.js";
import { rawDb } from "../../src/db.js";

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

async function signupAndLogin(email: string, orgName: string) {
  const res = await app.inject({
    method: "POST",
    url: "/auth/signup",
    payload: { organizationName: orgName, email, password: PASSWORD }
  });
  return res.json() as {
    accessToken: string;
    organization: { id: string; name: string; slug: string };
    user: { id: string; email: string; role: string };
  };
}

async function addAgent(orgId: string, email: string) {
  const { hashPassword } = await import("../../src/auth/password.js");
  return rawDb.user.create({
    data: { organizationId: orgId, email, passwordHash: await hashPassword(PASSWORD), role: "AGENT" }
  });
}

async function loginAs(email: string) {
  const res = await app.inject({ method: "POST", url: "/auth/login", payload: { email, password: PASSWORD } });
  return res.json() as { accessToken: string };
}

function authHeader(token: string) {
  return { authorization: `Bearer ${token}` };
}

// A tenant owner's invite body is just { email }: the role is always AGENT
// (docs/decisions.md #11). Only the platform admin can grant OWNER.
async function sendInvite(token: string, email: string, extraBody: Record<string, unknown> = {}) {
  return app.inject({ method: "POST", url: "/invites", headers: authHeader(token), payload: { email, ...extraBody } });
}

describe("POST /invites", () => {
  it("an OWNER can invite a new teammate and gets back a dev invite link", async () => {
    const owner = await signupAndLogin("owner@a.test", "Org A");
    const res = await sendInvite(owner.accessToken, "newhire@a.test");
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.invite.email).toBe("newhire@a.test");
    expect(body.invite.role).toBe("AGENT");
    expect(typeof body.devInviteLink).toBe("string");
    expect(body.devInviteLink).toContain("/accept-invite?token=");
  });

  it("an AGENT is refused (definition-of-done #11: owner-only actions refused for an agent)", async () => {
    const owner = await signupAndLogin("owner3@a.test", "Org A3");
    const agent = await addAgent(owner.organization.id, "agent3@a.test");
    const login = await loginAs(agent.email);

    const res = await sendInvite(login.accessToken, "newhire3@a.test");
    expect(res.statusCode).toBe(403);
  });

  it("an owner cannot mint another OWNER: a role in the body is ignored and the invite is an AGENT (privilege escalation guard)", async () => {
    const owner = await signupAndLogin("owner4@a.test", "Org A4");
    const res = await sendInvite(owner.accessToken, "wannabe4@a.test", { role: "OWNER" });
    expect(res.statusCode).toBe(201);
    expect(res.json().invite.role).toBe("AGENT");

    const stored = await rawDb.invite.findFirst({ where: { email: "wannabe4@a.test" } });
    expect(stored?.role).toBe("AGENT");
  });

  // A seat is an ACTIVE USER. A pending invite is not a person using the
  // product and must not hold one (an org with 2 users and 1 pending invite
  // used to look full at 3 seats and blocked the admin from adding a user).
  it("pending invites do not count as seats: 2 users + 1 pending invite can still invite (regression)", async () => {
    const owner = await signupAndLogin("owner6@a.test", "Org A6");
    await addAgent(owner.organization.id, "agent6@a.test"); // 2 active users, default limit 3
    const first = await sendInvite(owner.accessToken, "one6@a.test");
    expect(first.statusCode).toBe(201);

    const second = await sendInvite(owner.accessToken, "two6@a.test"); // 2 users + 1 pending: NOT full
    expect(second.statusCode).toBe(201);
  });

  it("is refused once ACTIVE users fill the seat limit (nobody could join)", async () => {
    const owner = await signupAndLogin("owner6b@a.test", "Org A6b");
    await addAgent(owner.organization.id, "a1@a.test");
    await addAgent(owner.organization.id, "a2@a.test"); // 3 users = the default limit

    const res = await sendInvite(owner.accessToken, "toomany6b@a.test");
    expect(res.statusCode).toBe(403);
    expect(res.json().error).toMatch(/seat limit/i);
  });

  it("raising seatLimit frees up room for another invite", async () => {
    const owner = await signupAndLogin("owner7@a.test", "Org A7");
    await addAgent(owner.organization.id, "a1-7@a.test");
    await addAgent(owner.organization.id, "a2-7@a.test");
    expect((await sendInvite(owner.accessToken, "blocked7@a.test")).statusCode).toBe(403);
    await rawDb.organization.update({ where: { id: owner.organization.id }, data: { seatLimit: 10 } });

    const res = await sendInvite(owner.accessToken, "three7@a.test");
    expect(res.statusCode).toBe(201);
  });

  it("never oversells seats when several pending invites are accepted at once (race condition regression)", async () => {
    // Pending invites hold no seat, so the cap is enforced at ACCEPT time,
    // under the per-organization lock. Four invitees race for ONE open seat.
    const owner = await signupAndLogin("owner18@a.test", "Org A18");
    await rawDb.organization.update({ where: { id: owner.organization.id }, data: { seatLimit: 10 } });
    const tokens: string[] = [];
    for (let i = 0; i < 4; i++) {
      const res = await sendInvite(owner.accessToken, `race18-${i}@a.test`);
      expect(res.statusCode).toBe(201);
      tokens.push(new URL(res.json().devInviteLink).searchParams.get("token")!);
    }
    await rawDb.organization.update({ where: { id: owner.organization.id }, data: { seatLimit: 2 } }); // owner + exactly one open seat

    const results = await Promise.all(
      tokens.map((token, i) =>
        app.inject({ method: "POST", url: "/invites/accept", payload: { token, password: `Race-Password-${i}-Xx9` } })
      )
    );

    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 403)).toHaveLength(3);
    expect(await rawDb.user.count({ where: { organizationId: owner.organization.id } })).toBe(2);
  });

  it("never creates two pending invites for the same email under concurrent requests (race condition regression)", async () => {
    const owner = await signupAndLogin("owner19@a.test", "Org A19");
    await rawDb.organization.update({ where: { id: owner.organization.id }, data: { seatLimit: 10 } }); // seats aren't the thing under test here

    const results = await Promise.all(
      Array.from({ length: 5 }, () => sendInvite(owner.accessToken, "samebody19@a.test"))
    );

    const succeeded = results.filter((r) => r.statusCode === 201);
    const refused = results.filter((r) => r.statusCode === 409);
    expect(succeeded).toHaveLength(1);
    expect(refused).toHaveLength(4);

    const invites = await rawDb.invite.findMany({ where: { organizationId: owner.organization.id, email: "samebody19@a.test" } });
    expect(invites).toHaveLength(1);
  });

  it("rejects inviting an email that's already a member of this organization", async () => {
    const owner = await signupAndLogin("owner8@a.test", "Org A8");
    const res = await sendInvite(owner.accessToken, owner.user.email);
    expect(res.statusCode).toBe(409);
  });

  it("rejects a second pending invite to the same email", async () => {
    const owner = await signupAndLogin("owner9@a.test", "Org A9");
    await sendInvite(owner.accessToken, "dup9@a.test");
    const res = await sendInvite(owner.accessToken, "dup9@a.test");
    expect(res.statusCode).toBe(409);
  });

  it("an organization can never see or revoke another organization's invites (tenant isolation)", async () => {
    const ownerA = await signupAndLogin("ownerA10@a.test", "Org A10");
    const ownerB = await signupAndLogin("ownerB10@b.test", "Org B10");
    const invite = await sendInvite(ownerA.accessToken, "secret10@a.test");
    const inviteId = invite.json().invite.id;

    const listB = await app.inject({ method: "GET", url: "/invites", headers: authHeader(ownerB.accessToken) });
    expect(listB.json().invites).toHaveLength(0);

    const revokeB = await app.inject({
      method: "DELETE",
      url: `/invites/${inviteId}`,
      headers: authHeader(ownerB.accessToken)
    });
    expect(revokeB.statusCode).toBe(404);

    // Org A's own token still sees and can revoke it — proving the 404 is isolation.
    const listA = await app.inject({ method: "GET", url: "/invites", headers: authHeader(ownerA.accessToken) });
    expect(listA.json().invites).toHaveLength(1);
  });
});

describe("GET /invites and DELETE /invites/:id", () => {
  it("lists only pending (unaccepted) invites", async () => {
    const owner = await signupAndLogin("owner11@a.test", "Org A11");
    await sendInvite(owner.accessToken, "pending11@a.test");

    const res = await app.inject({ method: "GET", url: "/invites", headers: authHeader(owner.accessToken) });
    expect(res.statusCode).toBe(200);
    expect(res.json().invites).toHaveLength(1);
    expect(res.json().invites[0].email).toBe("pending11@a.test");
  });

  it("a revoked invite disappears from the pending list and can no longer be accepted", async () => {
    const owner = await signupAndLogin("owner12@a.test", "Org A12");
    const invite = await sendInvite(owner.accessToken, "one12@a.test");
    const token = new URL(invite.json().devInviteLink).searchParams.get("token")!;

    const revoke = await app.inject({
      method: "DELETE",
      url: `/invites/${invite.json().invite.id}`,
      headers: authHeader(owner.accessToken)
    });
    expect(revoke.statusCode).toBe(204);

    const list = await app.inject({ method: "GET", url: "/invites", headers: authHeader(owner.accessToken) });
    expect(list.json().invites).toHaveLength(0);
    const accept = await app.inject({ method: "POST", url: "/invites/accept", payload: { token, password: "Some-Password-9-Xx" } });
    expect(accept.statusCode).toBe(404);
  });
});

describe("GET /invites/by-token/:token and POST /invites/accept", () => {
  async function createInviteAndGetToken(ownerToken: string, email: string) {
    const res = await sendInvite(ownerToken, email);
    const link: string = res.json().devInviteLink;
    return new URL(link).searchParams.get("token")!;
  }

  it("looks up a pending invite by token without requiring auth", async () => {
    const owner = await signupAndLogin("owner13@a.test", "Org A13");
    const token = await createInviteAndGetToken(owner.accessToken, "invitee13@a.test");

    const res = await app.inject({ method: "GET", url: `/invites/by-token/${token}` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      email: "invitee13@a.test",
      role: "AGENT",
      organizationName: owner.organization.name
    });
  });

  it("returns 404 for a bogus token", async () => {
    const res = await app.inject({ method: "GET", url: "/invites/by-token/not-a-real-token" });
    expect(res.statusCode).toBe(404);
  });

  it("accepting an invite creates the user, logs them in, and the invite can't be reused", async () => {
    const owner = await signupAndLogin("owner14@a.test", "Org A14");
    const token = await createInviteAndGetToken(owner.accessToken, "invitee14@a.test");

    const accept = await app.inject({
      method: "POST",
      url: "/invites/accept",
      payload: { token, password: "A-Brand-New-Password-9" }
    });
    expect(accept.statusCode).toBe(201);
    const body = accept.json();
    expect(body.user.email).toBe("invitee14@a.test");
    expect(body.user.role).toBe("AGENT");
    expect(body.organization.id).toBe(owner.organization.id);
    expect(typeof body.accessToken).toBe("string");

    // The new user can immediately use their access token.
    const me = await app.inject({ method: "GET", url: "/me", headers: authHeader(body.accessToken) });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.email).toBe("invitee14@a.test");

    // Reusing the same (now-accepted) invite token fails.
    const reuse = await app.inject({
      method: "POST",
      url: "/invites/accept",
      payload: { token, password: "Another-Password-9" }
    });
    expect(reuse.statusCode).toBe(404);
  });

  it("accepting the invite that fills the LAST seat succeeds", async () => {
    const owner = await signupAndLogin("owner17@a.test", "Org A17");
    await rawDb.organization.update({ where: { id: owner.organization.id }, data: { seatLimit: 2 } }); // owner + one open seat
    const token = await createInviteAndGetToken(owner.accessToken, "invitee17@a.test");

    const accept = await app.inject({
      method: "POST",
      url: "/invites/accept",
      payload: { token, password: "A-Perfectly-Fine-Password-9" }
    });
    expect(accept.statusCode).toBe(201);
  });

  it("rejects an expired invite", async () => {
    const owner = await signupAndLogin("owner15@a.test", "Org A15");
    const token = await createInviteAndGetToken(owner.accessToken, "invitee15@a.test");
    await rawDb.invite.updateMany({
      where: { email: "invitee15@a.test" },
      data: { expiresAt: new Date(Date.now() - 1000) }
    });

    const lookup = await app.inject({ method: "GET", url: `/invites/by-token/${token}` });
    expect(lookup.statusCode).toBe(410);

    const accept = await app.inject({
      method: "POST",
      url: "/invites/accept",
      payload: { token, password: "Some-Password-9" }
    });
    expect(accept.statusCode).toBe(410);
  });

  it("rejects acceptance once the organization is back at its seat limit", async () => {
    const owner = await signupAndLogin("owner16@a.test", "Org A16");
    const token = await createInviteAndGetToken(owner.accessToken, "invitee16@a.test");
    // Seat limit tightened after the invite was sent but before it's accepted.
    await rawDb.organization.update({ where: { id: owner.organization.id }, data: { seatLimit: 1 } });

    const accept = await app.inject({
      method: "POST",
      url: "/invites/accept",
      payload: { token, password: "Some-Password-9" }
    });
    expect(accept.statusCode).toBe(403);

    // No user was created.
    const users = await rawDb.user.findMany({ where: { organizationId: owner.organization.id } });
    expect(users).toHaveLength(1); // just the owner
  });

  it("double-submitting the SAME invite token concurrently creates exactly one user, not two (race condition regression)", async () => {
    // Without the per-organization lock, two concurrent /invites/accept
    // calls for one token could both pass the "not yet accepted" check
    // before either commits, both create a user, and collide on
    // @@unique([organizationId, email]) — surfacing as an ugly 500/409
    // from an unhandled constraint violation instead of a clean "already
    // accepted". With the lock, the second request's re-fetch happens
    // after the first has already committed, so it deterministically sees
    // acceptedAt set and returns 404.
    const owner = await signupAndLogin("owner20@a.test", "Org A20");
    const token = await createInviteAndGetToken(owner.accessToken, "doublesubmit20@a.test");

    const [first, second] = await Promise.all([
      app.inject({ method: "POST", url: "/invites/accept", payload: { token, password: "Some-Password-9" } }),
      app.inject({ method: "POST", url: "/invites/accept", payload: { token, password: "Some-Other-Password-9" } })
    ]);

    const statuses = [first.statusCode, second.statusCode].sort();
    expect(statuses).toEqual([201, 404]);

    const users = await rawDb.user.findMany({ where: { organizationId: owner.organization.id, email: "doublesubmit20@a.test" } });
    expect(users).toHaveLength(1);
  });
});
