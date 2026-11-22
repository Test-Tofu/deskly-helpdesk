import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { SignupPage } from "./SignupPage.js";
import * as signupLib from "../lib/signup.js";

vi.mock("../lib/signup.js", () => ({ signup: vi.fn() }));

function renderSignup() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/signup"]}>
        <Routes>
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/" element={<div>Dashboard Loaded</div>} />
          <Route path="/login" element={<div>Login Page</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  );
}

async function fill(user: ReturnType<typeof userEvent.setup>, password = "Correct-Horse-Battery-9", confirm = password) {
  await user.type(screen.getByLabelText(/organization name/i), "Acme");
  await user.type(screen.getByLabelText(/^email/i), "o@acme.test");
  await user.type(screen.getByLabelText(/^password/i), password);
  await user.type(screen.getByLabelText(/confirm password/i), confirm);
}

describe("<SignupPage />", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(signupLib.signup).mockReset();
  });

  it("creates the organization, signs the owner in, and lands on the dashboard", async () => {
    vi.mocked(signupLib.signup).mockResolvedValue({
      status: "ok",
      data: {
        accessToken: "a",
        refreshToken: "r",
        organization: { id: "o1", name: "Acme", slug: "acme" },
        user: { id: "u1", email: "o@acme.test", role: "OWNER" }
      }
    });
    renderSignup();
    const user = userEvent.setup();
    await fill(user);
    await user.click(screen.getByRole("button", { name: /create organization/i }));

    expect(await screen.findByText("Dashboard Loaded")).toBeInTheDocument();
    expect(signupLib.signup).toHaveBeenCalledWith({ organizationName: "Acme", email: "o@acme.test", password: "Correct-Horse-Battery-9" });
    expect(localStorage.getItem("deskly_account_kind")).toBe("tenant");
  });

  it("blocks a short password and a mismatched confirmation before calling the server", async () => {
    renderSignup();
    const user = userEvent.setup();
    await fill(user, "short");
    await user.click(screen.getByRole("button", { name: /create organization/i }));
    expect(await screen.findByText(/at least 12 characters/i)).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/^password/i));
    await user.clear(screen.getByLabelText(/confirm password/i));
    await user.type(screen.getByLabelText(/^password/i), "Correct-Horse-Battery-9");
    await user.type(screen.getByLabelText(/confirm password/i), "Correct-Horse-Battery-8");
    await user.click(screen.getByRole("button", { name: /create organization/i }));
    expect(await screen.findByText(/do not match/i)).toBeInTheDocument();
    expect(signupLib.signup).not.toHaveBeenCalled();
  });

  it("shows the server's message when signup fails and stays on the page", async () => {
    vi.mocked(signupLib.signup).mockResolvedValue({ status: "conflict", message: "Could not create the organization. Please try again." });
    renderSignup();
    const user = userEvent.setup();
    await fill(user);
    await user.click(screen.getByRole("button", { name: /create organization/i }));

    expect(await screen.findByText(/could not create the organization/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("Dashboard Loaded")).not.toBeInTheDocument());
  });

  it("links back to sign in", async () => {
    renderSignup();
    const user = userEvent.setup();
    await user.click(screen.getByRole("link", { name: /sign in/i }));
    expect(await screen.findByText("Login Page")).toBeInTheDocument();
  });
});
