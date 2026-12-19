import assert from "node:assert/strict";
import { test } from "node:test";
import { buildReport, reportCsv, outcomeOf } from "../src/lib/report.ts";
import { scoreItems, type DetectedItem, type Stream } from "../src/lib/rules.ts";
import type { ScanRecord } from "../src/lib/store.ts";

const item = (label: string, belongs: Stream): DetectedItem => ({
  label, material: "test", belongs_to: belongs, confidence: 0.95, box: [0, 0, 10, 10], fix_en: "", fix_hi: "",
  attributes: {
    materialType: belongs === "wet" ? "organic" : belongs === "hazardous" ? "metal" : "plastic",
    handling: belongs === "hazardous" ? "special_care" : "ordinary",
    condition: "clean",
  },
});
const rec = (flat: string, day: string, items: DetectedItem[], society = "S"): ScanRecord => ({
  id: `${flat}-${day}-${items.length}`, society, flat, createdAt: `${day}T07:00:00+05:30`, declared: "wet",
  image: null, summary_en: "", summary_hi: "", ...scoreItems(items, "wet"),
});
const now = new Date("2026-12-19T12:00:00+05:30");
const data = [
  rec("A-101", "2026-12-19", [item("banana peel", "wet")]),
  rec("A-102", "2026-12-18", [item("chips packet", "dry"), item("peel", "wet")]),
  rec("A-102", "2026-11-01", [item("chips packet", "dry")]),
  rec("B-201", "2026-12-17", [item("AA battery", "hazardous")]),
  rec("B-201", "2026-12-17", [item("peel", "wet")], "Other society"),
];

test("society report groups by tower and respects the date window", () => {
  const r = buildReport(data, { society: "S", days: 30, now });
  assert.equal(r.level, "society");
  assert.equal(r.summary.inspections, 3); // November record and other society excluded
  assert.deepEqual(r.groups.map((g) => g.key), ["A", "B"]);
  assert.equal(r.summary.safety, 1);
  assert.equal(r.summary.clear, 1);
  assert.equal(r.summary.correction, 1);
  assert.equal(r.topItems[0].label, "chips packet");
  assert.equal(buildReport(data, { society: "S", days: null, now }).summary.inspections, 4);
});

test("tower report groups by flat; flat report has history only", () => {
  const tower = buildReport(data, { society: "S", tower: "A", days: null, now });
  assert.equal(tower.level, "tower");
  assert.deepEqual(tower.groups.map((g) => [g.key, g.inspections]), [["A-101", 1], ["A-102", 2]]);
  const flat = buildReport(data, { society: "S", flat: "A-102", days: null, now });
  assert.equal(flat.level, "flat");
  assert.equal(flat.groups.length, 0);
  assert.equal(flat.rows.length, 2);
  assert.equal(flat.summary.cleanRate, 0);
});

test("CSV has one line per inspection and escapes commas", () => {
  const r = buildReport([rec("A-101", "2026-12-19", [item("bag, plastic", "dry")])], { society: "S", days: 7, now });
  const lines = reportCsv(r).trim().split("\n");
  assert.equal(lines.length, 2);
  assert.match(lines[1], /"bag, plastic → Dry waste"/);
  assert.equal(outcomeOf(r.rows[0]), "correction");
});

test("provisional safety evidence is separate from the finalized report statistics", () => {
  const r = rec("A-101", "2026-12-19", [{ ...item("AA battery", "hazardous"), confidence: 0.4 }]);
  const report = buildReport([r], { society: "S", days: 30, now });
  assert.equal(outcomeOf(r), "review");
  assert.equal(report.summary.review, 1);
  assert.equal(report.summary.safety, 0);
  assert.equal(report.summary.safetyAlerts, 1);
  assert.equal(report.summary.cleanRate, null);
  assert.equal(report.summary.itemsWrong, 0);
  assert.match(reportCsv(report), /review,true,,,,/);
});

test("CSV escapes formula-like input and report range rejects invalid dates", () => {
  const r = rec("=1+1", "2026-12-19", [item("peel", "wet")], "@test");
  const report = buildReport([r], { society: "@test", days: Infinity, now });
  assert.equal(report.summary.inspections, 1);
  assert.match(reportCsv(report), /'@test/);
  assert.match(reportCsv(report), /'=1\+1/);
});
