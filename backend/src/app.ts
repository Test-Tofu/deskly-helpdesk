import Fastify, { type FastifyInstance, type FastifyError } from "fastify";
import "./types.js";
import { env } from "./env.js";
import { registerSecurity } from "./plugins/security.js";
import { registerAuthRoutes } from "./auth/routes.js";
import { registerAdminAuthRoutes } from "./admin/authRoutes.js";
import { registerAdminRoutes } from "./admin/routes.js";
import { registerTicketRoutes } from "./tickets/routes.js";
import { registerInviteRoutes } from "./invites/routes.js";
import { registerBillingRoutes } from "./billing/routes.js";
import { registerAiRoutes } from "./ai/routes.js";
import { registerSupportRoutes } from "./support/routes.js";
import { authenticate } from "./middleware/authenticate.js";
import { recordEvent } from "./lib/auditLog.js";
import { rawDb } from "./db.js";
import { redactUrl } from "./lib/logger.js";
import { captureServerError } from "./lib/sentry.js";

export interface BuildAppOptions {
  /** Test seam: how many reverse proxies to trust. Default: env.TRUST_PROXY. */
  trustProxyHops?: number;
  /** Test seam: how password reset is delivered. Default: env.EMAIL_DELIVERY. */
  emailDelivery?: "console" | "none";
}

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const trustProxyHops = options.trustProxyHops ?? env.TRUST_PROXY;
  // A function, because the typings do not accept a bare hop count. Same
  // meaning as the number form: trust the first N hops from the socket.
  const trustProxy = trustProxyHops > 0 ? (_addr: string, hop: number) => hop < trustProxyHops : false;
  const app = Fastify({
    // request.ip feeds the rate limiter. Behind nginx without this every
    // visitor would share 127.0.0.1 and one noisy client would lock out all.
    trustProxy,
    // Fastify builds its own pino instance from this config, rather than
    // taking src/lib/logger.ts's instance directly, to avoid depending on
    // a Fastify-version-specific "bring your own logger instance" API.
    // Redaction config is duplicated intentionally — see lib/logger.ts.
    logger:
      env.NODE_ENV === "test"
        ? false
        : {
            level: env.NODE_ENV === "production" ? "info" : "debug",
            // Log what is needed to debug a request, and never a secret that
            // rides in the URL (invite tokens). No headers, no body.
            serializers: {
              req(req: { method?: string; url?: string; hostname?: string; remoteAddress?: string }) {
                return { method: req.method, url: redactUrl(req.url ?? ""), hostname: req.hostname, remoteAddress: req.remoteAddress };
              }
            },
            redact: {
              paths: [
                "req.headers.authorization",
                "req.headers.cookie",
                "req.body.password",
                "req.body.newPassword",
                "req.body.refreshToken"
              ],
              censor: "[redacted]"
            }
          }
  });

  await registerSecurity(app);

  app.get("/health", async () => ({ status: "ok" }));

  await registerAuthRoutes(app, { emailDelivery: options.emailDelivery ?? env.EMAIL_DELIVERY });
  await registerAdminAuthRoutes(app);

  // Registered via app.register() (not called directly) so Fastify gives it
  // its own encapsulation context: the authenticateAdmin preHandler hook
  // added inside registerAdminRoutes must apply ONLY to the admin routes
  // registered in that same call, never leak onto /auth/*, /me, or any
  // other route added to the root `app` instance.
  await app.register(registerAdminRoutes);

  // Same encapsulation reasoning as registerAdminRoutes above: the
  // authenticate preHandler registerTicketRoutes adds must stay scoped
  // to /tickets/*, never leak onto every other route on `app`.
  await app.register(registerTicketRoutes);

  // Own encapsulation for the same reason as the two registrations above:
  // registerInviteRoutes nests its owner/admin-only routes in a further
  // child register() internally, but the file as a whole still gets its
  // own context here so nothing it adds can leak onto siblings.
  await app.register(registerInviteRoutes);

  // Own encapsulation, same reasoning — the webhook route's raw-body
  // content-type parser inside registerBillingRoutes must never apply to
  // any other route's JSON body parsing.
  await app.register(registerBillingRoutes);

  // Own encapsulation, same reasoning: each of these adds an authenticate
  // preHandler hook that must stay scoped to its own routes.
  await app.register(registerAiRoutes);
  await app.register(registerSupportRoutes);

  // Tenant-scoped route wiring, proving the authenticate() middleware end
  // to end independent of the ticket routes above.
  app.get("/me", { preHandler: authenticate }, async (req, reply) => {
    const user = await rawDb.user.findUnique({
      where: { id: req.tenantUser!.id },
      select: { id: true, email: true, role: true, organizationId: true }
    });
    return reply.send({ user });
  });

  // Centralized error handler: this is the ONE place that decides what an
  // error response looks like, so no route can accidentally leak a stack
  // trace, a SQL fragment, or a secret to the client (feature 7: "return
  // safe error messages"). Every 5xx here also fires exactly one alert via
  // recordEvent -> the audit log the admin panel reads and (next feature)
  // a deduped notification, never a flood of one-alert-per-request.
  app.setErrorHandler(async (error: FastifyError, req, reply) => {
    const statusCode = error.statusCode && error.statusCode < 500 ? error.statusCode : 500;

    if (statusCode >= 500) {
      await recordEvent({
        level: "error",
        message: `Unhandled error on ${req.method} ${req.url}`,
        organizationId: req.tenantUser?.organizationId ?? null,
        context: { err: error.message, stack: error.stack }
      });
      // One place decides what a 5xx is, so it is also the one place that alerts.
      // Sentry groups repeats into a single issue; sentry.ts throttles the rest.
      captureServerError(error, {
        method: req.method,
        route: req.routeOptions?.url,
        organizationId: req.tenantUser?.organizationId ?? null,
        userId: req.tenantUser?.id ?? req.platformAdmin?.id ?? null,
        actor: req.platformAdmin ? "admin" : req.tenantUser ? "tenant" : undefined
      });
      return reply.code(500).send({ error: "Something went wrong. Please try again." });
    }

    // Fastify's own validation errors (e.g. malformed JSON body) land here
    // too; their .message is already safe/generic, not attacker-echoing.
    return reply.code(statusCode).send({ error: error.message || "Request failed" });
  });

  app.setNotFoundHandler(async (_req, reply) => {
    return reply.code(404).send({ error: "Not found" });
  });

  return app;
}
