-- Record the estimated cost of each AI draft. Whole cents would round a
-- fraction-of-a-cent draft to 0, so the unused cents column becomes micro-USD.
ALTER TABLE "ai_usage_events" RENAME COLUMN "estimatedCostUsdCents" TO "estimatedCostMicroUsd";

-- List prices per 1M tokens (micro-USD): Gemini 3.1 Flash-Lite, $0.25 in / $1.50 out.
ALTER TABLE "platform_settings"
  ADD COLUMN "aiInputPriceMicroUsdPerMTok" INTEGER NOT NULL DEFAULT 250000,
  ADD COLUMN "aiOutputPriceMicroUsdPerMTok" INTEGER NOT NULL DEFAULT 1500000;
