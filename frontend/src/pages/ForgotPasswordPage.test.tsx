import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ForgotPasswordPage } from "./ForgotPasswordPage.js";
import * as resetLib from "../lib/passwordReset.js";

vi.mock("../lib/passwordReset.js", () => ({
  requestPasswordReset: vi.fn(),
  confirmPasswordReset: vi.fn()
}));

const request = vi.mocked(resetLib.requestPasswordReset);
const confirm = vi.mocked(resetLib.confirmPasswordReset);

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/forgot-password"]}>
      <Routes>
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/login" element={<div>Login Page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

async function submitEmail(user: ReturnType<typeof userEvent.setup>, email = "o@acme.test") {
  await user.type(screen.getByLabelText(/^email/i), email);
  await user.click(screen.getByRole("button", { name: /continue/i }));
}

const NEW_PASSWORD = "A-Brand-New-Passw0rd";

describe("<ForgotPasswordPage /> (demo mode, no email)", () => {
  beforeEach(() => {
    request.mockReset();
    confirm.mockReset();
  });

  it("known email, one organization: goes straight to choosing a password, then to sign in", async () => {
    request.mockResolvedValue({ kind: "accounts", accounts: [{ organizationName: "Acme", resetToken: "tok" }] });
    confirm.mockResolvedValue({ ok: true });
    renderPage();
    const user = userEvent.setup();

    await submitEmail(user);
    expect(await screen.findByText(/account found for/i)).toBeInTheDocument();
    expect(screen.getByText("o@acme.test")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/^new password/i), NEW_PASSWORD);
    await user.type(screen.getByLabelText(/confirm password/i), NEW_PASSWORD);
    await user.click(screen.getByRole("button", { name: /update password/i }));

    expect(confirm).toHaveBeenCalledWith("tok", NEW_PASSWORD);
    expect(await screen.findByText(/password updated/i)).toBeInTheDocument();
    await user.click(screen.getByRole("link", { name: /go to sign in/i }));
    expect(await screen.findByText("Login Page")).toBeInTheDocument();
  });

  it("unknown email: says so and stays on the email step", async () => {
    request.mockResolvedValue({ kind: "not-found" });
    renderPage();
    const user = userEvent.setup();

    await submitEmail(user, "ghost@nowhere.test");

    expect(await screen.findByRole("alert")).toHaveTextContent(/no account found with that email/i);
    expect(screen.getByLabelText(/^email/i)).toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
  });

  it("an email in several organizations asks which one, and uses that organization's token", async () => {
    request.mockResolvedValue({
      kind: "accounts",
      accounts: [
        { organizationName: "Acme", resetToken: "tok-acme" },
        { organizationName: "Globex", resetToken: "tok-globex" }
      ]
    });
    confirm.mockResolvedValue({ ok: true });
    renderPage();
    const user = userEvent.setup();

    await submitEmail(user);
    await user.click(await screen.findByRole("button", { name: "Globex" }));
    expect(screen.getByText(/in globex/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText(/^new password/i), NEW_PASSWORD);
    await user.type(screen.getByLabelText(/confirm password/i), NEW_PASSWORD);
    await user.click(screen.getByRole("button", { name: /update password/i }));

    expect(confirm).toHaveBeenCalledWith("tok-globex", NEW_PASSWORD);
  });

  it("refuses mismatched passwords without calling the server", async () => {
    request.mockResolvedValue({ kind: "accounts", accounts: [{ organizationName: "Acme", resetToken: "tok" }] });
    renderPage();
    const user = userEvent.setup();

    await submitEmail(user);
    await user.type(await screen.findByLabelText(/^new password/i), NEW_PASSWORD);
    await user.type(screen.getByLabelText(/confirm password/i), "A-Different-Passw0rd");
    await user.click(screen.getByRole("button", { name: /update password/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/don't match/i);
    expect(confirm).not.toHaveBeenCalled();
  });

  it("shows the server's message when the token was rejected", async () => {
    request.mockResolvedValue({ kind: "accounts", accounts: [{ organizationName: "Acme", resetToken: "tok" }] });
    confirm.mockResolvedValue({ ok: false, error: "Invalid or expired reset token" });
    renderPage();
    const user = userEvent.setup();

    await submitEmail(user);
    await user.type(await screen.findByLabelText(/^new password/i), NEW_PASSWORD);
    await user.type(screen.getByLabelText(/confirm password/i), NEW_PASSWORD);
    await user.click(screen.getByRole("button", { name: /update password/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/invalid or expired/i);
  });

  it("a real email provider (generic answer): tells them instructions were sent, shows no form", async () => {
    request.mockResolvedValue({ kind: "sent" });
    renderPage();
    const user = userEvent.setup();

    await submitEmail(user);

    expect(await screen.findByText(/we have sent instructions/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^new password/i)).not.toBeInTheDocument();
  });

  it("shows a rate limit error and stays on the email step", async () => {
    request.mockResolvedValue({ kind: "error", error: "Too many requests. Try again in a minute." });
    renderPage();
    const user = userEvent.setup();

    await submitEmail(user);

    expect(await screen.findByRole("alert")).toHaveTextContent(/too many requests/i);
  });
});
