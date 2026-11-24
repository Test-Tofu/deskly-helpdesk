import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { buildTestApp, resetDatabase } from "./helpers.js";
import { rawDb } from "../../src/db.js";

// Replace only getProvider: the real error classes and prompt builder stay.
const mocks = vi.hoisted(() => ({
  generate: vi.fn(),
  configured: { value: true }
}));
vi.mock("../../src/ai/provider.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../src/ai/provider.js")>();
  return {
    ...actual,
    getProvider: () => ({
      name: "gemini",
      isConfigured: () => mocks.configured.value,
      generate: (...args: unknown[]) => mocks.generate(...args)
    })
  };
});

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildTestApp();
});
beforeEach(async () => {
  await resetDatabase();
  mocks.generate.mockReset();
  mocks.generate.mockResolvedValue({ text: "Hi, thanks for reaching out.", promptTokens: 100, completionTokens: 20 });
  mocks.configured.value = true;
});
afterAll(async () => {
  await app.close();
  await rawDb.$disconnect();
});

const PASSWORD = "Correct-Horse-Battery-9";

function auth(token: string) {
  return { authorization: `Bearer ${token}` };
}

async function signup(email: string, orgName: string) {
  const res = await app.inject({ method: "POST", url: "/auth/signup", payload: { organizationName: orgName, email, password: PASSWORD } });
  return res.json() as { accessToken: string; organization: { id: string } };
}

async function createTicket(token: string, subject = "Cannot log in") {
  const res = await app.inject({
    method: "POST",
    url: "/tickets",
    headers: auth(token),
    payload: { subject, description: "I get an error on the login page" }
  });
  return res.json().ticket.id as string;
}

function draft(token: string, ticketId: string) {
  return app.inject({ method: "POST", url: `/tickets/${ticketId}/draft`, headers: auth(token) });
}

