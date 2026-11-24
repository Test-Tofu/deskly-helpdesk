import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { TicketDetailPage } from "./TicketDetailPage.js";
import { saveSession } from "../lib/tokens.js";
import * as api from "../lib/api.js";
import * as tickets from "../lib/tickets.js";
import * as billing from "../lib/billing.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return { ...actual, getMe: vi.fn(), pingAdminSession: vi.fn() };
});

vi.mock("../lib/tickets.js", async () => {
  const actual = await vi.importActual<typeof tickets>("../lib/tickets.js");
  return { ...actual, getTicket: vi.fn(), updateTicket: vi.fn(), addComment: vi.fn(), listAssignableUsers: vi.fn(), generateDraft: vi.fn() };
});

vi.mock("../lib/billing.js", async () => {
  const actual = await vi.importActual<typeof billing>("../lib/billing.js");
  return { ...actual, getBillingPlan: vi.fn() };
});

type User = ReturnType<typeof userEvent.setup>;

/** Opens the draft confirmation and confirms it. */
async function draftAndConfirm(user: User) {
  await user.click(screen.getByRole("button", { name: /draft reply with ai/i }));
  const dialog = await screen.findByRole("dialog", { name: /draft a reply with ai/i });
  await user.click(within(dialog).getByRole("button", { name: /^draft reply$/i }));
}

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
    vi.mocked(tickets.generateDraft).mockReset();
    vi.mocked(billing.getBillingPlan).mockReset().mockResolvedValue({
      plan: "FREE",
      subscriptionStatus: "ACTIVE",
      seatLimit: 3,
      seatsUsed: 1,
      aiDraftLimit: 50,
      aiDraftsUsedThisMonth: 12,
      aiModel: "gemini-3.5-flash-lite"
    });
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

  // Regression: PATCH /tickets/:id returns the ticket WITHOUT `comments` or
  // `commentCount` (backend/src/tickets/routes.ts). The page used to replace
  // its whole ticket with that response, then crashed on `ticket.comments.length`
  // and rendered a blank screen until a refresh.
  describe("after an update whose response has no comments (the real PATCH shape)", () => {
    const withComment = () =>
      sampleDetail({
        comments: [{ id: "c1", body: "Looking into it", isAiDraft: false, author: { id: "u1", email: "owner@a.test", role: "OWNER" }, createdAt: "2026-01-01T00:00:00.000Z" }]
      });

    function patchResponse(overrides: Partial<tickets.TicketDetail>): tickets.TicketUpdateResult {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      const { comments, commentCount, ...rest } = sampleDetail(overrides);
      return rest;
    }

    it("changing the status keeps the page rendered, keeps the comments, and shows the new status", async () => {
      vi.mocked(tickets.getTicket).mockResolvedValue(withComment());
      vi.mocked(tickets.updateTicket).mockResolvedValue(patchResponse({ status: "RESOLVED" }));

      renderDetail();
      await screen.findByText("Looking into it");
      const user = userEvent.setup();
      await user.selectOptions(screen.getByLabelText(/status/i), "RESOLVED");

      await waitFor(() => expect(screen.getByLabelText(/status/i)).toHaveValue("RESOLVED"));
      expect(screen.getByText("Order never arrived")).toBeInTheDocument();
      expect(screen.getByText("Looking into it")).toBeInTheDocument();
      expect(screen.getByText("Comments (1)")).toBeInTheDocument();
    });

    it("changing the priority keeps the page rendered", async () => {
      vi.mocked(tickets.getTicket).mockResolvedValue(withComment());
      vi.mocked(tickets.updateTicket).mockResolvedValue(patchResponse({ priority: "URGENT" }));

      renderDetail();
      await screen.findByText("Looking into it");
      const user = userEvent.setup();
      await user.selectOptions(screen.getByLabelText(/priority/i), "URGENT");

      await waitFor(() => expect(screen.getByLabelText(/priority/i)).toHaveValue("URGENT"));
      expect(screen.getByText("Looking into it")).toBeInTheDocument();
    });

    it("changing the assignee keeps the page rendered", async () => {
      vi.mocked(tickets.getTicket).mockResolvedValue(withComment());
      vi.mocked(tickets.listAssignableUsers).mockResolvedValue([{ id: "u2", email: "agent@a.test", role: "AGENT" }]);
      vi.mocked(tickets.updateTicket).mockResolvedValue(patchResponse({ assignedTo: { id: "u2", email: "agent@a.test", role: "AGENT" } }));

      renderDetail();
      await screen.findByText("Looking into it");
      const user = userEvent.setup();
      await user.selectOptions(await screen.findByLabelText(/assignee/i), "u2");

      await waitFor(() => expect(screen.getByLabelText(/assignee/i)).toHaveValue("u2"));
      expect(screen.getByText("Looking into it")).toBeInTheDocument();
    });
  });

  it("the comment box is large, readable (base text), and tall enough that a draft rarely needs scrolling", async () => {
    vi.mocked(tickets.getTicket).mockResolvedValue(sampleDetail());
    renderDetail();
    await screen.findByText("Order never arrived");

    const box = screen.getByLabelText(/add a comment/i);
    expect(box).toHaveAttribute("rows", "10");
    expect(box).toHaveClass("text-base", "min-h-[16rem]", "max-h-[70vh]");
    expect(box).not.toHaveClass("text-sm");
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

  describe("the AI draft confirmation", () => {
    it("asks first: opening it calls nothing, and it shows how many drafts the organization has used", async () => {
      vi.mocked(tickets.getTicket).mockResolvedValue(sampleDetail());
      renderDetail();
      await screen.findByText("Order never arrived");
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: /draft reply with ai/i }));

      const dialog = await screen.findByRole("dialog", { name: /draft a reply with ai/i });
      expect(await within(dialog).findByText(/12 of 50 used so far/)).toBeInTheDocument();
      expect(within(dialog).getByText(/sent to the AI provider/i)).toBeInTheDocument();
      expect(tickets.generateDraft).not.toHaveBeenCalled();
    });

    it("names the AI model the platform admin chose, so the organization can see which one will answer", async () => {
      vi.mocked(tickets.getTicket).mockResolvedValue(sampleDetail());
      renderDetail();
      await screen.findByText("Order never arrived");
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: /draft reply with ai/i }));

      const dialog = await screen.findByRole("dialog", { name: /draft a reply with ai/i });
      expect(await within(dialog).findByText("gemini-3.5-flash-lite")).toBeInTheDocument();
    });

    it("Cancel closes it without drafting or spending a draft", async () => {
      vi.mocked(tickets.getTicket).mockResolvedValue(sampleDetail());
      renderDetail();
      await screen.findByText("Order never arrived");
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: /draft reply with ai/i }));
      await user.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^cancel$/i }));

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(tickets.generateDraft).not.toHaveBeenCalled();
    });

    it("Escape closes it without drafting", async () => {
      vi.mocked(tickets.getTicket).mockResolvedValue(sampleDetail());
      renderDetail();
      await screen.findByText("Order never arrived");
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: /draft reply with ai/i }));
      await screen.findByRole("dialog");
      await user.keyboard("{Escape}");

      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(tickets.generateDraft).not.toHaveBeenCalled();
    });

    it("still confirms (without the usage numbers) when the usage lookup fails", async () => {
      vi.mocked(tickets.getTicket).mockResolvedValue(sampleDetail());
      vi.mocked(billing.getBillingPlan).mockRejectedValue(new Error("down"));
      vi.mocked(tickets.generateDraft).mockResolvedValue({ draft: "Hello.", used: 1, limit: 50 });
      renderDetail();
      await screen.findByText("Order never arrived");
      const user = userEvent.setup();

      await user.click(screen.getByRole("button", { name: /draft reply with ai/i }));
      const dialog = await screen.findByRole("dialog");
      expect(within(dialog).getByText(/uses 1 of your organization/i)).toBeInTheDocument();
      expect(within(dialog).queryByText(/used so far/)).not.toBeInTheDocument();
      await user.click(within(dialog).getByRole("button", { name: /^draft reply$/i }));

      await waitFor(() => expect(tickets.generateDraft).toHaveBeenCalledWith("a", "t1"));
    });
  });

  it("shows 'Deleted user' for a comment author and a ticket creator who were deleted", async () => {
    vi.mocked(tickets.getTicket).mockResolvedValue(
      sampleDetail({
        createdBy: null,
        comments: [{ id: "c1", body: "Old comment", isAiDraft: false, author: null, createdAt: "2026-01-01T00:00:00.000Z" }]
      })
    );
    renderDetail();

    expect(await screen.findByText("Old comment")).toBeInTheDocument();
    expect(screen.getAllByText("Deleted user")).toHaveLength(2); // comment author + "Created by"
  });

  it("Draft reply fills the comment box and shows usage, without posting anything", async () => {
    vi.mocked(tickets.getTicket).mockResolvedValue(sampleDetail());
    vi.mocked(tickets.generateDraft).mockResolvedValue({ draft: "Sorry about that, we are checking.", used: 3, limit: 50 });

    renderDetail();
    await screen.findByText("Order never arrived");
    const user = userEvent.setup();
    await draftAndConfirm(user);

    await waitFor(() => expect(screen.getByLabelText(/add a comment/i)).toHaveValue("Sorry about that, we are checking."));
    expect(tickets.generateDraft).toHaveBeenCalledWith("a", "t1");
    expect(screen.getByText("3 of 50 AI drafts used this month")).toBeInTheDocument();
    expect(tickets.addComment).not.toHaveBeenCalled();
  });

  it("Draft reply keeps text the agent already typed and appends the draft after it", async () => {
    vi.mocked(tickets.getTicket).mockResolvedValue(sampleDetail());
    vi.mocked(tickets.generateDraft).mockResolvedValue({ draft: "Suggested text.", used: 1, limit: 50 });

    renderDetail();
    await screen.findByText("Order never arrived");
    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/add a comment/i), "My own note");
    await draftAndConfirm(user);

    await waitFor(() => expect(screen.getByLabelText(/add a comment/i)).toHaveValue("My own note\n\nSuggested text."));
  });

  it("shows the server's message when the monthly draft limit is reached", async () => {
    vi.mocked(tickets.getTicket).mockResolvedValue(sampleDetail());
    vi.mocked(tickets.generateDraft).mockRejectedValue(new tickets.ApiError(403, "This organization has used all 50 AI drafts for this month."));

    renderDetail();
    await screen.findByText("Order never arrived");
    const user = userEvent.setup();
    await draftAndConfirm(user);

    expect(await screen.findByText(/used all 50 AI drafts/)).toBeInTheDocument();
    expect(screen.getByLabelText(/add a comment/i)).toHaveValue("");
  });
});
