import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { AdminDashboardPage } from "./AdminDashboardPage.js";
import { saveSession } from "../lib/tokens.js";
import * as api from "../lib/api.js";
import * as admin from "../lib/admin.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return { ...actual, getMe: vi.fn(), pingAdminSession: vi.fn() };
});

vi.mock("../lib/admin.js", async () => {
  const actual = await vi.importActual<typeof admin>("../lib/admin.js");
  return { ...actual, listOrganizations: vi.fn() };
});

function renderDashboard() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/admin"]}>
        <Routes>
          <Route path="/admin" element={<AdminDashboardPage />} />
          <Route path="/admin/organizations/:id" element={<div>Org detail landing</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  );
}

describe("<AdminDashboardPage />", () => {
  beforeEach(() => {
    localStorage.clear();
    saveSession({ accessToken: "a", refreshToken: "b", kind: "admin" });
    vi.mocked(api.pingAdminSession).mockResolvedValue({ status: "ok" });
    vi.mocked(admin.listOrganizations).mockReset();
  });

  it("lists every organization with its plan and usage", async () => {
    vi.mocked(admin.listOrganizations).mockResolvedValue([
      {
        id: "o1",
        name: "Acme",
        slug: "acme",
        plan: "FREE",
        subscriptionStatus: "ACTIVE",
        suspended: false,
        seatLimit: 3,
        seatsUsed: 1,
        aiDraftLimit: 50,
        aiDraftsUsedThisMonth: 10,
    aiCostThisMonthMicroUsd: 0,
        createdAt: "2026-01-01T00:00:00.000Z"
      }
    ]);
    renderDashboard();

    expect(await screen.findByText("Acme")).toBeInTheDocument();
    expect(screen.getByText("1/3")).toBeInTheDocument();
    expect(screen.getByText("10/50")).toBeInTheDocument();
  });

  it("clicking an organization navigates to its detail page", async () => {
    vi.mocked(admin.listOrganizations).mockResolvedValue([
      {
        id: "o1",
        name: "Acme",
        slug: "acme",
        plan: "FREE",
        subscriptionStatus: "ACTIVE",
        suspended: false,
        seatLimit: 3,
        seatsUsed: 1,
        aiDraftLimit: 50,
        aiDraftsUsedThisMonth: 0,
    aiCostThisMonthMicroUsd: 0,
        createdAt: "2026-01-01T00:00:00.000Z"
      }
    ]);
    renderDashboard();

    const user = userEvent.setup();
    await user.click(await screen.findByText("Acme"));

    expect(await screen.findByText("Org detail landing")).toBeInTheDocument();
  });

  it("shows an error if organizations fail to load", async () => {
    vi.mocked(admin.listOrganizations).mockRejectedValue(new Error("down"));
    renderDashboard();
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load organizations.");
  });
});
