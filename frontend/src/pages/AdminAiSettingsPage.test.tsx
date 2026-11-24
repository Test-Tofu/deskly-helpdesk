import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { AuthProvider } from "../context/AuthContext.js";
import { AdminAiSettingsPage } from "./AdminAiSettingsPage.js";
import { saveSession } from "../lib/tokens.js";
import * as api from "../lib/api.js";
import * as admin from "../lib/admin.js";

vi.mock("../lib/api.js", async () => {
  const actual = await vi.importActual<typeof api>("../lib/api.js");
  return { ...actual, getMe: vi.fn(), pingAdminSession: vi.fn() };
});
vi.mock("../lib/admin.js", async () => {
  const actual = await vi.importActual<typeof admin>("../lib/admin.js");
  return { ...actual, getAiSettings: vi.fn(), updateAiSettings: vi.fn() };
});

const response = (overrides: Partial<admin.AiSettings> = {}): admin.AiSettingsResponse => ({
  settings: {
    aiEnabled: true,
    aiProvider: "gemini",
    aiModel: "gemini-3.1-flash-lite",
    aiInputPriceMicroUsdPerMTok: 250_000,
    aiOutputPriceMicroUsdPerMTok: 1_500_000,
    ...overrides
  },
  options: {
    providers: [{ id: "gemini", label: "Google Gemini" }],
    models: { gemini: ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-flash-lite-latest"] }
  },
  usageThisMonth: { drafts: 2, costMicroUsd: 356, promptTokens: 368, completionTokens: 176 }
});

function renderPage() {
  return render(
    <AuthProvider>
      <MemoryRouter>
        <AdminAiSettingsPage />
      </MemoryRouter>
    </AuthProvider>
  );
}

describe("<AdminAiSettingsPage />", () => {
  beforeEach(() => {
    localStorage.clear();
    saveSession({ accessToken: "a", refreshToken: "b", kind: "admin" });
    vi.mocked(api.pingAdminSession).mockResolvedValue({ status: "ok" });
    vi.mocked(admin.getAiSettings).mockReset().mockResolvedValue(response());
    vi.mocked(admin.updateAiSettings).mockReset();
  });

  it("shows prices in dollars per 1M tokens and this month's drafts, tokens and estimated cost", async () => {
    renderPage();

    expect(await screen.findByLabelText(/input price/i)).toHaveValue(0.25);
    expect(screen.getByLabelText(/output price/i)).toHaveValue(1.5);
    expect(screen.getByText("This month, all organizations")).toBeInTheDocument();
    expect(screen.getByText("$0.000356")).toBeInTheDocument();
    expect(screen.getByText("368 / 176")).toBeInTheDocument();
  });

  it("saving converts dollars back to the stored micro-USD integers", async () => {
    vi.mocked(admin.updateAiSettings).mockResolvedValue(response({ aiInputPriceMicroUsdPerMTok: 100_000, aiOutputPriceMicroUsdPerMTok: 400_000 }));
    renderPage();
    const user = userEvent.setup();

    const input = await screen.findByLabelText(/input price/i);
    await user.clear(input);
    await user.type(input, "0.10");
    const output = screen.getByLabelText(/output price/i);
    await user.clear(output);
    await user.type(output, "0.4");
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() =>
      expect(admin.updateAiSettings).toHaveBeenCalledWith("a", {
        aiEnabled: true,
        aiProvider: "gemini",
        aiModel: "gemini-3.1-flash-lite",
        aiInputPriceMicroUsdPerMTok: 100_000,
        aiOutputPriceMicroUsdPerMTok: 400_000
      })
    );
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
  });

  it("refuses a negative price: the field is invalid and the server is never called", async () => {
    renderPage();
    const user = userEvent.setup();
    const input = await screen.findByLabelText(/input price/i);
    await user.clear(input);
    await user.type(input, "-1");
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    // The browser blocks the submit on a min=0 field; the handler checks again as a backstop.
    expect(input).toBeInvalid();
    expect(admin.updateAiSettings).not.toHaveBeenCalled();
  });

  it("offers the provider and model as dropdowns, with the saved model selected", async () => {
    renderPage();

    const model = await screen.findByLabelText("Model");
    expect(model.tagName).toBe("SELECT");
    expect(model).toHaveValue("gemini-3.1-flash-lite");
    const names = Array.from((model as HTMLSelectElement).options).map((o) => o.value);
    expect(names).toEqual(["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-flash-lite-latest"]);

    const provider = screen.getByLabelText("Provider");
    expect(provider.tagName).toBe("SELECT");
    expect(provider).toHaveValue("gemini");
    expect(screen.getByRole("option", { name: "Google Gemini" })).toBeInTheDocument();
  });

  it("choosing another model and saving sends that model name", async () => {
    vi.mocked(admin.updateAiSettings).mockResolvedValue(response({ aiModel: "gemini-3.5-flash-lite" }));
    renderPage();
    const user = userEvent.setup();

    await user.selectOptions(await screen.findByLabelText("Model"), "gemini-3.5-flash-lite");
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    await waitFor(() =>
      expect(admin.updateAiSettings).toHaveBeenCalledWith("a", expect.objectContaining({ aiProvider: "gemini", aiModel: "gemini-3.5-flash-lite" }))
    );
    expect(await screen.findByText("Saved.")).toBeInTheDocument();
    expect(screen.getByLabelText("Model")).toHaveValue("gemini-3.5-flash-lite");
  });

  it("keeps a saved model that is no longer in the list selectable and labelled, instead of a blank select", async () => {
    vi.mocked(admin.getAiSettings).mockResolvedValue(response({ aiModel: "gemini-2.5-flash" }));
    renderPage();

    const model = await screen.findByLabelText("Model");
    expect(model).toHaveValue("gemini-2.5-flash");
    expect(screen.getByRole("option", { name: "gemini-2.5-flash (not in the list)" })).toBeInTheDocument();
  });

  it("shows the server's message when it refuses a model", async () => {
    vi.mocked(admin.updateAiSettings).mockRejectedValue(new admin.ApiError(400, "Invalid input"));
    renderPage();
    const user = userEvent.setup();

    await user.selectOptions(await screen.findByLabelText("Model"), "gemini-flash-lite-latest");
    await user.click(screen.getByRole("button", { name: /^save$/i }));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("says the session expired on a 401", async () => {
    vi.mocked(admin.getAiSettings).mockRejectedValue(new admin.ApiError(401, "Invalid or expired token"));
    renderPage();
    expect(await screen.findByText("Your session has expired. Please sign in again.")).toBeInTheDocument();
  });
});
