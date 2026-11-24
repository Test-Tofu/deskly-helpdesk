import { describe, expect, it } from "vitest";
import {
  AI_MODEL_OPTIONS,
  AI_PROVIDER_OPTIONS,
  DEFAULT_AI_MODEL,
  DEFAULT_AI_PROVIDER,
  aiSettingsOptions,
  isKnownModel,
  isKnownProvider
} from "../../src/ai/models.js";
import { getProvider } from "../../src/ai/provider.js";

describe("AI provider and model options", () => {
  it("the defaults are themselves selectable", () => {
    expect(isKnownProvider(DEFAULT_AI_PROVIDER)).toBe(true);
    expect(isKnownModel(DEFAULT_AI_PROVIDER, DEFAULT_AI_MODEL)).toBe(true);
  });

  it("every listed provider has at least one model and can actually be constructed", () => {
    for (const provider of AI_PROVIDER_OPTIONS) {
      expect(AI_MODEL_OPTIONS[provider.id]?.length ?? 0).toBeGreaterThan(0);
      expect(() => getProvider(provider.id)).not.toThrow();
    }
  });

  it("has no duplicate model names", () => {
    for (const models of Object.values(AI_MODEL_OPTIONS)) {
      expect(new Set(models).size).toBe(models.length);
    }
  });

  it("rejects an unknown provider, an unknown model, and a model under the wrong provider", () => {
    expect(isKnownProvider("openai")).toBe(false);
    expect(isKnownModel("gemini", "gpt-4o")).toBe(false);
    expect(isKnownModel("openai", DEFAULT_AI_MODEL)).toBe(false);
    expect(isKnownModel("gemini", "")).toBe(false);
  });

  it("does not offer the models Google has closed to new accounts", () => {
    for (const closed of ["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.5-pro"]) {
      expect(isKnownModel("gemini", closed)).toBe(false);
    }
  });

  it("aiSettingsOptions exposes exactly the lists above", () => {
    expect(aiSettingsOptions()).toEqual({ providers: AI_PROVIDER_OPTIONS, models: AI_MODEL_OPTIONS });
  });
});
