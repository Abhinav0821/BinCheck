import {
  HARM,
  interpretItem,
  MIN_CONFIDENCE,
  streamFor,
  type Box,
  type DetectedItem,
  type Stream,
} from "./rules.ts";

export function overlap(a: Box, b: Box) {
  const intersection =
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const area = (box: Box) =>
    Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]);
  return intersection / (area(a) + area(b) - intersection || 1);
}
const safetyStream = (stream: Stream) =>
  stream === "hazardous" || stream === "sanitary" || stream === "ewaste";
function conditionMatters(item: DetectedItem, declared: Stream) {
  // Organic items do not need a cleanliness label. When the item's stream
  // already differs, condition uncertainty cannot erase the stream violation.
  return (
    item.belongs_to === declared &&
    (declared === "dry" || declared === "sanitary")
  );
}
function conditionRisk(item: DetectedItem, declared: Stream) {
  if (!conditionMatters(item, declared)) return 0;
  return item.attributes?.condition === "unknown"
    ? -1
    : item.attributes?.condition === "food_soiled"
      ? 2
      : item.attributes?.condition === "unwrapped"
        ? 3
        : 0;
}
export function needsVerification(item: DetectedItem, declared: Stream) {
  const condition = conditionRisk(item, declared);
  return (
    item.confidence < MIN_CONFIDENCE ||
    item.needsReview ||
    !item.attributes ||
    streamFor(item.attributes) === null ||
    safetyStream(item.belongs_to) ||
    condition !== 0
  );
}

// Compare decision-relevant properties rather than incidental material or
// condition descriptions. The model's probability is a heuristic, not calibrated.
export function mergeVerification(
  first: DetectedItem[],
  second: DetectedItem[],
  declared: Stream,
): DetectedItem[] {
  const used = new Set<number>();
  const merged = first.map((raw) => {
    const item = interpretItem(raw, declared);
    const match = second
      .map((candidate, index) => ({
        index,
        iou: overlap(item.box, candidate.box),
      }))
      .filter((x) => !used.has(x.index) && x.iou >= 0.3)
      .sort((a, b) => b.iou - a.iou)[0];
    if (!match)
      return needsVerification(item, declared)
        ? { ...item, verification: "disputed" as const, needsReview: true }
        : { ...item, verification: "not_needed" as const };
    used.add(match.index);
    const other = interpretItem(second[match.index], declared);
    const relevant =
      needsVerification(item, declared) ||
      needsVerification(other, declared) ||
      item.belongs_to !== other.belongs_to;
    if (!relevant) return { ...item, verification: "not_needed" as const };
    const safety =
      safetyStream(item.belongs_to) || safetyStream(other.belongs_to);
    const sameDecision =
      item.belongs_to === other.belongs_to &&
      conditionRisk(item, declared) === conditionRisk(other, declared) &&
      conditionRisk(other, declared) >= 0;
    const confident = safety
      ? Math.min(item.confidence, other.confidence) >= MIN_CONFIDENCE
      : Math.max(item.confidence, other.confidence) >= MIN_CONFIDENCE;
    if (sameDecision && confident && !item.needsReview && !other.needsReview) {
      return {
        ...(other.confidence > item.confidence ? other : item),
        verification: "agreed" as const,
      };
    }
    // Retain the more consequential hypothesis for a collector to inspect.
    const safer =
      safetyStream(other.belongs_to) ||
      HARM[other.belongs_to][declared] > HARM[item.belongs_to][declared]
        ? other
        : item;
    return {
      ...safer,
      box: item.box,
      verification: "disputed" as const,
      needsReview: true,
    };
  });
  for (const [index, raw] of second.entries()) {
    if (used.has(index)) continue;
    const item = interpretItem(raw, declared);
    // Unmatched newly found correct ordinary food does not create a false alert.
    if (item.belongs_to !== declared || needsVerification(item, declared))
      merged.push({ ...item, verification: "disputed", needsReview: true });
  }
  return merged;
}
