import { useEffect, useState, type FormEvent } from "react";
import { describeError } from "../lib/errors.js";
import { AppShell } from "../components/AppShell.js";
import { PageHeader } from "../components/PageHeader.js";
import { Alert } from "../components/Alert.js";
import { Button } from "../components/Button.js";
import { TextField } from "../components/TextField.js";
import { adminNavItems } from "../components/Sidebar.js";
import {
  getAiSettings,
  updateAiSettings,
  formatMicroUsd,
  dollarsToMicro,
  microToDollars,
  type AiUsageThisMonth
} from "../lib/admin.js";
import { loadSession } from "../lib/tokens.js";

/** Platform-wide AI on/off, provider, model, list prices (for cost estimates), and this month's usage. */
export function AdminAiSettingsPage() {
  const accessToken = loadSession()?.accessToken ?? "";
  const [enabled, setEnabled] = useState(true);
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [inputPrice, setInputPrice] = useState("");
  const [outputPrice, setOutputPrice] = useState("");
  const [usage, setUsage] = useState<AiUsageThisMonth | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "error" | "info"; text: string } | null>(null);

  function applyResponse(r: Awaited<ReturnType<typeof getAiSettings>>) {
    setEnabled(r.settings.aiEnabled);
    setProvider(r.settings.aiProvider);
    setModel(r.settings.aiModel);
    setInputPrice(String(microToDollars(r.settings.aiInputPriceMicroUsdPerMTok)));
    setOutputPrice(String(microToDollars(r.settings.aiOutputPriceMicroUsdPerMTok)));
    setUsage(r.usageThisMonth);
  }

  useEffect(() => {
    getAiSettings(accessToken)
      .then((r) => {
        applyResponse(r);
        setLoaded(true);
      })
      .catch((err) => setMessage({ kind: "error", text: describeError(err, "Could not load AI settings.") }));
  }, [accessToken]);

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    const input = Number(inputPrice);
    const output = Number(outputPrice);
    if (!Number.isFinite(input) || !Number.isFinite(output) || input < 0 || output < 0) {
      setMessage({ kind: "error", text: "Prices must be zero or more dollars per 1M tokens." });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      applyResponse(
        await updateAiSettings(accessToken, {
          aiEnabled: enabled,
          aiProvider: provider,
          aiModel: model,
          aiInputPriceMicroUsdPerMTok: dollarsToMicro(input),
          aiOutputPriceMicroUsdPerMTok: dollarsToMicro(output)
        })
      );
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
        <div className="grid gap-6 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)]">
          <form onSubmit={handleSave} className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <label className="flex items-center gap-3 text-sm font-medium text-slate-700">
              <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4" />
              AI drafts enabled
            </label>
            <TextField label="Provider" required value={provider} onChange={(e) => setProvider(e.target.value)} />
            <TextField label="Model" required value={model} onChange={(e) => setModel(e.target.value)} />
            {/* items-end: a label that wraps to two lines must not push its input below the other one. */}
            <div className="grid grid-cols-2 items-end gap-3">
              <TextField
                label="Input price ($ per 1M tokens)"
                type="number"
                min={0}
                step="0.01"
                required
                value={inputPrice}
                onChange={(e) => setInputPrice(e.target.value)}
              />
              <TextField
                label="Output price ($ per 1M tokens)"
                type="number"
                min={0}
                step="0.01"
                required
                value={outputPrice}
                onChange={(e) => setOutputPrice(e.target.value)}
              />
            </div>
            <p className="text-xs text-slate-500">
              Used only to estimate what each draft costs. The free tier bills nothing; the estimate is what the same usage would cost at
              these list prices. Change them when you change the model.
            </p>
            <Button type="submit" isLoading={saving}>
              Save
            </Button>
          </form>

          {usage ? (
            <div className="h-fit rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-sm font-semibold text-slate-700">This month, all organizations</h2>
              <dl className="mt-3 flex flex-col gap-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-slate-500">AI drafts</dt>
                  <dd className="font-medium text-slate-900">{usage.drafts}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Tokens in / out</dt>
                  <dd className="font-medium text-slate-900">
                    {usage.promptTokens.toLocaleString()} / {usage.completionTokens.toLocaleString()}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Estimated cost</dt>
                  <dd className="font-medium text-slate-900">{formatMicroUsd(usage.costMicroUsd)}</dd>
                </div>
              </dl>
            </div>
          ) : null}
        </div>
      ) : !message ? (
        <p className="text-sm text-slate-400">Loading…</p>
      ) : null}
    </AppShell>
  );
}
