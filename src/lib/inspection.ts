import type { ScanRecord } from "./store.ts";
import type { InspectionStatus } from "./rules.ts";
export const needsReuseReview = (s: ScanRecord) => Boolean(s.reuseOf && !s.reuseReviewedAt);

/** Keep the status and grade provisional until the collector verifies the reused photo. */
export function enforceReuseReview(s: ScanRecord): ScanRecord {
  if (!needsReuseReview(s)) return s;
  return { ...s, status: "review", score: { ...s.score, score: null, grade: "R" } };
}

export const inspectionStatus = (s: ScanRecord): InspectionStatus =>
  needsReuseReview(s) ? "review" : s.status ??
  (!s.score.itemsCounted || s.items.some((i) => !i.counted && !i.excluded)
    ? "review"
    : s.score.itemsWrong
      ? "correction"
      : "clear");
export const isVerified = (s: ScanRecord, index: number) =>
  s.corrections?.some(
    (c) => c.itemIndex === index && c.status === "verified",
  ) ?? false;

/** Safety evidence is independent of whether an inspection is finalized. */
export const hasSafetyAlert = (s: ScanRecord) => s.items.some((i) => i.harm === 3 && !i.excluded);
export const hasOpenSafetyAlert = (s: ScanRecord) => s.items.some((i, index) => i.harm === 3 && !i.excluded && !isVerified(s, index));
export const hasOpenContaminants = (s: ScanRecord) => s.items.some((i, index) => i.counted && i.wrong && !i.excluded && !isVerified(s, index));
export type Outcome = "clear" | "correction" | "review" | "safety";
export const outcomeOf = (s: ScanRecord): Outcome => {
  const status = inspectionStatus(s);
  if (status === "review") return "review";
  if (hasSafetyAlert(s)) return "safety";
  return status;
};
