import assert from "node:assert/strict";
import { test } from "node:test";
import { planAudits, replayAudits } from "../src/lib/scheduler.ts";
import { scoreItems, type DetectedItem } from "../src/lib/rules.ts";
import type { ScanRecord } from "../src/lib/store.ts";
import { impactMetrics } from "../src/lib/metrics.ts";
import { mergeVerification } from "../src/lib/vision.ts";

const item = (hazard: boolean): DetectedItem => ({
  label: hazard ? "Battery" : "Food",
  material: "test",
  belongs_to: hazard ? "hazardous" : "wet",
  confidence: 0.95,
  box: [0, 0, 10, 10],
  fix_en: "",
  fix_hi: "",
  attributes: {
    materialType: hazard ? "metal" : "organic",
    handling: hazard ? "special_care" : "ordinary",
    condition: "clean",
  },
});
function record(flat: string, day: string, hazard: boolean): ScanRecord {
  return {
    id: flat + day,
    society: "S",
    flat,
    createdAt: `${day}T07:00:00+05:30`,
    declared: "wet",
    image: null,
    summary_en: "",
    summary_hi: "",
    ...scoreItems([item(hazard)], "wet"),
  };
}
const roster = Array.from({ length: 200 }, (_, i) => `H${i}`);

test("daily planning respects budget, reserves random slots and is reproducible", () => {
  const first = planAudits([], roster, "S", 25, "2026-12-18");
  assert.equal(first.tasks.length, 25);
  assert.equal(first.randomCount, 5);
  assert.equal(new Set(first.tasks.map((t) => t.flat)).size, 25);
  assert.deepEqual(first, planAudits([], roster, "S", 25, "2026-12-18"));
});
test("historical hazards increase priority; same-day observations do not leak into selection", () => {
  const history = Array.from({ length: 5 }, (_, i) =>
    record("H100", `2026-12-${String(10 + i).padStart(2, "0")}`, true),
  );
  const first = planAudits(history, roster, "S", 25, "2026-12-18");
  assert(first.tasks.some((t) => t.flat === "H100"));
  assert.deepEqual(
    first,
    planAudits(
      [...history, record("H33", "2026-12-18", true)],
      roster,
      "S",
      25,
      "2026-12-18",
    ),
  );
});
test("replay uses matched budget and expected uniform random yield", () => {
  const rows = [
    record("A", "2026-12-10", true),
    record("B", "2026-12-10", false),
    record("A", "2026-12-11", true),
    record("B", "2026-12-11", false),
  ];
  const replay = replayAudits(rows, "S", 1);
  assert.equal(replay.inspections, 2);
  assert.equal(replay.random, 1);
});
test("verified corrections are distinct from detections and reports", () => {
  const row = record("A", "2026-12-10", true);
  assert.equal(impactMetrics([row]).unresolvedSafety, 1);
  row.corrections = [
    {
      itemIndex: 0,
      status: "reported",
      at: row.createdAt,
      actor: "resident",
      method: "reported",
      note: "",
    },
  ];
  assert.equal(impactMetrics([row]).verified, 0);
  row.corrections[0] = {
    ...row.corrections[0],
    status: "verified",
    actor: "collector",
    method: "human",
  };
  assert.equal(impactMetrics([row]).verified, 1);
  assert.equal(impactMetrics([row]).unresolvedSafety, 0);
});
test("verification disagreement retains hazardous suspicion for human review", () => {
  const [merged] = mergeVerification([item(false)], [item(true)], "wet");
  assert.equal(merged.needsReview, true);
  assert.equal(merged.belongs_to, "hazardous");
  assert.equal(scoreItems([merged], "wet").status, "review");
});

test("unimportant organic condition uncertainty does not trigger model verification", async () => {
  const { needsVerification } = await import("../src/lib/vision.ts");
  const food = item(false);
  food.attributes!.condition = "unknown";
  assert.equal(needsVerification(food, "wet"), false);
  assert.equal(needsVerification(item(true), "wet"), true);
});

test("policy simulation gives both policies equal inspection slots and is reproducible", async () => {
  const { simulateAuditPolicies } = await import("../src/lib/scheduler.ts");
  const result = simulateAuditPolicies(25, 200, 5);
  assert.equal(result.slots, 125);
  assert.deepEqual(result, simulateAuditPolicies(25, 200, 5));
});

test("metrics exclude provisional contaminants, unknown timings and duplicate random audit slots", () => {
  const r = { ...record("A", "2026-12-10", true), auditKind: "random" as const, interactionMs: 0 };
  const provisional = { ...r, id: "review", flat: "B", status: "review" as const };
  const metrics = impactMetrics([r, { ...r, id: "retake" }, provisional]);
  assert.equal(metrics.contaminants, 2);
  assert.equal(metrics.sampleSize, 1);
  assert.equal(metrics.reviewRequired, 1);
  assert.equal(metrics.interactionCount, 0);
});

test("Helium standard-list pricing is estimated without assuming actual billed cost", async () => {
  const { estimateVisionCost } = await import("../src/lib/pricing.ts");
  assert.equal(estimateVisionCost("gemini-helium", 1000, 1000, "completed"), 0.009);
  assert.equal(estimateVisionCost("unknown", 1000, 1000, "completed"), null);
  assert.equal(estimateVisionCost("gemini-helium", 1000, 1000, "failed"), null);
  assert.equal(estimateVisionCost("gemini-helium", 1000, 1000, "completed", "0", "0"), 0);
});
