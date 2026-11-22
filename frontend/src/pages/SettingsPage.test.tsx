import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { SettingsPage } from "./SettingsPage.js";
import { saveSession, loadSession } from "../lib/tokens.js";
import * as api from "../lib/api.js";
import * as settings from "../lib/settings.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return { ...actual, getMe: vi.fn(), pingAdminSession: vi.fn(), logoutTenant: vi.fn(), logoutAdmin: vi.fn() };
});

vi.mock("../lib/settings.js", async () => {
  const actual = await vi.importActual<typeof settings>("../lib/settings.js");
  return { ...actual, changePassword: vi.fn(), sendSupportMessage: vi.fn(), listMySupportMessages: vi.fn() };
});

function renderSettings() {
  return render(
    <AuthProvider>
      <MemoryRouter initialEntries={["/settings"]}>
        <Routes>
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/login" element={<div>Login Page</div>} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  );
}

const OLD = "Old-Password-12345";
const NEW = "Brand-New-Password-9";

async function fillPasswordForm(user: ReturnType<typeof userEvent.setup>, current = OLD, next = NEW, confirm = NEW) {
  await user.type(await screen.findByLabelText(/current password/i), current);
  await user.type(screen.getByLabelText(/^new password/i), next);
  await user.type(screen.getByLabelText(/confirm new password/i), confirm);
}

describe("<SettingsPage /> as a tenant user", () => {
  beforeEach(() => {
    localStorage.clear();
    saveSession({ accessToken: "a", refreshToken: "b", kind: "tenant" });
    vi.mocked(api.getMe).mockResolvedValue({
      status: "ok",
      data: { user: { id: "u1", email: "owner@a.test", role: "OWNER", organizationId: "o1" } }
    });
    vi.mocked(api.logoutTenant).mockResolvedValue(undefined);
    vi.mocked(settings.changePassword).mockReset();
    vi.mocked(settings.sendSupportMessage).mockReset();
    vi.mocked(settings.listMySupportMessages).mockReset().mockResolvedValue([]);
  });

  it("shows the account, the change-password form, and the Contact Deskly form", async () => {
    renderSettings();
    expect(await screen.findByText("owner@a.test")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /update password/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /contact deskly/i })).toBeInTheDocument();
  });

  it("changing the password calls the tenant endpoint, then signs the user out and goes to /login", async () => {
    vi.mocked(settings.changePassword).mockResolvedValue(undefined);
    renderSettings();
    const user = userEvent.setup();
    await fillPasswordForm(user);
    await user.click(screen.getByRole("button", { name: /update password/i }));

    await waitFor(() => expect(settings.changePassword).toHaveBeenCalledWith("tenant", "a", OLD, NEW));
    expect(await screen.findByText(/password updated/i)).toBeInTheDocument();
    expect(await screen.findByText("Login Page", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(loadSession()).toBeNull();
  });

  it("shows the server's message for a wrong current password and stays signed in", async () => {
    vi.mocked(settings.changePassword).mockRejectedValue(new settings.ApiError(400, "Current password is incorrect"));
    renderSettings();
    const user = userEvent.setup();
    await fillPasswordForm(user);
    await user.click(screen.getByRole("button", { name: /update password/i }));

    expect(await screen.findByText("Current password is incorrect")).toBeInTheDocument();
    expect(loadSession()).not.toBeNull();
  });

  it("validates locally: short new password, mismatch, and same-as-current never reach the server", async () => {
    renderSettings();
    const user = userEvent.setup();
    await fillPasswordForm(user, OLD, "short", "short");
    await user.click(screen.getByRole("button", { name: /update password/i }));
    expect(await screen.findByText(/at least 12 characters/i)).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/^new password/i));
    await user.clear(screen.getByLabelText(/confirm new password/i));
    await user.type(screen.getByLabelText(/^new password/i), NEW);
    await user.type(screen.getByLabelText(/confirm new password/i), NEW + "x");
    await user.click(screen.getByRole("button", { name: /update password/i }));
    expect(await screen.findByText(/do not match/i)).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/^new password/i));
    await user.clear(screen.getByLabelText(/confirm new password/i));
    await user.type(screen.getByLabelText(/^new password/i), OLD);
    await user.type(screen.getByLabelText(/confirm new password/i), OLD);
    await user.click(screen.getByRole("button", { name: /update password/i }));
    expect(await screen.findByText(/different from the current/i)).toBeInTheDocument();

    expect(settings.changePassword).not.toHaveBeenCalled();
  });

  it("sends a message to Deskly and clears the form", async () => {
    vi.mocked(settings.sendSupportMessage).mockResolvedValue({
      id: "m1",
      subject: "More seats",
      body: "We need ten seats please",
      createdAt: "2026-01-01T00:00:00.000Z",
      resolvedAt: null
    });
    renderSettings();
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/^subject/i), "More seats");
    await user.type(screen.getByLabelText(/^message/i), "We need ten seats please");
    await user.click(screen.getByRole("button", { name: /send message/i }));

    await waitFor(() => expect(settings.sendSupportMessage).toHaveBeenCalledWith("a", { subject: "More seats", body: "We need ten seats please" }));
    expect(await screen.findByText(/message sent/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^subject/i)).toHaveValue("");
  });

  it("lists previously sent messages with their status", async () => {
    vi.mocked(settings.listMySupportMessages).mockResolvedValue([
      { id: "m1", subject: "Old question", body: "b", createdAt: "2026-01-01T00:00:00.000Z", resolvedAt: "2026-01-02T00:00:00.000Z" }
    ]);
    renderSettings();
    expect(await screen.findByText("Old question")).toBeInTheDocument();
    expect(screen.getByText("Resolved")).toBeInTheDocument();
  });
});

describe("<SettingsPage /> as the platform admin", () => {
  beforeEach(() => {
    localStorage.clear();
    saveSession({ accessToken: "a", refreshToken: "b", kind: "admin" });
    vi.mocked(api.pingAdminSession).mockResolvedValue({ status: "ok" });
    vi.mocked(api.logoutAdmin).mockResolvedValue(undefined);
    vi.mocked(settings.changePassword).mockReset();
  });

  it("offers only the password change (no Contact Deskly form) and uses the admin endpoint", async () => {
    vi.mocked(settings.changePassword).mockResolvedValue(undefined);
    renderSettings();
    const user = userEvent.setup();
    await fillPasswordForm(user);
    expect(screen.queryByRole("heading", { name: /contact deskly/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /update password/i }));
    await waitFor(() => expect(settings.changePassword).toHaveBeenCalledWith("admin", "a", OLD, NEW));
  });
});