describe("POST /tickets/:id/draft", () => {
  it("returns a draft, counts it against the org's monthly limit, and records token usage", async () => {
    const org = await signup("owner@ai1.test", "AI Org 1");
    const ticketId = await createTicket(org.accessToken);

    const res = await draft(org.accessToken, ticketId);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ draft: "Hi, thanks for reaching out.", used: 1, limit: 50 });

    const events = await rawDb.aiUsageEvent.findMany({ where: { organizationId: org.organization.id } });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ succeeded: true, promptTokens: 100, completionTokens: 20, ticketId });

    // The prompt the model saw contains this ticket's text.
    const [prompt] = mocks.generate.mock.calls[0] as [{ user: string }];
    expect(prompt.user).toContain("I get an error on the login page");

    // The owner's billing page shows the same number.
    const plan = await app.inject({ method: "GET", url: "/billing/plan", headers: auth(org.accessToken) });
    expect(plan.json().aiDraftsUsedThisMonth).toBe(1);
  });

  it("gives the model the full context: dates, creator, assignee, status, priority and role-labelled comments", async () => {
    const org = await signup("owner@ai-ctx.test", "AI Context Org");
    const me = await app.inject({ method: "GET", url: "/me", headers: auth(org.accessToken) });
    const myId = me.json().user.id as string;

    const created = await app.inject({
      method: "POST",
      url: "/tickets",
      headers: auth(org.accessToken),
      payload: { subject: "Refund please", description: "Charged twice", priority: "HIGH", assigneeUserId: myId }
    });
    const ticketId = created.json().ticket.id as string;
    const ticketRow = await rawDb.ticket.findUniqueOrThrow({ where: { id: ticketId } });
    await app.inject({
      method: "POST",
      url: `/tickets/${ticketId}/comments`,
      headers: auth(org.accessToken),
      payload: { body: "Looking into the double charge" }
    });

    const res = await draft(org.accessToken, ticketId);
    expect(res.statusCode).toBe(200);

    const [prompt] = mocks.generate.mock.calls[0] as [{ user: string }];
    expect(prompt.user).toContain("Priority: HIGH");
    expect(prompt.user).toContain("Status: ");
    expect(prompt.user).toContain(`Created: ${ticketRow.createdAt.toISOString()} by owner@ai-ctx.test (owner)`);
    expect(prompt.user).toContain("Last updated: ");
    expect(prompt.user).toContain("Assignee: owner@ai-ctx.test (owner)");
    expect(prompt.user).toContain("- owner@ai-ctx.test (owner) (");
    expect(prompt.user).toContain("Looking into the double charge");
    expect(prompt.user).toMatch(/Current time: \d{4}-\d{2}-\d{2}T/);
  });

  it("still drafts when the creator and a commenter have since been deleted", async () => {
    const org = await signup("owner@ai-del.test", "AI Deleted Org");
    const ticketId = await createTicket(org.accessToken);
    await app.inject({ method: "POST", url: `/tickets/${ticketId}/comments`, headers: auth(org.accessToken), payload: { body: "An old note" } });
    // The account is removed; its ticket and comment stay (onDelete: SetNull).
    await rawDb.ticket.update({ where: { id: ticketId }, data: { createdByUserId: null, assignedToUserId: null } });
    await rawDb.comment.updateMany({ where: { ticketId }, data: { authorUserId: null } });

    const res = await draft(org.accessToken, ticketId);
    expect(res.statusCode).toBe(200);
    const [prompt] = mocks.generate.mock.calls[0] as [{ user: string }];
    expect(prompt.user).toContain("by a former team member (account deleted)");
    expect(prompt.user).toContain("Assignee: unassigned");
    expect(prompt.user).toContain("- a former team member (account deleted) (");
    expect(prompt.user).toContain("An old note");
  });

  it("returns 404 for another organization's ticket and never calls the model or spends quota", async () => {
    const orgA = await signup("owner@ai2a.test", "AI Org 2A");
    const orgB = await signup("owner@ai2b.test", "AI Org 2B");
    const ticketA = await createTicket(orgA.accessToken);

    const res = await draft(orgB.accessToken, ticketA);
    expect(res.statusCode).toBe(404);
    expect(mocks.generate).not.toHaveBeenCalled();
    expect(await rawDb.aiUsageEvent.count()).toBe(0);
  });

  it("requires authentication", async () => {
    const res = await app.inject({ method: "POST", url: "/tickets/3f8a1c52-8c5e-4c53-9a6f-2f1f5f7c9a10/draft" });
    expect(res.statusCode).toBe(401);
  });

  it("is refused with 403 once the organization has used its monthly drafts", async () => {
    const org = await signup("owner@ai3.test", "AI Org 3");
    await rawDb.organization.update({ where: { id: org.organization.id }, data: { aiDraftLimit: 2 } });
    const ticketId = await createTicket(org.accessToken);

    expect((await draft(org.accessToken, ticketId)).statusCode).toBe(200);
    expect((await draft(org.accessToken, ticketId)).statusCode).toBe(200);
    const third = await draft(org.accessToken, ticketId);
    expect(third.statusCode).toBe(403);
    expect(third.json().error).toMatch(/all 2 AI drafts/);
    expect(mocks.generate).toHaveBeenCalledTimes(2);
  });

  it("never exceeds the limit under concurrent clicks (race condition regression)", async () => {
    const org = await signup("owner@ai4.test", "AI Org 4");
    await rawDb.organization.update({ where: { id: org.organization.id }, data: { aiDraftLimit: 2 } });
    const ticketId = await createTicket(org.accessToken);
    // A slow model keeps every request in flight while the others check the limit.
    mocks.generate.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ text: "ok", promptTokens: 1, completionTokens: 1 }), 100))
    );

    const results = await Promise.all(Array.from({ length: 5 }, () => draft(org.accessToken, ticketId)));
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(2);
    expect(results.filter((r) => r.statusCode === 403)).toHaveLength(3);
    expect(await rawDb.aiUsageEvent.count({ where: { organizationId: org.organization.id } })).toBe(2);
    expect(mocks.generate).toHaveBeenCalledTimes(2);
  });

  it("a failed model call returns a generic 502 and gives the quota slot back", async () => {
    const org = await signup("owner@ai5.test", "AI Org 5");
    const ticketId = await createTicket(org.accessToken);
    mocks.generate.mockRejectedValue(new Error("Gemini returned HTTP 500 secret-detail"));

    const res = await draft(org.accessToken, ticketId);
    expect(res.statusCode).toBe(502);
    expect(JSON.stringify(res.json())).not.toContain("secret-detail");
    expect(await rawDb.aiUsageEvent.count({ where: { organizationId: org.organization.id } })).toBe(0);

    // Detail went to the audit log, where the admin errors page reads it.
    const log = await rawDb.auditLog.findFirst({ where: { message: "AI draft failed" } });
    expect(log?.organizationId).toBe(org.organization.id);
  });

  it("is refused with 503 when the platform admin has turned AI drafts off", async () => {
    const org = await signup("owner@ai6.test", "AI Org 6");
    const ticketId = await createTicket(org.accessToken);
    await rawDb.platformSetting.create({ data: { id: "singleton", aiEnabled: false } });

    const res = await draft(org.accessToken, ticketId);
    expect(res.statusCode).toBe(503);
    expect(mocks.generate).not.toHaveBeenCalled();
  });

  it("is refused with 503 and spends no quota when the server has no provider credentials", async () => {
    const org = await signup("owner@ai7.test", "AI Org 7");
    const ticketId = await createTicket(org.accessToken);
    mocks.configured.value = false;

    const res = await draft(org.accessToken, ticketId);
    expect(res.statusCode).toBe(503);
    expect(await rawDb.aiUsageEvent.count()).toBe(0);
  });

  it("a stale reservation from a crashed request stops counting after the in-flight window", async () => {
    const org = await signup("owner@ai8.test", "AI Org 8");
    await rawDb.organization.update({ where: { id: org.organization.id }, data: { aiDraftLimit: 1 } });
    const ticketId = await createTicket(org.accessToken);
    await rawDb.aiUsageEvent.create({
      data: {
        organizationId: org.organization.id,
        ticketId,
        provider: "gemini",
        model: "gemini-2.5-flash",
        succeeded: false,
        createdAt: new Date(Date.now() - 5 * 60_000)
      }
    });

    const res = await draft(org.accessToken, ticketId);
    expect(res.statusCode).toBe(200);
  });
});

