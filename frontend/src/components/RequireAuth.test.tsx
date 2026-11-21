import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { RequireAuth } from "./RequireAuth.js";
import { saveSession } from "../lib/tokens.js";
import * as api from "../lib/api.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return { ...actual, getMe: vi.fn(), pingAdminSession: vi.fn() };
});

function renderProtected(kind: "tenant" | "admin" | "any") {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/protected"]}>
        <Routes>
          <Route
            path="/protected"
            element={
              <RequireAuth kind={kind}>
                <div>Protected content</div>
              </RequireAuth>
            }
          />
          <Route path="/login" element={<div>Login page</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  );
}

describe("<RequireAuth />", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(api.getMe).mockReset();
    vi.mocked(api.pingAdminSession).mockReset();
  });

  it("redirects to /login with no session, for every kind", async () => {
    renderProtected("tenant");
    await waitFor(() => expect(screen.getByText("Login page")).toBeInTheDocument());
  });

  it("redirects a tenant session away from an admin-only route", async () => {
    saveSession({ accessToken: "a", refreshToken: "b", kind: "tenant" });
    vi.mocked(api.getMe).mockResolvedValue({
      status: "ok",
      data: { user: { id: "u1", email: "x@y.test", role: "OWNER", organizationId: "o1" } }
    });

    renderProtected("admin");
    await waitFor(() => expect(screen.getByText("Login page")).toBeInTheDocument());
  });

  it("redirects an admin session away from a tenant-only route", async () => {
    saveSession({ accessToken: "a", refreshToken: "b", kind: "admin" });
    vi.mocked(api.pingAdminSession).mockResolvedValue({ status: "ok" });

    renderProtected("tenant");
    await waitFor(() => expect(screen.getByText("Login page")).toBeInTheDocument());
  });

  it("'any' allows a tenant session through", async () => {
    saveSession({ accessToken: "a", refreshToken: "b", kind: "tenant" });
    vi.mocked(api.getMe).mockResolvedValue({
      status: "ok",
      data: { user: { id: "u1", email: "x@y.test", role: "OWNER", organizationId: "o1" } }
    });

    renderProtected("any");
    await waitFor(() => expect(screen.getByText("Protected content")).toBeInTheDocument());
  });

  it("'any' allows an admin session through", async () => {
    saveSession({ accessToken: "a", refreshToken: "b", kind: "admin" });
    vi.mocked(api.pingAdminSession).mockResolvedValue({ status: "ok" });

    renderProtected("any");
    await waitFor(() => expect(screen.getByText("Protected content")).toBeInTheDocument());
  });

  it("'any' still redirects with no session at all", async () => {
    renderProtected("any");
    await waitFor(() => expect(screen.getByText("Login page")).toBeInTheDocument());
  });
});
