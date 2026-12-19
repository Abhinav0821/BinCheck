/**
 * Calibrates photo-quality thresholds and the reuse (near-duplicate) distance.
 *   node --experimental-strip-types benchmark/quality/calibrate.mts
 */
import fs from "node:fs";
import path from "node:path";
import sharp, { type Sharp } from "sharp";
import { ANALYSIS_EDGE, assess, measure, QUALITY_THRESHOLDS, REUSE_SIMILARITY, signature, similarity } from "../../src/lib/quality.ts";

const dirs = ["data/benchmark", "data/finetune/train", "data/finetune/validation", "data/finetune/test"];
import crypto from "node:crypto";
// Photos only: skip annotation masks, and keep one copy of byte-identical files.
const seen = new Set<string>();
const files = dirs
  .flatMap((d) =>
    fs.existsSync(d) ? fs.readdirSync(d).filter((f) => /\.(jpe?g|png|webp)$/i.test(f) && !/-mask\./i.test(f)).map((f) => path.join(d, f)) : [],
  )
  .filter((f) => {
    const h = crypto.createHash("sha1").update(fs.readFileSync(f)).digest("hex");
    if (seen.has(h)) return false;
    seen.add(h);
    return true;
  });

async function analysisPixels(img: Sharp) {
  const { data, info } = await img
    .resize(ANALYSIS_EDGE, ANALYSIS_EDGE, { fit: "inside" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
}
const phone = (f: string) => sharp(f).rotate().resize(1600, 1600, { fit: "inside" });

// Variants. "mild" ones are acceptable photos and must NOT be flagged.
const VARIANTS: Record<string, { kind: "original" | "mild" | "severe"; problem?: string; make: (f: string) => Promise<Sharp> }> = {
  original: { kind: "original", make: async (f) => phone(f) },
  mild_blur: { kind: "mild", make: async (f) => sharp(await phone(f).blur(1).toBuffer()) },
  mild_dim: { kind: "mild", make: async (f) => sharp(await phone(f).linear(0.7, 0).toBuffer()) },
  mild_jpeg: { kind: "mild", make: async (f) => sharp(await phone(f).jpeg({ quality: 35 }).toBuffer()) },
  blur_4: { kind: "severe", problem: "blurry", make: async (f) => sharp(await phone(f).blur(4).toBuffer()) },
  blur_8: { kind: "severe", problem: "blurry", make: async (f) => sharp(await phone(f).blur(8).toBuffer()) },
  dark: { kind: "severe", problem: "dark", make: async (f) => sharp(await phone(f).linear(0.18, 0).toBuffer()) },
  overexposed: { kind: "severe", problem: "bright", make: async (f) => sharp(await phone(f).linear(2.2, 90).toBuffer()) },
  fog: { kind: "severe", problem: "flat", make: async (f) => sharp(await phone(f).linear(0.15, 170).toBuffer()) },
};

type Row = { file: string; variant: string; kind: string; problem?: string; m: ReturnType<typeof measure> };
const rows: Row[] = [];
const hashes = new Map<string, string>();
const reuseDist: number[] = [];
for (const f of files) {
  for (const [name, v] of Object.entries(VARIANTS)) {
    const { data, w, h } = await analysisPixels(await v.make(f));
    rows.push({ file: f, variant: name, kind: v.kind, problem: v.problem, m: measure(data, w, h) });
    if (name === "original") hashes.set(f, signature(data, w, h));
  }
  // Reuse attempts: same photo re-saved, resized, cropped, brightened.
  const base = hashes.get(f)!;
  const meta = await phone(f).toBuffer({ resolveWithObject: true });
  const W = meta.info.width,
    H = meta.info.height;
  const attempts = [
    sharp(await phone(f).jpeg({ quality: 60 }).toBuffer()),
    sharp(await phone(f).resize(Math.round(W / 2.5)).toBuffer()),
    sharp(meta.data).extract({ left: Math.round(W * 0.04), top: Math.round(H * 0.04), width: Math.round(W * 0.92), height: Math.round(H * 0.92) }),
    sharp(await phone(f).linear(1.15, 10).toBuffer()),
  ];
  for (const a of attempts) {
    const { data, w, h } = await analysisPixels(a);
    reuseDist.push(similarity(base, signature(data, w, h)));
  }
}

const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(p * xs.length))];
const stats = (xs: number[]) => `min ${pct(xs, 0).toFixed(1)}  p1 ${pct(xs, 0.01).toFixed(1)}  p50 ${pct(xs, 0.5).toFixed(1)}  max ${pct(xs, 0.9999).toFixed(1)}`;
console.log(`${files.length} photos × ${Object.keys(VARIANTS).length} variants`);
for (const name of Object.keys(VARIANTS)) {
  const r = rows.filter((x) => x.variant === name);
  console.log(`\n${name}`);
  console.log(`  brightness ${stats(r.map((x) => x.m.brightness))}`);
  console.log(`  contrast   ${stats(r.map((x) => x.m.contrast))}`);
  console.log(`  sharpness  ${stats(r.map((x) => x.m.sharpness))}`);
}

