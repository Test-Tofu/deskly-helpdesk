import { describeError } from "../lib/errors.js";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { Badge } from "../components/Badge.js";
import { Alert } from "../components/Alert.js";
import { Button } from "../components/Button.js";
import { adminNavItems } from "../components/Sidebar.js";
import { listErrors, sendSentryTestAlert, type AdminErrorEntry } from "../lib/admin.js";
import { loadSession } from "../lib/tokens.js";

type Level = "error" | "warn" | "info";
const LEVEL_VARIANT: Record<Level, "danger" | "warning" | "neutral"> = { error: "danger", warn: "warning", info: "neutral" };

/** Recent audit-log entries by level (feature 6: "recent errors"). Redacted before write — see backend/src/lib/logger.ts. */
export function AdminErrorsPage() {
  const accessToken = loadSession()?.accessToken ?? "";
  const [level, setLevel] = useState<Level>("error");
  const [entries, setEntries] = useState<AdminErrorEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);

  async function handleTestAlert() {
    setIsTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const result = await sendSentryTestAlert(accessToken);
      setTestResult(
        !result.enabled
          ? "Sentry is not configured on the server (no SENTRY_DSN). Add it to backend/.env and restart the backend."
          : result.delivered
            ? "Test alert sent to Sentry. Check your Sentry Issues page and your email within a minute."
            : "Test alert queued but Sentry did not confirm delivery in time. Check the DSN and try again."
      );
    } catch (err) {
      setError(describeError(err, "Could not send the test alert."));
    } finally {
      setIsTesting(false);
    }
  }

  const load = useCallback(() => {
    setError(null);
    listErrors(accessToken, level)
      .then(setEntries)
      .catch((err) => setError(describeError(err, "Could not load the log.")));
  }, [accessToken, level]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <AppShell navItems={adminNavItems}>
      <PageHeader
        title="Errors"
        subtitle="Most recent first."
        actions={
          <>
            <Button variant="secondary" onClick={() => void handleTestAlert()} isLoading={isTesting}>
              Send test alert
            </Button>
            <Button variant="secondary" onClick={load}>
              Refresh
            </Button>
          </>
        }
      />
      <div className="mb-3 flex gap-2">
        {(["error", "warn", "info"] as const).map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => setLevel(l)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${level === l ? "bg-deskly-600 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-50"}`}
          >
            {l === "error" ? "Errors" : l === "warn" ? "Warnings" : "Info"}
          </button>
        ))}
      </div>
      {error ? <Alert variant="error">{error}</Alert> : null}
      {testResult ? (
        <div className="mb-3">
          <Alert variant="info">{testResult}</Alert>
        </div>
      ) : null}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-5 py-3">When</th>
              <th className="px-5 py-3">Level</th>
              <th className="px-5 py-3">Message</th>
              <th className="px-5 py-3">Organization</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {entries?.map((e) => (
              <tr key={e.id}>
                <td className="whitespace-nowrap px-5 py-3 text-slate-500">{new Date(e.createdAt).toLocaleString()}</td>
                <td className="px-5 py-3">
                  <Badge variant={LEVEL_VARIANT[level]}>{e.level}</Badge>
                </td>
                <td className="px-5 py-3 text-slate-900">{e.message}</td>
                <td className="px-5 py-3">
                  {e.organizationId ? (
                    <Link to={`/admin/organizations/${e.organizationId}`} className="text-deskly-600 hover:underline">
                      View
                    </Link>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </td>
              </tr>
            ))}
            {entries && entries.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-5 py-6 text-center text-slate-400">
                  Nothing logged at this level.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
        {!entries && !error ? <p className="p-5 text-sm text-slate-400">Loading…</p> : null}
      </div>
    </AppShell>
  );
}
