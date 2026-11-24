import { z } from "zod";

// Fail fast and loud on a bad/missing env var instead of limping along with
// `undefined` secrets (e.g. a JWT secret of "undefined" is a real failure
// mode of process.env lookups done without validation).
// A blank value (`KEY=` copied straight from .env.example) means "not set".
// Without this, `SENTRY_DSN=` failed `.url()` and the backend refused to start
// on a fresh clone, which is how a first-time reader would hit it.
const blankIsUnset = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  // Interface to bind. Behind nginx on the droplet set HOST=127.0.0.1 so the
  // API is reachable only through the proxy and never directly on :4000.
  HOST: z.string().min(1).default("0.0.0.0"),
  // How many reverse proxies sit in front (0 = none, 1 = nginx). The client
  // IP that rate limiting and lockout key on is read from X-Forwarded-For only
  // when this is above 0, and only from the right-hand end, so a caller cannot
  // forge it. A hop COUNT, never "true": "true" would trust a forged header.
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

  // Deliberately two independent secrets (see prisma/schema.prisma comment
  // on PlatformAdmin): a leaked tenant secret must never let an attacker
  // mint a working platform-admin token, and vice versa.
  JWT_TENANT_ACCESS_SECRET: z.string().min(32, "JWT_TENANT_ACCESS_SECRET must be at least 32 chars"),
  JWT_TENANT_REFRESH_SECRET: z.string().min(32, "JWT_TENANT_REFRESH_SECRET must be at least 32 chars"),
  JWT_ADMIN_ACCESS_SECRET: z.string().min(32, "JWT_ADMIN_ACCESS_SECRET must be at least 32 chars"),
  JWT_ADMIN_REFRESH_SECRET: z.string().min(32, "JWT_ADMIN_REFRESH_SECRET must be at least 32 chars"),

  CORS_ORIGIN: z.string().min(1).default("http://localhost:5173"),

  // No real email provider wired up yet (feature list allows showing the
  // invite/reset link "on screen or in the logs" instead). This flag makes
  // that an explicit, reviewable decision instead of a silent no-op.
  EMAIL_DELIVERY: z.enum(["console", "none"]).default("console"),

  // Stripe test-mode credentials (feature 5). STRIPE_SECRET_KEY and
  // STRIPE_WEBHOOK_SECRET are optional at the env-schema level — a
  // from-scratch clone can run every OTHER feature (and the full non-
  // billing test suite) without a Stripe account. src/billing/routes.ts
  // itself refuses every billing request with a clear error if they're
  // unset, instead of the server crashing to start at all.
  STRIPE_SECRET_KEY: z.preprocess(blankIsUnset, z.string().optional()),
  STRIPE_WEBHOOK_SECRET: z.preprocess(blankIsUnset, z.string().optional()),
  // A single recurring Price (monthly) for the PRO plan, created once in
  // the Stripe test dashboard. There's no Price for FREE — nothing is ever
  // charged for it, so there's nothing to check out into.
  STRIPE_PRICE_ID_PRO: z.preprocess(blankIsUnset, z.string().optional()),

  // Google AI Studio key for the AI draft feature (free tier, see
  // docs/decisions.md). Optional for the same reason as the Stripe keys:
  // every other feature runs without it, and POST /tickets/:id/draft
  // answers 503 with a clear message when it is unset.
  GEMINI_API_KEY: z.preprocess(blankIsUnset, z.string().optional()),

  // Sentry error alerting (feature 11). Optional like the other third-party
  // keys: with no DSN nothing is sent and everything else runs. Server errors
  // are still logged and shown on the admin Errors page either way.
  SENTRY_DSN: z.preprocess(blankIsUnset, z.string().url().optional()),
  // Shown in Sentry so staging and production errors do not mix.
  SENTRY_ENVIRONMENT: z.preprocess(blankIsUnset, z.string().min(1).optional()),
  // A git sha or version, so an issue can be tied to a deploy.
  SENTRY_RELEASE: z.preprocess(blankIsUnset, z.string().min(1).optional())
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    // Intentionally not pino here: this fires before the logger exists, and
    // must never be swallowed by a log level filter.
    // eslint-disable-next-line no-console
    console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
    process.exit(1);
  }
  return parsed.data;
}

export const env = loadEnv();
