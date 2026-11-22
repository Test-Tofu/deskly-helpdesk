import { env } from "../env.js";
import type { DraftPrompt } from "./prompt.js";

export interface GenerateResult {
  text: string;
  promptTokens: number;
  completionTokens: number;
}

export interface AiProvider {
  readonly name: string;
  /** False when the server has no credentials for this provider (checked BEFORE a quota slot is reserved). */
  isConfigured(): boolean;
  generate(prompt: DraftPrompt, model: string): Promise<GenerateResult>;
}

/** Provider/model not usable on this server (no key, unknown provider name). Maps to a 503. */
export class AiNotConfiguredError extends Error {}
/** The provider call itself failed (HTTP error, timeout, empty or blocked output). Maps to a 502. */
export class AiProviderError extends Error {}

export const PROVIDER_TIMEOUT_MS = 20_000;

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
}

/** Pure: pulls the reply text and token counts out of a Gemini generateContent response. */
export function parseGeminiResponse(body: unknown): GenerateResult {
  const data = (body ?? {}) as GeminiResponse;
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const text = parts
    .map((p) => p.text ?? "")
    .join("")
    .trim();
  if (!text) {
    // Empty usually means the response was blocked by safety filters.
    throw new AiProviderError(`Gemini returned no text (finishReason: ${data.candidates?.[0]?.finishReason ?? "none"})`);
  }
  return {
    text,
    promptTokens: data.usageMetadata?.promptTokenCount ?? 0,
    completionTokens: data.usageMetadata?.candidatesTokenCount ?? 0
  };
}

/**
 * Google Gemini via the plain REST API (no SDK, one fetch). The key goes in
 * the x-goog-api-key header, never the URL, so it can't end up in a proxy or
 * access log.
 */
export function createGeminiProvider(
  apiKey: string | undefined = env.GEMINI_API_KEY,
  fetchImpl: typeof fetch = fetch
): AiProvider {
  return {
    name: "gemini",
    isConfigured: () => Boolean(apiKey),
    async generate(prompt, model) {
      if (!apiKey) throw new AiNotConfiguredError("GEMINI_API_KEY is not set");
      let response: Response;
      try {
        response = await fetchImpl(
          `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
          {
            method: "POST",
            headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: prompt.system }] },
              contents: [{ role: "user", parts: [{ text: prompt.user }] }],
              generationConfig: { temperature: 0.4, maxOutputTokens: 400 }
            }),
            signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS)
          }
        );
      } catch (err) {
        throw new AiProviderError(`Gemini request failed: ${err instanceof Error ? err.name : "unknown"}`);
      }
      if (!response.ok) {
        // Status only: the body can echo the prompt, which holds customer text.
        throw new AiProviderError(`Gemini returned HTTP ${response.status}`);
      }
      return parseGeminiResponse(await response.json());
    }
  };
}

/** Provider registry, keyed by the name the admin AI settings page stores. */
export function getProvider(name: string): AiProvider {
  if (name === "gemini") return createGeminiProvider();
  throw new AiNotConfiguredError(`Unsupported AI provider "${name}"`);
}
