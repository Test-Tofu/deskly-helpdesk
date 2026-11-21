import { describe, it, expect } from "vitest";
import { mapStripeStatus } from "../../src/billing/routes.js";
import { PLAN_LIMITS } from "../../src/billing/plans.js";

describe("mapStripeStatus()", () => {
  it.each([
    ["active", "ACTIVE"],
    ["trialing", "ACTIVE"],
    ["past_due", "PAST_DUE"],
    ["unpaid", "PAST_DUE"],
    ["incomplete", "PAST_DUE"],
    ["canceled", "CANCELED"],
    ["incomplete_expired", "CANCELED"],
    ["paused", "CANCELED"]
  ] as const)("maps Stripe status %s to %s", (stripeStatus, expected) => {
    expect(mapStripeStatus(stripeStatus)).toBe(expected);
  });
});

describe("PLAN_LIMITS", () => {
  it("matches the feature list exactly: free is 50 drafts/3 seats, pro is 1000 drafts/25 seats", () => {
    expect(PLAN_LIMITS.FREE).toEqual({ seatLimit: 3, aiDraftLimit: 50 });
    expect(PLAN_LIMITS.PRO).toEqual({ seatLimit: 25, aiDraftLimit: 1000 });
  });
});
