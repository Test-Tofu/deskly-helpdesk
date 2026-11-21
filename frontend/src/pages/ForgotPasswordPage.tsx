import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { requestPasswordReset } from "../lib/passwordReset.js";
import { TextField } from "../components/TextField.js";
import { Button } from "../components/Button.js";
import { Alert } from "../components/Alert.js";

export function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [devLinks, setDevLinks] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setIsSubmitting(true);
    setError(null);
    const result = await requestPasswordReset(email);
    setIsSubmitting(false);
    if (result.ok) {
      setSent(true);
      setDevLinks(result.devResetLinks);
    } else {
      setError(result.error ?? "Something went wrong.");
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Reset your password</h1>
        {sent ? (
          <div className="mt-4 flex flex-col gap-3">
            <Alert variant="info">If that email has an account, a reset link has been sent.</Alert>
            {devLinks.map((link) => (
              <Alert key={link} variant="info">
                No email provider is wired up yet, so here's the link directly:{" "}
                <a href={link} className="break-all font-mono text-xs underline">
                  {link}
                </a>
              </Alert>
            ))}
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-4">
            <p className="text-sm text-slate-500">Enter your email and we'll send you a link to set a new password.</p>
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
              Send reset link
            </Button>
          </form>
        )}
        <Link to="/login" className="mt-6 inline-block text-sm text-deskly-600 hover:text-deskly-700">
          &larr; Back to sign in
        </Link>
      </div>
    </div>
  );
}
