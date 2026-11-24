import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildTestApp, resetDatabase } from "./helpers.js";
import { rawDb } from "../../src/db.js";

// The "stripe" package is mocked for the whole process — no real network
// calls, no real account needed to run this suite. vi.hoisted is required
// (not a plain top-level const) because vi.mock factories are hoisted
// above every import, including the one that would otherwise define these.
const mocks = vi.hoisted(() => ({
  customersCreate: vi.fn(),
  checkoutSessionsCreate: vi.fn(),
  checkoutSessionsList: vi.fn(),
  subscriptionsCancel: vi.fn(),
  subscriptionsRetrieve: vi.fn(),
  webhooksConstructEvent: vi.fn()
}));

vi.mock("stripe", () => ({
  default: class MockStripe {
    customers = { create: mocks.customersCreate };
    checkout = { sessions: { create: mocks.checkoutSessionsCreate, list: mocks.checkoutSessionsList } };
    subscriptions = { cancel: mocks.subscriptionsCancel, retrieve: mocks.subscriptionsRetrieve };
    webhooks = { constructEvent: mocks.webhooksConstructEvent };
  }
}));

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp();
});
beforeEach(async () => {
  await resetDatabase();
  mocks.customersCreate.mockReset();
  mocks.checkoutSessionsCreate.mockReset();
  mocks.checkoutSessionsList.mockReset().mockResolvedValue({ data: [] }); // default: no checkout already in progress
  mocks.subscriptionsCancel.mockReset();
  mocks.subscriptionsRetrieve.mockReset().mockResolvedValue({ id: "sub_default", status: "active" });
  mocks.webhooksConstructEvent.mockReset();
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

describe("GET /billing/plan", () => {
  it("returns the FREE-plan defaults for a brand new organization", async () => {
    const owner = await signupAndLogin("owner@a.test", "Org A");
    const res = await app.inject({ method: "GET", url: "/billing/plan", headers: authHeader(owner.accessToken) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      plan: "FREE",
      subscriptionStatus: "ACTIVE",
      seatLimit: 3,
      seatsUsed: 1,
      aiDraftLimit: 50,
      aiDraftsUsedThisMonth: 0,
      aiModel: "gemini-3.1-flash-lite"
    });
  });

  it("is visible to every role, not just owner/admin — it's informational", async () => {
    const owner = await signupAndLogin("owner2@a.test", "Org A2");
    const agent = await addAgent(owner.organization.id, "agent2@a.test");
    const login = await loginAs(agent.email);
    const res = await app.inject({ method: "GET", url: "/billing/plan", headers: authHeader(login.accessToken) });
    expect(res.statusCode).toBe(200);
  });
});

describe("POST /billing/checkout-session", () => {
  it("creates a Stripe customer, starts a checkout session, and returns its url", async () => {
    mocks.customersCreate.mockResolvedValue({ id: "cus_123" });
    mocks.checkoutSessionsCreate.mockResolvedValue({ url: "https://checkout.stripe.com/test_session" });

    const owner = await signupAndLogin("owner3@a.test", "Org A3");
    const res = await app.inject({
      method: "POST",
      url: "/billing/checkout-session",
      headers: authHeader(owner.accessToken)
    });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ url: "https://checkout.stripe.com/test_session" });
    expect(mocks.customersCreate).toHaveBeenCalledWith({ metadata: { organizationId: owner.organization.id } });
    expect(mocks.checkoutSessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "subscription", customer: "cus_123", metadata: { organizationId: owner.organization.id } })
    );

    const org = await rawDb.organization.findUniqueOrThrow({ where: { id: owner.organization.id } });
    expect(org.stripeCustomerId).toBe("cus_123");
  });

  it("reuses an existing Stripe customer instead of creating a second one", async () => {
    mocks.customersCreate.mockResolvedValue({ id: "cus_should_not_be_used_again" });
    mocks.checkoutSessionsCreate.mockResolvedValue({ url: "https://checkout.stripe.com/test_session" });

    const owner = await signupAndLogin("owner4@a.test", "Org A4");
    await rawDb.organization.update({ where: { id: owner.organization.id }, data: { stripeCustomerId: "cus_already_exists" } });

    await app.inject({ method: "POST", url: "/billing/checkout-session", headers: authHeader(owner.accessToken) });

    expect(mocks.customersCreate).not.toHaveBeenCalled();
    expect(mocks.checkoutSessionsCreate).toHaveBeenCalledWith(expect.objectContaining({ customer: "cus_already_exists" }));
  });

  it("refuses a second checkout while an earlier one is still open (regression — prevents starting two concurrent subscriptions on one customer)", async () => {
    mocks.checkoutSessionsCreate.mockResolvedValue({ url: "https://checkout.stripe.com/first_session" });
    const owner = await signupAndLogin("owner4b@a.test", "Org A4b");
    await rawDb.organization.update({ where: { id: owner.organization.id }, data: { stripeCustomerId: "cus_has_open_session" } });
    mocks.checkoutSessionsList.mockResolvedValue({ data: [{ id: "cs_already_open", status: "open" }] });

    const res = await app.inject({ method: "POST", url: "/billing/checkout-session", headers: authHeader(owner.accessToken) });

    expect(res.statusCode).toBe(409);
    expect(mocks.checkoutSessionsCreate).not.toHaveBeenCalled();
    expect(mocks.checkoutSessionsList).toHaveBeenCalledWith({ customer: "cus_has_open_session", status: "open", limit: 1 });
  });

  it("is refused for an AGENT (definition-of-done #11: billing is owner/admin-only)", async () => {
    const owner = await signupAndLogin("owner5@a.test", "Org A5");
    const agent = await addAgent(owner.organization.id, "agent5@a.test");
    const login = await loginAs(agent.email);

    const res = await app.inject({ method: "POST", url: "/billing/checkout-session", headers: authHeader(login.accessToken) });
    expect(res.statusCode).toBe(403);
    expect(mocks.checkoutSessionsCreate).not.toHaveBeenCalled();
  });

  it("succeeds when the client sends Content-Type: application/json with no body (regression — real browser fetch() does this, app.inject() without a payload does not)", async () => {
    mocks.customersCreate.mockResolvedValue({ id: "cus_456" });
    mocks.checkoutSessionsCreate.mockResolvedValue({ url: "https://checkout.stripe.com/test_session_2" });

    const owner = await signupAndLogin("owner3b@a.test", "Org A3b");
    const res = await app.inject({
      method: "POST",
      url: "/billing/checkout-session",
      headers: { ...authHeader(owner.accessToken), "content-type": "application/json" }
    });

    expect(res.statusCode).toBe(200);
  });

  it("refuses to start checkout for an organization already on an active Pro plan", async () => {
    const owner = await signupAndLogin("owner6@a.test", "Org A6");
    await rawDb.organization.update({ where: { id: owner.organization.id }, data: { plan: "PRO", subscriptionStatus: "ACTIVE" } });

    const res = await app.inject({ method: "POST", url: "/billing/checkout-session", headers: authHeader(owner.accessToken) });
    expect(res.statusCode).toBe(409);
  });
});

