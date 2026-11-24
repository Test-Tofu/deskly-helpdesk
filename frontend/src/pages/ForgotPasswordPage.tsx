import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { confirmPasswordReset, requestPasswordReset, type ResetAccount } from "../lib/passwordReset.js";
import { TextField } from "../components/TextField.js";
import { Button } from "../components/Button.js";
import { Alert } from "../components/Alert.js";

/**
 * Up to three steps on one page, no email: 1) enter the email, 2) only if the
 * email is used in several organizations, pick which one, 3) choose a new
 * password. This is the demo-mode flow for a build with no email provider; see
 * docs/decisions.md #23 for why it is acceptable here and what replaces it.
 */
type Step = "email" | "choose" | "password" | "done" | "sent";

export function ForgotPasswordPage() {
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [accounts, setAccounts] = useState<ResetAccount[]>([]);
  const [chosen, setChosen] = useState<ResetAccount | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleEmail(event: FormEvent) {
    event.preventDefault();
    setIsSubmitting(true);
    setError(null);
    const result = await requestPasswordReset(email);
    setIsSubmitting(false);
    switch (result.kind) {
      case "accounts": {
        setAccounts(result.accounts);
        const only = result.accounts.length === 1 ? result.accounts[0] : undefined;
        if (only) {
          setChosen(only);
          setStep("password");
        } else {
          setStep("choose");
        }
        return;
      }
      case "not-found":
        setError("No account found with that email.");
        return;
      case "sent":
        setStep("sent");
        return;
      case "error":
        setError(result.error);
        return;
    }
  }

  async function handlePassword(event: FormEvent) {
    event.preventDefault();
    if (!chosen) return;
    if (password !== confirm) {
      setError("Passwords don't match.");
      return;
    }
    setIsSubmitting(true);
    setError(null);
    const result = await confirmPasswordReset(chosen.resetToken, password);
    setIsSubmitting(false);
    if (result.ok) {
      setStep("done");
    } else {
      setError(result.error ?? "Could not reset your password.");
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">
          {step === "password" || step === "choose" ? "Choose a new password" : "Reset your password"}
        </h1>

        {step === "email" ? (
          <form onSubmit={handleEmail} className="mt-4 flex flex-col gap-4">
            <p className="text-sm text-slate-500">Enter your account email to set a new password.</p>
            {error ? <Alert variant="error">{error}</Alert> : null}
            <TextField
              label="Email"
              type="email"
              autoComplete="email"
              required
              autoFocus
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <Button type="submit" isLoading={isSubmitting} className="w-full">
              Continue
            </Button>
          </form>
        ) : null}

        {step === "choose" ? (
          <div className="mt-4 flex flex-col gap-3">
            <p className="text-sm text-slate-500">
              This email is used in more than one organization. Which account do you want to reset?
            </p>
            {accounts.map((account) => (
              <Button
                key={account.resetToken}
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => {
                  setChosen(account);
                  setStep("password");
                }}
              >
                {account.organizationName}
              </Button>
            ))}
          </div>
        ) : null}

        {step === "password" && chosen ? (
          <form onSubmit={handlePassword} className="mt-4 flex flex-col gap-4">
            <p className="text-sm text-slate-500">
              Account found for <span className="break-all font-medium text-slate-700">{email}</span>
              {accounts.length > 1 ? ` in ${chosen.organizationName}` : ""}.
            </p>
            {error ? <Alert variant="error">{error}</Alert> : null}
            <TextField
              label="New password"
              type="password"
              autoComplete="new-password"
              required
              minLength={12}
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <TextField
              label="Confirm password"
              type="password"
              autoComplete="new-password"
              required
              minLength={12}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
            <Button type="submit" isLoading={isSubmitting} className="w-full">
              Update password
            </Button>
          </form>
        ) : null}

        {step === "done" ? (
          <div className="mt-4 flex flex-col gap-4">
            <Alert variant="info">Password updated. You can sign in with it now.</Alert>
            <Link
              to="/login"
              className="inline-flex w-full items-center justify-center rounded-lg bg-deskly-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-deskly-700"
            >
              Go to sign in
            </Link>
          </div>
        ) : null}

        {step === "sent" ? (
          <div className="mt-4">
            <Alert variant="info">If that email has an account, we have sent instructions to it.</Alert>
          </div>
        ) : null}

        {step !== "done" ? (
          <Link to="/login" className="mt-6 inline-block text-sm text-deskly-600 hover:text-deskly-700">
            &larr; Back to sign in
          </Link>
        ) : null}
      </div>
    </div>
  );
}
