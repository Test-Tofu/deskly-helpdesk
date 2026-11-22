import { describe, it, expect } from "vitest";
import { changePasswordSchema } from "../../src/auth/schemas.js";
import { createSupportMessageSchema } from "../../src/support/schemas.js";

describe("changePasswordSchema", () => {
  it("accepts a different, long-enough new password", () => {
    expect(changePasswordSchema.safeParse({ currentPassword: "old-password-1", newPassword: "A-Brand-New-Password-9" }).success).toBe(true);
  });

  it("rejects a new password under 12 characters", () => {
    expect(changePasswordSchema.safeParse({ currentPassword: "old", newPassword: "short" }).success).toBe(false);
  });

  it("rejects reusing the current password", () => {
    const r = changePasswordSchema.safeParse({ currentPassword: "Same-Password-123", newPassword: "Same-Password-123" });
    expect(r.success).toBe(false);
  });

  it("rejects a missing current password", () => {
    expect(changePasswordSchema.safeParse({ newPassword: "A-Brand-New-Password-9" }).success).toBe(false);
  });
});

describe("createSupportMessageSchema", () => {
  it("trims and accepts a reasonable message", () => {
    const r = createSupportMessageSchema.safeParse({ subject: "  Billing question ", body: "  Why was I charged twice this month?  " });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.subject).toBe("Billing question");
  });

  it("rejects a too-short subject or body and an oversized body", () => {
    expect(createSupportMessageSchema.safeParse({ subject: "hi", body: "long enough body here" }).success).toBe(false);
    expect(createSupportMessageSchema.safeParse({ subject: "Subject", body: "short" }).success).toBe(false);
    expect(createSupportMessageSchema.safeParse({ subject: "Subject", body: "x".repeat(4001) }).success).toBe(false);
  });
});
