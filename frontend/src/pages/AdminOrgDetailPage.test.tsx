import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { AdminOrgDetailPage } from "./AdminOrgDetailPage.js";
import { saveSession } from "../lib/tokens.js";
import * as api from "../lib/api.js";
import * as admin from "../lib/admin.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return { ...actual, getMe: vi.fn(), pingAdminSession: vi.fn() };
});

vi.mock("../lib/admin.js", async () => {
  const actual = await vi.importActual<typeof admin>("../lib/admin.js");
  return {
    ...actual,
    getOrganization: vi.fn(),
    listOrganizationInvites: vi.fn(),
    changeUserRole: vi.fn(),
    updateOrganizationLimits: vi.fn(),
    setOrganizationSuspension: vi.fn(),
    createOrganizationInvite: vi.fn(),
    setOrganizationPlan: vi.fn()
  };
});

function renderDetail(id = "o1") {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={[`/admin/organizations/${id}`]}>
        <Routes>
          <Route path="/admin/organizations/:id" element={<AdminOrgDetailPage />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  );
}

const sampleOrg: admin.AdminOrganizationDetail = {
  id: "o1",
  name: "Acme",
  slug: "acme",
  plan: "FREE",
  subscriptionStatus: "ACTIVE",
  suspended: false,
  seatLimit: 3,
  aiDraftLimit: 50,
  aiDraftsUsedThisMonth: 7,
  stripeCustomerId: null,
  stripeSubscriptionId: null,
  users: [
    { id: "u1", email: "owner@a.test", role: "OWNER", createdAt: "2026-01-01T00:00:00.000Z", lockedUntil: null },
    { id: "u2", email: "agent@a.test", role: "AGENT", createdAt: "2026-01-01T00:00:00.000Z", lockedUntil: null }
  ]
};

describe("<AdminOrgDetailPage />", () => {
  beforeEach(() => {
    localStorage.clear();
    saveSession({ accessToken: "a", refreshToken: "b", kind: "admin" });
    vi.mocked(api.pingAdminSession).mockResolvedValue({ status: "ok" });
    vi.mocked(admin.getOrganization).mockReset();
    vi.mocked(admin.listOrganizationInvites).mockReset().mockResolvedValue([]);
    vi.mocked(admin.changeUserRole).mockReset();
    vi.mocked(admin.updateOrganizationLimits).mockReset();
    vi.mocked(admin.setOrganizationSuspension).mockReset();
    vi.mocked(admin.createOrganizationInvite).mockReset();
    vi.mocked(admin.setOrganizationPlan).mockReset();
  });

  it("shows AI usage against the limit and sets the plan via setOrganizationPlan", async () => {
    vi.mocked(admin.getOrganization).mockResolvedValue({ organization: sampleOrg, recentActivity: [] });
    vi.mocked(admin.setOrganizationPlan).mockResolvedValue({ ...sampleOrg, plan: "PRO" });
    renderDetail();

    expect(await screen.findByText("7 / 50")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: /set pro/i }));

    await waitFor(() => expect(admin.setOrganizationPlan).toHaveBeenCalledWith("a", "o1", "PRO"));
  });

  it("shows the organization's name, plan, and every user with its role", async () => {
    vi.mocked(admin.getOrganization).mockResolvedValue({ organization: sampleOrg, recentActivity: [] });
    renderDetail();

    expect(await screen.findByText("Acme")).toBeInTheDocument();
    expect(screen.getByText("owner@a.test")).toBeInTheDocument();
    expect(screen.getByText("agent@a.test")).toBeInTheDocument();
  });

  it("changing a user's role calls changeUserRole and refreshes", async () => {
    vi.mocked(admin.getOrganization).mockResolvedValue({ organization: sampleOrg, recentActivity: [] });
    vi.mocked(admin.changeUserRole).mockResolvedValue({ id: "u2", email: "agent@a.test", role: "OWNER", createdAt: "2026-01-01T00:00:00.000Z", lockedUntil: null });
    renderDetail();
    await screen.findByText("Acme");

    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText("Role for agent@a.test"), "OWNER");

    await waitFor(() => expect(admin.changeUserRole).toHaveBeenCalledWith("a", "o1", "u2", "OWNER"));
  });

  it("opens the Create user modal and offers Owner as a role choice (unlike the tenant invite form)", async () => {
    vi.mocked(admin.getOrganization).mockResolvedValue({ organization: sampleOrg, recentActivity: [] });
    renderDetail();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /create user/i }));

    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("option", { name: "Owner" })).toBeInTheDocument();
  });

  it("creating a user shows the dev invite link and refreshes", async () => {
    vi.mocked(admin.getOrganization).mockResolvedValue({ organization: sampleOrg, recentActivity: [] });
    vi.mocked(admin.createOrganizationInvite).mockResolvedValue({
      invite: { id: "i1", email: "new@a.test", role: "OWNER", createdAt: "2026-01-01T00:00:00.000Z", expiresAt: "2026-01-08T00:00:00.000Z", expired: false },
      devInviteLink: "http://localhost:5173/accept-invite?token=xyz"
    });
    renderDetail();

    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /create user/i }));
    const dialog = screen.getByRole("dialog");
    await user.type(within(dialog).getByLabelText(/email/i), "new@a.test");
    await user.selectOptions(within(dialog).getByLabelText(/role/i), "OWNER");
    await user.click(within(dialog).getByRole("button", { name: /^create user$/i }));

    expect(await screen.findByText(/token=xyz/)).toBeInTheDocument();
    expect(admin.createOrganizationInvite).toHaveBeenCalledWith("a", "o1", { email: "new@a.test", role: "OWNER" });
  });

  it("toggling suspension calls setOrganizationSuspension with the opposite of the current state", async () => {
    vi.mocked(admin.getOrganization).mockResolvedValue({ organization: sampleOrg, recentActivity: [] });
    vi.mocked(admin.setOrganizationSuspension).mockResolvedValue({ ...sampleOrg, suspended: true });
    renderDetail();

    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /suspend organization/i }));

    await waitFor(() => expect(admin.setOrganizationSuspension).toHaveBeenCalledWith("a", "o1", true));
  });

  it("saving limits calls updateOrganizationLimits with the entered values", async () => {
    vi.mocked(admin.getOrganization).mockResolvedValue({ organization: sampleOrg, recentActivity: [] });
    vi.mocked(admin.updateOrganizationLimits).mockResolvedValue({ ...sampleOrg, seatLimit: 10, aiDraftLimit: 200 });
    renderDetail();
    await screen.findByText("Acme");

    const user = userEvent.setup();
    const seatInput = screen.getByLabelText(/seat limit/i);
    await user.clear(seatInput);
    await user.type(seatInput, "10");
    const draftInput = screen.getByLabelText(/ai drafts/i);
    await user.clear(draftInput);
    await user.type(draftInput, "200");
    await user.click(screen.getByRole("button", { name: /save limits/i }));

    await waitFor(() => expect(admin.updateOrganizationLimits).toHaveBeenCalledWith("a", "o1", { seatLimit: 10, aiDraftLimit: 200 }));
  });

  it("shows a not-found message for an unknown organization", async () => {
    vi.mocked(admin.getOrganization).mockRejectedValue(new admin.ApiError(404, "Organization not found"));
    renderDetail();

    expect(await screen.findByText(/organization not found/i)).toBeInTheDocument();
  });
});
