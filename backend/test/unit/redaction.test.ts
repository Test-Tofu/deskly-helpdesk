import { describe, it, expect } from "vitest";
import { redactSensitive, isSensitiveKey, redactUrl } from "../../src/lib/logger.js";

describe("redactSensitive (what gets written to the audit log the admin panel reads)", () => {
  it.each([
    "password",
    "passwordHash",
    "newPassword",
    "currentPassword",
    "accessToken",
    "refreshToken",
    "refresh_token",
    "passwordResetTokenHash",
    "token",
    "authorization",
    "Authorization",
    "cookie",
    "set-cookie",
    "secret",
    "stripeSecretKey",
    "STRIPE_WEBHOOK_SECRET",
    "x-goog-api-key",
    "apiKey",
    "api_key"
  ])("redacts the key %s", (key) => {
    expect(isSensitiveKey(key)).toBe(true);
    expect(redactSensitive({ [key]: "super-secret-value" })).toEqual({ [key]: "[redacted]" });
  });

  it("keeps ordinary fields", () => {
    const out = redactSensitive({ organizationId: "o1", message: "Ticket status changed", status: "OPEN", provider: "gemini", model: "m" });
    expect(out).toEqual({ organizationId: "o1", message: "Ticket status changed", status: "OPEN", provider: "gemini", model: "m" });
  });

  it("redacts nested objects and arrays, but never the surrounding structure", () => {
    const out = redactSensitive({
      err: "boom",
      request: { headers: { authorization: "Bearer abc", accept: "json" }, body: { email: "a@a.test", password: "hunter2" } },
      list: [{ refreshToken: "r1" }, { ok: true }]
    });
    expect(out).toEqual({
      err: "boom",
      request: { headers: { authorization: "[redacted]", accept: "json" }, body: { email: "a@a.test", password: "[redacted]" } },
      list: [{ refreshToken: "[redacted]" }, { ok: true }]
    });
  });

  it("does not leak a secret value anywhere in the serialized output", () => {
    const out = JSON.stringify(redactSensitive({ a: { b: { c: { passwordHash: "$argon2id$leak", accessToken: "eyJleak" } } } }));
    expect(out).not.toContain("argon2id");
    expect(out).not.toContain("eyJleak");
  });

  it("passes through primitives and null untouched", () => {
    expect(redactSensitive(null)).toBeNull();
    expect(redactSensitive("text")).toBe("text");
    expect(redactSensitive(5)).toBe(5);
  });
});

describe("redactUrl (request URLs are logged on every request)", () => {
  it("masks an invite token in the path", () => {
    expect(redactUrl("/invites/by-token/abc123SECRET")).toBe("/invites/by-token/[redacted]");
    expect(redactUrl("/invites/by-token/abc123SECRET?x=1")).toBe("/invites/by-token/[redacted]?x=1");
  });

  it("masks token-like query parameters and keeps the rest", () => {
    expect(redactUrl("/x?token=SECRET&page=2")).toBe("/x?token=[redacted]&page=2");
    expect(redactUrl("/x?page=2&api_key=SECRET")).toBe("/x?page=2&api_key=[redacted]");
  });

  it("leaves ordinary URLs alone", () => {
    expect(redactUrl("/tickets/3f8a1c52-8c5e-4c53-9a6f-2f1f5f7c9a10?status=OPEN")).toBe("/tickets/3f8a1c52-8c5e-4c53-9a6f-2f1f5f7c9a10?status=OPEN");
    expect(redactUrl("/health")).toBe("/health");
  });
});
