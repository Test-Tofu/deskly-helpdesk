import { describe, it, expect, vi, beforeEach } from "vitest";
import { changePassword, sendSupportMessage, listMySupportMessages } from "./settings.js";

function mockFetchOnce(status: number, body: unknown) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as Response));
}

describe("changePassword()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("calls the tenant route for a tenant account, with the bearer token and both passwords", async () => {
    mockFetchOnce(200, { message: "ok" });
    await changePassword("tenant", "tok", "old-pass-12345", "new-pass-12345");
    const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/auth\/change-password$/);
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body as string)).toEqual({ currentPassword: "old-pass-12345", newPassword: "new-pass-12345" });
  });

  it("calls the separate admin route for a platform admin", async () => {
    mockFetchOnce(200, { message: "ok" });
    await changePassword("admin", "tok", "old-pass-12345", "new-pass-12345");
    expect(vi.mocked(fetch).mock.calls[0]![0]).toMatch(/\/admin\/auth\/change-password$/);
  });

  it("throws ApiError carrying the status for a wrong current password (400) and a lockout (429)", async () => {
    mockFetchOnce(400, { error: "Current password is incorrect" });
    await expect(changePassword("tenant", "tok", "x", "new-pass-12345")).rejects.toMatchObject({ status: 400, message: "Current password is incorrect" });
    mockFetchOnce(429, { error: "Too many failed attempts. Try again later." });
    await expect(changePassword("tenant", "tok", "x", "new-pass-12345")).rejects.toMatchObject({ status: 429 });
  });
});

describe("support messages", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("sendSupportMessage posts subject and body and returns the created message", async () => {
    const message = { id: "m1", subject: "Hi there", body: "A longer body text", createdAt: "2026-01-01T00:00:00.000Z", resolvedAt: null };
    mockFetchOnce(201, { message });
    expect(await sendSupportMessage("tok", { subject: "Hi there", body: "A longer body text" })).toEqual(message);
    const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/support\/messages$/);
    expect(init.method).toBe("POST");
  });

  it("listMySupportMessages returns the messages array", async () => {
    mockFetchOnce(200, { messages: [{ id: "m1" }] });
    expect(await listMySupportMessages("tok")).toEqual([{ id: "m1" }]);
  });
});
