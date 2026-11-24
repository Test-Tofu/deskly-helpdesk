import { fetchWithAuth } from "./session.js";

export type Plan = "FREE" | "PRO";
export type SubscriptionStatus = "ACTIVE" | "PAST_DUE" | "CANCELED";

export interface BillingPlan {
  plan: Plan;
  subscriptionStatus: SubscriptionStatus;
  seatLimit: number;
  seatsUsed: number;
  aiDraftLimit: number;
  aiDraftsUsedThisMonth: number;
  /** The model every organization's AI drafts use right now (chosen by the platform admin). Sent by GET /billing/plan. */
  aiModel?: string;
}

/** Thrown by every function below on a non-2xx response, carrying the status so callers can branch (e.g. 409 already-on-this-plan vs 503 not-configured). */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function authedFetch(path: string, accessToken: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchWithAuth(path, init, accessToken);
  } catch {
    throw new ApiError(0, "Could not reach the server. Is the backend running?");
  }

  const body = await res.json().catch(() => ({}) as Record<string, unknown>);
  if (!res.ok) {
    throw new ApiError(res.status, typeof body.error === "string" ? body.error : "Request failed");
  }
  return body;
}

export async function getBillingPlan(accessToken: string): Promise<BillingPlan> {
  return (await authedFetch("/billing/plan", accessToken)) as BillingPlan;
}

/** Returns the Stripe Checkout url to redirect the browser to. */
export async function startCheckout(accessToken: string): Promise<string> {
  const body = (await authedFetch("/billing/checkout-session", accessToken, { method: "POST" })) as { url: string };
  return body.url;
}

export async function downgradeToFree(accessToken: string): Promise<BillingPlan> {
  return (await authedFetch("/billing/downgrade", accessToken, { method: "POST" })) as BillingPlan;
}
