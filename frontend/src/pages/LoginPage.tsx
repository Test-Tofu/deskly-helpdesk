import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { login, type OrganizationChoice } from "../lib/api.js";
import { useAuth } from "../context/AuthContext.js";
import { TextField } from "../components/TextField.js";
import { Button } from "../components/Button.js";
import { Alert } from "../components/Alert.js";

/**
 * Covers every case backend/test/integration/auth.test.ts exercises for
 * POST /auth/login: wrong password, unknown email (same generic message —
 * no account-existence leak), locked account, suspended organization, and
 * the same email existing in more than one organization (definition-of-
 * done.md #10) — the one case with no error-toast equivalent, so it gets
 * its own screen state (an organization picker) rather than a message.
 */
export function LoginPage() {
  const { applyLogin } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [organizationChoices, setOrganizationChoices] = useState<OrganizationChoice[] | null>(null);

  async function attemptLogin(organizationSlug?: string) {
    setIsSubmitting(true);
    setErrorMessage(null);

    const result = await login({ email, password, organizationSlug });

    setIsSubmitting(false);

    switch (result.status) {
      case "ok":
        setOrganizationChoices(null);
        applyLogin(result.data);
        navigate("/", { replace: true });
        return;
      case "ambiguous_organization":
        setOrganizationChoices(result.organizations);
        return;
      case "locked_out": {
        const minutes = Math.ceil(result.retryAfterSeconds / 60);
        setErrorMessage(`${result.message} (about ${minutes} minute${minutes === 1 ? "" : "s"})`);
        return;
      }
      case "invalid_credentials":
      case "suspended":
      case "invalid_input":
      case "network_error":
        setErrorMessage(result.message);
        return;
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    void attemptLogin();
  }

  function handleChooseOrganization(slug: string) {
    void attemptLogin(slug);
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
                  onClick={() => handleChooseOrganization(org.slug)}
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