describe("draft cost recording (brief feature 4: record usage and cost)", () => {
  async function adminToken() {
    const { hashPassword } = await import("../../src/auth/password.js");
    await rawDb.platformAdmin.create({ data: { email: "admin@cost.test", passwordHash: await hashPassword("Admin-Pass-123456") } });
    const res = await app.inject({ method: "POST", url: "/admin/auth/login", payload: { email: "admin@cost.test", password: "Admin-Pass-123456" } });
    return res.json().accessToken as string;
  }

  it("stores the estimated cost of each draft at the default list prices (184 in + 88 out = 178 micro-USD)", async () => {
    mocks.generate.mockResolvedValue({ text: "Hello.", promptTokens: 184, completionTokens: 88 });
    const org = await signup("owner@cost1.test", "Cost Org 1");
    const ticketId = await createTicket(org.accessToken);

    expect((await draft(org.accessToken, ticketId)).statusCode).toBe(200);

    const event = await rawDb.aiUsageEvent.findFirstOrThrow({ where: { organizationId: org.organization.id } });
    expect(event.estimatedCostMicroUsd).toBe(178);
    expect(event.promptTokens).toBe(184);
    expect(event.completionTokens).toBe(88);
  });

  it("a failed draft records no cost (its reservation is refunded)", async () => {
    mocks.generate.mockRejectedValue(new Error("Gemini returned HTTP 503"));
    const org = await signup("owner@cost2.test", "Cost Org 2");
    const ticketId = await createTicket(org.accessToken);

    expect((await draft(org.accessToken, ticketId)).statusCode).toBe(502);

    const sum = await rawDb.aiUsageEvent.aggregate({ _sum: { estimatedCostMicroUsd: true } });
    expect(sum._sum.estimatedCostMicroUsd).toBeNull();
  });

  it("the admin sees cost per organization (list and detail) and this month's platform total", async () => {
    mocks.generate.mockResolvedValue({ text: "Hello.", promptTokens: 184, completionTokens: 88 });
    const org = await signup("owner@cost3.test", "Cost Org 3");
    const ticketId = await createTicket(org.accessToken);
    await draft(org.accessToken, ticketId);
    await draft(org.accessToken, ticketId);
    const token = await adminToken();
    const auth = { authorization: `Bearer ${token}` };

    const detail = await app.inject({ method: "GET", url: `/admin/organizations/${org.organization.id}`, headers: auth });
    expect(detail.json().organization.aiDraftsUsedThisMonth).toBe(2);
    expect(detail.json().organization.aiCostThisMonthMicroUsd).toBe(356);

    const list = await app.inject({ method: "GET", url: "/admin/organizations", headers: auth });
    const row = list.json().organizations.find((o: { id: string }) => o.id === org.organization.id);
    expect(row.aiCostThisMonthMicroUsd).toBe(356);

    const settings = await app.inject({ method: "GET", url: "/admin/settings/ai", headers: auth });
    expect(settings.json().usageThisMonth).toEqual({ drafts: 2, costMicroUsd: 356, promptTokens: 368, completionTokens: 176 });
  });

  it("changing the prices in the admin panel changes what later drafts are estimated at", async () => {
    mocks.generate.mockResolvedValue({ text: "Hello.", promptTokens: 1000, completionTokens: 1000 });
    const org = await signup("owner@cost4.test", "Cost Org 4");
    const ticketId = await createTicket(org.accessToken);
    const token = await adminToken();
    const auth = { authorization: `Bearer ${token}` };

    // $1.00 in and $2.00 out per 1M tokens.
    const patch = await app.inject({
      method: "PATCH",
      url: "/admin/settings/ai",
      headers: auth,
      payload: { aiInputPriceMicroUsdPerMTok: 1_000_000, aiOutputPriceMicroUsdPerMTok: 2_000_000 }
    });
    expect(patch.statusCode).toBe(200);
    expect(patch.json().settings).toMatchObject({ aiInputPriceMicroUsdPerMTok: 1_000_000, aiOutputPriceMicroUsdPerMTok: 2_000_000 });

    await draft(org.accessToken, ticketId);
    const event = await rawDb.aiUsageEvent.findFirstOrThrow({ where: { organizationId: org.organization.id } });
    expect(event.estimatedCostMicroUsd).toBe(3000); // 1000 * $1 / 1M + 1000 * $2 / 1M = $0.003
  });

  it("rejects a negative, fractional or absurd price", async () => {
    const token = await adminToken();
    const auth = { authorization: `Bearer ${token}` };
    for (const bad of [{ aiInputPriceMicroUsdPerMTok: -1 }, { aiOutputPriceMicroUsdPerMTok: 1.5 }, { aiInputPriceMicroUsdPerMTok: 9_999_999_999 }]) {
      const res = await app.inject({ method: "PATCH", url: "/admin/settings/ai", headers: auth, payload: bad });
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
    }
  });
});

