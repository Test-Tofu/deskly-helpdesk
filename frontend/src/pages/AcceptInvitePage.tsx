import { useEffect, useState, type FormEvent } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../context/AuthContext.js";
import { getInviteByToken, acceptInvite, ApiError, type InvitePreview } from "../lib/invites.js";
import { TextField } from "../components/TextField.js";
import { Button } from "../components/Button.js";
import { Alert } from "../components/Alert.js";

/**
 * Public route (no RequireAuth) — the invitee has no account yet, so there
 * is nothing to authenticate. Mirrors LoginPage's "one box, several
 * possible backend states" shape, but for GET /invites/by-token/:token
 * (404 unknown/already-accepted, 410 expired) and POST /invites/accept.
 */
export function AcceptInvitePage() {
  const { applyTenantLogin } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") ?? "";

  const [preview, setPreview] = useState<InvitePreview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setLoadError("This invite link is missing its token.");
      return;
    }
    getInviteByToken(token)
      .then(setPreview)
      .catch((err) => {
        if (err instanceof ApiError && err.status === 410) {
          setLoadError("This invite has expired. Ask whoever sent it to send a new one.");
        } else if (err instanceof ApiError && err.status === 404) {
          setLoadError("This invite link isn't valid — it may have already been used.");
        } else {
          setLoadError(err instanceof Error ? err.message : "Could not look up this invite.");
        }
      });
  }, [token]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (password !== confirmPassword) {
      setSubmitError("Passwords don't match.");
      return;
    }
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      const result = await acceptInvite(token, password);
      applyTenantLogin(result);
      navigate("/", { replace: true });
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Could not accept this invite.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-deskly-600 text-base font-bold text-white">
            D
          </span>
          <span className="text-lg font-semibold tracking-tight text-slate-900">Deskly</span>
        </div>

        {loadError ? (
          <Alert variant="error">{loadError}</Alert>
        ) : !preview ? (
          <p className="text-sm text-slate-500">Loading invite…</p>
        ) : (
          <>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900">Join {preview.organizationName}</h1>
            <p className="mt-1 text-sm text-slate-500">
              You've been invited as <span className="font-medium text-slate-700">{preview.role.toLowerCase()}</span>{" "}
              for <span className="font-medium text-slate-700">{preview.email}</span>. Set a password to finish
              creating your account.
            </p>

            <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
              {submitError ? <Alert variant="error">{submitError}</Alert> : null}
              <TextField
                type="password"
                label="Password"
                required
                autoFocus
                minLength={12}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <TextField
                type="password"
                label="Confirm password"
                required
                minLength={12}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
              />
              <Button type="submit" isLoading={isSubmitting} className="mt-1 w-full">
                Create my account
              </Button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
