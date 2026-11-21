import { useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { confirmPasswordReset } from "../lib/passwordReset.js";
import { TextField } from "../components/TextField.js";
import { Button } from "../components/Button.js";
import { Alert } from "../components/Alert.js";

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const navigate = useNavigate();

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirm) {
      setError("Passwords don't match.");
      return;
    }
    setIsSubmitting(true);
    setError(null);
    const result = await confirmPasswordReset(token, password);
    setIsSubmitting(false);
    if (result.ok) {
      setDone(true);
      setTimeout(() => navigate("/login", { replace: true }), 1500);
    } else {
      setError(result.error ?? "Could not reset your password.");
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <h1 className="text-xl font-semibold tracking-tight text-slate-900">Choose a new password</h1>
        {!token ? (
          <div className="mt-4">
            <Alert variant="error">This reset link is missing its token. Request a new one.</Alert>
          </div>
        ) : done ? (
          <div className="mt-4">
            <Alert variant="info">Password updated. Taking you to sign in…</Alert>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-4">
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
        )}
        <Link to="/forgot-password" className="mt-6 inline-block text-sm text-deskly-600 hover:text-deskly-700">
          Need a new link?
        </Link>
      </div>
    </div>
  );
}
