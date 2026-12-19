import type { ScanRecord } from "./store.ts";
import { inspectionStatus, isVerified } from "./inspection.ts";
import { indiaDay } from "./scheduler.ts";
import { estimateVisionCost } from "./pricing.ts";

export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)];
}
export function impactMetrics(rows: ScanRecord[]) {
  let contaminants = 0,
    verified = 0,
    unresolvedSafety = 0,
    verifiedSafety = 0,
    reviewRequired = 0,
    reported = 0;
  const repeats = new Map<string, Set<string>>();
  for (const s of rows) {
    const provisional = inspectionStatus(s) === "review";
    if (provisional) reviewRequired++;
    for (const [index, item] of s.items.entries()) {
      if (item.excluded) continue;
      const diverted = isVerified(s, index);
      if (item.harm === 3 && !diverted) unresolvedSafety++;
      if (provisional || !item.counted || !item.wrong) continue;
      contaminants++;
      if (diverted) {
        verified++;
        if (item.harm === 3) verifiedSafety++;
      }
      if (
        s.corrections?.find(
          (c) => c.itemIndex === index && c.status === "reported",
        )
      )
        reported++;
      const key = `${s.flat}|${item.belongs_to}|${item.attributes?.condition ?? ""}`;
      const days = repeats.get(key) ?? new Set();
      days.add(indiaDay(new Date(s.createdAt)));
      repeats.set(key, days);
    }
  }
  const randomRows = rows.filter(
    (s) =>
      s.auditKind === "random" &&
      inspectionStatus(s) !== "review" &&
      s.score.itemsCounted > 0,
  );
  const random = [...new Map([...randomRows].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((s) => [`${s.society}|${s.flat}|${s.auditDay ?? indiaDay(new Date(s.createdAt))}`, s])).values()];
  const valid = rows.filter(
    (s) => inspectionStatus(s) !== "review" && s.score.itemsCounted > 0,
  );
  const count = (scans: ScanRecord[]) =>
    scans.reduce((sum, s) => sum + s.score.itemsCounted, 0);
  const wrong = (scans: ScanRecord[]) =>
    scans.reduce((sum, s) => sum + s.score.itemsWrong, 0);
  const sampleRate = count(random) ? wrong(random) / count(random) : null;
  const observedRate = count(valid) ? wrong(valid) / count(valid) : null;
  const weights = rows.flatMap((s) => (s.massAudit && inspectionStatus(s) !== "review" ? [s.massAudit] : []));
  const grams = weights.reduce((sum, w) => sum + w.totalGrams, 0);
  const wrongGrams = weights.reduce((sum, w) => sum + w.contaminantGrams, 0);
  const timing = rows.flatMap((s) =>
    s.telemetry ? [s.telemetry.latencyMs] : [],
  );
  const interaction = rows.flatMap((s) =>
    s.interactionMs !== undefined && s.interactionMs > 0 ? [s.interactionMs] : [],
  );
  const tokens = rows.flatMap((s) => s.telemetry && s.telemetry.inputTokens > 0 ? [s.telemetry.inputTokens + s.telemetry.outputTokens] : []);
  const costs = rows.flatMap((s) => {
    if (!s.telemetry) return [];
    const cost = s.telemetry.estimatedCostUsd ?? estimateVisionCost(s.model, s.telemetry.inputTokens, s.telemetry.outputTokens, s.telemetry.verification);
    return cost === null ? [] : [cost];
  });
  return {
    contaminants,
    verified,
    unresolvedSafety,
    verifiedSafety,
    reported,
    reviewRequired,
    repeatedMistakes: [...repeats.values()].filter((days) => days.size > 1)
      .length,
    observedRate,
    sampleRate,
    sampleSize: random.length,
    validSize: valid.length,
    success: contaminants ? verified / contaminants : null,
    yield: rows.length > reviewRequired ? contaminants / (rows.length - reviewRequired) : null,
    weightRate: grams ? wrongGrams / grams : null,
    weightAudits: weights.length,
    grams,
    wrongGrams,
    medianLatency: percentile(timing, 0.5),
    p95Latency: percentile(timing, 0.95),
    interactionMedian: percentile(interaction, 0.5),
    latencyCount: timing.length,
    interactionCount: interaction.length,
    meanCost: costs.length
      ? costs.reduce((a, b) => a + b, 0) / costs.length
      : null,
    costCount: costs.length,
    meanTokens: tokens.length ? Math.round(tokens.reduce((a, b) => a + b, 0) / tokens.length) : null,
    tokenCount: tokens.length,
  };
}