describe("POST /billing/downgrade", () => {
  it("cancels the Stripe subscription and resets the org to Free's limits", async () => {
    mocks.subscriptionsCancel.mockResolvedValue({ id: "sub_123", status: "canceled" });

    const owner = await signupAndLogin("owner7@a.test", "Org A7");
    await rawDb.organization.update({
      where: { id: owner.organization.id },
      data: { plan: "PRO", subscriptionStatus: "ACTIVE", seatLimit: 25, aiDraftLimit: 1000, stripeSubscriptionId: "sub_123" }
    });

    const res = await app.inject({ method: "POST", url: "/billing/downgrade", headers: authHeader(owner.accessToken) });
    expect(res.statusCode).toBe(200);
    // Full BillingPlan shape — regression: this used to omit seatsUsed/
    // aiDraftsUsedThisMonth, a mismatch with the type frontend/src/lib/billing.ts
    // declares for this exact call.
    expect(res.json()).toEqual({
      plan: "FREE",
      subscriptionStatus: "CANCELED",
      seatLimit: 3,
      seatsUsed: 1,
      aiDraftLimit: 50,
      aiDraftsUsedThisMonth: 0
    });
    expect(mocks.subscriptionsCancel).toHaveBeenCalledWith("sub_123");

    const org = await rawDb.organization.findUniqueOrThrow({ where: { id: owner.organization.id } });
    expect(org.stripeSubscriptionId).toBeNull();
  });

  it("still resyncs to Free even if Stripe's cancel call fails (e.g. already canceled on Stripe's side)", async () => {
    mocks.subscriptionsCancel.mockRejectedValue(new Error("No such subscription: sub_already_gone"));
    const owner = await signupAndLogin("owner7c@a.test", "Org A7c");
    await rawDb.organization.update({
      where: { id: owner.organization.id },
      data: { plan: "PRO", subscriptionStatus: "ACTIVE", seatLimit: 25, aiDraftLimit: 1000, stripeSubscriptionId: "sub_already_gone" }
    });

    const res = await app.inject({ method: "POST", url: "/billing/downgrade", headers: authHeader(owner.accessToken) });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ plan: "FREE", subscriptionStatus: "CANCELED", seatLimit: 3, aiDraftLimit: 50 });
    const org = await rawDb.organization.findUniqueOrThrow({ where: { id: owner.organization.id } });
    expect(org.plan).toBe("FREE");
    expect(org.stripeSubscriptionId).toBeNull();
  });

  it("resyncs to Free even with no stripeSubscriptionId on record (data inconsistency, not a crash)", async () => {
    const owner = await signupAndLogin("owner7d@a.test", "Org A7d");
    await rawDb.organization.update({
      where: { id: owner.organization.id },
      data: { plan: "PRO", subscriptionStatus: "ACTIVE", seatLimit: 25, aiDraftLimit: 1000, stripeSubscriptionId: null }
    });

    const res = await app.inject({ method: "POST", url: "/billing/downgrade", headers: authHeader(owner.accessToken) });

    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ plan: "FREE", subscriptionStatus: "CANCELED", seatLimit: 3, aiDraftLimit: 50 });
    expect(mocks.subscriptionsCancel).not.toHaveBeenCalled();
  });

  it("succeeds when the client sends Content-Type: application/json with no body (same regression as checkout-session)", async () => {
    mocks.subscriptionsCancel.mockResolvedValue({ id: "sub_789", status: "canceled" });
    const owner = await signupAndLogin("owner7b@a.test", "Org A7b");
    await rawDb.organization.update({ where: { id: owner.organization.id }, data: { plan: "PRO", stripeSubscriptionId: "sub_789" } });

    const res = await app.inject({
      method: "POST",
      url: "/billing/downgrade",
      headers: { ...authHeader(owner.accessToken), "content-type": "application/json" }
    });
    expect(res.statusCode).toBe(200);
  });

  it("refuses to downgrade an organization already on Free", async () => {
    const owner = await signupAndLogin("owner8@a.test", "Org A8");
    const res = await app.inject({ method: "POST", url: "/billing/downgrade", headers: authHeader(owner.accessToken) });
    expect(res.statusCode).toBe(409);
    expect(mocks.subscriptionsCancel).not.toHaveBeenCalled();
  });

  it("is refused for an AGENT", async () => {
    const owner = await signupAndLogin("owner9@a.test", "Org A9");
    await rawDb.organization.update({ where: { id: owner.organization.id }, data: { plan: "PRO", stripeSubscriptionId: "sub_x" } });
    const agent = await addAgent(owner.organization.id, "agent9@a.test");
    const login = await loginAs(agent.email);

    const res = await app.inject({ method: "POST", url: "/billing/downgrade", headers: authHeader(login.accessToken) });
    expect(res.statusCode).toBe(403);
  });
});

