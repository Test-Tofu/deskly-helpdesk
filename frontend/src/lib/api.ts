import { API_URL } from "./config.js";

export interface LoginSuccess {
  accessToken: string;
  refreshToken: string;
  organization: { id: string; name: string; slug: string };
  user: { id: string; email: string; role: "OWNER" | "ADMIN" | "AGENT" };
}

export interface OrganizationChoice {
  slug: string;
  name: string;
}

/**
 * Every shape backend/src/auth/routes.ts's POST /auth/login can actually
 * return, as a discriminated union on `status` — not a generic
 * "request failed" bucket. The login page below branches on `status` to
 * show the right UI for each (wrong password vs. locked account vs.
 * suspended org vs. "which organization did you mean"), matching
 * backend/test/integration/auth.test.ts case for case.
 */
export type LoginResult =
  | { status: "ok"; data: LoginSuccess }
  | { status: "invalid_credentials"; message: string }
  | { status: "suspended"; message: string }
  | { status: "locked_out"; message: string; retryAfterSeconds: number }
  | { status: "ambiguous_organization"; message: string; organizations: OrganizationChoice[] }
  | { status: "invalid_input"; message: string }
  | { status: "network_error"; message: string };

export async function login(params: {
  email: string;
  password: string;
  organizationSlug?: string;
}): Promise<LoginResult> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params)
    });
  } catch {
    return { status: "network_error", message: "Could not reach the server. Is the backend running?" };
  }

  // Non-JSON bodies (a proxy error page, an empty 204, etc.) must never
  // throw past this point and crash the login form.
  const body = await res.json().catch(() => ({}) as Record<string, unknown>);

  switch (res.status) {
    case 200:
      return { status: "ok", data: body as LoginSuccess };
    case 401:
      return { status: "invalid_credentials", message: String(body.error ?? "Incorrect email or password") };
    case 403:
      return { status: "suspended", message: String(body.error ?? "This organization is suspended") };
    case 409:
      return {
        status: "ambiguous_organization",
        message: String(body.error ?? "Specify which organization."),
        organizations: Array.isArray(body.organizations) ? (body.organizations as OrganizationChoice[]) : []
      };
    case 429:
      return {
        status: "locked_out",
        message: String(body.error ?? "Too many failed attempts. Try again later."),
        retryAfterSeconds: Number(body.retryAfterSeconds ?? 0)
      };
    case 400:
      return { status: "invalid_input", message: String(body.error ?? "Invalid input") };
    default:
      return { status: "network_error", message: `Unexpected response (${res.status}). Please try again.` };
  }
}

export interface MeResponse {
  user: { id: string; email: string; role: "OWNER" | "ADMIN" | "AGENT"; organizationId: string };
}

export type MeResult = { status: "ok"; data: MeResponse } | { status: "unauthorized" } | { status: "network_error" };

export async function getMe(accessToken: string): Promise<MeResult> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/me`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
  } catch {
    return { status: "network_error" };
  }
  if (res.status === 200) {
    return { status: "ok", data: (await res.json()) as MeResponse };
  }
  return { status: "unauthorized" };
}

export async function logoutTenant(refreshToken: string): Promise<void> {
  try {
    await fetch(`${API_URL}/auth/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken })
    });
  } catch {
    // Best-effort: if the server is unreachable, clearing local tokens
    // (done by the caller regardless) still logs the user out client-side.
  }
}

// --- Platform admin ---------------------------------------------------
//
// Deliberately separate functions from the tenant ones above, calling a
// completely different backend route/table/token family (see
// backend/src/admin/authRoutes.ts and docs/decisions.md #1). The ONLY
// place these two worlds touch is LoginPage.tsx trying this as a fallback
// when the tenant login says "wrong credentials" — the backend itself
// never conflates them.

export interface AdminLoginSuccess {
  accessToken: string;
  refreshToken: string;
  admin: { id: string; email: string };
}

export type AdminLoginResult =
  | { status: "ok"; data: AdminLoginSuccess }
  | { status: "invalid_credentials"; message: string }
  | { status: "locked_out"; message: string; retryAfterSeconds: number }
  | { status: "invalid_input"; message: string }
  | { status: "network_error"; message: string };

export async function adminLogin(params: { email: string; password: string }): Promise<AdminLoginResult> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/admin/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params)
    });
  } catch {
    return { status: "network_error", message: "Could not reach the server. Is the backend running?" };
  }

  const body = await res.json().catch(() => ({}) as Record<string, unknown>);

  switch (res.status) {
    case 200:
      return { status: "ok", data: body as AdminLoginSuccess };
    case 401:
      return { status: "invalid_credentials", message: String(body.error ?? "Incorrect email or password") };
    case 429:
      return {
        status: "locked_out",
        message: String(body.error ?? "Too many failed attempts. Try again later."),
        retryAfterSeconds: Number(body.retryAfterSeconds ?? 0)
      };
    case 400:
      return { status: "invalid_input", message: String(body.error ?? "Invalid input") };
    default:
      return { status: "network_error", message: `Unexpected response (${res.status}). Please try again.` };
  }
}

export type AdminPingResult = { status: "ok" } | { status: "unauthorized" } | { status: "network_error" };

/**
 * There is no GET /admin/me — session restore on reload instead reuses
 * GET /admin/organizations purely to check the access token still
 * verifies (200) vs. doesn't (401). A dedicated /admin/me is the more
 * correct long-term fix (listed in docs/decisions.md); this is the
 * pragmatic version that needed no backend change.
 */
export async function pingAdminSession(accessToken: string): Promise<AdminPingResult> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/admin/organizations`, {
      headers: { Authorization: `Bearer ${accessToken}` }
    });
  } catch {
    return { status: "network_error" };
  }
  return res.status === 200 ? { status: "ok" } : { status: "unauthorized" };
}

export async function logoutAdmin(refreshToken: string): Promise<void> {
  try {
    await fetch(`${API_URL}/admin/auth/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ refreshToken })
    });
  } catch {
    // Best-effort, see logoutTenant().
  }
}
