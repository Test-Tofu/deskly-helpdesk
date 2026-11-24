import type { FastifyInstance } from "fastify";
import type Stripe from "stripe";
import { forOrg, rawDb } from "../db.js";
import { authenticate } from "../middleware/authenticate.js";
import { requireRole } from "../middleware/requireRole.js";
import { getStripeClient, getProPriceId, BillingNotConfiguredError } from "./stripeClient.js";
import { PLAN_LIMITS } from "./plans.js";
import { countedDraftsWhere } from "../ai/usage.js";
import { recordEvent } from "../lib/auditLog.js";
import { env } from "../env.js";
import { DEFAULT_AI_MODEL } from "../ai/models.js";

/**
 * Stripe's subscription.status has more values than our SubscriptionStatus
 * enum — collapsed here rather than widening the enum to match Stripe 1:1,
 * since nothing in this app currently needs to distinguish e.g. "trialing"
 * from "active" (we don't offer a trial) or "incomplete" from "past_due"
 * (both mean "can't currently access the paid tier, payment's the reason").
 */
function mapStripeStatus(status: Stripe.Subscription.Status): "ACTIVE" | "PAST_DUE" | "CANCELED" {
  switch (status) {
    case "active":
    case "trialing":
      return "ACTIVE";
    case "past_due":
    case "unpaid":
    case "incomplete":
      return "PAST_DUE";
    default:
      // "canceled" | "incomplete_expired" | "paused"
      return "CANCELED";
  }
}

function billingNotConfiguredResponse(reply: { code: (n: number) => { send: (b: unknown) => unknown } }) {
  return reply.code(503).send({ error: "Billing isn't configured on this server yet." });
}

/**
 * The one place that turns a Stripe subscription's REAL status into our
 * plan/limits. Used by both `checkout.session.completed` and
 * `customer.subscription.updated` — not just to avoid duplicating the
 * if/else, but because `checkout.session.completed` firing is NOT proof of
 * payment on its own: a subscription-mode Checkout Session can complete
 * while the subscription itself is still `incomplete` (3D Secure, an async
 * payment method), and Stripe's own docs call this out. Granting Pro
 * unconditionally on that event would hand out paid access before payment
 * is confirmed. Routing both events through this function means whichever
 * one actually carries `status: "active"` is the one that grants Pro —
 * and if `checkout.session.completed` fires first with `incomplete`, the
 * later `customer.subscription.updated` (once the payment confirms) now
 * correctly upgrades the org too, which the original handler never did.
 */
async function syncSubscriptionStatus(organizationId: string, subscription: Stripe.Subscription): Promise<void> {
  const status = mapStripeStatus(subscription.status);
  if (status === "ACTIVE") {
    await rawDb.organization.update({
      where: { id: organizationId },
      data: {
        plan: "PRO",
        subscriptionStatus: "ACTIVE",
        seatLimit: PLAN_LIMITS.PRO.seatLimit,
        aiDraftLimit: PLAN_LIMITS.PRO.aiDraftLimit
      }
    });
  } else {
    await rawDb.organization.update({ where: { id: organizationId }, data: { subscriptionStatus: status } });
  }
}

/**
 * Feature list item 5. Webhook is the source of truth for anything that
 * happens on Stripe's own hosted pages (checkout completing, a renewal
 * failing) — we have no synchronous response to read state from there.
 * Downgrade is different: it's an API call WE make, so we already hold
 * Stripe's authoritative response the moment `subscriptions.cancel()`
 * returns and update our own row from it directly, instead of making the
 * owner wait on an async webhook round-trip for their own action to take
 * effect (docs/decisions.md).
 */
