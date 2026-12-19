/* eslint-disable @typescript-eslint/no-explicit-any -- parses loosely typed JSON result files */
// Score saved predictions for each model and for ensembles of them.
// Decision rule (fixed before results were seen) is in README.md.
//   node --experimental-strip-types benchmark/models/evaluate.mts
import fs from "node:fs";
import { scoreItems, type Stream } from "../../src/lib/rules.ts";
import { overlap } from "../../src/lib/vision.ts";
import { loadSets, type Case } from "./datasets.mts";

const SAFETY: Stream[] = ["hazardous", "sanitary", "ewaste"];
const BASELINE = "gemini-helium";

// ── Per-photo outcome for one model ─────────────────────────────────────────
interface Outcome {
  flagged: boolean; // resident is told to correct something
  review: boolean; // sent to a human instead
  safety: boolean; // a safety item was flagged
  wrongBoxes: { box: [number, number, number, number]; stream: Stream }[];
  latencyMs: number;
  calls: number;
  tokens: number;
}
function outcome(pred: any, c: Case): Outcome {
  const r = pred.result;
  const s = scoreItems(r.items, c.declared, r.image_usable);
  const wrong = s.items.filter((i) => i.counted && i.wrong);
  return {
    flagged: wrong.length > 0,
    review: s.status === "review",
    safety: wrong.some((i) => SAFETY.includes(i.belongs_to)),
    wrongBoxes: wrong.map((i) => ({ box: i.box, stream: i.belongs_to })),
    latencyMs: r.telemetry?.latencyMs ?? 0,
    calls: r.telemetry?.calls ?? 1,
    tokens: (r.telemetry?.inputTokens ?? 0) + (r.telemetry?.outputTokens ?? 0),
  };
}

// ── Ensemble rules ──────────────────────────────────────────────────────────
// Members run in parallel: latency is the slowest member, cost is the sum.
// Safety is always a union: one model seeing a battery or diaper is enough.
type Rule = "and" | "or" | "vote";
function combine(parts: Outcome[], rule: Rule): Outcome {
  const flags = parts.filter((p) => p.flagged).length;
  const safety = parts.some((p) => p.safety);
  let flagged: boolean, review: boolean;
  if (rule === "or") {
    flagged = flags > 0;
    review = !flagged && parts.some((p) => p.review);
  } else if (rule === "and") {
    // Agreement accuses; disagreement goes to a human.
    flagged = flags === parts.length;
    review = !flagged && (flags > 0 || parts.some((p) => p.review));
  } else {
    flagged = flags * 2 > parts.length;
    review = !flagged && (flags > 0 || parts.filter((p) => p.review).length * 2 > parts.length);
  }
  if (safety) { flagged = true; review = false; }
  return {
    flagged, review, safety,
    wrongBoxes: parts.flatMap((p) => p.wrongBoxes),
    latencyMs: Math.max(...parts.map((p) => p.latencyMs)),
    calls: parts.reduce((a, p) => a + p.calls, 0),
    tokens: parts.reduce((a, p) => a + p.tokens, 0),
  };
}

