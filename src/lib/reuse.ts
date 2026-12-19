import type { ScanRecord } from "./store.ts";
import { indiaDay } from "./scheduler.ts";
import { REUSE_SIMILARITY, similarity } from "./quality.ts";

/**
 * Finds an earlier inspection whose photo is (near-)identical to this one.
 * A retake of the same flat on the same day is normal and never flagged; a
 * match with a different flat, or with the same flat on another day, is.
 */
export function findReuse(
  records: ScanRecord[],
  sig: string,
  flat: string,
  society: string,
  createdAt: string,
): { id: string; flat: string; day: string; similarity: number } | null {
  const day = indiaDay(new Date(createdAt));
  let best: { id: string; flat: string; day: string; similarity: number } | null = null;
  for (const s of records) {
    if (!s.fingerprint || s.society !== society) continue;
    const otherDay = indiaDay(new Date(s.createdAt));
    if (s.flat === flat && otherDay === day) continue;
    const sim = similarity(sig, s.fingerprint);
    if (sim >= REUSE_SIMILARITY && (!best || sim > best.similarity))
      best = { id: s.id, flat: s.flat, day: otherDay, similarity: sim };
  }
  return best;
}
