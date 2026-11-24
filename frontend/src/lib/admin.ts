import { fetchWithAuth } from "./session.js";

export type OrgRole = "OWNER" | "AGENT";

export interface AdminOrganizationSummary {
  id: string;
  name: string;
  slug: string;
  plan: string;
  subscriptionStatus: string;
  suspended: boolean;
  seatLimit: number;
  seatsUsed: number;
  aiDraftLimit: number;
  aiDraftsUsedThisMonth: number;
  /** Estimated AI cost this month, in millionths of a US dollar. */
  aiCostThisMonthMicroUsd: number;
  createdAt: string;
}

export interface AdminOrgUser {
  id: string;
  email: string;
  role: OrgRole;
  suspended: boolean;
  createdAt: string;
  lockedUntil: string | null;
}

export interface AdminOrganizationDetail {
  id: string;
  name: string;
  slug: string;
  plan: string;
  subscriptionStatus: string;
  suspended: boolean;
  seatLimit: number;
  aiDraftLimit: number;
  aiDraftsUsedThisMonth: number;
  aiCostThisMonthMicroUsd: number;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  users: AdminOrgUser[];
}

export interface AdminAuditLogEntry {
  id: string;
  level: string;
  message: string;
  createdAt: string;
}

export interface AdminInvite {
  id: string;
  email: string;
  role: OrgRole;
  createdAt: string;
  expiresAt: string;
  expired: boolean;
}

/** Thrown by every function below on a non-2xx response, carrying the status so callers can branch (e.g. 409 vs 403). */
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
    res = await fetchWithAuth(path, init, accessToken);
  } catch {
    throw new ApiError(0, "Could not reach the server. Is the backend running?");
  }

  const body = await res.json().catch(() => ({}) as Record<string, unknown>);
  if (!res.ok) {
    throw new ApiError(res.status, typeof body.error === "string" ? body.error : "Request failed");
  }
  return body;
}

export async function listOrganizations(accessToken: string): Promise<AdminOrganizationSummary[]> {
  const body = (await authedFetch("/admin/organizations", accessToken)) as { organizations: AdminOrganizationSummary[] };
  return body.organizations;
}

export async function getOrganization(
  accessToken: string,
  id: string
): Promise<{ organization: AdminOrganizationDetail; recentActivity: AdminAuditLogEntry[] }> {
  return (await authedFetch(`/admin/organizations/${id}`, accessToken)) as {
    organization: AdminOrganizationDetail;
    recentActivity: AdminAuditLogEntry[];
  };
}

export async function updateOrganizationLimits(
  accessToken: string,
  id: string,
  limits: { seatLimit?: number; aiDraftLimit?: number }
): Promise<AdminOrganizationDetail> {
  const body = (await authedFetch(`/admin/organizations/${id}/limits`, accessToken, {
    method: "PATCH",
    body: JSON.stringify(limits)
  })) as { organization: AdminOrganizationDetail };
  return body.organization;
}

export async function setOrganizationSuspension(
  accessToken: string,
  id: string,
  suspended: boolean
): Promise<AdminOrganizationDetail> {
  const body = (await authedFetch(`/admin/organizations/${id}/suspension`, accessToken, {
    method: "PATCH",
    body: JSON.stringify({ suspended })
  })) as { organization: AdminOrganizationDetail };
  return body.organization;
}

/** Platform admin changing a user's role within an organization — can grant/revoke OWNER, unlike the tenant-side invite flow. */
export async function changeUserRole(
  accessToken: string,
  orgId: string,
  userId: string,
  role: OrgRole
): Promise<AdminOrgUser> {
  const body = (await authedFetch(`/admin/organizations/${orgId}/users/${userId}/role`, accessToken, {
    method: "PATCH",
    body: JSON.stringify({ role })
  })) as { user: AdminOrgUser };
  return body.user;
}

export async function listOrganizationInvites(accessToken: string, orgId: string): Promise<AdminInvite[]> {
  const body = (await authedFetch(`/admin/organizations/${orgId}/invites`, accessToken)) as { invites: AdminInvite[] };
  return body.invites;
}

/** Platform admin creating a user directly inside an organization — any role, including OWNER. */
export async function createOrganizationInvite(
  accessToken: string,
  orgId: string,
  input: { email: string; role: OrgRole }
): Promise<{ invite: AdminInvite; devInviteLink?: string }> {
  return (await authedFetch(`/admin/organizations/${orgId}/invites`, accessToken, {
    method: "POST",
    body: JSON.stringify(input)
  })) as { invite: AdminInvite; devInviteLink?: string };
}

export interface AdminUserRow {
  id: string;
  email: string;
  role: OrgRole;
  suspended: boolean;
  createdAt: string;
  lockedUntil: string | null;
  organization: { id: string; name: string; suspended: boolean };
}

export async function listAllUsers(accessToken: string, q?: string): Promise<AdminUserRow[]> {
  const query = q ? `?q=${encodeURIComponent(q)}` : "";
  const body = (await authedFetch(`/admin/users${query}`, accessToken)) as { users: AdminUserRow[] };
  return body.users;
}

