import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { AcceptInvitePage } from "./AcceptInvitePage.js";
import * as invites from "../lib/invites.js";

vi.mock("../lib/invites.js", async () => {
  const actual = await vi.importActual<typeof invites>("../lib/invites.js");
  return { ...actual, getInviteByToken: vi.fn(), acceptInvite: vi.fn() };
});

function renderPage(query = "?token=abc") {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[`/accept-invite${query}`]}>
        <Routes>
          <Route path="/accept-invite" element={<AcceptInvitePage />} />
          <Route path="/" element={<div>Dashboard landing</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  );
}

describe("<AcceptInvitePage />", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(invites.getInviteByToken).mockReset();
    vi.mocked(invites.acceptInvite).mockReset();
  });

  it("shows the organization name, email, and role from the preview", async () => {
    vi.mocked(invites.getInviteByToken).mockResolvedValue({ email: "a@a.test", role: "AGENT", organizationName: "Acme" });
    renderPage();

    expect(await screen.findByText("Join Acme")).toBeInTheDocument();
    expect(screen.getByText(/a@a.test/)).toBeInTheDocument();
    expect(screen.getByText(/agent/i)).toBeInTheDocument();
  });

  it("shows an expired message for a 410 and never renders the password form", async () => {
    vi.mocked(invites.getInviteByToken).mockRejectedValue(new invites.ApiError(410, "This invite has expired."));
    renderPage();

    expect(await screen.findByText(/expired/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^password$/i)).not.toBeInTheDocument();
  });

  it("shows an invalid-link message for a 404", async () => {
    vi.mocked(invites.getInviteByToken).mockRejectedValue(new invites.ApiError(404, "Invite not found"));
    renderPage();

    expect(await screen.findByText(/isn.t valid/i)).toBeInTheDocument();
  });

  it("rejects mismatched passwords client-side without calling acceptInvite", async () => {
    vi.mocked(invites.getInviteByToken).mockResolvedValue({ email: "a@a.test", role: "AGENT", organizationName: "Acme" });
    renderPage();
    await screen.findByText("Join Acme");

    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^password$/i), "a-strong-password-1");
    await user.type(screen.getByLabelText(/confirm password/i), "a-different-password-2");
    await user.click(screen.getByRole("button", { name: /create my account/i }));

    expect(await screen.findByText(/don.t match/i)).toBeInTheDocument();
    expect(invites.acceptInvite).not.toHaveBeenCalled();
  });

  it("on success, logs the user in and navigates to the dashboard", async () => {
    vi.mocked(invites.getInviteByToken).mockResolvedValue({ email: "a@a.test", role: "AGENT", organizationName: "Acme" });
    vi.mocked(invites.acceptInvite).mockResolvedValue({
      accessToken: "a",
      refreshToken: "b",
      organization: { id: "o1", name: "Acme", slug: "acme" },
      user: { id: "u1", email: "a@a.test", role: "AGENT" }
    });
    renderPage();
    await screen.findByText("Join Acme");

    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^password$/i), "a-strong-password-1");
    await user.type(screen.getByLabelText(/confirm password/i), "a-strong-password-1");
    await user.click(screen.getByRole("button", { name: /create my account/i }));

    expect(await screen.findByText("Dashboard landing")).toBeInTheDocument();
    expect(invites.acceptInvite).toHaveBeenCalledWith("abc", "a-strong-password-1");
  });

  it("surfaces a seat-limit error from the backend on submit", async () => {
    vi.mocked(invites.getInviteByToken).mockResolvedValue({ email: "a@a.test", role: "AGENT", organizationName: "Acme" });
    vi.mocked(invites.acceptInvite).mockRejectedValue(
      new invites.ApiError(403, "This organization has reached its seat limit.")
    );
    renderPage();
    await screen.findByText("Join Acme");

    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/^password$/i), "a-strong-password-1");
    await user.type(screen.getByLabelText(/confirm password/i), "a-strong-password-1");
    await user.click(screen.getByRole("button", { name: /create my account/i }));

    expect(await screen.findByText(/seat limit/i)).toBeInTheDocument();
  });
});
