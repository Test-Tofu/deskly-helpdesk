import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fetchWithAuth, refreshSession, consumeSessionExpiredFlag, SESSION_EXPIRED_EVENT } from "./session.js";
import { saveSession, loadSession } from "./tokens.js";

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function json(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as Response;
}

/** Routes fetch by path suffix and records every call. */
function installFetch(routes: Record<string, Handler>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    calls.push({ url, init });
    const key = Object.keys(routes).find((k) => url.endsWith(k));
    if (!key) throw new Error(`unexpected fetch ${url}`);
    return routes[key]!(url, init);
  });
  vi.stubGlobal("fetch", fn);
  return { calls, fn };
}

const bearer = (init: RequestInit) => (init.headers as Record<string, string>).Authorization;
const refreshCalls = <T extends { url: string }>(calls: T[]): T[] => calls.filter((c) => /\/refresh$/.test(c.url));

describe("fetchWithAuth()", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.unstubAllGlobals();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sends the newest stored access token, not a stale one captured by an old render", async () => {
    saveSession({ accessToken: "fresh", refreshToken: "r", kind: "tenant" });
    const { calls } = installFetch({ "/tickets": () => json(200, { ok: true }) });

    await fetchWithAuth("/tickets", undefined, "stale");

    expect(bearer(calls[0]!.init)).toBe("Bearer fresh");
  });

  // Regression: Fastify 400s ("Body cannot be empty when content-type is
  // application/json") on a body-less request that declares JSON. That broke
  // AI drafts, revoking an invite and checkout from the browser.
  it("sends NO Content-Type on a request without a body (POST draft, DELETE invite)", async () => {
    const { calls } = installFetch({ "/draft": () => json(200, {}), "/invites/i1": () => json(204, {}) });

    await fetchWithAuth("/tickets/t1/draft", { method: "POST" }, "tok");
    await fetchWithAuth("/invites/i1", { method: "DELETE" }, "tok");

    for (const call of calls) {
      expect(Object.keys(call.init.headers as Record<string, string>).map((k) => k.toLowerCase())).not.toContain("content-type");
    }
  });

  it("sends Content-Type: application/json when there is a body, including on the post-refresh retry", async () => {
    saveSession({ accessToken: "old", refreshToken: "r1", kind: "tenant" });
    const { calls } = installFetch({
      "/tickets": (_u, init) => (bearer(init) === "Bearer new" ? json(201, {}) : json(401, {})),
      "/auth/refresh": () => json(200, { accessToken: "new", refreshToken: "r2" })
    });

    await fetchWithAuth("/tickets", { method: "POST", body: JSON.stringify({ subject: "x" }) }, "old");

    const ticketCalls = calls.filter((c) => c.url.endsWith("/tickets"));
    expect(ticketCalls).toHaveLength(2);
    for (const call of ticketCalls) {
      expect((call.init.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    }
  });

  it("falls back to the token it was given when nothing is stored", async () => {
    const { calls } = installFetch({ "/tickets": () => json(200, {}) });
    await fetchWithAuth("/tickets", undefined, "given");
    expect(bearer(calls[0]!.init)).toBe("Bearer given");
  });

  it("on a 401, refreshes once, stores the rotated tokens, and retries with the new access token", async () => {
    saveSession({ accessToken: "old", refreshToken: "r1", kind: "tenant" });
    const { calls } = installFetch({
      "/tickets": (_u, init) => (bearer(init) === "Bearer new" ? json(200, { tickets: [] }) : json(401, { error: "Invalid or expired token" })),
      "/auth/refresh": () => json(200, { accessToken: "new", refreshToken: "r2" })
    });

    const res = await fetchWithAuth("/tickets", { method: "GET" }, "old");

    expect(res.status).toBe(200);
    expect(loadSession()).toEqual({ accessToken: "new", refreshToken: "r2", kind: "tenant" });
    const refresh = refreshCalls(calls);
    expect(refresh).toHaveLength(1);
    expect(JSON.parse(refresh[0]!.init.body as string)).toEqual({ refreshToken: "r1" });
    expect(calls.filter((c) => c.url.endsWith("/tickets"))).toHaveLength(2);
  });

  it("an admin session refreshes against the admin endpoint and keeps its kind", async () => {
    saveSession({ accessToken: "old", refreshToken: "r1", kind: "admin" });
    const { calls } = installFetch({
      "/admin/organizations": (_u, init) => (bearer(init) === "Bearer new" ? json(200, {}) : json(401, {})),
      "/admin/auth/refresh": () => json(200, { accessToken: "new", refreshToken: "r2" })
    });

    await fetchWithAuth("/admin/organizations", undefined, "old");

    expect(refreshCalls(calls)[0]!.url).toMatch(/\/admin\/auth\/refresh$/);
    expect(loadSession()?.kind).toBe("admin");
  });

  it("concurrent 401s share ONE refresh call (refresh tokens rotate, a second call would burn it)", async () => {
    saveSession({ accessToken: "old", refreshToken: "r1", kind: "tenant" });
    const { calls } = installFetch({
      "/a": (_u, init) => (bearer(init) === "Bearer new" ? json(200, {}) : json(401, {})),
      "/b": (_u, init) => (bearer(init) === "Bearer new" ? json(200, {}) : json(401, {})),
      "/c": (_u, init) => (bearer(init) === "Bearer new" ? json(200, {}) : json(401, {})),
      "/auth/refresh": async () => {
        await new Promise((r) => setTimeout(r, 20));
        return json(200, { accessToken: "new", refreshToken: "r2" });
      }
    });

    const results = await Promise.all([fetchWithAuth("/a", undefined, "old"), fetchWithAuth("/b", undefined, "old"), fetchWithAuth("/c", undefined, "old")]);

    expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
    expect(refreshCalls(calls)).toHaveLength(1);
  });

  it("a REJECTED refresh ends the session: clears tokens, fires the event, sets the login notice, returns the original 401", async () => {
    saveSession({ accessToken: "old", refreshToken: "r1", kind: "tenant" });
    installFetch({
      "/tickets": () => json(401, { error: "Invalid or expired token" }),
      "/auth/refresh": () => json(401, { error: "Invalid or expired refresh token" })
    });
    const onExpired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);

    const res = await fetchWithAuth("/tickets", undefined, "old");
    window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);

    expect(res.status).toBe(401);
    expect(loadSession()).toBeNull();
    expect(onExpired).toHaveBeenCalledTimes(1);
    expect(consumeSessionExpiredFlag()).toBe(true);
    expect(consumeSessionExpiredFlag()).toBe(false); // read once
  });

  it("if another tab already rotated the refresh token, adopts that session instead of signing out", async () => {
    saveSession({ accessToken: "old", refreshToken: "r1", kind: "tenant" });
    installFetch({
      "/tickets": (_u, init) => (bearer(init) === "Bearer tab2" ? json(200, {}) : json(401, {})),
      "/auth/refresh": () => {
        // Meanwhile the other tab won the race and stored its result.
        saveSession({ accessToken: "tab2", refreshToken: "r2", kind: "tenant" });
        return json(401, { error: "Invalid or expired refresh token" });
      }
    });
    const onExpired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);

    const res = await fetchWithAuth("/tickets", undefined, "old");
    window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);

    expect(res.status).toBe(200);
    expect(onExpired).not.toHaveBeenCalled();
    expect(loadSession()?.accessToken).toBe("tab2");
  });

  it("a network failure during refresh keeps the session (being offline must not sign anyone out)", async () => {
    saveSession({ accessToken: "old", refreshToken: "r1", kind: "tenant" });
    installFetch({
      "/tickets": () => json(401, {}),
      "/auth/refresh": () => {
        throw new TypeError("Failed to fetch");
      }
    });
    const onExpired = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, onExpired);

    const res = await fetchWithAuth("/tickets", undefined, "old");
    window.removeEventListener(SESSION_EXPIRED_EVENT, onExpired);

    expect(res.status).toBe(401);
    expect(loadSession()).not.toBeNull();
    expect(onExpired).not.toHaveBeenCalled();
  });

  it("a 5xx from the refresh endpoint keeps the session too", async () => {
    saveSession({ accessToken: "old", refreshToken: "r1", kind: "tenant" });
    installFetch({ "/tickets": () => json(401, {}), "/auth/refresh": () => json(503, { error: "down" }) });

    const res = await fetchWithAuth("/tickets", undefined, "old");

    expect(res.status).toBe(401);
    expect(loadSession()?.refreshToken).toBe("r1");
  });

  it("does not refresh for non-401 failures", async () => {
    saveSession({ accessToken: "t", refreshToken: "r1", kind: "tenant" });
    const { calls } = installFetch({ "/tickets": () => json(403, { error: "no" }) });

    const res = await fetchWithAuth("/tickets", undefined, "t");

    expect(res.status).toBe(403);
    expect(refreshCalls(calls)).toHaveLength(0);
  });

  it("does not try to refresh when there is no stored session", async () => {
    const { calls } = installFetch({ "/tickets": () => json(401, {}) });

    const res = await fetchWithAuth("/tickets", undefined, "t");

    expect(res.status).toBe(401);
    expect(refreshCalls(calls)).toHaveLength(0);
  });

  it("retries only once: a second 401 after a successful refresh is returned, not looped on", async () => {
    saveSession({ accessToken: "old", refreshToken: "r1", kind: "tenant" });
    const { calls } = installFetch({
      "/tickets": () => json(401, {}),
      "/auth/refresh": () => json(200, { accessToken: "new", refreshToken: "r2" })
    });

    const res = await fetchWithAuth("/tickets", undefined, "old");

    expect(res.status).toBe(401);
    expect(calls.filter((c) => c.url.endsWith("/tickets"))).toHaveLength(2);
    expect(refreshCalls(calls)).toHaveLength(1);
  });
});

describe("refreshSession()", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("reports 'none' with no session and never calls the network", async () => {
    const { fn } = installFetch({});
    expect(await refreshSession()).toBe("none");
    expect(fn).not.toHaveBeenCalled();
  });

  it("treats a malformed 200 body as unreachable and keeps the old session", async () => {
    saveSession({ accessToken: "old", refreshToken: "r1", kind: "tenant" });
    installFetch({ "/auth/refresh": () => json(200, { nope: true }) });

    expect(await refreshSession()).toBe("unreachable");
    expect(loadSession()?.refreshToken).toBe("r1");
  });
});
