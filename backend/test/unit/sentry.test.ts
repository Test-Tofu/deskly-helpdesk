import { describe, it, expect } from "vitest";
import { createThrottle } from "../../src/lib/throttle.js";
import { scrubEvent, prepareEvent, fingerprintOf, SENTRY_DATA_COLLECTION, type ScrubbableEvent } from "../../src/lib/sentry.js";
import { scrubString, redactSensitive } from "../../src/lib/logger.js";
import { computeCostMicroUsd } from "../../src/ai/cost.js";

describe("createThrottle (an alert must not flood)", () => {
  const opts = { windowMs: 60_000, perKeyMax: 1, globalMax: 3 };

  it("lets a given error through once per window, then drops repeats", () => {
    const t = createThrottle(opts);
    expect(t.allow("boom", 0)).toBe(true);
    for (let i = 1; i <= 1000; i++) expect(t.allow("boom", i)).toBe(false);
  });

  it("lets the same error through again once the window has passed", () => {
    const t = createThrottle(opts);
    expect(t.allow("boom", 0)).toBe(true);
    expect(t.allow("boom", 59_999)).toBe(false);
    expect(t.allow("boom", 60_000)).toBe(true);
  });

  it("different errors are tracked separately", () => {
    const t = createThrottle(opts);
    expect(t.allow("a", 0)).toBe(true);
    expect(t.allow("b", 0)).toBe(true);
    expect(t.allow("a", 1)).toBe(false);
  });

  it("caps the total across all errors in a window (an error storm)", () => {
    const t = createThrottle(opts);
    const sent = Array.from({ length: 50 }, (_, i) => t.allow(`distinct-${i}`, i)).filter(Boolean);
    expect(sent).toHaveLength(3);
    expect(t.allow("later", 60_001)).toBe(true); // a new window
  });

  it("does not grow without bound", () => {
    const t = createThrottle({ windowMs: 1000, perKeyMax: 1, globalMax: 1_000_000, maxKeys: 10 });
    for (let i = 0; i < 1000; i++) t.allow(`k${i}`, i * 2000);
    expect(t.allow("fresh", 5_000_000)).toBe(true);
  });
});

describe("scrubString (secrets inside an error message)", () => {
  it("removes a password hash printed by a Prisma error", () => {
    const msg = 'Invalid prisma.user.create() invocation: data: { email: "a@a.test", passwordHash: "$argon2id$v=19$m=65536,t=3,p=4$abc$def" }';
    const out = scrubString(msg);
    expect(out).not.toContain("argon2id");
    expect(out).not.toContain("$def");
  });

  it("removes JWTs, bearer tokens, Stripe keys and Google keys", () => {
    expect(scrubString("token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl here")).not.toContain("eyJhbGci");
    expect(scrubString("Authorization: Bearer abc.def-ghi_jkl")).toBe("Authorization: Bearer [redacted]");
    expect(scrubString("key sk_test_51AbCdEfGhIjKl")).toBe("key [redacted-key]");
    expect(scrubString("whsec_abcdefghijklmnop")).toBe("[redacted-key]");
    expect(scrubString("AIzaSyD1234567890abcdefghijklmnopqrstu")).toBe("[redacted-key]");
  });

  it("removes password=... style pairs and leaves ordinary text alone", () => {
    expect(scrubString("failed with password=hunter2 for user")).toBe("failed with password=[redacted] for user");
    expect(scrubString("Ticket status changed: OPEN -> RESOLVED")).toBe("Ticket status changed: OPEN -> RESOLVED");
  });

  it("is applied to every string value inside audit-log context", () => {
    const out = redactSensitive({ err: "boom Bearer abc.def.ghi", nested: { msg: "password=x" } });
    expect(JSON.stringify(out)).not.toContain("abc.def.ghi");
    expect(JSON.stringify(out)).not.toContain("password=x");
  });
});

