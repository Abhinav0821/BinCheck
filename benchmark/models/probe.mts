// Screening run: does each candidate model work with the production pipeline,
// how fast is it, and are its answers sensible? Two benchmark photos each.
import fs from "node:fs";
import { analyzeBin } from "../../src/lib/analyze.ts";
import { scoreItems } from "../../src/lib/rules.ts";
const manifest = JSON.parse(fs.readFileSync("data/benchmark/manifest.json", "utf8"));
const ids = ["tuw-15", "challenge-e-waste-1"];
const models = process.argv.slice(2);
for (const model of models) {
  process.env.BINCHECK_MODEL = model;
  for (const id of ids) {
    const e = manifest.find((x: { id: string }) => x.id === id);
    const t = Date.now();
    try {
      const a = await analyzeBin({ imageBase64: fs.readFileSync(`data/benchmark/${e.file}`).toString("base64"), mediaType: "image/jpeg", width: e.width, height: e.height, declared: e.declared });
      const s = scoreItems(a.items, e.declared, a.image_usable);
      const wrong = s.items.filter((i) => i.counted && i.wrong).map((i) => `${i.label}->${i.belongs_to}`);
      console.log(`${model.padEnd(30)} ${id.padEnd(20)} ${String(Date.now() - t).padStart(6)}ms ${s.status.padEnd(10)} items=${a.items.length} tok=${a.telemetry?.inputTokens}/${a.telemetry?.outputTokens} wrong=[${wrong.join("; ")}]`);
    } catch (err) {
      console.log(`${model.padEnd(30)} ${id.padEnd(20)} FAILED ${(err as Error).message.slice(0, 140)}`);
    }
  }
}
