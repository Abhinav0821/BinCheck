/** Compare the current Gemini/Claude pipeline with a local classifier that can
 * only turn a clear wet-bin decision into human review. No AI alert is erased.
 * Run after train.py. Provider calls resume per held-out sample.
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {
  analyzeBin,
  modelName,
  hasCredentials,
  type Analysis,
} from "../../src/lib/analyze.ts";
import { scoreItems } from "../../src/lib/rules.ts";

const root = path.resolve("data/finetune");
const truth = JSON.parse(
  await fs.readFile("benchmark/finetune/split-manifest.json", "utf8"),
) as { id: string; file: string; split: string; label: number }[];
const test = truth.filter((row) => row.split === "test");
const trainingReport = JSON.parse(
  await fs.readFile(path.join(root, "training-results.json"), "utf8"),
) as {
  selected: string;
  selected_predictions: {
    id: string;
    label: number;
    probability: number;
    flag: boolean;
  }[];
};
const output = path.join(root, `test-predictions-${modelName()}.json`);
let predictions: { id: string; result: Analysis }[] = [];
try {
  predictions = JSON.parse(await fs.readFile(output, "utf8"));
} catch {}
if (!hasCredentials())
  throw new Error("Configure the BinCheck provider first.");
let next = 0;
let failed = false;
let write = Promise.resolve();
async function worker() {
  while (!failed && next < test.length) {
    const row = test[next++];
    if (predictions.some((p) => p.id === row.id)) continue;
    try {
      const photo = await fs.readFile(path.join(root, row.file));
      const { width, height } = await sharp(photo).metadata();
      if (!width || !height) throw new Error("Invalid image dimensions");
      const result = await analyzeBin({
        imageBase64: photo.toString("base64"),
        mediaType: "image/jpeg",
        width,
        height,
        declared: "wet",
      });
      predictions.push({ id: row.id, result });
      write = write.then(() =>
        fs.writeFile(output, JSON.stringify(predictions, null, 2) + "\n"),
      );
      await write;
      console.log(
        row.id,
        scoreItems(result.items, "wet", result.image_usable).status,
        result.telemetry?.latencyMs,
        "ms",
      );
    } catch (error) {
      console.error(row.id, (error as Error).message);
      failed = true;
      process.exitCode = 1;
    }
  }
}
await Promise.all([worker(), worker(), worker()]);
const paired = test.filter(
  (row) =>
    predictions.some((p) => p.id === row.id) &&
    trainingReport.selected_predictions.some((p) => p.id === row.id),
);
const rows = paired.map((row) => {
  const result = predictions.find((p) => p.id === row.id)!.result;
  const classified = trainingReport.selected_predictions.find(
    (p) => p.id === row.id,
  )!;
  const score = scoreItems(result.items, "wet", result.image_usable);
  const currentStatus = score.status;
  const hybridStatus =
    currentStatus === "clear" && classified.flag ? "review" : currentStatus;
  return {
    id: row.id,
    label: row.label,
    currentStatus,
    hybridStatus,
    probability: classified.probability,
    flag: classified.flag,
    confirmedAlert: score.items.some((item) => item.counted && item.wrong),
  };
});
const ratio = (a: number, b: number) => (b ? a / b : null);
const positives = rows.filter((row) => row.label === 1).length;
const negatives = rows.length - positives;
function summary(key: "currentStatus" | "hybridStatus") {
  const falseClear = rows.filter(
    (row) => row.label === 1 && row[key] === "clear",
  ).length;
  const cleanEscalations = rows.filter(
    (row) => row.label === 0 && row[key] !== "clear",
  ).length;
  return {
    falseClear,
    cleanEscalations,
    positiveActionRecall: ratio(positives - falseClear, positives),
    cleanSpecificity: ratio(negatives - cleanEscalations, negatives),
    reviews: rows.filter((row) => row[key] === "review").length,
  };
}
const current = summary("currentStatus"),
  hybrid = summary("hybridStatus");
// An evaluation gate decided in advance: rescue at least one false clear,
// without more than two additional clean-bin escalations on 10 clean examples.
const passed =
  paired.length === test.length &&
  hybrid.falseClear < current.falseClear &&
  hybrid.cleanEscalations - current.cleanEscalations <= 2;
const report = {
  model: modelName(),
  classifier: trainingReport.selected,
  matched: paired.length,
  total: test.length,
  positive: positives,
  negative: negatives,
  current,
  hybrid,
  extraReviews: hybrid.reviews - current.reviews,
  passed,
  gate: "At least one fewer false clear and at most two additional clean-bin escalations on the complete pre-specified holdout.",
  rows,
};
await fs.writeFile(
  path.join(root, "hybrid-results.json"),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify({ ...report, rows: undefined }, null, 2));
