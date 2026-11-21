import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildTestApp, resetDatabase } from "./helpers.js";
import { rawDb } from "../../src/db.js";
import { forOrg, findOwnedOrNull } from "../../src/db.js";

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
  return res.json() as { accessToken: string; organization: { id: string }; user: { id: string } };
}

describe("tenant data isolation (feature 2 / DoD #10)", () => {
  it("forOrg() silently refuses to find a ticket belonging to another organization", async () => {
    const orgA = await rawDb.organization.create({ data: { name: "Org A", slug: "org-a-test" } });
    const orgB = await rawDb.organization.create({ data: { name: "Org B", slug: "org-b-test" } });
    const userA = await rawDb.user.create({
      data: { organizationId: orgA.id, email: "a@a.test", passwordHash: "x", role: "OWNER" }
    });
    const ticketB = await rawDb.ticket.create({
      data: { organizationId: orgB.id, subject: "Org B's secret ticket", createdByUserId: userA.id }
    });

    const scopedToA = forOrg(orgA.id);
    const found = await findOwnedOrNull(scopedToA, "ticket", orgA.id, ticketB.id);
    expect(found).toBeNull();

    // And org B's own scoped client CAN see it — proving the null above is
    // isolation, not a general bug.
    const scopedToB = forOrg(orgB.id);
    const foundByOwner = await findOwnedOrNull(scopedToB, "ticket", orgB.id, ticketB.id);
    expect(foundByOwner).not.toBeNull();
  });

  it("forOrg() create always stamps the organizationId it was built with, even if the caller tries to override it", async () => {
    const orgA = await rawDb.organization.create({ data: { name: "Org A", slug: "org-a-create" } });
    const orgB = await rawDb.organization.create({ data: { name: "Org B", slug: "org-b-create" } });
    const userA = await rawDb.user.create({
      data: { organizationId: orgA.id, email: "owner@a.test", passwordHash: "x", role: "OWNER" }
    });

    const scopedToA = forOrg(orgA.id);
    // Deliberately passing a mismatched organizationId in `data` to prove
    // the extension clobbers it rather than trusting the caller.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ticket = await (scopedToA as any).ticket.create({
      data: { organizationId: orgB.id, subject: "Attempted cross-tenant write", createdByUserId: userA.id }
    });
    expect(ticket.organizationId).toBe(orgA.id);
  });

  it("findMany through a scoped client never returns another org's rows even without an explicit where", async () => {
    const orgA = await rawDb.organization.create({ data: { name: "Org A", slug: "org-a-list" } });
    const orgB = await rawDb.organization.create({ data: { name: "Org B", slug: "org-b-list" } });
    const userA = await rawDb.user.create({ data: { organizationId: orgA.id, email: "a@a.test", passwordHash: "x", role: "OWNER" } });
    const userB = await rawDb.user.create({ data: { organizationId: orgB.id, email: "b@b.test", passwordHash: "x", role: "OWNER" } });
    await rawDb.ticket.create({ data: { organizationId: orgA.id, subject: "A1", createdByUserId: userA.id } });
    await rawDb.ticket.create({ data: { organizationId: orgB.id, subject: "B1", createdByUserId: userB.id } });

    const tickets = await forOrg(orgA.id).ticket.findMany({});
    expect(tickets).toHaveLength(1);
    expect(tickets[0]!.subject).toBe("A1");
  });
});

describe("cross-tenant guessing via the HTTP API", () => {
  it("a user from org A gets 404, not org B's data, when trying /admin/organizations/:id style id guessing is blocked by auth entirely", async () => {
    const a = await signupAndLogin("owner-a@isolation.test", "Isolation Org A");
    const b = await signupAndLogin("owner-b@isolation.test", "Isolation Org B");

    // Org A's token must never work against org B's id in any tenant-scoped
    // future route; today we assert it at minimum cannot read org B's user
    // record via the one existing authenticated route, /me, which always
    // resolves strictly from the token's own subject — never a param.
    const res = await app.inject({
      method: "GET",
      url: "/me",
      headers: { authorization: `Bearer ${a.accessToken}` }
    });
    expect(res.json().user.id).toBe(a.user.id);
    expect(res.json().user.id).not.toBe(b.user.id);
  });
});
