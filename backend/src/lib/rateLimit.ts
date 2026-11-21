import { env } from "../env.js";

/**
 * Per-route rate limit config for auth endpoints. In `test`, the limit is
 * effectively disabled (a large number, not literally infinite, so a real
 * runaway-loop bug would still eventually surface) — the integration suite
 * exercises dozens of signups/logins/resets in a few seconds against one
 * shared Fastify instance, which is exactly the traffic pattern this limit
 * exists to catch in production. Account-level lockout
 * (`src/auth/lockout.ts`) is the thing actually under test there, and is
 * NOT relaxed by this file.
 */
export function authRouteRateLimit(productionMax: number) {
  return {
    config: {
      rateLimit: {
        max: env.NODE_ENV === "test" ? 100_000 : productionMax,
        timeWindow: "1 minute"
      }
    }
  };
}
