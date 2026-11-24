import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { envSchema } from "../../src/env.js";

// A fresh clone copies backend/.env.example, which lists every optional key
// with a blank value. The backend must start with that file as is (plus the
// four JWT secrets setup generates). It did not: `SENTRY_DSN=` failed `.url()`.

const secrets = {
  JWT_TENANT_ACCESS_SECRET: "a".repeat(40),
  JWT_TENANT_REFRESH_SECRET: "b".repeat(40),
  JWT_ADMIN_ACCESS_SECRET: "c".repeat(40),
  JWT_ADMIN_REFRESH_SECRET: "d".repeat(40)
};

function parseExample(): Record<string, string> {
  const text = readFileSync(resolve(__dirname, "../../.env.example"), "utf8");
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m && m[1] !== undefined && m[2] !== undefined) out[m[1]] = m[2];
  }
  return out;
}

describe("backend env validation", () => {
  it("accepts backend/.env.example exactly as shipped, once the JWT secrets are filled", () => {
    const parsed = envSchema.safeParse({ ...parseExample(), ...secrets });
    expect(parsed.success, JSON.stringify(parsed.success ? null : parsed.error.flatten().fieldErrors)).toBe(true);
  });

  it("treats blank optional keys as not set, not as invalid", () => {
    const parsed = envSchema.parse({
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      ...secrets,
      SENTRY_DSN: "",
      SENTRY_ENVIRONMENT: "  ",
      SENTRY_RELEASE: "",
      GEMINI_API_KEY: "",
      STRIPE_SECRET_KEY: "",
      STRIPE_WEBHOOK_SECRET: "",
      STRIPE_PRICE_ID_PRO: ""
    });
    expect(parsed.SENTRY_DSN).toBeUndefined();
    expect(parsed.SENTRY_RELEASE).toBeUndefined();
    expect(parsed.GEMINI_API_KEY).toBeUndefined();
    expect(parsed.STRIPE_SECRET_KEY).toBeUndefined();
  });

  it("still rejects a non-blank, malformed Sentry DSN", () => {
    const parsed = envSchema.safeParse({
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      ...secrets,
      SENTRY_DSN: "not-a-url"
    });
    expect(parsed.success).toBe(false);
  });

  it("still requires the JWT secrets to be 32+ characters", () => {
    const parsed = envSchema.safeParse({
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      ...secrets,
      JWT_ADMIN_ACCESS_SECRET: "short"
    });
    expect(parsed.success).toBe(false);
  });

  it("keeps real values intact", () => {
    const parsed = envSchema.parse({
      DATABASE_URL: "postgresql://u:p@localhost:5432/db",
      ...secrets,
      SENTRY_DSN: "https://abc@o1.ingest.sentry.io/2",
      GEMINI_API_KEY: "key"
    });
    expect(parsed.SENTRY_DSN).toBe("https://abc@o1.ingest.sentry.io/2");
    expect(parsed.GEMINI_API_KEY).toBe("key");
  });
});
