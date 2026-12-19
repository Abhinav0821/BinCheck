// Public standard paid-tier list rate, checked 19 Dec 2026.
// https://ai.google.dev/gemini-api/docs/pricing#gemini-helium
// Estimates ignore free-tier allowances, caching discounts and taxes.
export function estimateVisionCost(
  model: string | undefined,
  inputTokens: number,
  outputTokens: number,
  verification: string,
  overrideInput?: string,
  overrideOutput?: string,
): number | null {
  if (!Number.isFinite(inputTokens) || inputTokens <= 0 || !Number.isFinite(outputTokens) || outputTokens < 0 || verification === "failed") return null;
  const configured = overrideInput !== undefined || overrideOutput !== undefined;
  const prices = configured
    ? [overrideInput?.trim() ? Number(overrideInput) : NaN, overrideOutput?.trim() ? Number(overrideOutput) : NaN]
    : model === "gemini-helium" ? [1.5, 7.5] : [];
  if (prices.length !== 2 || prices.some((price) => !Number.isFinite(price) || price < 0)) return null;
  return (inputTokens * prices[0] + outputTokens * prices[1]) / 1e6;
}
