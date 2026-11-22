/**
 * Estimated cost of one AI draft, in micro-USD (millionths of a dollar).
 * A draft is a few hundred tokens, i.e. a fraction of a cent, so whole cents
 * would round every draft to zero; micro-dollars keep the real figure.
 *
 * Prices are per 1M tokens in micro-USD ($0.25 per 1M tokens = 250000), kept on
 * PlatformSetting so the admin can change them with the model. This is an
 * ESTIMATE at list price: the free tier bills nothing, but the number is what
 * the same usage would cost on the paid tier.
 */
export interface TokenPrices {
  aiInputPriceMicroUsdPerMTok: number;
  aiOutputPriceMicroUsdPerMTok: number;
}

export function computeCostMicroUsd(promptTokens: number, completionTokens: number, prices: TokenPrices): number {
  const micro = (promptTokens * prices.aiInputPriceMicroUsdPerMTok + completionTokens * prices.aiOutputPriceMicroUsdPerMTok) / 1_000_000;
  return Math.max(0, Math.round(micro));
}
