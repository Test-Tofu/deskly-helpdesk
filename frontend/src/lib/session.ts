import { API_URL } from "./config.js";
import { loadSession, saveSession, clearSession } from "./tokens.js";

/**
 * Silent token refresh.
 *
 * Access tokens last 15 minutes (backend/src/auth/jwt.ts); refresh tokens last
 * much longer and rotate on every use. Without this, a user was kicked to the
 * login page every 15 minutes. With it, a 401 on any authenticated request
 * triggers one refresh, then the original request is retried once, and the
 * user never notices.
 *
 * Rules that make it safe:
 *  - Single flight: concurrent 401s share ONE refresh call. Refresh tokens
 *    rotate, so two parallel refreshes would burn the token and the loser
 *    would log the user out.
 *  - Cross-tab: localStorage is shared between tabs. If our refresh is
 *    rejected but another tab already rotated the token (the stored refresh
 *    token changed), we adopt its result instead of logging out.
 *  - Only a REJECTED refresh ends the session. A network failure does not:
 *    being offline for a minute must not sign anyone out.
 *  - Both account kinds (tenant, platform admin) use their own refresh
 *    endpoint, never each other's (docs/decisions.md #1).
 */

/** Fired on window when the session is definitively over, so AuthProvider can reset its state and RequireAuth can redirect. */
export const SESSION_EXPIRED_EVENT = "deskly:session-expired";
/** Read once by the login page to explain why the user landed there. */
export const SESSION_EXPIRED_FLAG = "deskly_session_expired";

export type RefreshOutcome =
  /** A new access token is stored; retry the request. */
  | "ok"
  /** The server refused the refresh token (expired, revoked, reused). Session was cleared. */
  | "rejected"
  /** Couldn't reach the server. Session untouched. */
  | "unreachable"
  /** There was no stored session to refresh. */
  | "none";

let inFlight: Promise<RefreshOutcome> | null = null;

async function performRefresh(): Promise<RefreshOutcome> {
  const session = loadSession();
  if (!session) return "none";

  const path = session.kind === "admin" ? "/admin/auth/refresh" : "/auth/refresh";
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken: session.refreshToken })
    });
  } catch {
    return "unreachable";
  }

  if (res.ok) {
    const body = (await res.json().catch(() => null)) as { accessToken?: unknown; refreshToken?: unknown } | null;
    if (body && typeof body.accessToken === "string" && typeof body.refreshToken === "string") {
      saveSession({ accessToken: body.accessToken, refreshToken: body.refreshToken, kind: session.kind });
      return "ok";
    }
    return "unreachable";
  }

  // 5xx is the server's problem, not proof the token is bad.
  if (res.status >= 500) return "unreachable";

  // Rejected. Another tab may have rotated the token a moment ago.
  const now = loadSession();
  if (now && now.refreshToken !== session.refreshToken) return "ok";

  endSession();
  return "rejected";
}

function endSession(): void {
  clearSession();
  try {
    sessionStorage.setItem(SESSION_EXPIRED_FLAG, "1");
  } catch {
    // Storage unavailable: the redirect still happens, just without the explanation.
  }
  window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
}

/** Refreshes the stored session. Concurrent callers share one network call. */
export function refreshSession(): Promise<RefreshOutcome> {
  inFlight ??= performRefresh().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

/** Returns true (and clears the flag) if the user was just signed out because their session expired. */
export function consumeSessionExpiredFlag(): boolean {
  try {
    const set = sessionStorage.getItem(SESSION_EXPIRED_FLAG) === "1";
    if (set) sessionStorage.removeItem(SESSION_EXPIRED_FLAG);
    return set;
  } catch {
    return false;
  }
}

/**
 * fetch() for an authenticated API route. Sends the NEWEST stored access token
 * (a page that rendered 20 minutes ago still holds an old one in its closure),
 * and on a 401 refreshes once and retries once. Returns the final Response;
 * callers keep their own error mapping.
 */
export async function fetchWithAuth(path: string, init: RequestInit | undefined, accessToken: string): Promise<Response> {
  // Content-Type only when there IS a body. Fastify answers 400
  // FST_ERR_CTP_EMPTY_JSON_BODY ("Body cannot be empty when content-type is
  // application/json") to a body-less request that claims JSON, which broke
  // every no-body call from the browser: AI drafts, revoking an invite,
  // checkout. Server-side tests missed it because inject() sends no header.
  const hasBody = init?.body !== undefined && init.body !== null;
  const send = (token: string) =>
    fetch(`${API_URL}${path}`, {
      ...init,
      headers: { ...(hasBody ? { "Content-Type": "application/json" } : {}), Authorization: `Bearer ${token}`, ...init?.headers }
    });

  const first = await send(loadSession()?.accessToken ?? accessToken);
  if (first.status !== 401) return first;

  const outcome = await refreshSession();
  if (outcome !== "ok") return first;

  return send(loadSession()?.accessToken ?? accessToken);
}
