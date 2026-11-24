import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext.js";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { Button } from "../components/Button.js";
import { Alert } from "../components/Alert.js";
import { Badge } from "../components/Badge.js";
import { dashboardNavItems } from "../components/Sidebar.js";
import { getBillingPlan, startCheckout, downgradeToFree, type BillingPlan } from "../lib/billing.js";
import { loadSession } from "../lib/tokens.js";

function UsageBar({ used, limit }: { used: number; limit: number }) {
  const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const isNearLimit = percent >= 90;
  return (
    <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-100">
      <div
        className={`h-full rounded-full transition-all ${isNearLimit ? "bg-amber-500" : "bg-deskly-500"}`}
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}

const STATUS_BADGE: Record<BillingPlan["subscriptionStatus"], "success" | "warning" | "danger"> = {
  ACTIVE: "success",
  PAST_DUE: "warning",
  CANCELED: "danger"
};

/**
 * Feature list item 5. Upgrade goes through a real Stripe Checkout
 * redirect (test mode) — the plan/limits only actually change once the
 * webhook fires (docs/decisions.md), so this page re-fetches on mount AND
 * after landing back here with ?checkout=success, rather than optimistically
 * flipping to Pro before the webhook has necessarily landed.
 */
export function BillingPage() {
  const { user } = useAuth();
  const canManageBilling = user?.role === "OWNER";
  const accessToken = loadSession()?.accessToken ?? "";
  const [searchParams, setSearchParams] = useSearchParams();

  const [plan, setPlan] = useState<BillingPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isUpgrading, setIsUpgrading] = useState(false);
  const [isDowngrading, setIsDowngrading] = useState(false);

  const load = useCallback(() => {
    setError(null);
    getBillingPlan(accessToken)
      .then(setPlan)
      .catch((err) => setError(err instanceof Error ? err.message : "Could not load your plan."));
  }, [accessToken]);

  useEffect(() => {
    load();
  }, [load]);

  const checkoutResult = searchParams.get("checkout");

  async function handleUpgrade() {
    setIsUpgrading(true);
    setError(null);
    try {
      const url = await startCheckout(accessToken);
      window.location.href = url;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start checkout.");
      setIsUpgrading(false);
    }
  }

  async function handleDowngrade() {
    setIsDowngrading(true);
    setError(null);
    try {
      const updated = await downgradeToFree(accessToken);
      setPlan((prev) => (prev ? { ...prev, ...updated } : prev));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not downgrade.");
    } finally {
      setIsDowngrading(false);
    }
  }

  function dismissCheckoutBanner() {
    const next = new URLSearchParams(searchParams);
    next.delete("checkout");
    setSearchParams(next, { replace: true });
  }

  return (
    <AppShell navItems={dashboardNavItems}>
      <PageHeader title="Plan & Billing" subtitle="See your plan, usage, and upgrade or downgrade." />

      {checkoutResult === "success" ? (
        <div className="mb-4">
          <Alert variant="info">
            Checkout complete — your plan updates as soon as Stripe confirms it (usually within a few seconds).{" "}
            <button type="button" onClick={dismissCheckoutBanner} className="font-medium underline">
              Dismiss
            </button>
          </Alert>
        </div>
      ) : checkoutResult === "canceled" ? (
        <div className="mb-4">
          <Alert variant="info">
            Checkout canceled. You're still on your current plan.{" "}
            <button type="button" onClick={dismissCheckoutBanner} className="font-medium underline">
              Dismiss
            </button>
          </Alert>
        </div>
      ) : null}

      {error ? (
        <div className="mb-4">
          <Alert variant="error">{error}</Alert>
        </div>
      ) : null}

      {plan ? (
        <>
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-slate-500">Current plan</p>
                <p className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">
                  {plan.plan === "PRO" ? "Pro" : "Free"}
                </p>
              </div>
              <Badge variant={STATUS_BADGE[plan.subscriptionStatus]}>{plan.subscriptionStatus}</Badge>
            </div>

            {canManageBilling ? (
              <div className="mt-5">
                {plan.plan === "FREE" ? (
                  <Button onClick={handleUpgrade} isLoading={isUpgrading}>
                    Upgrade to Pro
                  </Button>
                ) : (
                  <Button variant="secondary" onClick={handleDowngrade} isLoading={isDowngrading}>
                    Downgrade to Free
                  </Button>
                )}
              </div>
            ) : null}
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-slate-500">Seats</p>
                <p className="text-sm font-semibold text-slate-900">
                  {plan.seatsUsed} / {plan.seatLimit}
                </p>
              </div>
              <UsageBar used={plan.seatsUsed} limit={plan.seatLimit} />
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-slate-500">AI drafts this month</p>
                <p className="text-sm font-semibold text-slate-900">
                  {plan.aiDraftsUsedThisMonth} / {plan.aiDraftLimit}
                </p>
              </div>
              <UsageBar used={plan.aiDraftsUsedThisMonth} limit={plan.aiDraftLimit} />
              {plan.aiModel ? (
                <p className="mt-3 text-xs text-slate-500">
                  AI model used for drafts: <span className="font-medium text-slate-700">{plan.aiModel}</span>
                </p>
              ) : null}
            </div>
          </div>
        </>
      ) : !error ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : null}
    </AppShell>
  );
}
