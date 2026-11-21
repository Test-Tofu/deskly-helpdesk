// Shared brute-force defense for both tenant and platform-admin logins
// (feature 1: "repeated bad logins are slowed or blocked").
//
// Two layers, deliberately different in kind:
//   1. IP-based rate limiting on the route itself (@fastify/rate-limit,
//      registered in src/plugins/security.ts) — slows down a scripted
//      attacker regardless of which account they're trying.
//   2. Per-account lockout (this file) — stops an attacker who is spreading
//      guesses across many source IPs (defeating #1) by locking the
//      targeted account after repeated failures, independent of where the
//      requests came from.
export const MAX_FAILED_ATTEMPTS = 5;
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000; // 15 minutes

export interface LockoutState {
  failedLoginCount: number;
  lockedUntil: Date | null;
}

export function isLockedOut(state: LockoutState, now: Date = new Date()): boolean {
  return Boolean(state.lockedUntil && state.lockedUntil > now);
}

export function remainingLockoutSeconds(state: LockoutState, now: Date = new Date()): number {
  if (!state.lockedUntil) return 0;
  return Math.max(0, Math.ceil((state.lockedUntil.getTime() - now.getTime()) / 1000));
}

/** Call after a failed password check. Returns the fields to persist. */
export function recordFailedAttempt(state: LockoutState, now: Date = new Date()): LockoutState {
  const failedLoginCount = state.failedLoginCount + 1;
  if (failedLoginCount >= MAX_FAILED_ATTEMPTS) {
    return { failedLoginCount, lockedUntil: new Date(now.getTime() + LOCKOUT_DURATION_MS) };
  }
  return { failedLoginCount, lockedUntil: state.lockedUntil };
}

/** Call after a successful login. Lockout state fully resets. */
export function clearLockout(): LockoutState {
  return { failedLoginCount: 0, lockedUntil: null };
}