// ── Metrics ─────────────────────────────────────────────────────────────────
interface Metrics {
  n: number; tp: number; fp: number; fn: number; tn: number;
  precision: number | null; recall: number | null; f1: number | null;
  falseClear: number; falseAccusation: number; review: number; reviewRate: number;
  safetyN: number; safetyCaught: number; falseSafety: number; nonSafetyN: number;
  medianMs: number; p95Ms: number; meanCalls: number; meanTokens: number;
}
const pct = (xs: number[], q: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : 0; };
function metrics(rows: { c: Case; o: Outcome }[]): Metrics {
  let tp = 0, fp = 0, fn = 0, tn = 0, falseClear = 0, review = 0, safetyN = 0, safetyCaught = 0, falseSafety = 0, nonSafetyN = 0;
  for (const { c, o } of rows) {
    const bad = c.contaminated || !c.usable;
    if (o.review) review++;
    if (c.contaminated && o.flagged) tp++;
    else if (c.contaminated) fn++;
    else if (o.flagged) fp++;
    else tn++;
    if (bad && !o.flagged && !o.review) falseClear++;
    if (c.safety) { safetyN++; if (o.safety) safetyCaught++; }
    else { nonSafetyN++; if (o.safety) falseSafety++; }
  }
  const precision = tp + fp ? tp / (tp + fp) : null;
  const recall = tp + fn ? tp / (tp + fn) : null;
  const f1 = precision !== null && recall !== null && precision + recall ? (2 * precision * recall) / (precision + recall) : null;
  const ms = rows.map((r) => r.o.latencyMs);
  return {
    n: rows.length, tp, fp, fn, tn, precision, recall, f1, falseClear, falseAccusation: fp, review,
    reviewRate: review / rows.length, safetyN, safetyCaught, falseSafety, nonSafetyN,
    medianMs: pct(ms, 0.5), p95Ms: pct(ms, 0.95),
    meanCalls: rows.reduce((a, r) => a + r.o.calls, 0) / rows.length,
    meanTokens: rows.reduce((a, r) => a + r.o.tokens, 0) / rows.length,
  };
}
// Region recall on benchmark photos with annotated contaminant boxes (IoU >= 0.3).
function regionRecall(rows: { c: Case; o: Outcome }[]) {
  let hit = 0, total = 0;
  for (const { c, o } of rows) for (const r of c.regions ?? []) {
    total++;
    if (o.wrongBoxes.some((w) => overlap(r.box, w.box) >= 0.3)) hit++;
  }
  return total ? hit / total : null;
}
// Paired bootstrap of an F1 difference (candidate minus baseline) on the same photos.
function bootstrapF1(a: { c: Case; o: Outcome }[], b: { c: Case; o: Outcome }[], iters = 4000) {
  const n = a.length, diffs: number[] = [];
  let seed = 12345;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (let k = 0; k < iters; k++) {
    const ia: typeof a = [], ib: typeof b = [];
    for (let i = 0; i < n; i++) { const j = Math.floor(rand() * n); ia.push(a[j]); ib.push(b[j]); }
    const fa = metrics(ia).f1, fb = metrics(ib).f1;
    if (fa !== null && fb !== null) diffs.push(fa - fb);
  }
  diffs.sort((x, y) => x - y);
  return { lo: diffs[Math.floor(0.025 * diffs.length)], hi: diffs[Math.floor(0.975 * diffs.length)] };
}

// ── Load ────────────────────────────────────────────────────────────────────
const cases = loadSets();
const only = process.argv.indexOf("--models");
const models = (only >= 0 ? process.argv[only + 1].split(",") : fs.readdirSync("data/models")).filter((m) => fs.existsSync(`data/models/${m}/predictions.json`));
const preds: Record<string, Record<string, any>> = {};
for (const m of models) preds[m] = JSON.parse(fs.readFileSync(`data/models/${m}/predictions.json`, "utf8"));
// Only photos every model has answered, so all systems are compared on the same set.
const common = cases.filter((c) => models.every((m) => preds[m][c.id]));
// Held-out split by collection day (stable hash): selection vs confirmation.
const dayOf = (c: Case) => {
  if (c.id.startsWith("heldout-")) return JSON.parse(fs.readFileSync("data/heldout/manifest.json", "utf8")).find((r: any) => r.id === c.id)?.date ?? c.id;
  const ft = JSON.parse(fs.readFileSync("benchmark/finetune/split-manifest.json", "utf8")).find((r: any) => `ft-${r.id}` === c.id);
  return ft?.date ?? c.id;
};
const hash = (s: string) => [...s].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7);
const half = (c: Case) => (hash(dayOf(c)) % 2 === 0 ? "selection" : "confirmation");

const cohorts: Record<string, Case[]> = {
  "heldout-selection": common.filter((c) => c.set === "heldout" && half(c) === "selection"),
  "heldout-confirmation": common.filter((c) => c.set === "heldout" && half(c) === "confirmation"),
  heldout: common.filter((c) => c.set === "heldout"),
  bench: common.filter((c) => c.set === "bench"),
  household: common.filter((c) => c.set === "household"),
  safety: common.filter((c) => c.safety),
};