export async function setOrganizationPlan(
  accessToken: string,
  id: string,
  plan: "FREE" | "PRO",
  subscriptionStatus?: "ACTIVE" | "PAST_DUE" | "CANCELED"
): Promise<AdminOrganizationDetail> {
  const body = (await authedFetch(`/admin/organizations/${id}/plan`, accessToken, {
    method: "PATCH",
    body: JSON.stringify({ plan, subscriptionStatus })
  })) as { organization: AdminOrganizationDetail };
  return body.organization;
}

export interface AdminErrorEntry {
  id: string;
  level: string;
  message: string;
  organizationId: string | null;
  createdAt: string;
}

export async function listErrors(accessToken: string, level: "error" | "warn" | "info"): Promise<AdminErrorEntry[]> {
  const body = (await authedFetch(`/admin/errors?level=${level}&limit=200`, accessToken)) as { errors: AdminErrorEntry[] };
  return body.errors;
}

export interface AiSettings {
  aiEnabled: boolean;
  aiProvider: string;
  aiModel: string;
  /** List price per 1M tokens, in micro-USD ($0.25 = 250000). */
  aiInputPriceMicroUsdPerMTok: number;
  aiOutputPriceMicroUsdPerMTok: number;
}

export interface AiUsageThisMonth {
  drafts: number;
  costMicroUsd: number;
  promptTokens: number;
  completionTokens: number;
}

/** The provider and model names the admin may pick, from the server (backend/src/ai/models.ts). */
export interface AiSettingsOptions {
  providers: { id: string; label: string }[];
  models: Record<string, string[]>;
}

export interface AiSettingsResponse {
  settings: AiSettings;
  options: AiSettingsOptions;
  usageThisMonth: AiUsageThisMonth;
}

export async function getAiSettings(accessToken: string): Promise<AiSettingsResponse> {
  return (await authedFetch("/admin/settings/ai", accessToken)) as AiSettingsResponse;
}

export async function updateAiSettings(accessToken: string, changes: Partial<AiSettings>): Promise<AiSettingsResponse> {
  return (await authedFetch("/admin/settings/ai", accessToken, {
    method: "PATCH",
    body: JSON.stringify(changes)
  })) as AiSettingsResponse;
}

/** Sends one clearly labeled test error to Sentry. `enabled: false` means no SENTRY_DSN is configured on the server. */
export async function sendSentryTestAlert(accessToken: string): Promise<{ enabled: boolean; eventId?: string; delivered?: boolean }> {
  return (await authedFetch("/admin/diagnostics/sentry-test", accessToken, { method: "POST" })) as {
    enabled: boolean;
    eventId?: string;
    delivered?: boolean;
  };
}

/** "$0.000178" for a fraction of a cent, "$1.2345" otherwise. Cost is stored in millionths of a dollar. */
export function formatMicroUsd(micro: number): string {
  const dollars = micro / 1_000_000;
  return "$" + dollars.toFixed(micro > 0 && micro < 10_000 ? 6 : 4);
}

/** The admin edits dollars per 1M tokens; the server stores micro-USD integers. */
export const dollarsToMicro = (dollars: number): number => Math.round(dollars * 1_000_000);
export const microToDollars = (micro: number): number => micro / 1_000_000;

export interface AdminSupportMessage {
  id: string;
  fromEmail: string;
  subject: string;
  body: string;
  createdAt: string;
  resolvedAt: string | null;
  organization: { id: string; name: string };
}

export type SupportStatusFilter = "open" | "resolved";

export async function listSupportMessages(accessToken: string, status: SupportStatusFilter): Promise<AdminSupportMessage[]> {
  const body = (await authedFetch(`/admin/support-messages?status=${status}`, accessToken)) as { messages: AdminSupportMessage[] };
  return body.messages;
}

export async function setSupportMessageResolved(accessToken: string, id: string, resolved: boolean): Promise<AdminSupportMessage> {
  const body = (await authedFetch(`/admin/support-messages/${id}`, accessToken, {
    method: "PATCH",
    body: JSON.stringify({ resolved })
  })) as { message: AdminSupportMessage };
  return body.message;
}

/** Suspend or resume one user. A suspended user is refused at login and on every API call, but keeps their data. */
export async function setUserSuspension(accessToken: string, orgId: string, userId: string, suspended: boolean): Promise<void> {
  await authedFetch(`/admin/organizations/${orgId}/users/${userId}/suspension`, accessToken, {
    method: "PATCH",
    body: JSON.stringify({ suspended })
  });
}

/** Permanently delete a user. Their tickets and comments stay; the author shows as a deleted user. 409 for an organization's only owner. */
export async function deleteUser(accessToken: string, orgId: string, userId: string): Promise<void> {
  await authedFetch(`/admin/organizations/${orgId}/users/${userId}`, accessToken, { method: "DELETE" });
}

/** Cancel a pending invite on an organization's behalf. */
export async function cancelOrganizationInvite(accessToken: string, orgId: string, inviteId: string): Promise<void> {
  await authedFetch(`/admin/organizations/${orgId}/invites/${inviteId}`, accessToken, { method: "DELETE" });
}
