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
    organization: { id: string; name: string };
    user: { id: string; email: string; role: string };
  };
}

async function inviteAgent(orgId: string, email: string) {
  // No invite route exists yet (cut this round, see docs/decisions.md) —
  // seed an AGENT directly for role-coverage tests.
  const { hashPassword } = await import("../../src/auth/password.js");
  return rawDb.user.create({
    data: { organizationId: orgId, email, passwordHash: await hashPassword(PASSWORD), role: "AGENT" }
  });
}

function authHeader(token: string) {
  return { authorization: `Bearer ${token}` };
}

describe("POST /tickets", () => {
  it("creates a ticket owned by the caller's organization, defaulting priority to MEDIUM and status to OPEN", async () => {
    const owner = await signupAndLogin("owner@a.test", "Org A");
    const res = await app.inject({
      method: "POST",
      url: "/tickets",
      headers: authHeader(owner.accessToken),
      payload: { subject: "Order never arrived" }
    });
    expect(res.statusCode).toBe(201);
    const { ticket } = res.json();
    expect(ticket.subject).toBe("Order never arrived");
    expect(ticket.status).toBe("OPEN");
    expect(ticket.priority).toBe("MEDIUM");
    expect(ticket.organizationId).toBe(owner.organization.id);
    expect(ticket.createdBy.id).toBe(owner.user.id);
    expect(ticket.commentCount).toBe(0);
  });

  it("an AGENT (not just OWNER) can create a ticket — tickets have no role gate", async () => {
    const owner = await signupAndLogin("owner2@a.test", "Org A2");
    const agent = await inviteAgent(owner.organization.id, "agent2@a.test");
    const login = await app.inject({ method: "POST", url: "/auth/login", payload: { email: agent.email, password: PASSWORD } });

    const res = await app.inject({
      method: "POST",
      url: "/tickets",
      headers: authHeader(login.json().accessToken),
      payload: { subject: "Agent-created ticket" }
    });
    expect(res.statusCode).toBe(201);
  });

  it("rejects an empty subject", async () => {
    const owner = await signupAndLogin("owner3@a.test", "Org A3");
    const res = await app.inject({
      method: "POST",
      url: "/tickets",
      headers: authHeader(owner.accessToken),
      payload: { subject: "" }
    });
    expect(res.statusCode).toBe(400);
  });

  it("accepts an explicit priority and an assignee from the same organization", async () => {
    const owner = await signupAndLogin("owner4@a.test", "Org A4");
    const agent = await inviteAgent(owner.organization.id, "agent4@a.test");

    const res = await app.inject({
      method: "POST",
      url: "/tickets",
      headers: authHeader(owner.accessToken),
      payload: { subject: "Urgent refund", priority: "URGENT", assigneeUserId: agent.id }
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().ticket.priority).toBe("URGENT");
    expect(res.json().ticket.assignedTo.id).toBe(agent.id);
  });

  it("rejects an assignee from a DIFFERENT organization", async () => {
    const ownerA = await signupAndLogin("ownerA5@a.test", "Org A5");
    const ownerB = await signupAndLogin("ownerB5@b.test", "Org B5");

    const res = await app.inject({
      method: "POST",
      url: "/tickets",
      headers: authHeader(ownerA.accessToken),
      payload: { subject: "Cross-org assignment attempt", assigneeUserId: ownerB.user.id }
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects an unauthenticated request", async () => {
    const res = await app.inject({ method: "POST", url: "/tickets", payload: { subject: "No token" } });
    expect(res.statusCode).toBe(401);
  });
});

describe("GET /tickets — isolation and filtering (feature: tickets)", () => {
  it("an organization can never see another organization's tickets (core requirement)", async () => {
    const ownerA = await signupAndLogin("ownerA6@a.test", "Org A6");
    const ownerB = await signupAndLogin("ownerB6@b.test", "Org B6");

    await app.inject({
      method: "POST",
      url: "/tickets",
      headers: authHeader(ownerA.accessToken),
      payload: { subject: "Org A's private ticket" }
    });
    await app.inject({
      method: "POST",
      url: "/tickets",
      headers: authHeader(ownerB.accessToken),
      payload: { subject: "Org B's private ticket" }
    });

    const listA = await app.inject({ method: "GET", url: "/tickets", headers: authHeader(ownerA.accessToken) });
    expect(listA.json().tickets).toHaveLength(1);
    expect(listA.json().tickets[0].subject).toBe("Org A's private ticket");

    const listB = await app.inject({ method: "GET", url: "/tickets", headers: authHeader(ownerB.accessToken) });
    expect(listB.json().tickets).toHaveLength(1);
    expect(listB.json().tickets[0].subject).toBe("Org B's private ticket");
  });

  it("GET /tickets/:id returns 404 (not someone else's data) when guessing another organization's ticket id", async () => {
    const ownerA = await signupAndLogin("ownerA7@a.test", "Org A7");
    const ownerB = await signupAndLogin("ownerB7@b.test", "Org B7");

    const created = await app.inject({
      method: "POST",
      url: "/tickets",
      headers: authHeader(ownerB.accessToken),
      payload: { subject: "Org B's secret ticket" }
    });
    const ticketId = created.json().ticket.id;

    const res = await app.inject({ method: "GET", url: `/tickets/${ticketId}`, headers: authHeader(ownerA.accessToken) });
    expect(res.statusCode).toBe(404);

    // And org B's own token DOES see it — proving the 404 above is isolation, not a bug.
    const ownRes = await app.inject({ method: "GET", url: `/tickets/${ticketId}`, headers: authHeader(ownerB.accessToken) });
    expect(ownRes.statusCode).toBe(200);
  });

  it("filters by status", async () => {
    const owner = await signupAndLogin("owner8@a.test", "Org A8");
    const t1 = await app.inject({ method: "POST", url: "/tickets", headers: authHeader(owner.accessToken), payload: { subject: "Open one" } });
    await app.inject({
      method: "PATCH",
      url: `/tickets/${t1.json().ticket.id}`,
      headers: authHeader(owner.accessToken),
      payload: { status: "RESOLVED" }
    });
    await app.inject({ method: "POST", url: "/tickets", headers: authHeader(owner.accessToken), payload: { subject: "Still open" } });

    const res = await app.inject({ method: "GET", url: "/tickets?status=RESOLVED", headers: authHeader(owner.accessToken) });
    expect(res.json().tickets).toHaveLength(1);
    expect(res.json().tickets[0].subject).toBe("Open one");
  });

  it("filters by unassigned=true", async () => {
    const owner = await signupAndLogin("owner9@a.test", "Org A9");
    const agent = await inviteAgent(owner.organization.id, "agent9@a.test");
    await app.inject({
      method: "POST",
      url: "/tickets",
      headers: authHeader(owner.accessToken),
      payload: { subject: "Assigned", assigneeUserId: agent.id }
    });
    await app.inject({ method: "POST", url: "/tickets", headers: authHeader(owner.accessToken), payload: { subject: "Unassigned" } });

    const res = await app.inject({ method: "GET", url: "/tickets?unassigned=true", headers: authHeader(owner.accessToken) });
    expect(res.json().tickets).toHaveLength(1);
    expect(res.json().tickets[0].subject).toBe("Unassigned");
  });

  it("filters by a case-insensitive subject search", async () => {
    const owner = await signupAndLogin("owner10@a.test", "Org A10");
    await app.inject({ method: "POST", url: "/tickets", headers: authHeader(owner.accessToken), payload: { subject: "Refund request" } });
    await app.inject({ method: "POST", url: "/tickets", headers: authHeader(owner.accessToken), payload: { subject: "Login issue" } });

    const res = await app.inject({ method: "GET", url: "/tickets?search=refund", headers: authHeader(owner.accessToken) });
    expect(res.json().tickets).toHaveLength(1);
    expect(res.json().tickets[0].subject).toBe("Refund request");
  });

  it("respects limit/offset", async () => {
    const owner = await signupAndLogin("owner11@a.test", "Org A11");
    for (let i = 0; i < 5; i++) {
      await app.inject({ method: "POST", url: "/tickets", headers: authHeader(owner.accessToken), payload: { subject: `Ticket ${i}` } });
    }
    const res = await app.inject({ method: "GET", url: "/tickets?limit=2&offset=0", headers: authHeader(owner.accessToken) });
    expect(res.json().tickets).toHaveLength(2);
    expect(res.json().total).toBe(5);
  });
});

describe("PATCH /tickets/:id", () => {
  it("updates status, priority, and assignee", async () => {
    const owner = await signupAndLogin("owner12@a.test", "Org A12");
    const agent = await inviteAgent(owner.organization.id, "agent12@a.test");
    const created = await app.inject({ method: "POST", url: "/tickets", headers: authHeader(owner.accessToken), payload: { subject: "To update" } });

    const res = await app.inject({
      method: "PATCH",
      url: `/tickets/${created.json().ticket.id}`,
      headers: authHeader(owner.accessToken),
      payload: { status: "PENDING", priority: "HIGH", assigneeUserId: agent.id }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().ticket.status).toBe("PENDING");
    expect(res.json().ticket.priority).toBe("HIGH");
    expect(res.json().ticket.assignedTo.id).toBe(agent.id);
  });

  it("can unassign by passing assigneeUserId: null", async () => {
    const owner = await signupAndLogin("owner13@a.test", "Org A13");
    const agent = await inviteAgent(owner.organization.id, "agent13@a.test");
    const created = await app.inject({
      method: "POST",
      url: "/tickets",
      headers: authHeader(owner.accessToken),
      payload: { subject: "Assigned then unassigned", assigneeUserId: agent.id }
    });

    const res = await app.inject({
      method: "PATCH",
      url: `/tickets/${created.json().ticket.id}`,
      headers: authHeader(owner.accessToken),
      payload: { assigneeUserId: null }
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().ticket.assignedTo).toBeNull();
  });

  it("returns 404 when trying to update another organization's ticket by id", async () => {
    const ownerA = await signupAndLogin("ownerA14@a.test", "Org A14");
    const ownerB = await signupAndLogin("ownerB14@b.test", "Org B14");
    const created = await app.inject({ method: "POST", url: "/tickets", headers: authHeader(ownerB.accessToken), payload: { subject: "Org B ticket" } });

    const res = await app.inject({
      method: "PATCH",
      url: `/tickets/${created.json().ticket.id}`,
      headers: authHeader(ownerA.accessToken),
      payload: { status: "CLOSED" }
    });
    expect(res.statusCode).toBe(404);

    // Confirm it genuinely wasn't modified.
    const stillOpen = await rawDb.ticket.findUnique({ where: { id: created.json().ticket.id } });
    expect(stillOpen!.status).toBe("OPEN");
  });

  it("rejects an update with no fields at all", async () => {
    const owner = await signupAndLogin("owner15@a.test", "Org A15");
    const created = await app.inject({ method: "POST", url: "/tickets", headers: authHeader(owner.accessToken), payload: { subject: "x" } });
    const res = await app.inject({
      method: "PATCH",
      url: `/tickets/${created.json().ticket.id}`,
      headers: authHeader(owner.accessToken),
      payload: {}
    });
    expect(res.statusCode).toBe(400);
  });
});

describe("GET /tickets/assignable-users", () => {
  it("lists only the caller's own organization's users, as candidates for assignment", async () => {
    const ownerA = await signupAndLogin("ownerA20@a.test", "Org A20");
    await inviteAgent(ownerA.organization.id, "agent20@a.test");
    const ownerB = await signupAndLogin("ownerB20@b.test", "Org B20");

    const res = await app.inject({ method: "GET", url: "/tickets/assignable-users", headers: authHeader(ownerA.accessToken) });
    expect(res.statusCode).toBe(200);
    const emails = res.json().users.map((u: { email: string }) => u.email).sort();
    // Emails are lowercased at signup (see auth/schemas.ts), so the
    // expectation here is lowercase too, not a copy of the mixed-case
    // literal passed into signupAndLogin().
    expect(emails).toEqual(["agent20@a.test", "ownera20@a.test"]);
    expect(emails).not.toContain(ownerB.user.email);
  });

  it("rejects an unauthenticated request", async () => {
    const res = await app.inject({ method: "GET", url: "/tickets/assignable-users" });
    expect(res.statusCode).toBe(401);
  });
});

describe("POST /tickets/:id/comments", () => {
  it("adds a comment and it appears on the ticket detail, in order", async () => {
    const owner = await signupAndLogin("owner16@a.test", "Org A16");
    const created = await app.inject({ method: "POST", url: "/tickets", headers: authHeader(owner.accessToken), payload: { subject: "Needs a reply" } });
    const ticketId = created.json().ticket.id;

    const c1 = await app.inject({
      method: "POST",
      url: `/tickets/${ticketId}/comments`,
      headers: authHeader(owner.accessToken),
      payload: { body: "First comment" }
    });
    expect(c1.statusCode).toBe(201);
    expect(c1.json().comment.author.id).toBe(owner.user.id);

    await app.inject({
      method: "POST",
      url: `/tickets/${ticketId}/comments`,
      headers: authHeader(owner.accessToken),
      payload: { body: "Second comment" }
    });

    const detail = await app.inject({ method: "GET", url: `/tickets/${ticketId}`, headers: authHeader(owner.accessToken) });
    expect(detail.json().ticket.comments.map((c: { body: string }) => c.body)).toEqual(["First comment", "Second comment"]);
  });

  it("bumps the ticket's updatedAt so it resurfaces as recently active", async () => {
    const owner = await signupAndLogin("owner17@a.test", "Org A17");
    const created = await app.inject({ method: "POST", url: "/tickets", headers: authHeader(owner.accessToken), payload: { subject: "Activity bump" } });
    const before = new Date(created.json().ticket.updatedAt).getTime();

    await new Promise((resolve) => setTimeout(resolve, 10));
    await app.inject({
      method: "POST",
      url: `/tickets/${created.json().ticket.id}/comments`,
      headers: authHeader(owner.accessToken),
      payload: { body: "bump" }
    });

    const detail = await app.inject({ method: "GET", url: `/tickets/${created.json().ticket.id}`, headers: authHeader(owner.accessToken) });
    expect(new Date(detail.json().ticket.updatedAt).getTime()).toBeGreaterThan(before);
  });

  it("returns 404, and creates no comment, when the ticket belongs to another organization", async () => {
    const ownerA = await signupAndLogin("ownerA18@a.test", "Org A18");
    const ownerB = await signupAndLogin("ownerB18@b.test", "Org B18");
    const created = await app.inject({ method: "POST", url: "/tickets", headers: authHeader(ownerB.accessToken), payload: { subject: "Org B ticket" } });

    const res = await app.inject({
      method: "POST",
      url: `/tickets/${created.json().ticket.id}/comments`,
      headers: authHeader(ownerA.accessToken),
      payload: { body: "Trying to comment on someone else's ticket" }
    });
    expect(res.statusCode).toBe(404);

    const comments = await rawDb.comment.findMany({ where: { ticketId: created.json().ticket.id } });
    expect(comments).toHaveLength(0);
  });

  it("rejects an empty comment body", async () => {
    const owner = await signupAndLogin("owner19@a.test", "Org A19");
    const created = await app.inject({ method: "POST", url: "/tickets", headers: authHeader(owner.accessToken), payload: { subject: "x" } });
    const res = await app.inject({
      method: "POST",
      url: `/tickets/${created.json().ticket.id}/comments`,
      headers: authHeader(owner.accessToken),
      payload: { body: "" }
    });
    expect(res.statusCode).toBe(400);
  });
});