describe("scrubEvent (what Sentry is allowed to receive)", () => {
  const dirty = (): ScrubbableEvent => ({
    message: "failed Bearer abc.def.ghi",
    request: {
      url: "https://api.example.com/invites/by-token/SECRETTOKEN?token=ALSOSECRET",
      method: "POST",
      headers: { authorization: "Bearer abc", cookie: "s=1" },
      cookies: { s: "1" },
      data: { password: "hunter2", subject: "private ticket text" },
      query_string: "token=ALSOSECRET"
    },
    user: { id: "u1", email: "person@example.com", ip_address: "1.2.3.4", username: "person" },
    exception: { values: [{ type: "Error", value: 'bad passwordHash: "$argon2id$v=19$m=1$x$y"' }] },
    extra: { refreshToken: "r1", note: "ok" },
    contexts: { custom: { accessToken: "a1" } },
    breadcrumbs: [
      { category: "console", message: "logged a password" },
      { category: "http", data: { url: "https://api.example.com/invites/by-token/SECRETTOKEN", method: "GET" } }
    ]
  });

  it("drops headers, cookies, bodies and the query string; keeps only the path and method", () => {
    const e = scrubEvent(dirty());
    expect(e.request).toEqual({ url: "https://api.example.com/invites/by-token/[redacted]", method: "POST" });
  });

  it("keeps only the user id, never email, IP or username", () => {
    expect(scrubEvent(dirty()).user).toEqual({ id: "u1" });
  });

  it("scrubs the error message, extras, contexts and breadcrumbs, and drops console breadcrumbs", () => {
    const e = scrubEvent(dirty());
    const text = JSON.stringify(e);
    for (const secret of ["abc.def.ghi", "argon2id", "SECRETTOKEN", "ALSOSECRET", "hunter2", "private ticket text", "person@example.com", "1.2.3.4", '"r1"', '"a1"']) {
      expect(text, secret).not.toContain(secret);
    }
    expect(e.breadcrumbs).toHaveLength(1);
    expect(e.breadcrumbs?.[0]?.category).toBe("http");
  });

  it("leaves an event with no user untouched", () => {
    const event: ScrubbableEvent = { message: "x" };
    expect(scrubEvent(event).user).toBeUndefined();
  });
});

describe("prepareEvent (scrub, then throttle)", () => {
  const err = (value: string): ScrubbableEvent => ({
    exception: { values: [{ type: "Error", value, stacktrace: { frames: [{ filename: "app.ts", lineno: 10, in_app: true }] } }] }
  });

  it("sends the first occurrence of an error and drops identical repeats within a minute", () => {
    const first = prepareEvent(err("distinct failure one"), 1_000_000);
    const repeat = prepareEvent(err("distinct failure one"), 1_000_500);
    expect(first).not.toBeNull();
    expect(repeat).toBeNull();
  });

  it("always sends the admin's deliberate test alert, even repeated", () => {
    const test = (): ScrubbableEvent => ({ ...err("Deskly test alert"), tags: { deskly_test: "true" } });
    expect(prepareEvent(test(), 2_000_000)).not.toBeNull();
    expect(prepareEvent(test(), 2_000_001)).not.toBeNull();
  });

  it("fingerprints by type, message and the top app frame", () => {
    expect(fingerprintOf(err("x"))).toBe("Error|x|app.ts:10");
  });
});

describe("Sentry data collection", () => {
  it("has every automatic collection switched off (v11 defaults most of them on)", () => {
    const d = SENTRY_DATA_COLLECTION;
    expect(d.userInfo).toBe(false);
    expect(d.cookies).toBe(false);
    expect(d.httpHeaders).toBe(false);
    expect(d.httpBodies).toEqual([]);
    expect(d.urlQueryParams).toBe(false);
    expect(d.databaseQueryData).toBe(false);
    expect(d.stackFrameVariables).toBe(false);
    expect(d.queues).toBe(false);
    expect(d.genAI).toEqual({ inputs: false, outputs: false });
  });
});

describe("computeCostMicroUsd", () => {
  const gemini = { aiInputPriceMicroUsdPerMTok: 250_000, aiOutputPriceMicroUsdPerMTok: 1_500_000 }; // $0.25 / $1.50 per 1M tokens

  it("prices the measured draft (184 in, 88 out) at about $0.000178", () => {
    // 184 * 0.25 + 88 * 1.50 = 46 + 132 = 178 micro-USD
    expect(computeCostMicroUsd(184, 88, gemini)).toBe(178);
  });

  it("1M input tokens cost exactly the input price; 1M output tokens the output price", () => {
    expect(computeCostMicroUsd(1_000_000, 0, gemini)).toBe(250_000);
    expect(computeCostMicroUsd(0, 1_000_000, gemini)).toBe(1_500_000);
  });

  it("is zero for zero tokens or zero prices, and never negative", () => {
    expect(computeCostMicroUsd(0, 0, gemini)).toBe(0);
    expect(computeCostMicroUsd(500, 500, { aiInputPriceMicroUsdPerMTok: 0, aiOutputPriceMicroUsdPerMTok: 0 })).toBe(0);
    expect(computeCostMicroUsd(-5, -5, gemini)).toBe(0);
  });
});
