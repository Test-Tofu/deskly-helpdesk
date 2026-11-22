import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { TeamPage } from "./TeamPage.js";
import { saveSession } from "../lib/tokens.js";
import * as api from "../lib/api.js";
import * as tickets from "../lib/tickets.js";
import * as invites from "../lib/invites.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return { ...actual, getMe: vi.fn(), pingAdminSession: vi.fn() };
});

vi.mock("../lib/tickets.js", async () => {
  const actual = await vi.importActual<typeof tickets>("../lib/tickets.js");
  return { ...actual, listAssignableUsers: vi.fn() };
});

vi.mock("../lib/invites.js", async () => {
  const actual = await vi.importActual<typeof invites>("../lib/invites.js");
  return { ...actual, listInvites: vi.fn(), createInvite: vi.fn(), revokeInvite: vi.fn() };
});

function renderTeam() {
  return render(
    <AuthProvider>
      <MemoryRouter>
        <TeamPage />
      </MemoryRouter>
    </AuthProvider>
  );
}

function mockMe(role: "OWNER" | "AGENT") {
  vi.mocked(api.getMe).mockResolvedValue({
    status: "ok",
    data: { user: { id: "u1", email: "me@a.test", role, organizationId: "o1" } }
  });
}

describe("<TeamPage />", () => {
  beforeEach(() => {
    localStorage.clear();
    saveSession({ accessToken: "a", refreshToken: "b", kind: "tenant" });
    vi.mocked(tickets.listAssignableUsers).mockReset();
    vi.mocked(invites.listInvites).mockReset();
    vi.mocked(invites.createInvite).mockReset();
    vi.mocked(invites.revokeInvite).mockReset();
  });

  it("lists every teammate in the organization", async () => {
    mockMe("OWNER");
    vi.mocked(tickets.listAssignableUsers).mockResolvedValue([
      { id: "u1", email: "owner@a.test", role: "OWNER" },
      { id: "u2", email: "agent@a.test", role: "AGENT" }
    ]);
    vi.mocked(invites.listInvites).mockResolvedValue([]);

    renderTeam();

    expect(await screen.findByText("owner@a.test")).toBeInTheDocument();
    expect(screen.getByText("agent@a.test")).toBeInTheDocument();
  });

  it("shows the Invite teammate button and pending invites for an OWNER", async () => {
    mockMe("OWNER");
    vi.mocked(tickets.listAssignableUsers).mockResolvedValue([{ id: "u1", email: "owner@a.test", role: "OWNER" }]);
    vi.mocked(invites.listInvites).mockResolvedValue([
      { id: "i1", email: "pending@a.test", role: "AGENT", createdAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-08T00:00:00.000Z", expired: false }
    ]);

    renderTeam();

    expect(await screen.findByRole("button", { name: /invite teammate/i })).toBeInTheDocument();
    expect(await screen.findByText("pending@a.test")).toBeInTheDocument();
    expect(screen.getByText("Pending")).toBeInTheDocument();
  });

  it("hides the Invite button and pending-invites section for an AGENT", async () => {
    mockMe("AGENT");
    vi.mocked(tickets.listAssignableUsers).mockResolvedValue([{ id: "u1", email: "agent@a.test", role: "AGENT" }]);

    renderTeam();

    await screen.findByText("agent@a.test");
    expect(screen.queryByRole("button", { name: /invite teammate/i })).not.toBeInTheDocument();
    expect(screen.queryByText("Pending invites")).not.toBeInTheDocument();
    // An agent never even calls listInvites — it's an owner-only route.
    expect(invites.listInvites).not.toHaveBeenCalled();
  });

  it("the invite modal has no role picker: an owner can only invite agents", async () => {
    mockMe("OWNER");
    vi.mocked(tickets.listAssignableUsers).mockResolvedValue([]);
    vi.mocked(invites.listInvites).mockResolvedValue([]);

    renderTeam();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /invite teammate/i }));

    expect(screen.queryByLabelText(/role/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("sending an invite shows the dev invite link and refreshes the pending list", async () => {
    mockMe("OWNER");
    vi.mocked(tickets.listAssignableUsers).mockResolvedValue([]);
    vi.mocked(invites.listInvites).mockResolvedValueOnce([]).mockResolvedValueOnce([
      { id: "i1", email: "new@a.test", role: "AGENT", createdAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-08T00:00:00.000Z", expired: false }
    ]);
    vi.mocked(invites.createInvite).mockResolvedValue({
      invite: { id: "i1", email: "new@a.test", role: "AGENT", createdAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-08T00:00:00.000Z", expired: false },
      devInviteLink: "http://localhost:5173/accept-invite?token=xyz"
    });

    renderTeam();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /invite teammate/i }));
    await user.type(screen.getByLabelText(/email/i), "new@a.test");
    await user.click(screen.getByRole("button", { name: /send invite/i }));

    expect(await screen.findByText(/token=xyz/)).toBeInTheDocument();
    expect(await screen.findByText("new@a.test")).toBeInTheDocument();
  });

  it("revoking an invite calls revokeInvite and refreshes the list", async () => {
    mockMe("OWNER");
    vi.mocked(tickets.listAssignableUsers).mockResolvedValue([]);
    vi.mocked(invites.listInvites)
      .mockResolvedValueOnce([
        { id: "i1", email: "pending@a.test", role: "AGENT", createdAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-08T00:00:00.000Z", expired: false }
      ])
      .mockResolvedValueOnce([]);
    vi.mocked(invites.revokeInvite).mockResolvedValue(undefined);

    renderTeam();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /revoke/i }));

    await waitFor(() => expect(invites.revokeInvite).toHaveBeenCalledWith("a", "i1"));
  });
});