function system(name: string, members: string[], rule?: Rule) {
  const rows = (cs: Case[]) => cs.map((c) => {
    const parts = members.map((m) => outcome(preds[m][c.id], c));
    return { c, o: rule ? combine(parts, rule) : parts[0] };
  });
  return { name, members, rule, rows };
}
const systems = models.map((m) => system(m, [m]));
for (let i = 0; i < models.length; i++) for (let j = i + 1; j < models.length; j++)
  for (const rule of ["and", "or"] as Rule[]) systems.push(system(`${models[i]} ${rule.toUpperCase()} ${models[j]}`, [models[i], models[j]], rule));
for (let i = 0; i < models.length; i++) for (let j = i + 1; j < models.length; j++) for (let k = j + 1; k < models.length; k++)
  systems.push(system(`vote(${models[i]}, ${models[j]}, ${models[k]})`, [models[i], models[j], models[k]], "vote"));

const report: any = { evaluatedAt: new Date().toISOString(), models, photos: Object.fromEntries(Object.entries(cohorts).map(([k, v]) => [k, v.length])), systems: [] };
const base = systems.find((s) => s.name === BASELINE);
for (const s of systems) {
  const entry: any = { name: s.name, members: s.members, rule: s.rule ?? null };
  for (const [k, cs] of Object.entries(cohorts)) entry[k] = metrics(s.rows(cs));
  entry.benchRegionRecall = regionRecall(s.rows(cohorts.bench));
  if (base && s !== base) {
    entry.f1DiffSelection = bootstrapF1(s.rows(cohorts["heldout-selection"]), base.rows(cohorts["heldout-selection"]));
  }
  report.systems.push(entry);
}
// Error overlap between single models on held-out: do they fail on the same photos?
const wrongSet = (m: string) => new Set(cohorts.heldout.filter((c) => outcome(preds[m][c.id], c).flagged !== c.contaminated).map((c) => c.id));
report.errorOverlap = Object.fromEntries(models.map((a) => [a, Object.fromEntries(models.map((b) => {
  const A = wrongSet(a), B = wrongSet(b);
  const inter = [...A].filter((x) => B.has(x)).length;
  return [b, A.size + B.size - inter ? +(inter / (A.size + B.size - inter)).toFixed(2) : null];
}))]));
report.perPhoto = Object.fromEntries(common.map((c) => [c.id, {
  set: c.set, contaminated: c.contaminated, safety: c.safety,
  ...Object.fromEntries(models.map((m) => { const o = outcome(preds[m][c.id], c); return [m, o.safety ? "SAFETY" : o.flagged ? "flag" : o.review ? "review" : "clear"]; })),
}]));
fs.writeFileSync(process.argv.includes("--out") ? process.argv[process.argv.indexOf("--out") + 1] : "benchmark/models/results.json", JSON.stringify(report, null, 1));

// ── Console summary ─────────────────────────────────────────────────────────
const f = (x: number | null) => (x === null ? "  -  " : x.toFixed(2));
console.log("photos:", report.photos, "models:", models.join(", "));
const show = process.argv.includes("--all") ? report.systems : report.systems.filter((s: any) => !s.rule);
for (const cohort of ["heldout", "heldout-selection", "bench", "household"]) {
  console.log(`\n== ${cohort}`);
  console.log("system".padEnd(62), "F1   P    R    FA FC rev  safe   falseSafe  medS  calls");
  for (const s of [...show].sort((a: any, b: any) => (b[cohort].f1 ?? 0) - (a[cohort].f1 ?? 0))) {
    const m: Metrics = s[cohort];
    console.log(s.name.slice(0, 61).padEnd(62), f(m.f1), f(m.precision), f(m.recall), String(m.falseAccusation).padStart(2), String(m.falseClear).padStart(2), String(m.review).padStart(3), ` ${m.safetyCaught}/${m.safetyN}`.padEnd(7), `${m.falseSafety}/${m.nonSafetyN}`.padEnd(10), (m.medianMs / 1000).toFixed(1).padStart(5), m.meanCalls.toFixed(1).padStart(5));
  }
}
console.log("\nheld-out error overlap (Jaccard of wrong photos):", JSON.stringify(report.errorOverlap, null, 0));
