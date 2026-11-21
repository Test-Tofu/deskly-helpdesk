// Tokens live in localStorage, not an httpOnly cookie. Documented trade-off
// (docs/decisions.md #4): the backend's auth routes return tokens in the
// JSON body, not as a Set-Cookie header, so there is currently nowhere else
// to put them client-side. This is readable by any script on the page
// (XSS exposure) — acceptable for this stage, called out explicitly rather
// than silently shipped, with the upgrade path (backend sets httpOnly
// cookies instead) noted for when that's worth the backend change.
const ACCESS_TOKEN_KEY = "deskly_access_token";
const REFRESH_TOKEN_KEY = "deskly_refresh_token";

// Which of the two completely separate backend auth systems this session
// belongs to (see docs/decisions.md #1) — stored alongside the tokens so
// a page reload knows whether to re-verify via GET /me (tenant) or
// pingAdminSession() (admin) without guessing, and whether to redirect a
// restored session to "/" or "/admin".
const ACCOUNT_KIND_KEY = "deskly_account_kind";
export type AccountKind = "tenant" | "admin";

export interface StoredSession {
  accessToken: string;
  refreshToken: string;
  kind: AccountKind;
}

export function saveSession(session: StoredSession): void {
  try {
    localStorage.setItem(ACCESS_TOKEN_KEY, session.accessToken);
    localStorage.setItem(REFRESH_TOKEN_KEY, session.refreshToken);
    localStorage.setItem(ACCOUNT_KIND_KEY, session.kind);
  } catch {
    // Private browsing / storage disabled: the user stays logged in for
    // this page load (token held in memory by the caller) but won't
    // persist across a refresh. Not fatal — just not persistent.
  }
}

export function loadSession(): StoredSession | null {
  try {
    const accessToken = localStorage.getItem(ACCESS_TOKEN_KEY);
    const refreshToken = localStorage.getItem(REFRESH_TOKEN_KEY);
    const kind = localStorage.getItem(ACCOUNT_KIND_KEY);
    if (!accessToken || !refreshToken || (kind !== "tenant" && kind !== "admin")) return null;
    return { accessToken, refreshToken, kind };
  } catch {
    return null;
  }
}

export function clearSession(): void {
  try {
    localStorage.removeItem(ACCESS_TOKEN_KEY);
    localStorage.removeItem(REFRESH_TOKEN_KEY);
    localStorage.removeItem(ACCOUNT_KIND_KEY);
    localStorage.removeItem(ORGANIZATION_KEY);
  } catch {
    // Nothing to do if storage is unavailable.
  }
}

// Organization name/slug aren't secrets (unlike the tokens above) — cached
// separately so the dashboard can show "Acme Inc" after a page reload
// without the backend needing a dedicated endpoint just for that; GET /me
// only returns organizationId, not the org's display name. Tenant-only —
// an admin session never sets this.
const ORGANIZATION_KEY = "deskly_organization";

export interface CachedOrganization {
  id: string;
  name: string;
  slug: string;
}

export function saveOrganization(org: CachedOrganization): void {
  try {
    localStorage.setItem(ORGANIZATION_KEY, JSON.stringify(org));
  } catch {
    // Non-fatal, see saveSession().
  }
}

export function loadOrganization(): CachedOrganization | null {
  try {
    const raw = localStorage.getItem(ORGANIZATION_KEY);
    return raw ? (JSON.parse(raw) as CachedOrganization) : null;
  } catch {
    return null;
  }
}
