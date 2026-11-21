import { describe, it, expect } from "vitest";
import {
  isLockedOut,
  recordFailedAttempt,
  clearLockout,
  remainingLockoutSeconds,
  MAX_FAILED_ATTEMPTS,
  LOCKOUT_DURATION_MS
} from "../../src/auth/lockout.js";

describe("account lockout", () => {
  it("is not locked out initially", () => {
    expect(isLockedOut({ failedLoginCount: 0, lockedUntil: null })).toBe(false);
  });

  it("does not lock out before reaching the max attempts", () => {
    let state = { failedLoginCount: 0, lockedUntil: null as Date | null };
    for (let i = 0; i < MAX_FAILED_ATTEMPTS - 1; i++) {
      state = recordFailedAttempt(state);
    }
    expect(state.lockedUntil).toBeNull();
    expect(isLockedOut(state)).toBe(false);
  });

  it("locks out exactly at the max attempts, for the configured duration", () => {
    let state = { failedLoginCount: 0, lockedUntil: null as Date | null };
    const now = new Date("2026-01-01T00:00:00Z");
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) {
      state = recordFailedAttempt(state, now);
    }
    expect(state.lockedUntil).not.toBeNull();
    expect(isLockedOut(state, now)).toBe(true);
    expect(state.lockedUntil!.getTime() - now.getTime()).toBe(LOCKOUT_DURATION_MS);
  });

  it("is no longer locked out once the duration has elapsed", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    let state = { failedLoginCount: 0, lockedUntil: null as Date | null };
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) {
      state = recordFailedAttempt(state, now);
    }
    const later = new Date(now.getTime() + LOCKOUT_DURATION_MS + 1000);
    expect(isLockedOut(state, later)).toBe(false);
  });

  it("clearLockout resets both fields regardless of prior state", () => {
    expect(clearLockout()).toEqual({ failedLoginCount: 0, lockedUntil: null });
  });

  it("remainingLockoutSeconds counts down to zero, never negative", () => {
    const now = new Date("2026-01-01T00:00:00Z");
    const state = { failedLoginCount: MAX_FAILED_ATTEMPTS, lockedUntil: new Date(now.getTime() + 10_000) };
    expect(remainingLockoutSeconds(state, now)).toBe(10);
    const past = new Date(now.getTime() + 999_999);
    expect(remainingLockoutSeconds(state, past)).toBe(0);
  });
});
