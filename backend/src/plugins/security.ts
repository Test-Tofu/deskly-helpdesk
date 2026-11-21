import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import type { FastifyInstance } from "fastify";
import { env } from "../env.js";

/**
 * Feature 7 baseline: sensible security headers, locked-down CORS, and a
 * global IP-based rate limit as the first layer of login brute-force
 * defense (the second layer — per-account lockout — lives in
 * src/auth/lockout.ts and is applied inside the login handler itself).
 */
export async function registerSecurity(app: FastifyInstance): Promise<void> {
  await app.register(helmet, {
    // We're a pure JSON API behind a separate frontend origin; a strict
    // default CSP is safe here since this process never serves HTML.
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"]
      }
    },
    crossOriginResourcePolicy: { policy: "same-site" }
  });

  await app.register(cors, {
    origin: env.CORS_ORIGIN.split(",").map((o) => o.trim()),
    credentials: true,
    methods: ["GET", "POST", "PATCH", "DELETE"]
  });

  // Global ceiling: generous enough not to bother normal use, tight enough
  // to slow a scripted attacker. Login/reset routes additionally register
  // their own stricter per-route limit (see src/auth/routes.ts).
  await app.register(rateLimit, {
    global: true,
    max: 300,
    timeWindow: "1 minute"
  });
}
