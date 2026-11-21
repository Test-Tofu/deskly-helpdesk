import Stripe from "stripe";
import { env } from "../env.js";

/**
 * Lazily constructed, not a module-level singleton created at import time —
 * STRIPE_SECRET_KEY is optional (see env.ts) so a from-scratch clone can run
 * every other feature and the whole non-billing test suite without a
 * Stripe account at all. Constructing eagerly would mean importing this
 * module (which src/app.ts does unconditionally) throws for everyone who
 * hasn't set it up yet; calling this function is deferred to the one
 * request that actually needs it, inside src/billing/routes.ts.
 */
let client: Stripe | null = null;

export function getStripeClient(): Stripe {
  if (!env.STRIPE_SECRET_KEY) {
    throw new BillingNotConfiguredError();
  }
  client ??= new Stripe(env.STRIPE_SECRET_KEY);
  return client;
}

/** Thrown by getStripeClient()/getProPriceId() — routes catch this and return a clear 503, not a crash. */
export class BillingNotConfiguredError extends Error {
  constructor() {
    super("Billing isn't configured on this server yet (missing Stripe credentials).");
    this.name = "BillingNotConfiguredError";
  }
}

export function getProPriceId(): string {
  if (!env.STRIPE_PRICE_ID_PRO) {
    throw new BillingNotConfiguredError();
  }
  return env.STRIPE_PRICE_ID_PRO;
}

/**
 * Only for tests — resets the memoized client so a test that stubs
 * STRIPE_SECRET_KEY and re-imports env doesn't inherit a client built
 * against a different (or absent) key from an earlier test file.
 */
export function _resetStripeClientForTests(): void {
  client = null;
}
