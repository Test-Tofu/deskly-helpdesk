import { describe, it, expect, vi, beforeEach } from "vitest";
import { signup } from "./signup.js";

function mockFetchOnce(status: number, body: unknown) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: status < 400, status, json: () => Promise.resolve(body) } as Response));
}

const params = { organizationName: "Acme", email: "o@acme.test", password: "Correct-Horse-Battery-9" };

describe("signup()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns the session data on 201 and posts the exact payload", async () => {
    const data = {
      accessToken: "a",
      refreshToken: "r",
      organization: { id: "o1", name: "Acme", slug: "acme" },
      user: { id: "u1", email: "o@acme.test", role: "OWNER" }
    };
    mockFetchOnce(201, data);
    const result = await signup(params);
    expect(result).toEqual({ status: "ok", data });

    const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/\/auth\/signup$/);
    expect(JSON.parse(init.body as string)).toEqual(params);
  });

  it("maps 400 to invalid_input, 409 to conflict, 429 to rate_limited", async () => {
    mockFetchOnce(400, { error: "Invalid input" });
    expect((await signup(params)).status).toBe("invalid_input");
    mockFetchOnce(409, { error: "Could not create organization. Please try again." });
    expect(await signup(params)).toMatchObject({ status: "conflict", message: "Could not create organization. Please try again." });
    mockFetchOnce(429, { error: "Rate limit exceeded" });
    expect((await signup(params)).status).toBe("rate_limited");
  });

  it("maps a network failure and a non-JSON body without throwing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    expect((await signup(params)).status).toBe("network_error");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 502, json: () => Promise.reject(new Error("html")) } as Response));
    expect((await signup(params)).status).toBe("network_error");
  });
});
