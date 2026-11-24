// Pure helpers for scripts/setup-local.mjs, kept free of I/O so they are unit
// tested (backend/test/unit/setupLocal.test.ts).
import { randomBytes } from "node:crypto";

export const JWT_SECRET_NAMES = [
  "JWT_TENANT_ACCESS_SECRET",
  "JWT_TENANT_REFRESH_SECRET",
  "JWT_ADMIN_ACCESS_SECRET",
  "JWT_ADMIN_REFRESH_SECRET"
];

/** A fresh secret: 48 random bytes, base64 (64 chars; the backend requires 32 or more). */
export function newSecret() {
  return randomBytes(48).toString("base64");
}

/**
 * Fills every EMPTY JWT secret line with its own newly generated secret and
 * leaves every other line, and every secret that already has a value, alone.
 * Four distinct secrets, never one reused (AGENTS.md rule 3).
 */
export function fillJwtSecrets(text, generate = newSecret) {
  return text
    .split(/\r?\n/)
    .map((line) => {
      const m = /^([A-Z0-9_]+)=\s*$/.exec(line);
      return m && JWT_SECRET_NAMES.includes(m[1]) ? `${m[1]}=${generate()}` : line;
    })
    .join("\n");
}

/** KEY=value lines to an object. Ignores comments and blank lines; strips one pair of surrounding quotes. */
export function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    out[m[1]] = value;
  }
  return out;
}

/** Names of JWT secrets that are missing, empty, or shorter than the 32 characters the backend demands. */
export function weakJwtSecrets(env) {
  return JWT_SECRET_NAMES.filter((name) => (env[name] ?? "").length < 32);
}

/** True if the four JWT secrets contain a repeated value. */
export function hasReusedSecret(env) {
  const values = JWT_SECRET_NAMES.map((n) => env[n]).filter(Boolean);
  return new Set(values).size !== values.length;
}
