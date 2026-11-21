import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { AuthProvider, useAuth } from "./AuthContext.js";
import { saveSession, saveOrganization } from "../lib/tokens.js";
import * as api from "../lib/api.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return {
    ...actual,
    getMe: vi.fn(),
    pingAdminSession: vi.fn(),
    logoutTenant: vi.fn(),
    logoutAdmin: vi.fn()
  };
});

function Probe() {
  const { accountKind, user, organization, admin, isLoadingInitialSession } = useAuth();
  if (isLoadingInitialSession) return <div>loading</div>;
  return (
    <div>
      kind:{accountKind ?? "none"} user:{user?.email ?? "none"} org:{organization?.name ?? "none"} admin:
      {admin ? "present" : "none"}
    </div>
  );
}

describe("<AuthProvider /> session restore", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(api.getMe).mockReset();
    vi.mocked(api.pingAdminSession).mockReset();
  });

  it("with no stored session, finishes loading as logged out and never calls either verify endpoint", async () => {
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );
    await waitFor(() => expect(screen.getByText(/kind:none/)).toBeInTheDocument());
    expect(api.getMe).not.toHaveBeenCalled();
    expect(api.pingAdminSession).not.toHaveBeenCalled();
  });

  it("restores a valid tenant session via GET /me", async () => {
    saveSession({ accessToken: "a", refreshToken: "b", kind: "tenant" });
    saveOrganization({ id: "org-1", name: "Acme Inc", slug: "acme" });
    vi.mocked(api.getMe).mockResolvedValue({
      status: "ok",
      data: { user: { id: "u1", email: "owner@acme.test", role: "OWNER", organizationId: "org-1" } }
    });

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByText(/kind:tenant/)).toBeInTheDocument());
    expect(screen.getByText(/user:owner@acme.test/)).toBeInTheDocument();
    expect(screen.getByText(/org:Acme Inc/)).toBeInTheDocument();
    expect(api.pingAdminSession).not.toHaveBeenCalled();
  });

  it("restores a valid admin session via pingAdminSession, without ever calling GET /me", async () => {
    saveSession({ accessToken: "a", refreshToken: "b", kind: "admin" });
    vi.mocked(api.pingAdminSession).mockResolvedValue({ status: "ok" });

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByText(/kind:admin/)).toBeInTheDocument());
    expect(screen.getByText(/admin:present/)).toBeInTheDocument();
    expect(api.getMe).not.toHaveBeenCalled();
  });

  it("clears a stale tenant session when GET /me rejects it", async () => {
    saveSession({ accessToken: "expired", refreshToken: "b", kind: "tenant" });
    vi.mocked(api.getMe).mockResolvedValue({ status: "unauthorized" });

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByText(/kind:none/)).toBeInTheDocument());
    expect(localStorage.getItem("deskly_access_token")).toBeNull();
  });

  it("clears a stale admin session when pingAdminSession rejects it", async () => {
    saveSession({ accessToken: "expired", refreshToken: "b", kind: "admin" });
    vi.mocked(api.pingAdminSession).mockResolvedValue({ status: "unauthorized" });

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByText(/kind:none/)).toBeInTheDocument());
    expect(localStorage.getItem("deskly_access_token")).toBeNull();
  });
});
