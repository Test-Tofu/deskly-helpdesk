import { describe, it, expect } from "vitest";
import { stripUrl, scrubBrowserEvent, SENTRY_DATA_COLLECTION, initSentry, isSentryEnabled, type ScrubbableBrowserEvent } from "./sentry.js";
import { formatMicroUsd, dollarsToMicro, microToDollars } from "./admin.js";

describe("stripUrl (page URLs carry secrets: /reset-password?token=, /accept-invite?token=)", () => {
  it("drops the query string and the fragment", () => {
    expect(stripUrl("https://app.example.com/reset-password?token=SECRET123")).toBe("https://app.example.com/reset-password");
    expect(stripUrl("https://app.example.com/accept-invite?token=SECRET123&x=1#frag")).toBe("https://app.example.com/accept-invite");
    expect(stripUrl("/tickets?status=OPEN")).toBe("/tickets");
  });

  it("masks an invite token that rides in the path", () => {
    expect(stripUrl("https://api.example.com/invites/by-token/SECRETTOKEN")).toBe("https://api.example.com/invites/by-token/[redacted]");
  });

  it("leaves a plain URL alone", () => {
    expect(stripUrl("https://app.example.com/tickets/abc")).toBe("https://app.example.com/tickets/abc");
  });
});

describe("scrubBrowserEvent", () => {
  const dirty = (): ScrubbableBrowserEvent => ({
    request: {
      url: "https://app.example.com/reset-password?token=SECRET123",
      method: "GET",
      headers: { cookie: "a=b", referer: "https://x.test/?token=Z" },
      cookies: { a: "b" },
      data: { password: "hunter2" },
      query_string: "token=SECRET123"
    },
    user: { id: "u1", email: "person@example.com", ip_address: "1.2.3.4" },
    transaction: "/accept-invite?token=SECRET123",
    breadcrumbs: [
      { category: "console", message: "password typed" },
      { category: "ui.input", message: "typing" },
      { category: "navigation", data: { from: "/login", to: "/reset-password?token=SECRET123" } },
      { category: "fetch", data: { url: "https://api.example.com/invites/by-token/SECRETTOKEN?x=1", method: "GET" } }
    ]
  });

  it("keeps only the URL path and method of the request", () => {
    expect(scrubBrowserEvent(dirty()).request).toEqual({ url: "https://app.example.com/reset-password", method: "GET" });
  });

  it("removes the user entirely and strips the transaction name", () => {
    const e = scrubBrowserEvent(dirty());
    expect(e.user).toBeUndefined();
    expect(e.transaction).toBe("/accept-invite");
  });

  it("drops console and input breadcrumbs and strips tokens out of navigation and fetch breadcrumbs", () => {
    const e = scrubBrowserEvent(dirty());
    expect(e.breadcrumbs?.map((b) => b.category)).toEqual(["navigation", "fetch"]);
    const text = JSON.stringify(e);
    for (const secret of ["SECRET123", "SECRETTOKEN", "hunter2", "person@example.com", "1.2.3.4"]) {
      expect(text, secret).not.toContain(secret);
    }
  });
});

describe("browser Sentry configuration", () => {
  it("has every automatic collection switched off", () => {
    const d = SENTRY_DATA_COLLECTION;
    expect(d.userInfo).toBe(false);
    expect(d.cookies).toBe(false);
    expect(d.httpHeaders).toBe(false);
    expect(d.httpBodies).toEqual([]);
    expect(d.urlQueryParams).toBe(false);
    expect(d.stackFrameVariables).toBe(false);
  });

  it("does nothing, and reports so, when no DSN is configured", () => {
    expect(initSentry(undefined, "test")).toBe(false);
    expect(initSentry("", "test")).toBe(false);
    expect(isSentryEnabled()).toBe(false);
  });
});

describe("cost formatting", () => {
  it("shows a fraction of a cent with enough digits to be meaningful", () => {
    expect(formatMicroUsd(178)).toBe("$0.000178");
    expect(formatMicroUsd(356)).toBe("$0.000356");
  });

  it("shows larger amounts with four decimals and zero as $0.0000", () => {
    expect(formatMicroUsd(1_234_500)).toBe("$1.2345");
    expect(formatMicroUsd(0)).toBe("$0.0000");
  });

  it("converts between dollars per 1M tokens and the stored micro-USD integers without drift", () => {
    expect(dollarsToMicro(0.25)).toBe(250_000);
    expect(dollarsToMicro(1.5)).toBe(1_500_000);
    expect(microToDollars(250_000)).toBe(0.25);
    expect(dollarsToMicro(0.1 + 0.2)).toBe(300_000);
  });
});
