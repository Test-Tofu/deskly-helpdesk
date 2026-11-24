import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext.js";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { Alert } from "../components/Alert.js";
import { Button } from "../components/Button.js";
import { TextField } from "../components/TextField.js";
import { TextArea } from "../components/TextArea.js";
import { Badge } from "../components/Badge.js";
import { dashboardNavItems, adminNavItems } from "../components/Sidebar.js";
import {
  changePassword,
  sendSupportMessage,
  listMySupportMessages,
  ApiError,
  type SupportMessage
} from "../lib/settings.js";
import { loadSession } from "../lib/tokens.js";

const MIN_PASSWORD_LENGTH = 12;
const SIGN_OUT_DELAY_MS = 1500;

function ChangePasswordCard() {
  const { accountKind, logout } = useAuth();
  const navigate = useNavigate();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  // The backend ends every session on a password change, this one included,
  // so after a short confirmation we sign out and send the user to /login.
  useEffect(() => {
    if (!done) return;
    const handle = setTimeout(() => {
      void logout().then(() => navigate("/login", { replace: true }));
    }, SIGN_OUT_DELAY_MS);
    return () => clearTimeout(handle);
  }, [done, logout, navigate]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (next.length < MIN_PASSWORD_LENGTH) {
      setError(`New password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
      return;
    }
    if (next !== confirm) {
      setError("New passwords do not match.");
      return;
    }
    if (next === current) {
      setError("New password must be different from the current one.");
      return;
    }
    const session = loadSession();
    if (!session || !accountKind) {
      setError("Your session has expired. Please sign in again.");
      return;
    }

    setIsSubmitting(true);
    try {
      await changePassword(accountKind, session.accessToken, current, next);
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError || err instanceof Error ? err.message : "Could not change the password.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-700">Change password</h2>
      {done ? (
        <div className="mt-4">
          <Alert variant="info">Password updated. Signing you out so you can sign in with the new one…</Alert>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-4 flex max-w-sm flex-col gap-4">
          {error ? <Alert variant="error">{error}</Alert> : null}
          <TextField
            label="Current password"
            type="password"
            autoComplete="current-password"
            required
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
          <TextField
            label="New password"
            type="password"
            autoComplete="new-password"
            required
            value={next}
            onChange={(e) => setNext(e.target.value)}
          />
          <TextField
            label="Confirm new password"
            type="password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
          />
          <Button type="submit" isLoading={isSubmitting} className="self-start">
            Update password
          </Button>
        </form>
      )}
    </div>
  );
}

function ContactDesklyCard() {
  const accessToken = loadSession()?.accessToken ?? "";
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentNotice, setSentNotice] = useState(false);
  const [messages, setMessages] = useState<SupportMessage[]>([]);

  const loadMessages = useCallback(() => {
    listMySupportMessages(accessToken)
      .then(setMessages)
      .catch(() => {
        // Non-fatal: the form still works, the history just doesn't show.
      });
  }, [accessToken]);

  useEffect(() => {
    loadMessages();
  }, [loadMessages]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setSentNotice(false);
    setIsSending(true);
    try {
      await sendSupportMessage(accessToken, { subject, body });
      setSubject("");
      setBody("");
      setSentNotice(true);
      loadMessages();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send your message.");
    } finally {
      setIsSending(false);
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <h2 className="text-sm font-semibold text-slate-700">Contact Deskly</h2>
      <p className="mt-1 text-sm text-slate-500">
        Need more seats, a billing change, or help with something? Send the Deskly team a message. They reply by email.
      </p>
      <form onSubmit={handleSubmit} className="mt-4 flex max-w-lg flex-col gap-4">
        {error ? <Alert variant="error">{error}</Alert> : null}
        {sentNotice ? <Alert variant="info">Message sent. The Deskly team will reply by email.</Alert> : null}
        <TextField label="Subject" required minLength={3} maxLength={150} value={subject} onChange={(e) => setSubject(e.target.value)} />
        <TextArea label="Message" required minLength={10} maxLength={4000} rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
        <Button type="submit" isLoading={isSending} className="self-start">
          Send message
        </Button>
      </form>

      {messages.length > 0 ? (
        <div className="mt-6 border-t border-slate-100 pt-4">
          <h3 className="text-xs font-medium uppercase tracking-wide text-slate-500">Sent messages</h3>
          <ul className="mt-2 divide-y divide-slate-100">
            {messages.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="text-slate-800">{m.subject}</span>
                <span className="flex items-center gap-3">
                  <span className="text-xs text-slate-400">{new Date(m.createdAt).toLocaleDateString()}</span>
                  <Badge variant={m.resolvedAt ? "success" : "neutral"}>{m.resolvedAt ? "Resolved" : "Open"}</Badge>
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Both account kinds can change their own password here. Tenant accounts
 * additionally get a form to contact the Deskly platform admin; the platform
 * admin is the one who receives those, so there is nothing to contact.
 */
export function SettingsPage() {
  const { accountKind, user, admin } = useAuth();
  const isAdmin = accountKind === "admin";

  return (
    <AppShell navItems={isAdmin ? adminNavItems : dashboardNavItems}>
      <PageHeader title="Settings" subtitle="Your account." />
      <div className="flex flex-col gap-6">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-700">Account</h2>
          <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-slate-500">Signed in as</dt>
              <dd className="mt-0.5 break-words font-medium text-slate-900">{isAdmin ? admin?.email : user?.email}</dd>
            </div>
            <div>
              <dt className="text-slate-500">Account type</dt>
              <dd className="mt-0.5 font-medium text-slate-900">{isAdmin ? "Platform admin" : user?.role}</dd>
            </div>
          </dl>
        </div>

        <ChangePasswordCard />
        {isAdmin ? null : <ContactDesklyCard />}
      </div>
    </AppShell>
  );
}
