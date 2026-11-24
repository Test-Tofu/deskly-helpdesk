import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmPasswordReset, requestPasswordReset } from "./passwordReset.js";

// These assert the exact response shapes backend/src/auth/routes.ts returns for
// POST /auth/password-reset/request (AGENTS.md: a backend shape change and its
// client case change in the same commit).

function respond(status: number, body: unknown) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status, json: async () => body }));
}

afterEach(() => vi.unstubAllGlobals());

describe("requestPasswordReset", () => {
  it("200 with accounts -> the accounts and their one-time tokens", async () => {
    respond(200, {
      message: "Account found. Choose a new password.",
      accounts: [
        { organizationName: "Acme", resetToken: "tok-a" },
        { organizationName: "Globex", resetToken: "tok-g" }
      ]
    });
    expect(await requestPasswordReset("a@b.test")).toEqual({
      kind: "accounts",
      accounts: [
        { organizationName: "Acme", resetToken: "tok-a" },
        { organizationName: "Globex", resetToken: "tok-g" }
      ]
    });
  });

  it("200 without accounts (a real email provider) -> sent, nothing on screen", async () => {
    respond(200, { message: "If that email exists, a reset link has been sent." });
    expect(await requestPasswordReset("a@b.test")).toEqual({ kind: "sent" });
  });

  it("ignores malformed account entries instead of crashing", async () => {
    respond(200, { accounts: [null, { organizationName: 5 }, { organizationName: "Ok", resetToken: "t" }] });
    expect(await requestPasswordReset("a@b.test")).toEqual({
      kind: "accounts",
      accounts: [{ organizationName: "Ok", resetToken: "t" }]
    });
  });

  it("404 -> not-found", async () => {
    respond(404, { error: "No account found with that email." });
    expect(await requestPasswordReset("a@b.test")).toEqual({ kind: "not-found" });
  });

  it("429 -> a rate limit message", async () => {
    respond(429, { error: "Rate limit exceeded" });
    expect(await requestPasswordReset("a@b.test")).toEqual({
      kind: "error",
      error: "Too many requests. Try again in a minute."
    });
  });

  it("400 -> the server's error text", async () => {
    respond(400, { error: "Invalid input" });
    expect(await requestPasswordReset("nope")).toEqual({ kind: "error", error: "Invalid input" });
  });

  it("network failure -> a clear message", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    const result = await requestPasswordReset("a@b.test");
    expect(result.kind).toBe("error");
  });
});

describe("confirmPasswordReset", () => {
  it("200 -> ok", async () => {
    respond(200, { message: "Password updated." });
    expect(await confirmPasswordReset("t", "A-Long-Passw0rd-1")).toEqual({ ok: true });
  });

  it("400 -> the server's error", async () => {
    respond(400, { error: "Invalid or expired reset token" });
    expect(await confirmPasswordReset("t", "A-Long-Passw0rd-1")).toEqual({
      ok: false,
      error: "Invalid or expired reset token"
    });
  });
});
