export const SESSION_EXPIRED_MESSAGE = "Your session has expired. Please sign in again.";

function statusOf(err: unknown): number | null {
  if (typeof err === "object" && err !== null && "status" in err && typeof (err as { status: unknown }).status === "number") {
    return (err as { status: number }).status;
  }
  return null;
}

/**
 * One place that turns a failed API call into the sentence a user sees.
 * Access tokens last 15 minutes (backend/src/auth/jwt.ts), so a page left open
 * for a while 401s on its next request; that must read "session expired", not
 * the page's generic "Could not load ...".
 *
 *  - 401              -> session expired
 *  - network (status 0) and 4xx -> the server's own message (it is already safe and specific)
 *  - anything else (5xx, unknown) -> the caller's fallback
 *
 * Duck-typed on `status` because lib/admin.ts and lib/tickets.ts each define their own ApiError class.
 */
export function describeError(err: unknown, fallback: string): string {
  const status = statusOf(err);
  if (status === 401) return SESSION_EXPIRED_MESSAGE;
  if (err instanceof Error && err.message && (status === 0 || (status !== null && status >= 400 && status < 500))) {
    return err.message;
  }
  return fallback;
}
