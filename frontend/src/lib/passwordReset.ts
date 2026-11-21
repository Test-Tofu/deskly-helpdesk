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

/** Always succeeds from the user's view (no account-existence leak). `devResetLinks` is only present when no email provider is configured. */
export async function requestPasswordReset(email: string): Promise<{ ok: boolean; devResetLinks: string[]; error?: string }> {
  const { status, body } = await post("/auth/password-reset/request", { email });
  if (status === 200) {
    return { ok: true, devResetLinks: Array.isArray(body.devResetLinks) ? (body.devResetLinks as string[]) : [] };
  }
  if (status === 429) return { ok: false, devResetLinks: [], error: "Too many requests. Try again in a minute." };
  return { ok: false, devResetLinks: [], error: String(body.error ?? "Something went wrong. Please try again.") };
}

export async function confirmPasswordReset(token: string, newPassword: string): Promise<{ ok: boolean; error?: string }> {
  const { status, body } = await post("/auth/password-reset/confirm", { token, newPassword });
  if (status === 200) return { ok: true };
  return { ok: false, error: String(body.error ?? "Could not reset your password.") };
}
