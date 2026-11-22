import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { AdminMessagesPage } from "./AdminMessagesPage.js";
import { saveSession } from "../lib/tokens.js";
import * as api from "../lib/api.js";
import * as admin from "../lib/admin.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return { ...actual, getMe: vi.fn(), pingAdminSession: vi.fn() };
});

vi.mock("../lib/admin.js", async () => {
  const actual = await vi.importActual<typeof admin>("../lib/admin.js");
  return { ...actual, listSupportMessages: vi.fn(), setSupportMessageResolved: vi.fn() };
});

const message = (overrides: Partial<admin.AdminSupportMessage> = {}): admin.AdminSupportMessage => ({
  id: "m1",
  fromEmail: "owner@acme.test",
  subject: "Need more seats",
  body: "Can we get ten seats?",
  createdAt: "2026-01-01T00:00:00.000Z",
  resolvedAt: null,
  organization: { id: "o1", name: "Acme" },
  ...overrides
});

function renderPage() {
  return render(
    <AuthProvider>
      <MemoryRouter>
        <AdminMessagesPage />
      </MemoryRouter>
    </AuthProvider>
  );
}

describe("<AdminMessagesPage />", () => {
  beforeEach(() => {
    localStorage.clear();
    saveSession({ accessToken: "a", refreshToken: "b", kind: "admin" });
    vi.mocked(api.pingAdminSession).mockResolvedValue({ status: "ok" });
    vi.mocked(admin.listSupportMessages).mockReset();
    vi.mocked(admin.setSupportMessageResolved).mockReset();
  });

  it("lists open messages with the organization, sender, and body", async () => {
    vi.mocked(admin.listSupportMessages).mockResolvedValue([message()]);
    renderPage();

    expect(await screen.findByText("Need more seats")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Acme" })).toHaveAttribute("href", "/admin/organizations/o1");
    expect(screen.getByRole("link", { name: "owner@acme.test" })).toHaveAttribute("href", "mailto:owner@acme.test");
    expect(screen.getByText("Can we get ten seats?")).toBeInTheDocument();
    expect(admin.listSupportMessages).toHaveBeenCalledWith("a", "open");
  });

  it("marking a message resolved calls the API and reloads the list", async () => {
    vi.mocked(admin.listSupportMessages).mockResolvedValueOnce([message()]).mockResolvedValueOnce([]);
    vi.mocked(admin.setSupportMessageResolved).mockResolvedValue(message({ resolvedAt: "2026-01-02T00:00:00.000Z" }));
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /mark resolved/i }));

    await waitFor(() => expect(admin.setSupportMessageResolved).toHaveBeenCalledWith("a", "m1", true));
    expect(await screen.findByText("No open messages.")).toBeInTheDocument();
  });

  it("says the session expired (not a generic load failure) when the token has expired", async () => {
    vi.mocked(admin.listSupportMessages).mockRejectedValue(new admin.ApiError(401, "Invalid or expired token"));
    renderPage();

    expect(await screen.findByText("Your session has expired. Please sign in again.")).toBeInTheDocument();
    expect(screen.queryByText("Could not load messages.")).not.toBeInTheDocument();
  });

  it("keeps the generic message for a server error", async () => {
    vi.mocked(admin.listSupportMessages).mockRejectedValue(new admin.ApiError(500, "Something went wrong. Please try again."));
    renderPage();

    expect(await screen.findByText("Could not load messages.")).toBeInTheDocument();
  });

  it("the Resolved tab queries resolved messages and offers Reopen", async () => {
    vi.mocked(admin.listSupportMessages).mockImplementation(async (_t, status) =>
      status === "open" ? [] : [message({ resolvedAt: "2026-01-02T00:00:00.000Z" })]
    );
    renderPage();
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Resolved" }));

    expect(await screen.findByRole("button", { name: /reopen/i })).toBeInTheDocument();
    expect(admin.listSupportMessages).toHaveBeenLastCalledWith("a", "resolved");
  });
});
