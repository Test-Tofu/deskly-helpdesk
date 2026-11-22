import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { signup } from "../lib/signup.js";
import { useAuth } from "../context/AuthContext.js";
import { TextField } from "../components/TextField.js";
import { Button } from "../components/Button.js";
import { Alert } from "../components/Alert.js";

const MIN_PASSWORD_LENGTH = 12;

/**
 * Self-serve signup (feature 1): creates a new organization and its OWNER in
 * one step, then signs the new owner straight in. Everyone starts on the
 * Free plan; upgrading happens later, in-app, on the Billing page.
 */
export function SignupPage() {
  const { applyTenantLogin } = useAuth();
  const navigate = useNavigate();

  const [organizationName, setOrganizationName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    // Checked here too so a typo costs no round trip; the backend enforces the same rules.
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (password !== confirm) {
      setError("Passwords do not match.");
      return;
    }

    setIsSubmitting(true);
    const result = await signup({ organizationName, email, password });
    setIsSubmitting(false);

    if (result.status === "ok") {
      applyTenantLogin(result.data);
      navigate("/", { replace: true });
      return;
    }
    setError(result.message);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-deskly-600 text-base font-bold text-white">D</span>
          <span className="text-lg font-semibold tracking-tight text-deskly-700">Deskly</span>
        </div>
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">Create your organization</h1>
        <p className="mb-6 mt-1 text-sm text-slate-500">Free plan: 3 seats and 50 AI drafts a month. Upgrade any time.</p>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          {error ? <Alert variant="error">{error}</Alert> : null}
          <TextField
            label="Organization name"
            required
            autoFocus
            autoComplete="organization"
            value={organizationName}
            onChange={(e) => setOrganizationName(e.target.value)}
          />
          <TextField label="Email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <TextField
            label="Password"
            type="password"
            required
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <TextField
            label="Confirm password"
            type="password"
            required
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
          <Button type="submit" isLoading={isSubmitting} className="mt-2 w-full">
            Create organization
          </Button>
        </form>

        <p className="mt-6 text-center text-sm text-slate-500">
          Already have an account?{" "}
          <Link to="/login" className="font-medium text-deskly-600 hover:text-deskly-700">
            Sign in
          </Link>
        </p>
      </div>
    </div>
  );
}