export async function registerBillingRoutes(app: FastifyInstance): Promise<void> {
  // --- Webhook: public (Stripe calls this, not a logged-in user), and ------
  // --- needs the RAW request body to verify Stripe's signature — Fastify's
  // --- default JSON parsing would hand us an already-parsed object with no
  // --- byte-exact body left to verify against. Scoped to its own register()
  // --- so this raw-body content-type parser applies to this route alone,
  // --- never to the rest of the app's normal JSON routes.
  await app.register(async (webhookScope) => {
    webhookScope.addContentTypeParser("application/json", { parseAs: "buffer" }, (_req, body, done) => {
      done(null, body);
    });

    webhookScope.post("/billing/webhook", async (req, reply) => {
      if (!env.STRIPE_WEBHOOK_SECRET) {
        return billingNotConfiguredResponse(reply);
      }
      let stripe: Stripe;
      try {
        stripe = getStripeClient();
      } catch (err) {
        if (err instanceof BillingNotConfiguredError) return billingNotConfiguredResponse(reply);
        throw err;
      }

      const signature = req.headers["stripe-signature"];
      if (typeof signature !== "string") {
        return reply.code(400).send({ error: "Missing Stripe-Signature header" });
      }

      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(req.body as Buffer, signature, env.STRIPE_WEBHOOK_SECRET);
      } catch {
        return reply.code(400).send({ error: "Invalid webhook signature" });
      }

      switch (event.type) {
        case "checkout.session.completed": {
          const session = event.data.object as Stripe.Checkout.Session;
          const organizationId = session.metadata?.organizationId;
          if (!organizationId) break;

          const customerId = typeof session.customer === "string" ? session.customer : session.customer?.id;
          const subscriptionId =
            typeof session.subscription === "string" ? session.subscription : session.subscription?.id;
          await rawDb.organization.update({
            where: { id: organizationId },
            data: { stripeCustomerId: customerId, stripeSubscriptionId: subscriptionId }
          });

          if (subscriptionId) {
            // Retrieve the subscription's REAL status rather than trusting
            // "the checkout session completed" to mean "payment succeeded"
            // — see syncSubscriptionStatus's comment.
            const subscription = await stripe.subscriptions.retrieve(subscriptionId);
            await syncSubscriptionStatus(organizationId, subscription);
          }

          await recordEvent({ level: "info", message: "Checkout completed, subscription status synced", organizationId });
          break;
        }
        case "customer.subscription.updated": {
          const subscription = event.data.object as Stripe.Subscription;
          const org = await rawDb.organization.findFirst({ where: { stripeSubscriptionId: subscription.id } });
          if (!org) break;
          await syncSubscriptionStatus(org.id, subscription);
          break;
        }
        case "customer.subscription.deleted": {
          const subscription = event.data.object as Stripe.Subscription;
          const org = await rawDb.organization.findFirst({ where: { stripeSubscriptionId: subscription.id } });
          if (!org) break;
          await rawDb.organization.update({
            where: { id: org.id },
            data: {
              plan: "FREE",
              subscriptionStatus: "CANCELED",
              seatLimit: PLAN_LIMITS.FREE.seatLimit,
              aiDraftLimit: PLAN_LIMITS.FREE.aiDraftLimit,
              stripeSubscriptionId: null
            }
          });
          await recordEvent({ level: "info", message: "Subscription canceled; organization back on Free", organizationId: org.id });
          break;
        }
        default:
          // Plenty of other event types exist (invoices, payment methods,
          // disputes); none of them change plan/seat/usage state, so there's
          // nothing for this handler to do with them.
          break;
      }

      return reply.code(200).send({ received: true });
    });
  });

  // --- Authenticated tenant routes. ----------------------------------------
  await app.register(async (scoped) => {
    scoped.addHook("preHandler", authenticate);

    // Every role can see the plan (it's informational), not just OWNER.
    scoped.get("/billing/plan", async (req, reply) => {
      const { organizationId } = req.tenantUser!;
      const org = await rawDb.organization.findUniqueOrThrow({ where: { id: organizationId } });
      const db = forOrg(organizationId);
      const [seatsUsed, aiDraftsUsedThisMonth, platformSettings] = await Promise.all([
        db.user.count(),
        db.aiUsageEvent.count({ where: countedDraftsWhere() }),
        // Platform-wide, not per organization: what the admin picked is what every org's drafts use.
        rawDb.platformSetting.findUnique({ where: { id: "singleton" } })
      ]);
      return reply.send({
        plan: org.plan,
        subscriptionStatus: org.subscriptionStatus,
        seatLimit: org.seatLimit,
        seatsUsed,
        aiDraftLimit: org.aiDraftLimit,
        aiDraftsUsedThisMonth,
        aiModel: platformSettings?.aiModel ?? DEFAULT_AI_MODEL
      });
    });

    // Upgrade/downgrade are owner-only, per definition-of-done.md #11
    // ("as an agent, try ... billing ... and be refused").
    await scoped.register(async (billingAdmin) => {
      billingAdmin.addHook("preHandler", requireRole("OWNER"));

      // Both routes below take no body — but a client that still sends
      // `Content-Type: application/json` on a bodyless POST (this app's
      // own frontend/src/lib/billing.ts does, and so do plenty of fetch
      // wrappers in the wild) hits Fastify's default JSON parser rejecting
      // an empty body outright (FST_ERR_CTP_EMPTY_JSON_BODY) before the
      // request ever reaches the handler — caught live via
      // scripts/verify-e2e.sh, not by the mocked integration tests, since
      // `app.inject()` without a `payload` doesn't set that header the way
      // a real browser fetch does. Scoped to this encapsulation only, so
      // it never weakens body validation on any other route.
      billingAdmin.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
        if (!body) {
          done(null, {});
          return;
        }
        try {
          done(null, JSON.parse(body as string));
        } catch (err) {
          done(err as Error, undefined);
        }
      });

      billingAdmin.post("/billing/checkout-session", async (req, reply) => {
        let stripe: Stripe;
        let priceId: string;
        try {
          stripe = getStripeClient();
          priceId = getProPriceId();
        } catch (err) {
          if (err instanceof BillingNotConfiguredError) return billingNotConfiguredResponse(reply);
          throw err;
        }

        const { organizationId } = req.tenantUser!;
        const org = await rawDb.organization.findUniqueOrThrow({ where: { id: organizationId } });
        if (org.plan === "PRO" && org.subscriptionStatus === "ACTIVE") {
          return reply.code(409).send({ error: "This organization is already on the Pro plan" });
        }

        let customerId = org.stripeCustomerId;
        if (!customerId) {
          const customer = await stripe.customers.create({ metadata: { organizationId } });
          customerId = customer.id;
          await rawDb.organization.update({ where: { id: organizationId }, data: { stripeCustomerId: customerId } });
        } else {
          // Guards against starting a SECOND subscription while an earlier
          // checkout attempt is still open (two tabs on /billing, a slow
          // redirect prompting a retry) — the plan===PRO check above only
          // catches a PREVIOUSLY COMPLETED upgrade, not one still in
          // flight. If the owner finishes both, Stripe ends up charging
          // for two active subscriptions on one customer.
          const openSessions = await stripe.checkout.sessions.list({ customer: customerId, status: "open", limit: 1 });
          if (openSessions.data.length > 0) {
            return reply
              .code(409)
              .send({ error: "A checkout session is already in progress. Finish it, or wait for it to expire, before starting another." });
          }
        }

        const frontendOrigin = env.CORS_ORIGIN.split(",")[0];
        const session = await stripe.checkout.sessions.create({
          mode: "subscription",
          customer: customerId,
          line_items: [{ price: priceId, quantity: 1 }],
          success_url: `${frontendOrigin}/billing?checkout=success`,
          cancel_url: `${frontendOrigin}/billing?checkout=canceled`,
          // The webhook has no other reliable way to map a brand-new
          // Checkout Session back to our organization — the customer was
          // JUST created above, so stripeCustomerId alone (already saved)
          // would also work, but metadata is the documented Stripe-
          // recommended way to round-trip your own id through a session.
          metadata: { organizationId }
        });

        return reply.send({ url: session.url });
      });

      billingAdmin.post("/billing/downgrade", async (req, reply) => {
        const { organizationId } = req.tenantUser!;
        const org = await rawDb.organization.findUniqueOrThrow({ where: { id: organizationId } });
        if (org.plan === "FREE") {
          return reply.code(409).send({ error: "This organization is already on the Free plan" });
        }

        if (org.stripeSubscriptionId) {
          let stripe: Stripe;
          try {
            stripe = getStripeClient();
          } catch (err) {
            if (err instanceof BillingNotConfiguredError) return billingNotConfiguredResponse(reply);
            throw err;
          }

          try {
            await stripe.subscriptions.cancel(org.stripeSubscriptionId);
          } catch (err) {
            // The subscription may already be canceled on Stripe's side
            // (e.g. canceled directly in the Stripe dashboard, or the
            // `customer.subscription.deleted` webhook just hasn't arrived
            // yet) — Stripe's API throws rather than no-op-ing. Either way
            // the end state we want is the same: this org back on Free.
            // Not shouldn't-happen data corruption, just Stripe already
            // agreeing with us; log it and proceed to resync instead of
            // 500ing on an inconsistency that isn't actually a problem.
            await recordEvent({
              level: "warn",
              message: "Stripe subscription cancel failed during downgrade (continuing to resync to Free)",
              organizationId,
              context: { err: String(err) }
            });
          }
        }

        const updated = await rawDb.organization.update({
          where: { id: organizationId },
          data: {
            plan: "FREE",
            subscriptionStatus: "CANCELED",
            seatLimit: PLAN_LIMITS.FREE.seatLimit,
            aiDraftLimit: PLAN_LIMITS.FREE.aiDraftLimit,
            stripeSubscriptionId: null
          }
        });

        await recordEvent({ level: "info", message: "Organization downgraded to Free", organizationId });

        const db = forOrg(organizationId);
        const [seatsUsed, aiDraftsUsedThisMonth] = await Promise.all([
          db.user.count(),
          db.aiUsageEvent.count({ where: countedDraftsWhere() })
        ]);

        return reply.send({
          plan: updated.plan,
          subscriptionStatus: updated.subscriptionStatus,
          seatLimit: updated.seatLimit,
          seatsUsed,
          aiDraftLimit: updated.aiDraftLimit,
          aiDraftsUsedThisMonth
        });
      });
    });
  });
}

export { mapStripeStatus };
