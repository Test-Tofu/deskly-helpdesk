import { describe, it, expect, vi, beforeEach } from "vitest";
import { getBillingPlan, startCheckout, downgradeToFree, ApiError } from "./billing.js";

function mockFetchOnce(status: number, body: unknown, ok = status >= 200 && status < 300) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok,
      status,
      json: () => Promise.resolve(body)
    } as Response)
  );
}

describe("getBillingPlan()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns the plan on success", async () => {
    mockFetchOnce(200, { plan: "FREE", subscriptionStatus: "ACTIVE", seatLimit: 3, seatsUsed: 1, aiDraftLimit: 50, aiDraftsUsedThisMonth: 0, aiModel: "gemini-3.1-flash-lite" });
    const plan = await getBillingPlan("token");
    expect(plan.plan).toBe("FREE");
    expect(plan.seatLimit).toBe(3);
    expect(plan.aiModel).toBe("gemini-3.1-flash-lite");
  });

  it("throws ApiError(401) for an invalid token", async () => {
    mockFetchOnce(401, { error: "Invalid or expired token" });
    await expect(getBillingPlan("bad-token")).rejects.toMatchObject({ status: 401 });
  });
});

describe("startCheckout()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns the Stripe checkout url", async () => {
    mockFetchOnce(200, { url: "https://checkout.stripe.com/test" });
    expect(await startCheckout("token")).toBe("https://checkout.stripe.com/test");
  });

  it("throws ApiError(403) for an agent", async () => {
    mockFetchOnce(403, { error: "You do not have permission to do that" });
    await expect(startCheckout("agent-token")).rejects.toMatchObject({ status: 403 });
  });

  it("throws ApiError(503) when billing isn't configured", async () => {
    mockFetchOnce(503, { error: "Billing isn't configured on this server yet." });
    await expect(startCheckout("token")).rejects.toMatchObject({ status: 503 });
  });
});

describe("downgradeToFree()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns the updated plan on success", async () => {
    mockFetchOnce(200, { plan: "FREE", subscriptionStatus: "CANCELED", seatLimit: 3, aiDraftLimit: 50 });
    const result = await downgradeToFree("token");
    expect(result.plan).toBe("FREE");
  });

  it("throws ApiError(409) when already on Free", async () => {
    mockFetchOnce(409, { error: "This organization is already on the Free plan" });
    await expect(downgradeToFree("token")).rejects.toBeInstanceOf(ApiError);
  });
});
