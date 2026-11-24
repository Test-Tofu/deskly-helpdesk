import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { BillingPage } from "./BillingPage.js";
import { saveSession } from "../lib/tokens.js";
import * as api from "../lib/api.js";
import * as billing from "../lib/billing.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return { ...actual, getMe: vi.fn(), pingAdminSession: vi.fn() };
});

vi.mock("../lib/billing.js", async () => {
  const actual = await vi.importActual<typeof billing>("../lib/billing.js");
  return { ...actual, getBillingPlan: vi.fn(), startCheckout: vi.fn(), downgradeToFree: vi.fn() };
});

function renderBilling(initialPath = "/billing") {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[initialPath]}>
        <BillingPage />
      </MemoryRouter>
    </AuthProvider>
  );
}

function mockMe(role: "OWNER" | "AGENT") {
  vi.mocked(api.getMe).mockResolvedValue({
    status: "ok",
    data: { user: { id: "u1", email: "me@a.test", role, organizationId: "o1" } }
  });
}

const freePlan: billing.BillingPlan = {
  plan: "FREE",
  subscriptionStatus: "ACTIVE",
  seatLimit: 3,
  seatsUsed: 1,
  aiDraftLimit: 50,
  aiDraftsUsedThisMonth: 10,
  aiModel: "gemini-3.5-flash-lite"
};

const proPlan: billing.BillingPlan = {
  plan: "PRO",
  subscriptionStatus: "ACTIVE",
  seatLimit: 25,
  seatsUsed: 5,
  aiDraftLimit: 1000,
  aiDraftsUsedThisMonth: 200
};

describe("<BillingPage />", () => {
  beforeEach(() => {
    localStorage.clear();
    saveSession({ accessToken: "a", refreshToken: "b", kind: "tenant" });
    vi.mocked(billing.getBillingPlan).mockReset();
    vi.mocked(billing.startCheckout).mockReset();
    vi.mocked(billing.downgradeToFree).mockReset();
  });

  it("shows the current plan, status, and usage", async () => {
    mockMe("OWNER");
    vi.mocked(billing.getBillingPlan).mockResolvedValue(freePlan);
    renderBilling();

    expect(await screen.findByText("Free")).toBeInTheDocument();
    expect(screen.getByText("ACTIVE")).toBeInTheDocument();
    expect(screen.getByText("1 / 3")).toBeInTheDocument();
    expect(screen.getByText("10 / 50")).toBeInTheDocument();
    expect(screen.getByText("gemini-3.5-flash-lite")).toBeInTheDocument();
  });

  it("shows Upgrade to Pro for an OWNER on the Free plan", async () => {
    mockMe("OWNER");
    vi.mocked(billing.getBillingPlan).mockResolvedValue(freePlan);
    renderBilling();

    expect(await screen.findByRole("button", { name: /upgrade to pro/i })).toBeInTheDocument();
  });

  it("shows Downgrade to Free for an OWNER on the Pro plan", async () => {
    mockMe("OWNER");
    vi.mocked(billing.getBillingPlan).mockResolvedValue(proPlan);
    renderBilling();

    expect(await screen.findByRole("button", { name: /downgrade to free/i })).toBeInTheDocument();
  });

  it("hides the upgrade/downgrade button for an AGENT", async () => {
    mockMe("AGENT");
    vi.mocked(billing.getBillingPlan).mockResolvedValue(freePlan);
    renderBilling();

    await screen.findByText("Free");
    expect(screen.queryByRole("button", { name: /upgrade to pro/i })).not.toBeInTheDocument();
  });

  it("clicking Upgrade to Pro calls startCheckout and redirects the browser to the returned url", async () => {
    mockMe("OWNER");
    vi.mocked(billing.getBillingPlan).mockResolvedValue(freePlan);
    vi.mocked(billing.startCheckout).mockResolvedValue("https://checkout.stripe.com/test");

    // jsdom doesn't implement real navigation — stub the setter so the
    // redirect (an ordinary browser navigation to Stripe's hosted page,
    // not a react-router route) can be asserted without a console error.
    const originalLocation = window.location;
    const hrefSetter = vi.fn();
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, set href(url: string) { hrefSetter(url); } }
    });

    try {
      renderBilling();
      const user = userEvent.setup();
      await user.click(await screen.findByRole("button", { name: /upgrade to pro/i }));
      await waitFor(() => expect(hrefSetter).toHaveBeenCalledWith("https://checkout.stripe.com/test"));
    } finally {
      Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    }
  });

  it("clicking Downgrade to Free calls downgradeToFree and updates the shown plan", async () => {
    mockMe("OWNER");
    vi.mocked(billing.getBillingPlan).mockResolvedValue(proPlan);
    vi.mocked(billing.downgradeToFree).mockResolvedValue({ plan: "FREE", subscriptionStatus: "CANCELED", seatLimit: 3, seatsUsed: 5, aiDraftLimit: 50, aiDraftsUsedThisMonth: 200 });
    renderBilling();

    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /downgrade to free/i }));

    expect(await screen.findByText("Free")).toBeInTheDocument();
    expect(billing.downgradeToFree).toHaveBeenCalledWith("a");
  });

  it("shows a success banner after returning from Stripe checkout", async () => {
    mockMe("OWNER");
    vi.mocked(billing.getBillingPlan).mockResolvedValue(freePlan);
    renderBilling("/billing?checkout=success");

    expect(await screen.findByText(/checkout complete/i)).toBeInTheDocument();
  });

  it("shows a canceled banner if checkout was canceled", async () => {
    mockMe("OWNER");
    vi.mocked(billing.getBillingPlan).mockResolvedValue(freePlan);
    renderBilling("/billing?checkout=canceled");

    expect(await screen.findByText(/checkout canceled/i)).toBeInTheDocument();
  });

  it("surfaces an error if the plan fails to load", async () => {
    mockMe("OWNER");
    vi.mocked(billing.getBillingPlan).mockRejectedValue(new billing.ApiError(500, "Something went wrong"));
    renderBilling();

    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
  });
});
