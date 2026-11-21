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
    getMe: vi.fn(),
    logout: vi.fn()
  };
});

function renderLoginPage() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/login"]}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/" element={<div>Dashboard Loaded</div>} />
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

describe("<LoginPage />", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(api.getMe).mockReset();
    vi.mocked(api.login).mockReset();
  });

  it("renders email and password fields", () => {
    renderLoginPage();
    expect(screen.getByLabelText(/email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/password/i)).toBeInTheDocument();
  });

  it("on success, stores the session and navigates to the dashboard", async () => {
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
  });

  it("shows the backend's message on invalid credentials, without navigating", async () => {
    vi.mocked(api.login).mockResolvedValue({ status: "invalid_credentials", message: "Incorrect email or password" });

    renderLoginPage();
    await fillAndSubmit();

    expect(await screen.findByRole("alert")).toHaveTextContent("Incorrect email or password");
    expect(screen.queryByText("Dashboard Loaded")).not.toBeInTheDocument();
  });

  it("shows a suspended-organization message", async () => {
    vi.mocked(api.login).mockResolvedValue({ status: "suspended", message: "This organization is suspended" });

    renderLoginPage();
    await fillAndSubmit();

    expect(await screen.findByText("This organization is suspended")).toBeInTheDocument();
  });

  it("shows a lockout message with a minutes estimate", async () => {
    vi.mocked(api.login).mockResolvedValue({
      status: "locked_out",
      message: "Too many failed attempts. Try again later.",
      retryAfterSeconds: 125
    });

    renderLoginPage();
    await fillAndSubmit();

    expect(await screen.findByText(/about 3 minutes/)).toBeInTheDocument();
  });

  it("on an ambiguous email, shows an organization picker instead of an error, then logs in with the chosen slug", async () => {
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

    expect(api.login).toHaveBeenLastCalledWith(
      expect.objectContaining({ organizationSlug: "org-a" })
    );
    await waitFor(() => expect(screen.getByText("Dashboard Loaded")).toBeInTheDocument());
  });
});