describe("POST /billing/webhook", () => {
  function webhookRequest(event: unknown, signature = "t=1,v1=fake") {
    mocks.webhooksConstructEvent.mockReturnValue(event);
    return app.inject({
      method: "POST",
      url: "/billing/webhook",
      headers: { "content-type": "application/json", "stripe-signature": signature },
      payload: JSON.stringify(event)
    });
  }

  it("checkout.session.completed upgrades the organization named in the session's metadata", async () => {
    const owner = await signupAndLogin("owner10@a.test", "Org A10");

    const res = await webhookRequest({
      type: "checkout.session.completed",
      data: {
        object: {
          metadata: { organizationId: owner.organization.id },
          customer: "cus_abc",
          subscription: "sub_abc"
        }
      }
    });

    expect(res.statusCode).toBe(200);
    const org = await rawDb.organization.findUniqueOrThrow({ where: { id: owner.organization.id } });
    expect(org.plan).toBe("PRO");
    expect(org.subscriptionStatus).toBe("ACTIVE");
    expect(org.seatLimit).toBe(25);
    expect(org.aiDraftLimit).toBe(1000);
    expect(org.stripeCustomerId).toBe("cus_abc");
    expect(org.stripeSubscriptionId).toBe("sub_abc");
  });

  it("customer.subscription.deleted downgrades the organization matching that subscription id", async () => {
    const owner = await signupAndLogin("owner11@a.test", "Org A11");
    await rawDb.organization.update({
      where: { id: owner.organization.id },
      data: { plan: "PRO", subscriptionStatus: "ACTIVE", seatLimit: 25, aiDraftLimit: 1000, stripeSubscriptionId: "sub_del" }
    });

    const res = await webhookRequest({
      type: "customer.subscription.deleted",
      data: { object: { id: "sub_del", status: "canceled" } }
    });

    expect(res.statusCode).toBe(200);
    const org = await rawDb.organization.findUniqueOrThrow({ where: { id: owner.organization.id } });
    expect(org.plan).toBe("FREE");
    expect(org.subscriptionStatus).toBe("CANCELED");
    expect(org.seatLimit).toBe(3);
    expect(org.stripeSubscriptionId).toBeNull();
  });

  it("customer.subscription.updated syncs subscriptionStatus without touching plan/limits", async () => {
    const owner = await signupAndLogin("owner12@a.test", "Org A12");
    await rawDb.organization.update({
      where: { id: owner.organization.id },
      data: { plan: "PRO", subscriptionStatus: "ACTIVE", stripeSubscriptionId: "sub_upd" }
    });

    const res = await webhookRequest({
      type: "customer.subscription.updated",
      data: { object: { id: "sub_upd", status: "past_due" } }
    });

    expect(res.statusCode).toBe(200);
    const org = await rawDb.organization.findUniqueOrThrow({ where: { id: owner.organization.id } });
    expect(org.subscriptionStatus).toBe("PAST_DUE");
    expect(org.plan).toBe("PRO");
  });

  it("customer.subscription.updated upgrades the org to Pro once status becomes active (regression — a status transition after checkout, not just checkout itself, must be able to grant Pro)", async () => {
    const owner = await signupAndLogin("owner12b@a.test", "Org A12b");
    // Simulates checkout.session.completed having already recorded the
    // subscription id while the subscription itself was still incomplete
    // (3D Secure) — org is NOT yet Pro.
    await rawDb.organization.update({
      where: { id: owner.organization.id },
      data: { plan: "FREE", subscriptionStatus: "PAST_DUE", stripeSubscriptionId: "sub_delayed" }
    });

    const res = await webhookRequest({
      type: "customer.subscription.updated",
      data: { object: { id: "sub_delayed", status: "active" } }
    });

    expect(res.statusCode).toBe(200);
    const org = await rawDb.organization.findUniqueOrThrow({ where: { id: owner.organization.id } });
    expect(org.plan).toBe("PRO");
    expect(org.subscriptionStatus).toBe("ACTIVE");
    expect(org.seatLimit).toBe(25);
    expect(org.aiDraftLimit).toBe(1000);
  });

  it("checkout.session.completed does NOT grant Pro while the subscription is still incomplete (regression — completing the Checkout Session is not proof of payment)", async () => {
    const owner = await signupAndLogin("owner12c@a.test", "Org A12c");
    mocks.subscriptionsRetrieve.mockResolvedValue({ id: "sub_3ds", status: "incomplete" });

    const res = await webhookRequest({
      type: "checkout.session.completed",
      data: {
        object: { metadata: { organizationId: owner.organization.id }, customer: "cus_3ds", subscription: "sub_3ds" }
      }
    });

    expect(res.statusCode).toBe(200);
    const org = await rawDb.organization.findUniqueOrThrow({ where: { id: owner.organization.id } });
    expect(org.plan).toBe("FREE"); // not upgraded yet
    expect(org.subscriptionStatus).toBe("PAST_DUE"); // mapStripeStatus("incomplete")
    // But the ids ARE recorded, so the later subscription.updated (once it
    // confirms) can find this org by stripeSubscriptionId.
    expect(org.stripeSubscriptionId).toBe("sub_3ds");
    expect(org.stripeCustomerId).toBe("cus_3ds");
  });

  it("never touches another organization's subscription (isolation by Stripe subscription id)", async () => {
    const ownerA = await signupAndLogin("ownerA13@a.test", "Org A13");
    const ownerB = await signupAndLogin("ownerB13@b.test", "Org B13");
    await rawDb.organization.update({
      where: { id: ownerA.organization.id },
      data: { plan: "PRO", stripeSubscriptionId: "sub_a" }
    });
    await rawDb.organization.update({
      where: { id: ownerB.organization.id },
      data: { plan: "PRO", stripeSubscriptionId: "sub_b" }
    });

    await webhookRequest({ type: "customer.subscription.deleted", data: { object: { id: "sub_a", status: "canceled" } } });

    const orgA = await rawDb.organization.findUniqueOrThrow({ where: { id: ownerA.organization.id } });
    const orgB = await rawDb.organization.findUniqueOrThrow({ where: { id: ownerB.organization.id } });
    expect(orgA.plan).toBe("FREE");
    expect(orgB.plan).toBe("PRO"); // untouched
  });

  it("rejects a request with no Stripe-Signature header", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/billing/webhook",
      headers: { "content-type": "application/json" },
      payload: JSON.stringify({ type: "checkout.session.completed" })
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects a request with an invalid signature (constructEvent throws)", async () => {
    mocks.webhooksConstructEvent.mockImplementation(() => {
      throw new Error("signature mismatch");
    });
    const res = await app.inject({
      method: "POST",
      url: "/billing/webhook",
      headers: { "content-type": "application/json", "stripe-signature": "bogus" },
      payload: JSON.stringify({ type: "checkout.session.completed" })
    });
    expect(res.statusCode).toBe(400);
  });

  it("ignores an event type it doesn't act on without erroring", async () => {
    const res = await webhookRequest({ type: "invoice.payment_failed", data: { object: {} } });
    expect(res.statusCode).toBe(200);
  });
});
