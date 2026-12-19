import { promises as fs } from "node:fs";
import path from "node:path";
import {
  analyzeBin,
  modelName,
  provider,
  type Analysis,
} from "../src/lib/analyze.ts";
import { scoreItems, type Box, type Stream } from "../src/lib/rules.ts";
import { overlap } from "../src/lib/vision.ts";
import { percentile } from "../src/lib/metrics.ts";

interface TruthRegion {
  box: Box;
  safety?: boolean;
  label?: string;
}
interface Example {
  id: string;
  file: string;
  width: number;
  height: number;
  declared: Stream;
  source: string;
  expectedContaminated: boolean;
  imageUsable: boolean;
  regions?: TruthRegion[];
  safetyExpected?: boolean;
  counterfactual?: boolean;
}
interface Prediction {
  id: string;
  mode: "baseline" | "enhanced";
  result: Analysis;
  model: string;
  at: string;
}
const root = path.resolve(
  process.env.BINCHECK_BENCHMARK_DIR ?? "data/benchmark",
);
const manifestFile =
  process.env.BINCHECK_BENCHMARK_MANIFEST ?? path.join(root, "manifest.json");
const output = path.join(root, `predictions-${modelName()}-v2.json`);
const examples = JSON.parse(
  await fs.readFile(manifestFile, "utf8"),
) as Example[];
const flag = process.argv.indexOf("--limit");
const count =
  flag >= 0 ? Math.max(1, Number(process.argv[flag + 1])) : examples.length;
const only = process.argv.indexOf("--id");
const selected =
  only >= 0
    ? examples.filter((e) => e.id === process.argv[only + 1])
    : examples.slice(0, count);
let predictions: Prediction[] = [];
try {
  predictions = JSON.parse(await fs.readFile(output, "utf8"));
} catch {
  // Reuse the identical baseline from the first development run to avoid
  // additional paid calls. The enhanced v2 predictions are always fresh.
  try {
    predictions = (
      JSON.parse(
        await fs.readFile(
          path.join(root, `predictions-${modelName()}.json`),
          "utf8",
        ),
      ) as Prediction[]
    ).filter((p) => p.mode === "baseline");
  } catch {}
}
if (!provider()) throw new Error("Configure a vision provider first.");
const concurrentFlag = process.argv.indexOf("--concurrency");
const concurrency =
  concurrentFlag >= 0
    ? Math.min(4, Math.max(1, Number(process.argv[concurrentFlag + 1]) || 1))
    : 1;
let position = 0;
let stopped = false;
let pendingWrite = Promise.resolve();
async function worker() {
  while (!stopped && position < selected.length) {
    const example = selected[position++];
    for (const mode of ["baseline", "enhanced"] as const) {
      if (predictions.some((p) => p.id === example.id && p.mode === mode))
        continue;
      try {
        const imageBase64 = (
          await fs.readFile(path.join(root, example.file))
        ).toString("base64");
        const result = await analyzeBin(
          {
            imageBase64,
            mediaType: "image/jpeg",
            width: example.width,
            height: example.height,
            declared: example.declared,
          },
          mode,
        );
        predictions.push({
          id: example.id,
          mode,
          result,
          model: modelName(),
          at: new Date().toISOString(),
        });
        pendingWrite = pendingWrite.then(() =>
          fs.writeFile(output, JSON.stringify(predictions, null, 2)),
        );
        await pendingWrite;
        console.log(
          example.id,
          mode,
          result.items.length,
          "items",
          result.telemetry?.latencyMs,
          "ms",
        );
      } catch (error) {
        console.error(example.id, mode, (error as Error).message);
        process.exitCode = 1;
        stopped = true;
        break;
      }
    }
  }
}
await Promise.all(Array.from({ length: concurrency }, () => worker()));

