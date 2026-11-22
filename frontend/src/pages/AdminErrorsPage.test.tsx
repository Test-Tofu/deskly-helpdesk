import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { AdminErrorsPage } from "./AdminErrorsPage.js";
import { saveSession } from "../lib/tokens.js";
import * as api from "../lib/api.js";
import * as admin from "../lib/admin.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return { ...actual, getMe: vi.fn(), pingAdminSession: vi.fn() };
});
vi.mock("../lib/admin.js", async () => {
  const actual = await vi.importActual<typeof admin>("../lib/admin.js");
  return { ...actual, listErrors: vi.fn(), sendSentryTestAlert: vi.fn() };
});

function renderPage() {
  return render(
    <AuthProvider>
      <MemoryRouter>
        <AdminErrorsPage />
      </MemoryRouter>
    </AuthProvider>
  );
}

describe("<AdminErrorsPage />", () => {
  beforeEach(() => {
    localStorage.clear();
    saveSession({ accessToken: "a", refreshToken: "b", kind: "admin" });
    vi.mocked(api.pingAdminSession).mockResolvedValue({ status: "ok" });
    vi.mocked(admin.listErrors).mockReset().mockResolvedValue([]);
    vi.mocked(admin.sendSentryTestAlert).mockReset();
  });

  it("Send test alert says plainly when Sentry is not configured, and where the key goes", async () => {
    vi.mocked(admin.sendSentryTestAlert).mockResolvedValue({ enabled: false });
    renderPage();
    await userEvent.setup().click(await screen.findByRole("button", { name: /send test alert/i }));

    expect(await screen.findByText(/no SENTRY_DSN/i)).toBeInTheDocument();
    expect(screen.getByText(/backend\/\.env/)).toBeInTheDocument();
    expect(admin.sendSentryTestAlert).toHaveBeenCalledWith("a");
  });

  it("confirms delivery when Sentry accepted the test alert", async () => {
    vi.mocked(admin.sendSentryTestAlert).mockResolvedValue({ enabled: true, eventId: "e1", delivered: true });
    renderPage();
    await userEvent.setup().click(await screen.findByRole("button", { name: /send test alert/i }));

    expect(await screen.findByText(/Test alert sent to Sentry/i)).toBeInTheDocument();
  });

  it("warns when Sentry is on but did not confirm delivery", async () => {
    vi.mocked(admin.sendSentryTestAlert).mockResolvedValue({ enabled: true, eventId: "e1", delivered: false });
    renderPage();
    await userEvent.setup().click(await screen.findByRole("button", { name: /send test alert/i }));

    expect(await screen.findByText(/did not confirm delivery/i)).toBeInTheDocument();
  });

  it("shows the error when the request itself fails", async () => {
    vi.mocked(admin.sendSentryTestAlert).mockRejectedValue(new admin.ApiError(401, "Invalid or expired token"));
    renderPage();
    await userEvent.setup().click(await screen.findByRole("button", { name: /send test alert/i }));

    expect(await screen.findByText("Your session has expired. Please sign in again.")).toBeInTheDocument();
  });
});
