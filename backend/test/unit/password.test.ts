import { describe, it, expect } from "vitest";
import { hashPassword, verifyPassword, generateOpaqueToken, hashOpaqueToken } from "../../src/auth/password.js";

describe("password hashing", () => {
  it("verifies a correct password against its own hash", async () => {
    const hash = await hashPassword("correct-horse-battery-staple");
    await expect(verifyPassword(hash, "correct-horse-battery-staple")).resolves.toBe(true);
  });

  it("rejects an incorrect password", async () => {
    const hash = await hashPassword("correct-horse-battery-staple");
    await expect(verifyPassword(hash, "wrong-password")).resolves.toBe(false);
  });

  it("produces a different hash for the same password each time (random salt)", async () => {
    const a = await hashPassword("same-password-twice");
    const b = await hashPassword("same-password-twice");
    expect(a).not.toBe(b);
  });

  it("verifyPassword returns false (not throw) for a malformed hash", async () => {
    await expect(verifyPassword("not-a-real-argon2-hash", "anything")).resolves.toBe(false);
  });
});

describe("opaque tokens (password reset / invites)", () => {
  it("the stored hash does not reveal the raw token", () => {
    const { token, tokenHash } = generateOpaqueToken();
    expect(tokenHash).not.toContain(token);
    expect(tokenHash).toHaveLength(64); // sha256 hex
  });

  it("hashing the same raw token twice is deterministic", () => {
    const { token, tokenHash } = generateOpaqueToken();
    expect(hashOpaqueToken(token)).toBe(tokenHash);
  });

  it("two generated tokens are never equal", () => {
    const a = generateOpaqueToken();
    const b = generateOpaqueToken();
    expect(a.token).not.toBe(b.token);
  });
});
