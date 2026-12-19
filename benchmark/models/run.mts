// Run one model over the comparison sets with the production pipeline
// (analyzeBin, enhanced mode). Resumable; raw analyses saved per model.
//   BINCHECK_MODEL=<model> [BINCHECK_GEMINI_ENDPOINT=generate] node ... run.mts [--sets bench,heldout,household] [--concurrency 4]
import fs from "node:fs";
import { analyzeBin, modelName } from "../../src/lib/analyze.ts";
import { loadSets } from "./datasets.mts";

const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const sets = arg("--sets", "bench,heldout,household").split(",");
const concurrency = Number(arg("--concurrency", "4"));
const model = modelName();
const dir = `data/models/${model}`;
fs.mkdirSync(dir, { recursive: true });
const file = `${dir}/predictions.json`;
const done: Record<string, unknown> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
const todo = loadSets().filter((c) => sets.includes(c.set) && !done[c.id]);
console.log(model, "to run:", todo.length, "already:", Object.keys(done).length);
// Hard spend cap for this run, priced deliberately high so the real bill is lower.
const CAP_USD = Number(process.env.BINCHECK_BUDGET_USD ?? "0.5");
const IN_PER_M = 2.5, OUT_PER_M = 15;
let spentUsd = 0;
let next = 0, failures = 0;
async function worker() {
  while (next < todo.length) {
    if (spentUsd >= CAP_USD) { console.log(`budget cap reached: ~$${spentUsd.toFixed(2)} (conservative) of $${CAP_USD}`); return; }
    const c = todo[next++];
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const img = await c.load();
        const result = await analyzeBin({ imageBase64: img.base64, mediaType: "image/jpeg", width: img.width, height: img.height, declared: c.declared });
        spentUsd += ((result.telemetry?.inputTokens ?? 0) * IN_PER_M + (result.telemetry?.outputTokens ?? 0) * OUT_PER_M) / 1e6;
        done[c.id] = { result, width: img.width, height: img.height, at: new Date().toISOString() };
        fs.writeFileSync(file, JSON.stringify(done));
        console.log(c.id, result.items.length, "items", result.telemetry?.latencyMs, "ms");
        break;
      } catch (err) {
        const msg = (err as Error).message;
        if (/402/.test(msg)) { console.error("credits exhausted (402): stopping"); next = todo.length; return; }
        console.error(c.id, `attempt ${attempt}:`, msg.slice(0, 120));
        if (attempt === 3) failures++;
        else await new Promise((r) => setTimeout(r, (/429|limit/i.test(msg) ? 30 : 3) * 1000 * attempt));
      }
    }
  }
}
await Promise.all(Array.from({ length: concurrency }, worker));
console.log(model, "finished. failures:", failures, "total saved:", Object.keys(done).length, `| this run ~$${spentUsd.toFixed(2)} conservative`);
