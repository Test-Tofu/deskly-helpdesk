import { describe, it, expect, vi, beforeEach } from "vitest";
import { listInvites, createInvite, revokeInvite, getInviteByToken, acceptInvite, ApiError } from "./invites.js";

function mockFetchOnce(status: number, body: unknown, ok = status >= 200 && status < 300) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok,
      status,
      json: () => Promise.resolve(body)
    } as Response)
  );
}

describe("listInvites()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns the invites array on success", async () => {
    mockFetchOnce(200, { invites: [{ id: "i1", email: "a@a.test", role: "AGENT" }] });
    expect(await listInvites("token")).toEqual([{ id: "i1", email: "a@a.test", role: "AGENT" }]);
  });

  it("throws ApiError(403) when the caller isn't owner/admin", async () => {
    mockFetchOnce(403, { error: "You do not have permission to do that" });
    await expect(listInvites("agent-token")).rejects.toMatchObject({ status: 403 });
  });
});

describe("createInvite()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns the created invite and dev link", async () => {
    mockFetchOnce(201, { invite: { id: "i1", email: "a@a.test", role: "AGENT" }, devInviteLink: "http://x/accept-invite?token=abc" });
    const result = await createInvite("token", { email: "a@a.test", role: "AGENT" });
    expect(result.invite.id).toBe("i1");
    expect(result.devInviteLink).toContain("token=abc");
  });

  it("throws ApiError(403) at the seat limit", async () => {
    mockFetchOnce(403, { error: "This organization is at its seat limit (3)." });
    await expect(createInvite("token", { email: "a@a.test", role: "AGENT" })).rejects.toMatchObject({ status: 403 });
  });

  it("throws ApiError(409) for a duplicate pending invite", async () => {
    mockFetchOnce(409, { error: "That email already has a pending invite" });
    await expect(createInvite("token", { email: "a@a.test", role: "AGENT" })).rejects.toMatchObject({ status: 409 });
  });
});

describe("revokeInvite()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("resolves on a 204", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, status: 204, json: () => Promise.reject(new Error("no body")) } as Response));
    await expect(revokeInvite("token", "i1")).resolves.toBeUndefined();
  });

  it("throws ApiError(404) for another organization's invite id", async () => {
    mockFetchOnce(404, { error: "Invite not found" });
    await expect(revokeInvite("token", "someone-elses-invite")).rejects.toMatchObject({ status: 404 });
  });
});

describe("getInviteByToken()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns the preview without an auth header", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ email: "a@a.test", role: "AGENT", organizationName: "Acme" })
    } as Response);
    vi.stubGlobal("fetch", fetchMock);
    const preview = await getInviteByToken("abc");
    expect(preview.organizationName).toBe("Acme");
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit | undefined];
    expect(init).toBeUndefined();
  });

  it("throws ApiError(410) for an expired invite", async () => {
    mockFetchOnce(410, { error: "This invite has expired." });
    await expect(getInviteByToken("expired")).rejects.toMatchObject({ status: 410 });
  });

  it("throws ApiError(404) for a bogus token", async () => {
    mockFetchOnce(404, { error: "Invite not found" });
    await expect(getInviteByToken("bogus")).rejects.toMatchObject({ status: 404 });
  });
});

describe("acceptInvite()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns tokens + org + user on success", async () => {
    mockFetchOnce(201, {
      accessToken: "a",
      refreshToken: "b",
      organization: { id: "o1", name: "Acme", slug: "acme" },
      user: { id: "u1", email: "a@a.test", role: "AGENT" }
    });
    const result = await acceptInvite("abc", "a-strong-password");
    expect(result.user.email).toBe("a@a.test");
    expect(result.accessToken).toBe("a");
  });

  it("throws ApiError and propagates the network failure message", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    await expect(acceptInvite("abc", "a-strong-password")).rejects.toBeInstanceOf(ApiError);
  });
});
