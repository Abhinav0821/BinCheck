// Runs household photos through the same path as a live upload:
// phone resize -> analyzeBin (enhanced, with verification) -> scoreItems.
// Photos stay outside the repo; pass the folder as the first argument.
import fs from "node:fs";
import path from "node:path";
import sharp from "sharp";
import { analyzeBin } from "../../src/lib/analyze.ts";
import { scoreItems, type Stream } from "../../src/lib/rules.ts";
import { claudeSize } from "../../src/lib/image.ts";

const dir = process.argv[2];
const PHOTOS: [string, Stream][] = [
  ["IMG_1752.jpg", "wet"],
  ["IMG_1753.jpg", "wet"],
  ["trash1.png", "dry"],
  ["trash2.png", "wet"],
  ["trash_with_Diaper.png", "wet"],
  ["Screenshot 2026-12-19 at 1,42,21 PM-Picsart-AiImageEnhancer.png", "dry"],
  ["Screenshot 2026-12-19 at 1,45,18 PM-Picsart-AiImageEnhancer.png", "dry"],
  ["Screenshot 2026-12-19 at 1.43.31 PM.png", "wet"],
  ["Screenshot 2026-12-19 at 1.48.42 PM.png", "dry"],
  ["images (1).jpeg", "wet"],
  ["images.jpeg", "wet"],
];
const norm = (f: string) => f.normalize("NFKC").replace(/\s+/g, " ");
const present = fs.readdirSync(dir);
const out = [];
for (const [wanted, declared] of PHOTOS) {
  // macOS screenshot names contain a narrow no-break space before "PM".
  const file = present.find((f) => norm(f) === norm(wanted));
  if (!file) { console.log(`\n(skipped, not found: ${wanted})`); continue; }
  const src = sharp(path.join(dir, file)).rotate();
  const meta = await src.metadata();
  const [w, h] = claudeSize(meta.autoOrient?.width ?? meta.width!, meta.autoOrient?.height ?? meta.height!);
  const bytes = await src.resize(w, h, { fit: "fill" }).jpeg({ quality: 86 }).toBuffer();
  const t = Date.now();
  const a = await analyzeBin({ imageBase64: bytes.toString("base64"), mediaType: "image/jpeg", width: w, height: h, declared });
  const s = scoreItems(a.items, declared, a.image_usable);
  const ms = Date.now() - t;
  console.log(`\n=== ${file.slice(0, 40)}  declared=${declared}  status=${s.status}  ${ms}ms`);
  for (const i of s.items) console.log(`  ${i.wrong ? "WRONG" : "  ok "} ${i.label} -> ${i.belongs_to}${i.attributes?.condition && i.attributes.condition !== "unknown" ? ` (${i.attributes.condition})` : ""}${i.needsReview ? " [review]" : ""}`);
  console.log("  summary:", a.summary_en);
  out.push({ file, declared, status: s.status, score: s.score, ms, items: s.items.map((i) => ({ label: i.label, belongs_to: i.belongs_to, wrong: i.wrong, condition: i.attributes?.condition, needsReview: i.needsReview })), summary: a.summary_en, telemetry: a.telemetry });
}
fs.writeFileSync(new URL("./results.json", import.meta.url), JSON.stringify(out, null, 2));
