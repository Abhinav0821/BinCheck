/**
 * Live check of the resident coach on recorded demo inspections.
 *   node --env-file=.env.local --experimental-strip-types benchmark/coach/eval.mts
 */
import fs from "node:fs";
import { coachItems, writeCoachNoteDetailed } from "../../src/lib/coach.ts";
import type { ScanRecord } from "../../src/lib/store.ts";
import type { Lang } from "../../src/lib/i18n.ts";

const records = JSON.parse(fs.readFileSync("data/scans.json", "utf8")) as ScanRecord[];
const withItems = records.filter((s) => coachItems(s).length > 0 && s.status !== "review");
// Deterministic, varied sample: 4 with a safety item, 8 others, spread over the list.
const safety = withItems.filter((s) => coachItems(s).some((i) => i.safety));
const other = withItems.filter((s) => !coachItems(s).some((i) => i.safety));
const spread = (xs: ScanRecord[], k: number) => Array.from({ length: k }, (_, i) => xs[Math.floor((i * xs.length) / k)]);
const sample = [...spread(safety, 4), ...spread(other, 8)];
const langs: Lang[] = ["en", "hi", "ta"];
const rows: unknown[] = [];
let ai = 0, total = 0, tin = 0, tout = 0;
const ms: number[] = [];
for (const scan of sample)
  for (const lang of langs) {
    const r = await writeCoachNoteDetailed(scan, lang);
    total++;
    if (r.note.source === "ai") {
      ai++;
      tin += r.note.usage?.input ?? 0;
      tout += r.note.usage?.output ?? 0;
      ms.push(r.ms);
    }
    rows.push({ id: scan.id, declared: scan.declared, items: coachItems(scan).map((i) => `${i.label} → ${i.goesTo}${i.safety ? " (safety)" : ""}`), lang, source: r.note.source, failure: r.failure, ms: r.ms, text: r.note.text });
    console.log(`${lang} ${r.note.source.padEnd(8)} ${String(r.ms).padStart(5)}ms ${r.failure ? "FALLBACK " + r.failure : r.note.text.slice(0, 110)}`);
  }
ms.sort((a, b) => a - b);
const summary = { notes: total, aiPassed: ai, fallback: total - ai, medianMs: ms[Math.floor(ms.length / 2)], p95Ms: ms[Math.floor(ms.length * 0.95)], avgInputTokens: Math.round(tin / Math.max(1, ai)), avgOutputTokens: Math.round(tout / Math.max(1, ai)) };
console.log(summary);
fs.writeFileSync("benchmark/coach/results.json", JSON.stringify({ summary, rows }, null, 2));
