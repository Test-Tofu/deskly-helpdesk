import * as Sentry from "@sentry/node";
import type { NodeOptions } from "@sentry/node";
import { env } from "../env.js";
import { redactSensitive, redactUrl, scrubString } from "./logger.js";
import { createThrottle } from "./throttle.js";

type DataCollection = NonNullable<NodeOptions["dataCollection"]>;

/**
 * Sentry error alerting (brief feature 11 / definition of done 21).
 *
 * What is sent: server errors (5xx) caught by the central error handler in
 * app.ts, plus anything that crashes the process. What is NOT sent: request
 * bodies, headers, cookies, query strings, user emails, ticket text or prompts.
 * Events carry the route pattern, the method, the organization id and the user
 * id, which is enough to find the problem without exposing a customer.
 *
 * Why it does not flood: (1) every event is throttled here (one per distinct
 * error per minute, at most 20 a minute overall), and (2) Sentry groups the
 * rest into one issue and alerts once per new issue, not once per event.
 *
 * Tracing is off (tracesSampleRate 0), so the OpenTelemetry auto-instrumentation
 * that needs a preloaded --import file is not required: errors are captured
 * explicitly, which keeps this module deterministic and testable.
 */

export const THROTTLE_WINDOW_MS = 60_000;

/**
 * Sentry v11 collects headers, cookies, bodies, query strings, user info,
 * database query data and local variables from stack frames BY DEFAULT. Every
 * one of those can hold a secret or a customer's text, so each is switched off
 * explicitly. (scrubEvent in this file is a second layer, not the only one.)
 */
export const SENTRY_DATA_COLLECTION: DataCollection = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  mcp: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false
};
const throttle = createThrottle({ windowMs: THROTTLE_WINDOW_MS, perKeyMax: 1, globalMax: 20 });

/** The parts of a Sentry event this module reads or rewrites. */
export interface ScrubbableEvent {
  message?: string;
  request?: { url?: string; headers?: unknown; cookies?: unknown; data?: unknown; query_string?: unknown; [k: string]: unknown };
  user?: { id?: string | number; [k: string]: unknown };
  exception?: { values?: { type?: string; value?: string; stacktrace?: { frames?: { filename?: string; lineno?: number; in_app?: boolean }[] } }[] };
  extra?: Record<string, unknown>;
  contexts?: Record<string, unknown>;
  tags?: Record<string, unknown>;
  breadcrumbs?: { category?: string; message?: string; data?: Record<string, unknown> }[];
  [k: string]: unknown;
}

/** Removes everything that could identify a customer or carry a secret. Pure. */
export function scrubEvent<T extends ScrubbableEvent>(event: T): T {
  if (event.request) {
    event.request = { ...(event.request.url ? { url: redactUrl(String(event.request.url).split("?")[0] ?? "") } : {}), method: event.request.method };
  }
  if (event.user) {
    // The id is a random uuid; email and IP are personal data we do not need.
    event.user = event.user.id !== undefined ? { id: event.user.id } : undefined;
  }
  if (event.message) event.message = scrubString(event.message);
  for (const v of event.exception?.values ?? []) {
    if (v.value) v.value = scrubString(v.value);
  }
  if (event.extra) event.extra = redactSensitive(event.extra) as Record<string, unknown>;
  if (event.contexts) event.contexts = redactSensitive(event.contexts) as Record<string, unknown>;
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs
      .filter((b) => b.category !== "console")
      .map((b) => ({
        ...b,
        message: b.message ? scrubString(b.message) : b.message,
        data: b.data ? (redactSensitive({ ...b.data, ...(typeof b.data.url === "string" ? { url: redactUrl(b.data.url) } : {}) }) as Record<string, unknown>) : b.data
      }));
  }
  return event;
}

/** A stable identity for "the same error": type, start of the message, top app frame. */
export function fingerprintOf(event: ScrubbableEvent): string {
  const first = event.exception?.values?.[0];
  const frames = first?.stacktrace?.frames ?? [];
  const top = [...frames].reverse().find((f) => f.in_app) ?? frames[frames.length - 1];
  return [first?.type ?? "Error", (first?.value ?? event.message ?? "").slice(0, 120), top ? `${top.filename}:${top.lineno}` : ""].join("|");
}

/** Scrub, then throttle. A deliberate admin test alert is never throttled. */
export function prepareEvent<T extends ScrubbableEvent>(event: T, now?: number): T | null {
  const scrubbed = scrubEvent(event);
  if (scrubbed.tags?.deskly_test) return scrubbed;
  return throttle.allow(fingerprintOf(scrubbed), now) ? scrubbed : null;
}

export function initSentry(): boolean {
  if (!env.SENTRY_DSN) return false;
  Sentry.init({
    dsn: env.SENTRY_DSN,
    environment: env.SENTRY_ENVIRONMENT ?? env.NODE_ENV,
    release: env.SENTRY_RELEASE,
    dataCollection: SENTRY_DATA_COLLECTION,
    tracesSampleRate: 0,
    beforeSend: (event) => prepareEvent(event as unknown as ScrubbableEvent) as unknown as typeof event | null,
    beforeBreadcrumb: (crumb) => {
      if (crumb.category === "console") return null;
      if (crumb.data && typeof crumb.data.url === "string") crumb.data.url = redactUrl(crumb.data.url);
      return crumb;
    }
  });
  return true;
}

export function isSentryEnabled(): boolean {
  return Sentry.isInitialized();
}

/** Reports a 5xx. Tags use the route PATTERN (/tickets/:id), never the raw URL, so ids and tokens stay out. */
export function captureServerError(
  error: unknown,
  ctx: { method: string; route?: string; organizationId?: string | null; userId?: string | null; actor?: "tenant" | "admin" }
): void {
  if (!isSentryEnabled()) return;
  Sentry.withScope((scope) => {
    scope.setTag("method", ctx.method);
    scope.setTag("route", ctx.route ?? "unknown");
    if (ctx.actor) scope.setTag("actor", ctx.actor);
    if (ctx.organizationId) scope.setTag("organization_id", ctx.organizationId);
    if (ctx.userId) scope.setUser({ id: ctx.userId });
    Sentry.captureException(error);
  });
}

export async function flushSentry(timeoutMs = 2000): Promise<void> {
  if (!isSentryEnabled()) return;
  await Sentry.flush(timeoutMs);
}

/** For the admin panel's "Send test alert" button: proves the DSN works end to end. */
export async function sendTestAlert(): Promise<{ enabled: boolean; eventId?: string; delivered?: boolean }> {
  if (!isSentryEnabled()) return { enabled: false };
  let eventId: string | undefined;
  Sentry.withScope((scope) => {
    scope.setTag("deskly_test", "true");
    eventId = Sentry.captureException(new Error("Deskly test alert, sent from the admin panel. Safe to ignore."));
  });
  const delivered = await Sentry.flush(3000);
  return { enabled: true, eventId, delivered };
}
