import { API_URL } from "./config.js";

async function post(path: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
  } catch {
    return { status: 0, body: { error: "Could not reach the server. Is the backend running?" } };
  }
  const json = await res.json().catch(() => ({}) as Record<string, unknown>);
  return { status: res.status, body: json };
}

/** One account (one organization) that uses the email, with its one-time reset token. */
export interface ResetAccount {
  organizationName: string;
  resetToken: string;
}

/**
 * - `accounts`: demo mode (no email provider). The backend confirmed the email
 *   has an account and handed back the token(s), so the page can go straight to
 *   "choose a new password". docs/decisions.md #23 explains the trade-off.
 * - `not-found`: demo mode, no account has that email.
 * - `sent`: a real provider is configured; the answer is deliberately generic.
 */
export type ResetRequestResult =
  | { kind: "accounts"; accounts: ResetAccount[] }
  | { kind: "not-found" }
  | { kind: "sent" }
  | { kind: "error"; error: string };

function toAccounts(value: unknown): ResetAccount[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const a = item as Partial<ResetAccount> | null;
    return a && typeof a.organizationName === "string" && typeof a.resetToken === "string"
      ? [{ organizationName: a.organizationName, resetToken: a.resetToken }]
      : [];
  });
}

export async function requestPasswordReset(email: string): Promise<ResetRequestResult> {
  const { status, body } = await post("/auth/password-reset/request", { email });
  if (status === 200) {
    const accounts = toAccounts(body.accounts);
    return accounts.length > 0 ? { kind: "accounts", accounts } : { kind: "sent" };
  }
  if (status === 404) return { kind: "not-found" };
  if (status === 429) return { kind: "error", error: "Too many requests. Try again in a minute." };
  return { kind: "error", error: String(body.error ?? "Something went wrong. Please try again.") };
}

export async function confirmPasswordReset(token: string, newPassword: string): Promise<{ ok: boolean; error?: string }> {
  const { status, body } = await post("/auth/password-reset/confirm", { token, newPassword });
  if (status === 200) return { ok: true };
  return { ok: false, error: String(body.error ?? "Could not reset your password.") };
}
