import * as Sentry from "@sentry/react";
import type { BrowserOptions } from "@sentry/react";

/**
 * Browser error reporting (Sentry). Off unless VITE_SENTRY_DSN is set.
 *
 * What makes this need care: the URLs of this app carry secrets.
 * /reset-password?token=... and /accept-invite?token=... are credentials, and
 * Sentry records the page URL on every event and in navigation breadcrumbs. So
 * every URL is stripped of its query string and fragment before it leaves the
 * browser, and every automatic collection (cookies, headers, bodies, user info,
 * local variables) is switched off. Nothing from a ticket is ever attached.
 */

type DataCollection = NonNullable<BrowserOptions["dataCollection"]>;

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

/** Drops the query string and fragment, and masks an invite token in the path. */
export function stripUrl(url: string): string {
  return url
    .split("#")[0]!
    .split("?")[0]!
    .replace(/(\/invites\/by-token\/)[^/]+/i, "$1[redacted]");
}

export interface ScrubbableBrowserEvent {
  request?: { url?: string; headers?: unknown; cookies?: unknown; data?: unknown; query_string?: unknown; [k: string]: unknown };
  user?: { id?: string | number; [k: string]: unknown };
  breadcrumbs?: { category?: string; message?: string; data?: Record<string, unknown> }[];
  transaction?: string;
  [k: string]: unknown;
}

/** Pure: removes anything that could identify a person or carry a secret. */
export function scrubBrowserEvent<T extends ScrubbableBrowserEvent>(event: T): T {
  if (event.request) {
    event.request = { ...(event.request.url ? { url: stripUrl(String(event.request.url)) } : {}), method: event.request.method };
  }
  event.user = undefined; // the browser never knows more than a random id, and we do not need it
  if (typeof event.transaction === "string") event.transaction = stripUrl(event.transaction);
  if (event.breadcrumbs) {
    event.breadcrumbs = event.breadcrumbs
      .filter((b) => b.category !== "console" && b.category !== "ui.input")
      .map((b) => (b.data ? { ...b, data: scrubUrlFields(b.data) } : b));
  }
  return event;
}

const URL_FIELDS = ["url", "from", "to"];
function scrubUrlFields(data: Record<string, unknown>): Record<string, unknown> {
  const out = { ...data };
  for (const key of URL_FIELDS) {
    if (typeof out[key] === "string") out[key] = stripUrl(out[key] as string);
  }
  return out;
}

let enabled = false;

export function isSentryEnabled(): boolean {
  return enabled;
}

export function initSentry(dsn: string | undefined, environment: string): boolean {
  if (!dsn) return false;
  Sentry.init({
    dsn,
    environment,
    dataCollection: SENTRY_DATA_COLLECTION,
    tracesSampleRate: 0,
    // No session replay, no console or click breadcrumbs: they can contain ticket text.
    integrations: [Sentry.breadcrumbsIntegration({ dom: false, xhr: false, fetch: true, history: true })],
    beforeSend: (event) => scrubBrowserEvent(event as unknown as ScrubbableBrowserEvent) as unknown as typeof event,
    beforeBreadcrumb: (crumb) => {
      if (crumb.category === "console") return null;
      if (crumb.data) crumb.data = scrubUrlFields(crumb.data);
      return crumb;
    }
  });
  enabled = true;
  return true;
}

/** Reports a React render crash. The component stack is component names only. */
export function captureUiError(error: unknown, componentStack?: string): void {
  if (!enabled) return;
  Sentry.withScope((scope) => {
    if (componentStack) scope.setContext("react", { componentStack });
    Sentry.captureException(error);
  });
}
