import { describe, it, expect } from "vitest";
import { createInviteSchema, acceptInviteSchema } from "../../src/invites/schemas.js";

describe("createInviteSchema", () => {
  it("accepts a valid email", () => {
    expect(createInviteSchema.safeParse({ email: "new@a.test" }).success).toBe(true);
  });

  it("lowercases and trims the email", () => {
    const parsed = createInviteSchema.safeParse({ email: "  New@A.Test  " });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.email).toBe("new@a.test");
  });

  it("rejects an invalid email", () => {
    expect(createInviteSchema.safeParse({ email: "not-an-email" }).success).toBe(false);
  });

  it("drops a role from the body: a tenant owner's invite never carries one (always AGENT)", () => {
    const parsed = createInviteSchema.safeParse({ email: "a@a.test", role: "OWNER" });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect("role" in parsed.data).toBe(false);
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
