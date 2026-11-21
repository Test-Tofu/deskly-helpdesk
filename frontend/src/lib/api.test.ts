import { describe, it, expect, vi, beforeEach } from "vitest";
import { login, getMe, logoutTenant, adminLogin, pingAdminSession, logoutAdmin } from "./api.js";

function mockFetchOnce(status: number, body: unknown) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      status,
      json: () => Promise.resolve(body)
    } as Response)
  );
}

describe("login()", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("maps a 200 to status 'ok' with the response data", async () => {
    const data = { accessToken: "a", refreshToken: "b", organization: { id: "1", name: "Acme", slug: "acme" }, user: { id: "u1", email: "x@y.test", role: "OWNER" } };
    mockFetchOnce(200, data);
    const result = await login({ email: "x@y.test", password: "pw" });
    expect(result).toEqual({ status: "ok", data });
  });

  it("maps a 401 to 'invalid_credentials' with the backend's message", async () => {
    mockFetchOnce(401, { error: "Incorrect email or password" });
    const result = await login({ email: "x@y.test", password: "wrong" });
    expect(result).toEqual({ status: "invalid_credentials", message: "Incorrect email or password" });
  });

  it("maps a 403 to 'suspended'", async () => {
    mockFetchOnce(403, { error: "This organization is suspended" });
    const result = await login({ email: "x@y.test", password: "pw" });
    expect(result).toEqual({ status: "suspended", message: "This organization is suspended" });
  });

  it("maps a 409 to 'ambiguous_organization' with the organization list", async () => {
    mockFetchOnce(409, { error: "pick one", organizations: [{ slug: "a", name: "Org A" }, { slug: "b", name: "Org B" }] });
    const result = await login({ email: "x@y.test", password: "pw" });
    expect(result).toEqual({
      status: "ambiguous_organization",
      message: "pick one",
      organizations: [{ slug: "a", name: "Org A" }, { slug: "b", name: "Org B" }]
    });
  });

  it("maps a 429 to 'locked_out' with retryAfterSeconds", async () => {
    mockFetchOnce(429, { error: "Too many failed attempts. Try again later.", retryAfterSeconds: 842 });
    const result = await login({ email: "x@y.test", password: "pw" });
    expect(result).toEqual({
      status: "locked_out",
      message: "Too many failed attempts. Try again later.",
      retryAfterSeconds: 842
    });
  });

  it("maps a 400 to 'invalid_input'", async () => {
    mockFetchOnce(400, { error: "Invalid input" });
    const result = await login({ email: "not-an-email", password: "pw" });
    expect(result).toEqual({ status: "invalid_input", message: "Invalid input" });
  });

  it("maps a thrown fetch (network down) to 'network_error' without throwing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("fetch failed")));
    const result = await login({ email: "x@y.test", password: "pw" });
    expect(result.status).toBe("network_error");
  });

  it("maps an unexpected status code to 'network_error' rather than crashing", async () => {
    mockFetchOnce(500, { error: "boom" });
    const result = await login({ email: "x@y.test", password: "pw" });
    expect(result.status).toBe("network_error");
  });

  it("sends organizationSlug when provided (the disambiguation round trip)", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 200, json: () => Promise.resolve({}) } as Response);
    vi.stubGlobal("fetch", fetchMock);
    await login({ email: "x@y.test", password: "pw", organizationSlug: "acme" });
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({ email: "x@y.test", password: "pw", organizationSlug: "acme" });
  });
});

describe("getMe()", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns ok with the user on 200", async () => {
    const data = { user: { id: "u1", email: "x@y.test", role: "OWNER", organizationId: "o1" } };
    mockFetchOnce(200, data);
    const result = await getMe("token");
    expect(result).toEqual({ status: "ok", data });
  });

  it("returns unauthorized on a non-200", async () => {
    mockFetchOnce(401, { error: "Invalid or expired token" });
    const result = await getMe("expired-token");
    expect(result).toEqual({ status: "unauthorized" });
  });

  it("sends the token as a Bearer header", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 200, json: () => Promise.resolve({ user: {} }) } as Response);
    vi.stubGlobal("fetch", fetchMock);
    await getMe("my-token");
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer my-token");
  });
});

describe("logoutTenant()", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("never throws even if the network request fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    await expect(logoutTenant("refresh-token")).resolves.toBeUndefined();
  });
});

describe("adminLogin()", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("maps a 200 to status 'ok' with the response data", async () => {
    const data = { accessToken: "a", refreshToken: "b", admin: { id: "admin-1", email: "admin@deskly.dev" } };
    mockFetchOnce(200, data);
    const result = await adminLogin({ email: "admin@deskly.dev", password: "pw" });
    expect(result).toEqual({ status: "ok", data });
  });

  it("maps a 401 to 'invalid_credentials'", async () => {
    mockFetchOnce(401, { error: "Incorrect email or password" });
    const result = await adminLogin({ email: "admin@deskly.dev", password: "wrong" });
    expect(result).toEqual({ status: "invalid_credentials", message: "Incorrect email or password" });
  });

  it("maps a 429 to 'locked_out' with retryAfterSeconds", async () => {
    mockFetchOnce(429, { error: "Too many failed attempts. Try again later.", retryAfterSeconds: 300 });
    const result = await adminLogin({ email: "admin@deskly.dev", password: "pw" });
    expect(result).toEqual({
      status: "locked_out",
      message: "Too many failed attempts. Try again later.",
      retryAfterSeconds: 300
    });
  });

  it("hits /admin/auth/login, not /auth/login", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 200, json: () => Promise.resolve({}) } as Response);
    vi.stubGlobal("fetch", fetchMock);
    await adminLogin({ email: "admin@deskly.dev", password: "pw" });
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toContain("/admin/auth/login");
  });

  it("maps a thrown fetch to 'network_error' without throwing", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    const result = await adminLogin({ email: "admin@deskly.dev", password: "pw" });
    expect(result.status).toBe("network_error");
  });
});

describe("pingAdminSession()", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns ok on 200", async () => {
    mockFetchOnce(200, { organizations: [] });
    expect(await pingAdminSession("token")).toEqual({ status: "ok" });
  });

  it("returns unauthorized on a non-200", async () => {
    mockFetchOnce(401, { error: "Invalid or expired token" });
    expect(await pingAdminSession("expired")).toEqual({ status: "unauthorized" });
  });

  it("hits /admin/organizations with a Bearer header", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 200, json: () => Promise.resolve({}) } as Response);
    vi.stubGlobal("fetch", fetchMock);
    await pingAdminSession("my-token");
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/admin/organizations");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer my-token");
  });
});

describe("logoutAdmin()", () => {
  beforeEach(() => {
    vi.unstubAllGlobals();
  });

  it("never throws even if the network request fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    await expect(logoutAdmin("refresh-token")).resolves.toBeUndefined();
  });
});