// Pre-stated rule: each threshold sits 10% beyond the worst acceptable photo
// (originals + mild variants).
const ok = rows.filter((x) => x.kind !== "severe").map((x) => x.m);
const derived = {
  dark: Math.min(...ok.map((m) => m.brightness)) * 0.9,
  bright: Math.min(1, Math.max(...ok.map((m) => m.highClip)) * 1.1),
  blurry: Math.min(...ok.map((m) => m.sharpnessNorm)) * 0.9,
  flat: Math.min(...ok.map((m) => m.contrast)) * 0.9,
};
console.log("\nDerived thresholds:", JSON.stringify(derived));
for (const name of ["blur_4", "blur_8"]) console.log(`  ${name} sharpnessNorm ${stats(rows.filter((x) => x.variant === name).map((x) => x.m.sharpnessNorm))}`);
console.log(`  ok sharpnessNorm ${stats(ok.map((m) => m.sharpnessNorm))} | ok highClip ${stats(ok.map((m) => m.highClip))}`);
console.log(`  overexposed highClip ${stats(rows.filter((x) => x.variant === "overexposed").map((x) => x.m.highClip))}`);
// Evaluate current thresholds.
console.log(`\nThresholds ${JSON.stringify(QUALITY_THRESHOLDS)}`);
const summary: Record<string, unknown> = {};
for (const name of Object.keys(VARIANTS)) {
  const r = rows.filter((x) => x.variant === name);
  const flagged = r.filter((x) => assess(x.m).length > 0);
  const right = r.filter((x) => x.problem && assess(x.m).includes(x.problem as never));
  summary[name] = { n: r.length, flagged: flagged.length, correctProblem: right.length };
  console.log(
    `  ${name.padEnd(12)} flagged ${String(flagged.length).padStart(3)}/${r.length}` +
      (VARIANTS[name].problem ? `  (as "${VARIANTS[name].problem}": ${right.length})` : "") +
      (VARIANTS[name].kind !== "severe" && flagged.length ? `  ← ${flagged.map((x) => `${path.basename(x.file)}:${assess(x.m)}`).slice(0, 4).join(", ")}` : ""),
  );
}

// Near-duplicate distances.
const list = [...hashes.entries()];
const distinct: { d: number; a: string; b: string }[] = [];
for (let i = 0; i < list.length; i++)
  for (let j = i + 1; j < list.length; j++) distinct.push({ d: similarity(list[i][1], list[j][1]), a: list[i][0], b: list[j][0] });
distinct.sort((x, y) => y.d - x.d);
console.log(`\nReuse attempts (n=${reuseDist.length}): ${stats(reuseDist)}; ≥${REUSE_SIMILARITY}: ${reuseDist.filter((d) => d >= REUSE_SIMILARITY).length}`);
console.log(`Distinct pairs (n=${distinct.length}): ${stats(distinct.map((x) => x.d))}; ≥${REUSE_SIMILARITY}: ${distinct.filter((x) => x.d >= REUSE_SIMILARITY).length}`);
console.log("Distinct pairs at/above threshold:", distinct.filter((x) => x.d >= REUSE_SIMILARITY).map((x) => `${x.d.toFixed(3)} ${path.basename(x.a)} ~ ${path.basename(x.b)}`).join(" | "));
fs.mkdirSync("benchmark/quality", { recursive: true });
fs.writeFileSync(
  "benchmark/quality/results.json",
  JSON.stringify({ photos: files.length, thresholds: QUALITY_THRESHOLDS, reuseSimilarity: REUSE_SIMILARITY, summary, reuse: reuseDist, closestDistinct: distinct.slice(0, 20) }, null, 2),
);
