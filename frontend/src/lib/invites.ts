import { API_URL } from "./config.js";

// An invite's role is "OWNER" | "AGENT" — not just AGENT — because
// /invites/accept is shared by both the tenant-owner invite flow below
// (always AGENT, see createInvite()) and the platform admin's
// organization-scoped invite flow (lib/admin.ts's createOrganizationInvite,
// which can grant OWNER too). This type describes what an accepted invite
// CAN carry, not what this file's own createInvite() offers.
export type InvitableRole = "OWNER" | "AGENT";

export interface Invite {
  id: string;
  email: string;
  role: InvitableRole;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
}

export interface InvitePreview {
  email: string;
  role: InvitableRole;
  organizationName: string;
}

/** Thrown by every function below on a non-2xx response, carrying the status so callers can branch (e.g. 403 vs 409). */
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function authedFetch(path: string, accessToken: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${accessToken}`, ...init?.headers }
    });
  } catch {
    throw new ApiError(0, "Could not reach the server. Is the backend running?");
  }

  const body = await res.json().catch(() => ({}) as Record<string, unknown>);
  if (!res.ok) {
    throw new ApiError(res.status, typeof body.error === "string" ? body.error : "Request failed");
  }
  return body;
}

export async function listInvites(accessToken: string): Promise<Invite[]> {
  const body = (await authedFetch("/invites", accessToken)) as { invites: Invite[] };
  return body.invites;
}

/** Always grants AGENT — OWNER is never self-service for a tenant owner (decision #11); only the platform admin can grant it. */
export async function createInvite(
  accessToken: string,
  input: { email: string }
): Promise<{ invite: Invite; devInviteLink?: string }> {
  const body = (await authedFetch("/invites", accessToken, {
    method: "POST",
    body: JSON.stringify(input)
  })) as { invite: Invite; devInviteLink?: string };
  return body;
}

export async function revokeInvite(accessToken: string, id: string): Promise<void> {
  await authedFetch(`/invites/${id}`, accessToken, { method: "DELETE" });
}

/** Unauthenticated — the invitee has no account yet. */
export async function getInviteByToken(token: string): Promise<InvitePreview> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/invites/by-token/${encodeURIComponent(token)}`);
  } catch {
    throw new ApiError(0, "Could not reach the server. Is the backend running?");
  }
  const body = await res.json().catch(() => ({}) as Record<string, unknown>);
  if (!res.ok) {
    throw new ApiError(res.status, typeof body.error === "string" ? body.error : "Request failed");
  }
  return body as InvitePreview;
}

export interface AcceptInviteResult {
  accessToken: string;
  refreshToken: string;
  organization: { id: string; name: string; slug: string };
  user: { id: string; email: string; role: InvitableRole };
}

/** Unauthenticated — this call IS how the invitee gets their first token. */
export async function acceptInvite(token: string, password: string): Promise<AcceptInviteResult> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/invites/accept`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token, password })
    });
  } catch {
    throw new ApiError(0, "Could not reach the server. Is the backend running?");
  }
  const body = await res.json().catch(() => ({}) as Record<string, unknown>);
  if (!res.ok) {
    throw new ApiError(res.status, typeof body.error === "string" ? body.error : "Request failed");
  }
  return body as AcceptInviteResult;
}
