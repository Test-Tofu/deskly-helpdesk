import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import { AuthProvider, useAuth } from "./AuthContext.js";
import { saveSession, saveOrganization, loadSession } from "../lib/tokens.js";
import * as api from "../lib/api.js";
import * as session from "../lib/session.js";

vi.mock("../lib/session.js", async () => {
  const actual = await vi.importActual<typeof session>("../lib/session.js");
  return { ...actual, refreshSession: vi.fn() };
});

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
    vi.mocked(session.refreshSession).mockReset().mockResolvedValue("rejected");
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

  it("a stale access token on reload is renewed silently: refresh, retry GET /me, stay signed in", async () => {
    saveSession({ accessToken: "expired", refreshToken: "r1", kind: "tenant" });
    saveOrganization({ id: "o1", name: "Acme Inc", slug: "acme" });
    vi.mocked(api.getMe)
      .mockResolvedValueOnce({ status: "unauthorized" })
      .mockResolvedValueOnce({ status: "ok", data: { user: { id: "u1", email: "owner@acme.test", role: "OWNER", organizationId: "o1" } } });
    vi.mocked(session.refreshSession).mockImplementation(async () => {
      saveSession({ accessToken: "renewed", refreshToken: "r2", kind: "tenant" });
      return "ok";
    });

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByText(/kind:tenant/)).toBeInTheDocument());
    expect(api.getMe).toHaveBeenNthCalledWith(1, "expired");
    expect(api.getMe).toHaveBeenNthCalledWith(2, "renewed");
    expect(loadSession()?.accessToken).toBe("renewed");
  });

  it("a stale admin access token on reload is renewed silently too", async () => {
    saveSession({ accessToken: "expired", refreshToken: "r1", kind: "admin" });
    vi.mocked(api.pingAdminSession).mockResolvedValueOnce({ status: "unauthorized" }).mockResolvedValueOnce({ status: "ok" });
    vi.mocked(session.refreshSession).mockImplementation(async () => {
      saveSession({ accessToken: "renewed", refreshToken: "r2", kind: "admin" });
      return "ok";
    });

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByText(/kind:admin/)).toBeInTheDocument());
    expect(api.pingAdminSession).toHaveBeenNthCalledWith(2, "renewed");
  });

  it("does not even attempt a refresh when the stored token is still valid", async () => {
    saveSession({ accessToken: "a", refreshToken: "b", kind: "tenant" });
    vi.mocked(api.getMe).mockResolvedValue({
      status: "ok",
      data: { user: { id: "u1", email: "owner@acme.test", role: "OWNER", organizationId: "o1" } }
    });

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );

    await waitFor(() => expect(screen.getByText(/kind:tenant/)).toBeInTheDocument());
    expect(session.refreshSession).not.toHaveBeenCalled();
  });

  it("when a refresh is rejected mid-session, the provider resets to logged out so RequireAuth can redirect", async () => {
    saveSession({ accessToken: "a", refreshToken: "b", kind: "tenant" });
    vi.mocked(api.getMe).mockResolvedValue({
      status: "ok",
      data: { user: { id: "u1", email: "owner@acme.test", role: "OWNER", organizationId: "o1" } }
    });

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>
    );
    await waitFor(() => expect(screen.getByText(/kind:tenant/)).toBeInTheDocument());

    act(() => {
      window.dispatchEvent(new Event(session.SESSION_EXPIRED_EVENT));
    });

    await waitFor(() => expect(screen.getByText(/kind:none/)).toBeInTheDocument());
  });
});
