/**
 * The providers and model names the platform admin can choose from on the AI
 * settings page. A fixed list on purpose: it keeps the admin from saving a name
 * nothing serves (which would make every draft fail for every organization),
 * and it is the single source for the dropdown, the save-time check, and the
 * default.
 *
 * Only the NAME differs per model. No behaviour changes with the choice: every
 * model is called the same way through the same provider, and prices are set by
 * hand next to the dropdown (see docs/decisions.md #25).
 *
 * The Gemini names below were each answered by Google's API on 2026-11-23 with a
 * one-token request. Names that were not offered: gemini-2.5-* (HTTP 404, closed
 * to new accounts), gemini-3.7-flash and gemini-3.8-flash (HTTP 503 under load),
 * gemini-3.5-flash and gemini-3.6-flash (answered, but 14 to 17 seconds, close to
 * the 20 second request timeout), gemini-3.1-pro-preview (no free quota).
 */

export const DEFAULT_AI_PROVIDER = "gemini";
export const DEFAULT_AI_MODEL = "gemini-3.1-flash-lite";

export interface AiProviderOption {
  id: string;
  label: string;
}

export const AI_PROVIDER_OPTIONS: AiProviderOption[] = [{ id: "gemini", label: "Google Gemini" }];

export const AI_MODEL_OPTIONS: Record<string, string[]> = {
  gemini: ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite-preview", "gemini-flash-lite-latest"]
};

export function isKnownProvider(provider: string): boolean {
  return AI_PROVIDER_OPTIONS.some((p) => p.id === provider);
}

export function isKnownModel(provider: string, model: string): boolean {
  return (AI_MODEL_OPTIONS[provider] ?? []).includes(model);
}

/** What the admin page renders its two dropdowns from. */
export function aiSettingsOptions(): { providers: AiProviderOption[]; models: Record<string, string[]> } {
  return { providers: AI_PROVIDER_OPTIONS, models: AI_MODEL_OPTIONS };
}
