import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { login, adminLogin, type OrganizationChoice } from "../lib/api.js";
import { useAuth } from "../context/AuthContext.js";
import { TextField } from "../components/TextField.js";
import { Button } from "../components/Button.js";
import { Alert } from "../components/Alert.js";

/**
 * One form, two completely separate backend credential checks behind it.
 * Covers every case backend/test/integration/auth.test.ts exercises for
 * POST /auth/login: wrong password, unknown email (same generic message —
 * no account-existence leak), locked account, suspended organization, and
 * the same email existing in more than one organization (definition-of-
 * done.md #10) — the one case with no error-toast equivalent, so it gets
 * its own screen state (an organization picker) rather than a message.
 *
 * Platform-admin login (docs/decisions.md #1: a deliberately separate
 * backend system — different table, different JWT secret, no shared
 * role) is tried ONLY as a fallback, and only when the tenant attempt
 * specifically says "wrong credentials" — not on a locked/suspended/
 * ambiguous-organization result, each of which already proves the email
 * belongs to a real tenant account and isn't the admin's. This keeps the
 * backend's separation intact while giving one box to type into.
 */
export function LoginPage() {
  const { applyTenantLogin, applyAdminLogin } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [organizationChoices, setOrganizationChoices] = useState<OrganizationChoice[] | null>(null);

  function showLockout(message: string, retryAfterSeconds: number) {
    const minutes = Math.ceil(retryAfterSeconds / 60);
    setErrorMessage(`${message} (about ${minutes} minute${minutes === 1 ? "" : "s"})`);
  }

  async function attemptTenantLogin(organizationSlug?: string) {
    const result = await login({ email, password, organizationSlug });

    switch (result.status) {
      case "ok":
        setOrganizationChoices(null);
        applyTenantLogin(result.data);
        navigate("/", { replace: true });
        return true;
      case "ambiguous_organization":
        setOrganizationChoices(result.organizations);
        return true;
      case "locked_out":
        showLockout(result.message, result.retryAfterSeconds);
        return true;
      case "suspended":
      case "invalid_input":
      case "network_error":
        setErrorMessage(result.message);
        return true;
      case "invalid_credentials":
        // Not shown yet — the caller decides whether to try admin login
        // first, so the generic message doesn't flash before that result
        // comes back.
        return false;
    }
  }

  async function attemptAdminLoginFallback() {
    const result = await adminLogin({ email, password });

    switch (result.status) {
      case "ok":
        applyAdminLogin(result.data);
        navigate("/admin", { replace: true });
        return;
      case "locked_out":
        // An admin account specifically being locked out IS worth surfacing
        // distinctly — the admin trying to sign in needs to know why,
        // even though this reveals the email matches an admin account.
        // Accepted trade-off: there are only ever a handful of admin
        // accounts, so the enumeration surface here is minimal.
        showLockout(result.message, result.retryAfterSeconds);
        return;
      case "invalid_credentials":
      case "invalid_input":
      case "network_error":
        // Whichever system it was, the credentials were wrong — one
        // generic message, same as a plain tenant failure.
        setErrorMessage("Incorrect email or password");
        return;
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setIsSubmitting(true);
    setErrorMessage(null);

    const tenantHandledIt = await attemptTenantLogin();
    if (!tenantHandledIt) {
      await attemptAdminLoginFallback();
    }

    setIsSubmitting(false);
  }

  async function handleChooseOrganization(slug: string) {
    setIsSubmitting(true);
    setErrorMessage(null);
    await attemptTenantLogin(slug);
    setIsSubmitting(false);
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-4">
      <div className="w-full max-w-sm">
        <h1 className="mb-1 text-center text-2xl font-semibold text-deskly-700">Deskly</h1>
        <p className="mb-6 text-center text-sm text-slate-500">Sign in to your helpdesk</p>

        {organizationChoices ? (
          <div className="flex flex-col gap-3 rounded-lg border border-slate-200 p-5 shadow-sm">
            <p className="text-sm text-slate-700">
              That email is used by more than one organization. Which one do you want to sign in to?
            </p>
            <div className="flex flex-col gap-2">
              {organizationChoices.map((org) => (
                <Button
                  key={org.slug}
                  type="button"
                  variant="secondary"
                  isLoading={isSubmitting}
                  onClick={() => void handleChooseOrganization(org.slug)}
                >
                  {org.name}
                </Button>
              ))}
            </div>
            <button
              type="button"
              className="text-sm text-slate-500 underline hover:text-slate-700"
              onClick={() => setOrganizationChoices(null)}
            >
              Back
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="flex flex-col gap-4 rounded-lg border border-slate-200 p-5 shadow-sm">
            {errorMessage ? <Alert variant="error">{errorMessage}</Alert> : null}

            <TextField
              label="Email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            <TextField
              label="Password"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />

            <Button type="submit" isLoading={isSubmitting} className="mt-2 w-full">
              Sign in
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
