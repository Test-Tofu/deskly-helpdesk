import { authedFetch } from "./tickets.js";
import type { AccountKind } from "./tokens.js";

export { ApiError } from "./tickets.js";

/**
 * Changes the signed-in account's password. The tenant and platform-admin
 * accounts are separate backend systems (docs/decisions.md #1), so each has
 * its own route; the form is shared, the endpoint is picked by account kind.
 * Throws ApiError: 400 wrong current / weak new password, 429 locked out.
 * On success the backend has revoked every session, so the caller signs out.
 */
export async function changePassword(
  kind: AccountKind,
  accessToken: string,
  currentPassword: string,
  newPassword: string
): Promise<void> {
  const path = kind === "admin" ? "/admin/auth/change-password" : "/auth/change-password";
  await authedFetch(path, accessToken, { method: "POST", body: JSON.stringify({ currentPassword, newPassword }) });
}

export interface SupportMessage {
  id: string;
  subject: string;
  body: string;
  createdAt: string;
  resolvedAt: string | null;
}

export async function sendSupportMessage(
  accessToken: string,
  input: { subject: string; body: string }
): Promise<SupportMessage> {
  const res = (await authedFetch("/support/messages", accessToken, { method: "POST", body: JSON.stringify(input) })) as {
    message: SupportMessage;
  };
  return res.message;
}

export async function listMySupportMessages(accessToken: string): Promise<SupportMessage[]> {
  const res = (await authedFetch("/support/messages", accessToken)) as { messages: SupportMessage[] };
  return res.messages;
}
