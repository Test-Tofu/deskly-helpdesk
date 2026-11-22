import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { LoginPage } from "./LoginPage.js";
import * as api from "../lib/api.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return {
    ...actual,
    login: vi.fn(),
    adminLogin: vi.fn(),
    getMe: vi.fn(),
    pingAdminSession: vi.fn(),
    logoutTenant: vi.fn(),
    logoutAdmin: vi.fn()
  };
});

function renderLoginPage() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/login"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<div>Dashboard Loaded</div>} />
          <Route path="/admin" element={<div>Admin Dashboard Loaded</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  );
}

async function fillAndSubmit(email = "owner@acme.test", password = "Correct-Horse-9") {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText(/email/i), email);
  await user.type(screen.getByLabelText(/password/i), password);
  await user.click(screen.getByRole("button", { name: /sign in/i }));
}

describe("<LoginPage /> — tenant login", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(api.getMe).mockReset();
    vi.mocked(api.login).mockReset();
    vi.mocked(api.adminLogin).mockReset();
  });

  it("explains why the user is here when a failed silent refresh sent them to login, and only once", async () => {
    sessionStorage.setItem("deskly_session_expired", "1");
    const first = renderLoginPage();
    expect(await screen.findByText("Your session has expired. Please sign in again.")).toBeInTheDocument();
    first.unmount();

    renderLoginPage();
    expect(screen.queryByText("Your session has expired. Please sign in again.")).not.toBeInTheDocument();
  });

  it("renders email and password fields", () => {
    renderLoginPage();
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
  });

  it("on success, stores the session and navigates to the dashboard, without ever trying admin login", async () => {
    vi.mocked(api.login).mockResolvedValue({
      status: "ok",
      data: {
        accessToken: "access-123",
        refreshToken: "refresh-123",
        organization: { id: "org-1", name: "Acme Inc", slug: "acme" },
        user: { id: "user-1", email: "owner@acme.test", role: "OWNER" }
      }
    });

    renderLoginPage();
    await fillAndSubmit();

    await waitFor(() => expect(screen.getByText("Dashboard Loaded")).toBeInTheDocument());
    expect(localStorage.getItem("deskly_access_token")).toBe("access-123");
    expect(localStorage.getItem("deskly_account_kind")).toBe("tenant");
    expect(api.adminLogin).not.toHaveBeenCalled();
  });

  it("shows a suspended-organization message, without trying admin login", async () => {
    vi.mocked(api.login).mockResolvedValue({ status: "suspended", message: "This organization is suspended" });

    renderLoginPage();
    await fillAndSubmit();

    expect(await screen.findByText("This organization is suspended")).toBeInTheDocument();
    expect(api.adminLogin).not.toHaveBeenCalled();
  });

  it("shows a lockout message with a minutes estimate, without trying admin login", async () => {
    vi.mocked(api.login).mockResolvedValue({
      status: "locked_out",
      message: "Too many failed attempts. Try again later.",
      retryAfterSeconds: 125
    });

    renderLoginPage();
    await fillAndSubmit();

    expect(await screen.findByText(/about 3 minutes/)).toBeInTheDocument();
    expect(api.adminLogin).not.toHaveBeenCalled();
  });

  it("on an ambiguous email, shows an organization picker, and never tries admin login for the retry", async () => {
    vi.mocked(api.login).mockResolvedValueOnce({
      status: "ambiguous_organization",
      message: "pick one",
      organizations: [
        { slug: "org-a", name: "Org A" },
        { slug: "org-b", name: "Org B" }
      ]
    });

    renderLoginPage();
    await fillAndSubmit();

    expect(await screen.findByText("Org A")).toBeInTheDocument();
    expect(screen.getByText("Org B")).toBeInTheDocument();

    vi.mocked(api.login).mockResolvedValueOnce({
      status: "ok",
      data: {
        accessToken: "a",
        refreshToken: "b",
        organization: { id: "1", name: "Org A", slug: "org-a" },
        user: { id: "u1", email: "owner@acme.test", role: "OWNER" }
      }
    });

    const user = userEvent.setup();
    await user.click(screen.getByText("Org A"));

    expect(api.login).toHaveBeenLastCalledWith(expect.objectContaining({ organizationSlug: "org-a" }));
    await waitFor(() => expect(screen.getByText("Dashboard Loaded")).toBeInTheDocument());
    expect(api.adminLogin).not.toHaveBeenCalled();
  });
});

describe("<LoginPage /> — admin fallback", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(api.getMe).mockReset();
    vi.mocked(api.login).mockReset();
    vi.mocked(api.adminLogin).mockReset();
  });

  it("tries admin login only after the tenant attempt says 'invalid_credentials', and lands on the admin dashboard on success", async () => {
    vi.mocked(api.login).mockResolvedValue({ status: "invalid_credentials", message: "Incorrect email or password" });
    vi.mocked(api.adminLogin).mockResolvedValue({
      status: "ok",
      data: { accessToken: "admin-access", refreshToken: "admin-refresh", admin: { id: "a1", email: "admin@deskly.dev" } }
    });

    renderLoginPage();
    await fillAndSubmit("admin@deskly.dev", "AdminPass123");

    await waitFor(() => expect(screen.getByText("Admin Dashboard Loaded")).toBeInTheDocument());
    expect(api.login).toHaveBeenCalled();
    expect(api.adminLogin).toHaveBeenCalledWith({ email: "admin@deskly.dev", password: "AdminPass123" });
    expect(localStorage.getItem("deskly_account_kind")).toBe("admin");
  });

  it("shows one generic message when BOTH tenant and admin login reject the credentials", async () => {
    vi.mocked(api.login).mockResolvedValue({ status: "invalid_credentials", message: "Incorrect email or password" });
    vi.mocked(api.adminLogin).mockResolvedValue({ status: "invalid_credentials", message: "Incorrect email or password" });

    renderLoginPage();
    await fillAndSubmit("nobody@nowhere.test", "wrong");

    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect email or password");
    expect(screen.queryByText("Dashboard Loaded")).not.toBeInTheDocument();
    expect(screen.queryByText("Admin Dashboard Loaded")).not.toBeInTheDocument();
  });

  it("surfaces an admin-specific lockout message when the admin account is the one locked out", async () => {
    vi.mocked(api.login).mockResolvedValue({ status: "invalid_credentials", message: "Incorrect email or password" });
    vi.mocked(api.adminLogin).mockResolvedValue({
      status: "locked_out",
      message: "Too many failed attempts. Try again later.",
      retryAfterSeconds: 60
    });

    renderLoginPage();
    await fillAndSubmit("admin@deskly.dev", "wrong");

    expect(await screen.findByText(/about 1 minute/)).toBeInTheDocument();
  });

  it("does NOT try admin login when the tenant result is a suspended organization, not invalid credentials", async () => {
    vi.mocked(api.login).mockResolvedValue({ status: "suspended", message: "This organization is suspended" });

    renderLoginPage();
    await fillAndSubmit();

    expect(await screen.findByText("This organization is suspended")).toBeInTheDocument();
    expect(api.adminLogin).not.toHaveBeenCalled();
  });
});
