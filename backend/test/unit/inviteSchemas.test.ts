import { describe, it, expect } from "vitest";
import { createInviteSchema, acceptInviteSchema } from "../../src/invites/schemas.js";

describe("createInviteSchema", () => {
  it("accepts a valid email + role", () => {
    expect(createInviteSchema.safeParse({ email: "new@a.test", role: "AGENT" }).success).toBe(true);
  });

  it("lowercases and trims the email", () => {
    const parsed = createInviteSchema.safeParse({ email: "  New@A.Test  ", role: "AGENT" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.email).toBe("new@a.test");
  });

  it("rejects an invalid email", () => {
    expect(createInviteSchema.safeParse({ email: "not-an-email", role: "AGENT" }).success).toBe(false);
  });

  it("rejects role OWNER — invites only ever grant ADMIN or AGENT", () => {
    expect(createInviteSchema.safeParse({ email: "a@a.test", role: "OWNER" }).success).toBe(false);
  });

  it("rejects an unknown role", () => {
    expect(createInviteSchema.safeParse({ email: "a@a.test", role: "SUPERUSER" }).success).toBe(false);
  });

  it("rejects a missing role", () => {
    expect(createInviteSchema.safeParse({ email: "a@a.test" }).success).toBe(false);
  });
});

describe("acceptInviteSchema", () => {
  it("accepts a token and a strong-enough password", () => {
    expect(acceptInviteSchema.safeParse({ token: "abc123", password: "Correct-Horse-Battery-9" }).success).toBe(true);
  });

  it("rejects an empty token", () => {
    expect(acceptInviteSchema.safeParse({ token: "", password: "Correct-Horse-Battery-9" }).success).toBe(false);
  });

  it("rejects a password under 12 chars", () => {
    expect(acceptInviteSchema.safeParse({ token: "abc123", password: "short" }).success).toBe(false);
  });
});