describe("choosing the AI model in the admin panel", () => {
  // Creates the platform admin on first use (the table is emptied before each test).
  async function adminAuth() {
    const { hashPassword } = await import("../../src/auth/password.js");
    await rawDb.platformAdmin.create({ data: { email: "admin@model.test", passwordHash: await hashPassword("Admin-Pass-123456") } });
    const res = await app.inject({ method: "POST", url: "/admin/auth/login", payload: { email: "admin@model.test", password: "Admin-Pass-123456" } });
    return { authorization: `Bearer ${res.json().accessToken as string}` };
  }
  const patch = async (auth: { authorization: string }, payload: Record<string, unknown>) =>
    app.inject({ method: "PATCH", url: "/admin/settings/ai", headers: auth, payload });

  it("the settings response carries the provider and model lists the dropdowns are built from", async () => {
    const auth = await adminAuth();
    const res = await app.inject({ method: "GET", url: "/admin/settings/ai", headers: auth });
    const { options, settings } = res.json();
    expect(options.providers).toEqual([{ id: "gemini", label: "Google Gemini" }]);
    expect(options.models.gemini).toContain("gemini-3.1-flash-lite");
    expect(options.models.gemini.length).toBeGreaterThan(1);
    expect(options.models.gemini).toContain(settings.aiModel); // the default is selectable
  });

  it("an organization sees the model the admin chose, and its next draft actually uses it", async () => {
    const org = await signup("owner@model1.test", "Model Org 1");
    const ticketId = await createTicket(org.accessToken);
    const auth = await adminAuth();

    const before = await app.inject({ method: "GET", url: "/billing/plan", headers: { authorization: `Bearer ${org.accessToken}` } });
    expect(before.json().aiModel).toBe("gemini-3.1-flash-lite");

    const changed = await patch(auth, { aiModel: "gemini-3.5-flash-lite" });
    expect(changed.statusCode).toBe(200);
    expect(changed.json().settings.aiModel).toBe("gemini-3.5-flash-lite");

    const after = await app.inject({ method: "GET", url: "/billing/plan", headers: { authorization: `Bearer ${org.accessToken}` } });
    expect(after.json().aiModel).toBe("gemini-3.5-flash-lite");

    expect((await draft(org.accessToken, ticketId)).statusCode).toBe(200);
    const [, modelUsed] = mocks.generate.mock.calls[0] as [unknown, string];
    expect(modelUsed).toBe("gemini-3.5-flash-lite");
    const event = await rawDb.aiUsageEvent.findFirstOrThrow({ where: { organizationId: org.organization.id } });
    expect(event.model).toBe("gemini-3.5-flash-lite");
  });

  it("the change applies to every organization, not just one", async () => {
    const a = await signup("owner@model2a.test", "Model Org 2A");
    const b = await signup("owner@model2b.test", "Model Org 2B");
    await patch(await adminAuth(), { aiModel: "gemini-flash-lite-latest" });
    for (const org of [a, b]) {
      const plan = await app.inject({ method: "GET", url: "/billing/plan", headers: { authorization: `Bearer ${org.accessToken}` } });
      expect(plan.json().aiModel).toBe("gemini-flash-lite-latest");
    }
  });

  it("refuses a model that is not in the list, and keeps the old one", async () => {
    const auth = await adminAuth();
    const res = await patch(auth, { aiModel: "gpt-9-imaginary" });
    expect(res.statusCode).toBe(400);
    expect(res.json().details.aiModel[0]).toMatch(/not an available model/);
    const settings = await app.inject({ method: "GET", url: "/admin/settings/ai", headers: auth });
    expect(settings.json().settings.aiModel).toBe("gemini-3.1-flash-lite");
  });

  it("refuses an unknown provider, even with a listed model name", async () => {
    const auth = await adminAuth();
    expect((await patch(auth, { aiProvider: "openai" })).statusCode).toBe(400);
    expect((await patch(auth, { aiProvider: "openai", aiModel: "gemini-3.1-flash-lite" })).statusCode).toBe(400);
  });

  it("accepts the provider and model together when they are a listed pair", async () => {
    const res = await patch(await adminAuth(), { aiProvider: "gemini", aiModel: "gemini-3.1-flash-lite-preview" });
    expect(res.statusCode).toBe(200);
    expect(res.json().settings).toMatchObject({ aiProvider: "gemini", aiModel: "gemini-3.1-flash-lite-preview" });
  });

  it("still lets the admin change only the prices when an older, unlisted model is stored", async () => {
    // A model name saved before this list existed must not lock the admin out of editing other settings.
    await rawDb.platformSetting.upsert({
      where: { id: "singleton" },
      update: { aiModel: "gemini-2.5-flash" },
      create: { id: "singleton", aiModel: "gemini-2.5-flash" }
    });
    const res = await patch(await adminAuth(), { aiInputPriceMicroUsdPerMTok: 300_000 });
    expect(res.statusCode).toBe(200);
    expect(res.json().settings.aiModel).toBe("gemini-2.5-flash");
  });

  it("requires the platform admin: a customer token cannot change the model", async () => {
    const org = await signup("owner@model3.test", "Model Org 3");
    const res = await app.inject({
      method: "PATCH",
      url: "/admin/settings/ai",
      headers: { authorization: `Bearer ${org.accessToken}` },
      payload: { aiModel: "gemini-3.5-flash-lite" }
    });
    expect([401, 403]).toContain(res.statusCode);
  });
});
