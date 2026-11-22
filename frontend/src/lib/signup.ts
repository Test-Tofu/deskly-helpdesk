import { API_URL } from "./config.js";
import type { LoginSuccess } from "./api.js";

/** Every shape POST /auth/signup can return (backend/src/auth/routes.ts), as a union the page branches on. */
export type SignupResult =
  | { status: "ok"; data: LoginSuccess }
  | { status: "invalid_input"; message: string }
  | { status: "conflict"; message: string }
  | { status: "rate_limited"; message: string }
  | { status: "network_error"; message: string };

export async function signup(params: { organizationName: string; email: string; password: string }): Promise<SignupResult> {
  let res: Response;
  try {
    res = await fetch(`${API_URL}/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(params)
    });
  } catch {
    return { status: "network_error", message: "Could not reach the server. Is the backend running?" };
  }

  const body = await res.json().catch(() => ({}) as Record<string, unknown>);

  switch (res.status) {
    case 201:
      return { status: "ok", data: body as LoginSuccess };
    case 400:
      return { status: "invalid_input", message: "Check the form: the organization name needs 2+ characters, the email must be valid, and the password needs 12+ characters." };
    case 409:
      return { status: "conflict", message: String(body.error ?? "Could not create the organization. Please try again.") };
    case 429:
      return { status: "rate_limited", message: "Too many attempts. Please wait a minute and try again." };
    default:
      return { status: "network_error", message: `Unexpected response (${res.status}). Please try again.` };
  }
}
