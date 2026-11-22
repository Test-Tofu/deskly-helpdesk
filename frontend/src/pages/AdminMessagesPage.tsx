import { describeError } from "../lib/errors.js";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { Alert } from "../components/Alert.js";
import { Button } from "../components/Button.js";
import { adminNavItems } from "../components/Sidebar.js";
import {
  listSupportMessages,
  setSupportMessageResolved,
  type AdminSupportMessage,
  type SupportStatusFilter
} from "../lib/admin.js";
import { loadSession } from "../lib/tokens.js";

/** Messages organizations sent from their Settings page. Reply by email, then resolve. */
export function AdminMessagesPage() {
  const accessToken = loadSession()?.accessToken ?? "";
  const [status, setStatus] = useState<SupportStatusFilter>("open");
  const [messages, setMessages] = useState<AdminSupportMessage[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    listSupportMessages(accessToken, status)
      .then(setMessages)
      .catch((err) => setError(describeError(err, "Could not load messages.")));
  }, [accessToken, status]);

  useEffect(() => {
    setMessages(null);
    load();
  }, [load]);

  async function toggleResolved(message: AdminSupportMessage) {
    try {
      await setSupportMessageResolved(accessToken, message.id, !message.resolvedAt);
      load();
    } catch (err) {
      setError(describeError(err, "Could not update the message."));
    }
  }

  return (
    <AppShell navItems={adminNavItems}>
      <PageHeader
        title="Messages"
        subtitle="From organizations. Reply by email, then mark resolved."
        actions={
          <Button variant="secondary" onClick={load}>
            Refresh
          </Button>
        }
      />
      <div className="mb-3 flex gap-2">
        {(["open", "resolved"] as const).map((s) => (
          <button
            key={s}
            type="button"
            onClick={() => setStatus(s)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${status === s ? "bg-deskly-600 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}
          >
            {s === "open" ? "Open" : "Resolved"}
          </button>
        ))}
      </div>
      {error ? <Alert variant="error">{error}</Alert> : null}
      <div className="flex flex-col gap-3">
        {messages?.map((m) => (
          <div key={m.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">{m.subject}</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  <Link to={`/admin/organizations/${m.organization.id}`} className="text-deskly-600 hover:underline">
                    {m.organization.name}
                  </Link>
                  {" · "}
                  <a href={`mailto:${m.fromEmail}`} className="hover:underline">
                    {m.fromEmail}
                  </a>
                  {" · "}
                  {new Date(m.createdAt).toLocaleString()}
                </p>
              </div>
              <Button variant="secondary" onClick={() => void toggleResolved(m)}>
                {m.resolvedAt ? "Reopen" : "Mark resolved"}
              </Button>
            </div>
            <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700">{m.body}</p>
          </div>
        ))}
        {messages && messages.length === 0 ? (
          <p className="rounded-xl border border-slate-200 bg-white p-6 text-center text-sm text-slate-400">
            {status === "open" ? "No open messages." : "No resolved messages."}
          </p>
        ) : null}
        {!messages && !error ? <p className="text-sm text-slate-400">Loading…</p> : null}
      </div>
    </AppShell>
  );
}
