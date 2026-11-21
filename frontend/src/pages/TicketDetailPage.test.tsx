import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { TicketDetailPage } from "./TicketDetailPage.js";
import { saveSession } from "../lib/tokens.js";
import * as api from "../lib/api.js";
import * as tickets from "../lib/tickets.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return { ...actual, getMe: vi.fn(), pingAdminSession: vi.fn() };
});

vi.mock("../lib/tickets.js", async () => {
  const actual = await vi.importActual<typeof tickets>("../lib/tickets.js");
  return { ...actual, getTicket: vi.fn(), updateTicket: vi.fn(), addComment: vi.fn(), listAssignableUsers: vi.fn() };
});

function renderDetail(id = "t1") {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[`/tickets/${id}`]}>
        <Routes>
          <Route path="/tickets/:id" element={<TicketDetailPage />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  );
}

const sampleDetail = (overrides: Partial<tickets.TicketDetail> = {}): tickets.TicketDetail => ({
  id: "t1",
  subject: "Order never arrived",
  description: "Tracking shows no movement.",
  status: "OPEN",
  priority: "HIGH",
  createdBy: { id: "u1", email: "owner@a.test", role: "OWNER" },
  assignedTo: null,
  commentCount: 0,
  comments: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides
});

describe("<TicketDetailPage />", () => {
  beforeEach(() => {
    localStorage.clear();
    saveSession({ accessToken: "a", refreshToken: "b", kind: "tenant" });
    vi.mocked(api.getMe).mockResolvedValue({
      status: "ok",
      data: { user: { id: "u1", email: "owner@a.test", role: "OWNER", organizationId: "o1" } }
    });
    vi.mocked(tickets.getTicket).mockReset();
    vi.mocked(tickets.updateTicket).mockReset();
    vi.mocked(tickets.addComment).mockReset();
    vi.mocked(tickets.listAssignableUsers).mockReset().mockResolvedValue([]);
  });

  it("renders the ticket's subject, description, and comments", async () => {
    vi.mocked(tickets.getTicket).mockResolvedValue(
      sampleDetail({
        comments: [{ id: "c1", body: "Looking into it", isAiDraft: false, author: { id: "u1", email: "owner@a.test", role: "OWNER" }, createdAt: "2026-01-01T00:00:00.000Z" }]
      })
    );

    renderDetail();

    expect(await screen.findByText("Order never arrived")).toBeInTheDocument();
    expect(screen.getByText("Tracking shows no movement.")).toBeInTheDocument();
    expect(screen.getByText("Looking into it")).toBeInTheDocument();
  });

  it("shows a not-found message, not the detail layout, on a 404 (e.g. another organization's ticket id)", async () => {
    vi.mocked(tickets.getTicket).mockRejectedValue(new tickets.ApiError(404, "Ticket not found"));

    renderDetail();

    expect(await screen.findByText(/doesn.t exist, or it belongs to a different organization/i)).toBeInTheDocument();
    expect(screen.queryByText("Order never arrived")).not.toBeInTheDocument();
  });

  it("changing the status select calls updateTicket with the new status", async () => {
    vi.mocked(tickets.getTicket).mockResolvedValue(sampleDetail());
    vi.mocked(tickets.updateTicket).mockResolvedValue(sampleDetail({ status: "RESOLVED" }));

    renderDetail();
    await screen.findByText("Order never arrived");

    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText(/status/i), "RESOLVED");

    expect(tickets.updateTicket).toHaveBeenCalledWith("a", "t1", { status: "RESOLVED" });
  });

  it("posting a comment calls addComment and reloads the ticket", async () => {
    vi.mocked(tickets.getTicket).mockResolvedValueOnce(sampleDetail()).mockResolvedValueOnce(
      sampleDetail({
        comments: [{ id: "c1", body: "New comment", isAiDraft: false, author: { id: "u1", email: "owner@a.test", role: "OWNER" }, createdAt: "2026-01-01T00:00:00.000Z" }]
      })
    );
    vi.mocked(tickets.addComment).mockResolvedValue({
      id: "c1",
      body: "New comment",
      isAiDraft: false,
      author: { id: "u1", email: "owner@a.test", role: "OWNER" },
      createdAt: "2026-01-01T00:00:00.000Z"
    });

    renderDetail();
    await screen.findByText("Order never arrived");

    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/add a comment/i), "New comment");
    await user.click(screen.getByRole("button", { name: /^comment$/i }));

    await waitFor(() => expect(screen.getByText("New comment")).toBeInTheDocument());
    expect(tickets.addComment).toHaveBeenCalledWith("a", "t1", "New comment");
  });
});