// Matched examples only: never award a system credit for missing API responses.
const paired = examples.filter(
  (e) =>
    predictions.some((p) => p.id === e.id && p.mode === "baseline") &&
    predictions.some((p) => p.id === e.id && p.mode === "enhanced"),
);
const ratio = (n: number, d: number) => (d ? n / d : null);
function summarize(cohort: Example[]) {
  return (["baseline", "enhanced"] as const).map((mode) => {
    let tp = 0,
      fp = 0,
      fn = 0,
      tn = 0,
      review = 0,
      falseClear = 0,
      regionTP = 0,
      regionFP = 0,
      regionFN = 0,
      safetyTP = 0,
      safetyTotal = 0,
      regionExamples = 0,
      safetyPhotos = 0,
      safetyPhotoTP = 0,
      safetyPhotoEscalated = 0,
      inputTokens = 0,
      outputTokens = 0,
      actionTP = 0;
    const times: number[] = [],
      costs: number[] = [],
      calls: number[] = [];
    for (const e of cohort) {
      const p = predictions.find((p) => p.id === e.id && p.mode === mode)!;
      const result = p.result;
      const scored = scoreItems(result.items, e.declared, result.image_usable);
      const detections =
        mode === "baseline"
          ? result.items.filter(
              (i) =>
                i.confidence >= 0.5 &&
                i.belongs_to !== e.declared &&
                result.image_usable,
            )
          : scored.items.filter((i) => i.counted && i.wrong);
      const flagged = detections.length > 0;
      const needsReview =
        mode === "baseline" ? !result.image_usable : scored.status === "review";
      if (needsReview) review++;
      if (e.expectedContaminated && (flagged || needsReview)) actionTP++;
      const isSafety = (stream: Stream) =>
        ["hazardous", "sanitary", "ewaste"].includes(stream);
      if (e.safetyExpected || e.regions?.some((r) => r.safety)) {
        safetyPhotos++;
        if (detections.some((d) => isSafety(d.belongs_to))) safetyPhotoTP++;
        if (result.items.some((d) => isSafety(d.belongs_to)))
          safetyPhotoEscalated++;
      }
      if (
        (!e.imageUsable || e.expectedContaminated) &&
        !flagged &&
        !needsReview
      )
        falseClear++;
      if (e.expectedContaminated && flagged) tp++;
      else if (e.expectedContaminated) fn++;
      else if (flagged) fp++;
      else tn++;
      // Region annotations are manually reviewed connected components of the
      // original semantic masks. They are not claimed as instance segmentation.
      if (e.regions) {
        regionExamples++;
        const used = new Set<number>();
        for (const d of detections) {
          const best = e.regions
            .map((r, i) => ({ i, iou: overlap(r.box, d.box) }))
            .filter((x) => !used.has(x.i) && x.iou >= 0.3)
            .sort((a, b) => b.iou - a.iou)[0];
          if (best) {
            used.add(best.i);
            regionTP++;
          } else regionFP++;
        }
        regionFN += e.regions.length - used.size;
        for (const r of e.regions)
          if (r.safety) {
            safetyTotal++;
            if (
              detections.some(
                (d) => isSafety(d.belongs_to) && overlap(r.box, d.box) >= 0.3,
              )
            )
              safetyTP++;
          }
      }
      if (result.telemetry) {
        times.push(result.telemetry.latencyMs);
        inputTokens += result.telemetry.inputTokens;
        outputTokens += result.telemetry.outputTokens;
        calls.push(result.telemetry.calls);
        if (result.telemetry.estimatedCostUsd !== null)
          costs.push(result.telemetry.estimatedCostUsd);
      }
    }
    return {
      mode,
      n: cohort.length,
      tp,
      fp,
      fn,
      tn,
      contaminantPhotoPrecision: ratio(tp, tp + fp),
      contaminantPhotoRecall: ratio(tp, tp + fn),
      review,
      falseClear,
      actionRecall: ratio(actionTP, tp + fn),
      regionExamples,
      regionPrecision: ratio(regionTP, regionTP + regionFP),
      regionRecall: ratio(regionTP, regionTP + regionFN),
      regionTP,
      regionFP,
      regionFN,
      safetyRecall: ratio(safetyTP, safetyTotal),
      safetyTotal,
      safetyPhotos,
      safetyPhotoRecall: ratio(safetyPhotoTP, safetyPhotos),
      safetyPhotoEscalationRecall: ratio(safetyPhotoEscalated, safetyPhotos),
      meanInputTokens: ratio(inputTokens, times.length),
      meanOutputTokens: ratio(outputTokens, times.length),
      medianLatencyMs: percentile(times, 0.5),
      p95LatencyMs: percentile(times, 0.95),
      meanCalls: ratio(
        calls.reduce((a, b) => a + b, 0),
        calls.length,
      ),
      estimatedCostPerAuditUsd: ratio(
        costs.reduce((a, b) => a + b, 0),
        costs.length,
      ),
      pricedExamples: costs.length,
    };
  });
}
const results = summarize(paired);
const report = {
  pipelineVersion: "v2 decision-aware and targeted crop",
  model: modelName(),
  provider: provider(),
  benchmarkImages: examples.length,
  matched: paired.length,
  evaluatedAt: new Date().toISOString(),
  note: "Photo-level contamination uses published human labels reviewed against the 2026 rules. The 30 TU Wien images were used for development and are a repeat evaluation after tuning; supplemental challenge photos are identified separately. Region metrics use manual-reviewed contaminant annotations with IoU >= 0.3. Review is a conservative non-alert for precision/recall, tracked separately. No causal prevention claim. Baseline uses the original single-pass model-classification logic with updated stream names.",
  results,
  cohorts: {
    development: summarize(paired.filter((e) => !e.counterfactual)),
    safetyChallenge: summarize(paired.filter((e) => e.counterfactual)),
  },
};
await fs.writeFile(
  path.join(root, "report.json"),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify(report, null, 2));
