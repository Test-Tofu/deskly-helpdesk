import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { TicketsBoardPage } from "./TicketsBoardPage.js";
import { saveSession } from "../lib/tokens.js";
import * as api from "../lib/api.js";
import * as tickets from "../lib/tickets.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return { ...actual, getMe: vi.fn(), pingAdminSession: vi.fn() };
});

vi.mock("../lib/tickets.js", async () => {
  const actual = await vi.importActual<typeof tickets>("../lib/tickets.js");
  return { ...actual, listTickets: vi.fn(), createTicket: vi.fn(), listAssignableUsers: vi.fn() };
});

/** The filters argument of the nth listTickets call (negative counts from the end). */
function filtersOfCall(n: number): tickets.ListTicketsFilters {
  const calls = vi.mocked(tickets.listTickets).mock.calls;
  return calls.at(n)?.[1] ?? {};
}

function renderBoard() {
  return render(
    <AuthProvider>
      <MemoryRouter>
        <TicketsBoardPage />
      </MemoryRouter>
    </AuthProvider>
  );
}

const sampleTicket = (overrides: Partial<tickets.TicketSummary> = {}): tickets.TicketSummary => ({
  id: "t1",
  subject: "Order never arrived",
  status: "OPEN",
  priority: "HIGH",
  createdBy: { id: "u1", email: "owner@a.test", role: "OWNER" },
  assignedTo: null,
  commentCount: 0,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  ...overrides
});

describe("<TicketsBoardPage />", () => {
  beforeEach(() => {
    localStorage.clear();
    saveSession({ accessToken: "a", refreshToken: "b", kind: "tenant" });
    vi.mocked(api.getMe).mockResolvedValue({
      status: "ok",
      data: { user: { id: "u1", email: "owner@a.test", role: "OWNER", organizationId: "o1" } }
    });
    vi.mocked(tickets.listTickets).mockReset();
    vi.mocked(tickets.createTicket).mockReset();
    vi.mocked(tickets.listAssignableUsers).mockReset().mockResolvedValue([]);
  });

  it("groups tickets into their status column", async () => {
    vi.mocked(tickets.listTickets).mockResolvedValue({
      tickets: [sampleTicket({ id: "t1", status: "OPEN", subject: "Open ticket" }), sampleTicket({ id: "t2", status: "RESOLVED", subject: "Resolved ticket" })],
      total: 2
    });

    renderBoard();

    expect(await screen.findByText("Open ticket")).toBeInTheDocument();
    expect(screen.getByText("Resolved ticket")).toBeInTheDocument();
    // Column headers for all four statuses render regardless of contents.
    expect(screen.getByText("Pending")).toBeInTheDocument();
    expect(screen.getByText("Closed")).toBeInTheDocument();
  });

  it("shows an error if the ticket list fails to load", async () => {
    vi.mocked(tickets.listTickets).mockRejectedValue(new tickets.ApiError(500, "Something went wrong"));
    renderBoard();
    expect(await screen.findByRole("alert")).toHaveTextContent("Something went wrong");
  });

  it("opens the New ticket modal, creates a ticket, and refreshes the board", async () => {
    vi.mocked(tickets.listTickets).mockResolvedValue({ tickets: [], total: 0 });
    vi.mocked(tickets.createTicket).mockResolvedValue(sampleTicket({ id: "new", subject: "Freshly created" }));

    renderBoard();
    await waitFor(() => expect(tickets.listTickets).toHaveBeenCalledTimes(1));

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /new ticket/i }));
    expect(screen.getByRole("dialog", { name: /new ticket/i })).toBeInTheDocument();

    await user.type(screen.getByLabelText(/subject/i), "Freshly created");

    vi.mocked(tickets.listTickets).mockResolvedValue({ tickets: [sampleTicket({ id: "new", subject: "Freshly created" })], total: 1 });
    await user.click(screen.getByRole("button", { name: /create ticket/i }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(tickets.createTicket).toHaveBeenCalledWith("a", expect.objectContaining({ subject: "Freshly created" }));
    expect(tickets.listTickets).toHaveBeenCalledTimes(2); // initial load + refresh after create
  });

  it("re-queries with the search term", async () => {
    vi.mocked(tickets.listTickets).mockResolvedValue({ tickets: [], total: 0 });
    renderBoard();
    await waitFor(() => expect(tickets.listTickets).toHaveBeenCalledTimes(1));

    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/search all tickets/i), "refund");

    await waitFor(() =>
      expect(tickets.listTickets).toHaveBeenLastCalledWith("a", expect.objectContaining({ search: "refund" }))
    );
  });

  it("loads a 14-day window by default and searches across all dates once a search term is typed", async () => {
    vi.mocked(tickets.listTickets).mockResolvedValue({ tickets: [], total: 0 });
    renderBoard();
    await waitFor(() => expect(tickets.listTickets).toHaveBeenCalledTimes(1));

    const first = filtersOfCall(0);
    expect(first.from).toBeTruthy();
    expect(first.to).toBeTruthy();
    const spanDays = (new Date(first.to!).getTime() - new Date(first.from!).getTime()) / 86_400_000;
    expect(Math.round(spanDays)).toBe(14);

    const user = userEvent.setup();
    await user.type(screen.getByPlaceholderText(/search all tickets/i), "refund");
    await waitFor(() => {
      const last = filtersOfCall(-1);
      expect(last.search).toBe("refund");
      expect(last.from).toBeUndefined();
      expect(last.to).toBeUndefined();
    });
    expect(screen.getByRole("button", { name: /previous 2 weeks/i })).toBeDisabled();
  });

  it("the previous button moves the window back by 14 days", async () => {
    vi.mocked(tickets.listTickets).mockResolvedValue({ tickets: [], total: 0 });
    renderBoard();
    await waitFor(() => expect(tickets.listTickets).toHaveBeenCalledTimes(1));
    const firstFrom = new Date(filtersOfCall(0).from!).getTime();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /previous 2 weeks/i }));

    await waitFor(() => expect(tickets.listTickets).toHaveBeenCalledTimes(2));
    const secondFrom = new Date(filtersOfCall(1).from!).getTime();
    expect(Math.round((firstFrom - secondFrom) / 86_400_000)).toBe(14);
  });
});
