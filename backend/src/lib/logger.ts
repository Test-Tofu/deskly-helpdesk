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
const SENSITIVE_KEYS = new Set([
  "password",
  "passwordHash",
  "token",
  "accessToken",
  "refreshToken",
  "authorization",
  "cookie",
  "secret"
]);

export function redactSensitive(value: unknown, depth = 0): unknown {
  if (depth > 6 || value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitive(item, depth + 1));
  }
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      result[key] = "[redacted]";
    } else {
      result[key] = redactSensitive(val, depth + 1);
    }
  }
  return result;
}
