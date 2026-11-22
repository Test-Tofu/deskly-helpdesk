import { describeError } from "../lib/errors.js";
import { useEffect, useState, type FormEvent } from "react";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { Alert } from "../components/Alert.js";
import { Button } from "../components/Button.js";
import { TextField } from "../components/TextField.js";
import { adminNavItems } from "../components/Sidebar.js";
import { getAiSettings, updateAiSettings } from "../lib/admin.js";
import { loadSession } from "../lib/tokens.js";

/** Platform-wide AI on/off, provider, and model. Stored now; the draft service (not built yet) will read them. */
export function AdminAiSettingsPage() {
  const accessToken = loadSession()?.accessToken ?? "";
  const [enabled, setEnabled] = useState(true);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "info"; text: string } | null>(null);

  useEffect(() => {
    getAiSettings(accessToken)
      .then((s) => {
        setEnabled(s.aiEnabled);
        setProvider(s.aiProvider);
        setModel(s.aiModel);
        setLoaded(true);
      })
      .catch((err) => setMessage({ kind: "error", text: describeError(err, "Could not load AI settings.") }));
  }, [accessToken]);

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setMessage(null);
    try {
      await updateAiSettings(accessToken, { aiEnabled: enabled, aiProvider: provider, aiModel: model });
      setMessage({ kind: "info", text: "Saved." });
    } catch (err) {
      setMessage({ kind: "error", text: describeError(err, "Could not save.") });
    } finally {
      setSaving(false);
    }
  }

  return (
    <AppShell navItems={adminNavItems}>
      <PageHeader title="AI settings" subtitle="Applies to every organization." />
      {message ? (
        <div className="mb-4">
          <Alert variant={message.kind}>{message.text}</Alert>
        </div>
      ) : null}
      {loaded ? (
        <form onSubmit={handleSave} className="flex max-w-md flex-col gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <label className="flex items-center gap-3 text-sm font-medium text-slate-700">
            <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4" />
            AI drafts enabled
          </label>
          <TextField label="Provider" required value={provider} onChange={(e) => setProvider(e.target.value)} />
          <TextField label="Model" required value={model} onChange={(e) => setModel(e.target.value)} />
          <Button type="submit" isLoading={saving}>
            Save
          </Button>
        </form>
      ) : !message ? (
        <p className="text-sm text-slate-400">Loading…</p>
      ) : null}
    </AppShell>
  );
}
