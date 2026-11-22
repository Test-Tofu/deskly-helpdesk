import pino from "pino";
import { env } from "../env.js";

// Structured logging with redaction baked in (feature 11 / 7: "logs that do
// not leak sensitive data"). Redaction is applied at the pino-serializer
// level, not by trusting every call site to remember — a call site CAN
// still forget, but the specific field names below are caught regardless
// of where in the object tree they appear thanks to the wildcard paths.
const REDACTED_PATHS = [
  "password",
  "passwordHash",
  "*.password",
  "*.passwordHash",
  "token",
  "accessToken",
  "refreshToken",
  "*.token",
  "*.accessToken",
  "*.refreshToken",
  "authorization",
  "req.headers.authorization",
  "req.headers.cookie",
  "res.headers[\"set-cookie\"]"
];

export const logger = pino({
  level: env.NODE_ENV === "test" ? "silent" : env.NODE_ENV === "production" ? "info" : "debug",
  redact: {
    paths: REDACTED_PATHS,
    censor: "[redacted]"
  },
  formatters: {
    level(label) {
      return { level: label };
    }
  }
});

/**
 * Deep-redacts known-sensitive keys before persisting to AuditLog.context.
 * The pino redact option above only covers logger.* calls; anything written
 * straight to the database (audit log rows the admin panel reads) goes
 * through this instead, so "where did this get logged" has one answer.
 */
// Matched against the LOWERCASED key, by substring, so camelCase, snake_case and
// header-style names are all caught (passwordHash, newPassword, refresh_token,
// x-goog-api-key, stripeSecretKey, ...). An earlier version compared the
// lowercased key against a list of camelCase names, so passwordHash,
// accessToken and refreshToken were never actually redacted. Over-redacting a
// harmless field is fine; leaking a secret is not.
export const SENSITIVE_KEY_PATTERN = /password|passwd|secret|token|authorization|cookie|api[-_]?key/;

/**
 * Request URLs are logged by the HTTP server on every request. The public
 * invite lookup carries its secret in the PATH (/invites/by-token/<token>), so
 * mask it, and any "token" style query parameter, before the URL is logged.
 */
export function redactUrl(url: string): string {
  return url
    .replace(/(\/invites\/by-token\/)[^/?#]+/i, "$1[redacted]")
    .replace(/([?&](?:token|access_token|refresh_token|key|api_key)=)[^&#]*/gi, "$1[redacted]");
}

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY_PATTERN.test(key.toLowerCase());
}

/**
 * Secrets that can appear INSIDE a string, which key-based redaction cannot
 * see: Prisma error messages print the whole failed query including its data
 * (so a passwordHash), and a stray header or token can end up in an error text.
 * Applied to every string that goes to the audit log or to Sentry.
 */
export function scrubString(text: string): string {
  return text
    // Argon2 hashes contain commas ($m=65536,t=3,p=4$salt$hash), so only whitespace, quotes and braces end one.
    .replace(/\$argon2[a-z]*\$[^\s"'`}]+/gi, "[redacted-hash]")
    .replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, "[redacted-jwt]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [redacted]")
    .replace(/\b(?:sk|rk|whsec)_[A-Za-z0-9_]{8,}/g, "[redacted-key]")
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, "[redacted-key]")
    .replace(/\b(password|passwordHash|token|secret|apiKey)\b(\s*[:=]\s*)["']?[^\s"',}]+["']?/gi, "$1$2[redacted]");
}

export function redactSensitive(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    return scrubString(value);
  }
  if (depth > 6 || value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item, depth + 1));
  }
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (isSensitiveKey(key)) {
      result[key] = "[redacted]";
    } else {
      result[key] = redactSensitive(val, depth + 1);
    }
  }
  return result;
}
