import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  listOrganizations,
  getOrganization,
  updateOrganizationLimits,
  setOrganizationSuspension,
  changeUserRole,
  listOrganizationInvites,
  createOrganizationInvite,
  ApiError
} from "./admin.js";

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

describe("listOrganizations()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns the organizations array", async () => {
    mockFetchOnce(200, { organizations: [{ id: "o1", name: "Acme" }] });
    const orgs = await listOrganizations("token");
    expect(orgs).toEqual([{ id: "o1", name: "Acme" }]);
  });

  it("throws ApiError(401) for a non-admin token", async () => {
    mockFetchOnce(401, { error: "Invalid or expired token" });
    await expect(listOrganizations("bad")).rejects.toMatchObject({ status: 401 });
  });
});

describe("getOrganization()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns the organization and recent activity", async () => {
    mockFetchOnce(200, { organization: { id: "o1", users: [] }, recentActivity: [] });
    const result = await getOrganization("token", "o1");
    expect(result.organization.id).toBe("o1");
  });

  it("throws ApiError(404) for an unknown org", async () => {
    mockFetchOnce(404, { error: "Organization not found" });
    await expect(getOrganization("token", "bogus")).rejects.toMatchObject({ status: 404 });
  });
});

describe("updateOrganizationLimits()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns the updated organization", async () => {
    mockFetchOnce(200, { organization: { id: "o1", seatLimit: 10 } });
    const org = await updateOrganizationLimits("token", "o1", { seatLimit: 10 });
    expect(org.seatLimit).toBe(10);
  });
});

describe("setOrganizationSuspension()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns the updated organization", async () => {
    mockFetchOnce(200, { organization: { id: "o1", suspended: true } });
    const org = await setOrganizationSuspension("token", "o1", true);
    expect(org.suspended).toBe(true);
  });
});

describe("changeUserRole()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("returns the updated user", async () => {
    mockFetchOnce(200, { user: { id: "u1", email: "a@a.test", role: "OWNER" } });
    const user = await changeUserRole("token", "o1", "u1", "OWNER");
    expect(user.role).toBe("OWNER");
  });

  it("throws ApiError(409) when it would leave the org with no owner", async () => {
    mockFetchOnce(409, { error: "This organization would be left with no owner." });
    await expect(changeUserRole("token", "o1", "u1", "AGENT")).rejects.toMatchObject({ status: 409 });
  });
});

describe("listOrganizationInvites() and createOrganizationInvite()", () => {
  beforeEach(() => vi.unstubAllGlobals());

  it("lists pending invites", async () => {
    mockFetchOnce(200, { invites: [{ id: "i1", email: "a@a.test", role: "AGENT" }] });
    const invites = await listOrganizationInvites("token", "o1");
    expect(invites).toHaveLength(1);
  });

  it("creates an invite and returns the dev link", async () => {
    mockFetchOnce(201, { invite: { id: "i1", email: "a@a.test", role: "OWNER" }, devInviteLink: "http://x/accept-invite?token=abc" });
    const result = await createOrganizationInvite("token", "o1", { email: "a@a.test", role: "OWNER" });
    expect(result.invite.role).toBe("OWNER");
    expect(result.devInviteLink).toContain("token=abc");
  });

  it("throws ApiError(403) at the seat limit", async () => {
    mockFetchOnce(403, { error: "This organization is at its seat limit." });
    await expect(createOrganizationInvite("token", "o1", { email: "a@a.test", role: "AGENT" })).rejects.toBeInstanceOf(ApiError);
  });
});
