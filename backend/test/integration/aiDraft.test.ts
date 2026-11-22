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
