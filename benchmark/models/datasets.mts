/* eslint-disable @typescript-eslint/no-explicit-any -- parses loosely typed JSON result files */
// The three test sets for the model comparison, in one shape.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { claudeSize } from "../../src/lib/image.ts";
import type { Box, Stream } from "../../src/lib/rules.ts";

export interface Case {
  set: "bench" | "heldout" | "household" | "safety";
  id: string;
  declared: Stream;
  contaminated: boolean;
  usable: boolean;
  safety: boolean;
  regions?: { box: Box; safety?: boolean }[];
  note?: string;
  load: () => Promise<{ base64: string; width: number; height: number }>;
}
const HOUSEHOLD_DIR = process.env.BINCHECK_HOUSEHOLD_DIR ?? path.resolve("..");
const norm = (f: string) => f.normalize("NFKC").replace(/\s+/g, " ");

async function asUpload(file: string) {
  const src = sharp(file).rotate();
  const m = await src.metadata();
  const [w, h] = claudeSize(m.autoOrient?.width ?? m.width!, m.autoOrient?.height ?? m.height!);
  const bytes = await src.resize(w, h, { fit: "fill" }).jpeg({ quality: 86 }).toBuffer();
  return { base64: bytes.toString("base64"), width: w, height: h };
}
async function asIs(file: string) {
  const m = await sharp(file).metadata();
  return { base64: fs.readFileSync(file).toString("base64"), width: m.width!, height: m.height! };
}

export function loadSets(): Case[] {
  const read = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));
  const bench = read("data/benchmark/manifest.json").map((e: any): Case => ({
    set: "bench", id: e.id, declared: e.declared, contaminated: e.expectedContaminated,
    usable: e.imageUsable, safety: !!(e.safetyExpected || e.regions?.some((r: any) => r.safety)), regions: e.regions,
    load: async () => ({ base64: fs.readFileSync(`data/benchmark/${e.file}`).toString("base64"), width: e.width, height: e.height }),
  }));
  // Held out from prompt tuning: fine-tune validation/test + newly fetched TU Wien photos.
  // test-011 is a near-copy of validation-009 and is dropped.
  const ft = read("benchmark/finetune/split-manifest.json")
    .filter((r: any) => (r.split === "validation" || r.split === "test") && r.id !== "test-011")
    .map((r: any): Case => ({
      set: "heldout", id: `ft-${r.id}`, declared: "wet", contaminated: r.label === 1, usable: true, safety: false,
      load: () => asIs(`data/finetune/${r.file}`),
    }));
  const fresh = read("data/heldout/manifest.json").map((r: any): Case => ({
    set: "heldout", id: r.id, declared: "wet", contaminated: r.expectedContaminated, usable: true, safety: false,
    load: () => asIs(`data/heldout/${r.file}`),
  }));
  const present = fs.existsSync(HOUSEHOLD_DIR) ? fs.readdirSync(HOUSEHOLD_DIR) : [];
  const household = read("benchmark/models/household.json").flatMap((h: any): Case[] => {
    const file = present.find((f) => norm(f) === norm(h.file));
    if (!file) return [];
    return [{
      set: "household", id: h.id, declared: h.declared, contaminated: h.expectedContaminated, usable: true,
      safety: h.safetyExpected, note: h.note, load: () => asUpload(path.join(HOUSEHOLD_DIR, file)),
    }];
  });
  // Extra safety cases: disposal-scene photos of batteries, diapers, sanitary
  // items, e-waste and chemicals, assigned a dry-bin scenario (as in the benchmark challenge set).
  const safety = fs.existsSync("benchmark/models/safety-accepted.json")
    ? read("benchmark/models/safety-accepted.json").map((r: any): Case => ({
        set: "safety", id: r.id, declared: "dry", contaminated: true, usable: true, safety: true,
        load: () => asIs(`data/safety/${r.file}`),
      }))
    : [];
  return [...bench, ...ft, ...fresh, ...household, ...safety];
}
