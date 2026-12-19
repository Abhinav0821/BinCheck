// Generates clearly labelled SAMPLE data (demo: true) for the dashboard: one
// housing society, 6 weeks, wet and dry bins checked at the doorstep. It is
// there to show what the trend views look like; every record is marked as
// sample data in the UI. Run: npm run seed   (add --reset to wipe first)
import { promises as fs } from "fs";
import path from "path";
import {
  scoreItems,
  type DetectedItem,
  type Stream,
} from "../src/lib/rules.ts";

const SOCIETY = "Green Park Apartments (sample)";
const WEEKS = 6;
const DATA = path.join(
  process.env.BINCHECK_DATA_DIR ?? path.join(process.cwd(), "data"),
  "scans.json",
);

// Deterministic PRNG so the sample looks the same on every machine.
let seed = 20261218;
const rand = () => (seed = (seed * 1664525 + 1013904223) % 2 ** 32) / 2 ** 32;
const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
// Plastics and food mix-ups are common; hazardous items are rare but serious.
const WEIGHT: Record<string, number> = {
  hazardous: 0.12,
  sanitary: 0.35,
  ewaste: 0.15,
};
function pickWeighted(list: [string, string, Stream, string][]) {
  const w = list.map(([, , s]) => WEIGHT[s] ?? 1);
  let r = rand() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < list.length; i++) if ((r -= w[i]) < 0) return list[i];
  return list[list.length - 1];
}

const OK: Record<"wet" | "dry", [string, string][]> = {
  wet: [
    ["vegetable peels", "organic"],
    ["tea leaves", "organic"],
    ["leftover rice", "organic"],
    ["banana peel", "organic"],
    ["eggshells", "organic"],
    ["onion skins", "organic"],
    ["wilted flowers", "organic"],
    ["fruit seeds", "organic"],
  ],
  dry: [
    ["PET bottle", "PET plastic"],
    ["newspaper", "paper"],
    ["cardboard box", "cardboard"],
    ["rinsed milk pouch", "LDPE plastic"],
    ["glass jar", "glass"],
    ["aluminium can", "metal"],
    ["Tetra Pak carton", "composite"],
    ["biscuit wrapper", "multilayer plastic"],
  ],
};
// [label, material, where it belongs, fix]
const WRONG: Record<"wet" | "dry", [string, string, Stream, string][]> = {
  wet: [
    [
      "plastic carry bag",
      "LDPE plastic",
      "dry",
      "Empty the food out and put the bag in the dry bin.",
    ],
    [
      "chips packet",
      "multilayer plastic",
      "dry",
      "Chips packets go in the dry bin.",
    ],
    [
      "milk pouch",
      "LDPE plastic",
      "dry",
      "Rinse milk pouches and put them in the dry bin.",
    ],
    ["aluminium foil", "metal", "dry", "Foil goes in the dry bin."],
    [
      "AA battery",
      "battery",
      "hazardous",
      "Keep batteries in a separate hazardous bag.",
    ],
    [
      "diaper",
      "sanitary",
      "sanitary",
      "Wrap diapers in newspaper and mark with a red dot.",
    ],
  ],
  dry: [
    [
      "food leftovers",
      "organic",
      "wet",
      "Food leftovers belong in the green wet bin.",
    ],
    [
      "unrinsed curd cup",
      "PP plastic",
      "dry",
      "Rinse the cup first so it does not spoil the load.",
    ],
    ["tea bags", "organic", "wet", "Used tea bags go in the wet bin."],
    [
      "sanitary pad",
      "sanitary",
      "sanitary",
      "Wrap pads in newspaper, mark a red dot, keep separate.",
    ],
    [
      "AA battery",
      "battery",
      "hazardous",
      "Batteries go in a separate hazardous bag.",
    ],
    [
      "expired medicine strip",
      "medicine",
      "hazardous",
      "Return medicines to a chemist or the hazardous bag.",
    ],
    [
      "old charger cable",
      "electronics",
      "ewaste",
      "Give cables to an e-waste collector.",
    ],
    [
      "broken CFL bulb",
      "glass/mercury",
      "hazardous",
      "Wrap the broken bulb and keep it in the hazardous bag.",
    ],
  ],
};

function makeItems(bin: "wet" | "dry", pWrong: number): DetectedItem[] {
  const n = 6 + Math.floor(rand() * 9);
  const items: DetectedItem[] = [];
  for (let i = 0; i < n; i++) {
    const conf = rand() < 0.06 ? 0.35 : 0.7 + rand() * 0.3;
    if (rand() < pWrong) {
      const [label, material, belongs, fix] = pickWeighted(WRONG[bin]);
      // "unrinsed curd cup" is still dry; model it as a correct-stream item
      items.push({
        label,
        material,
        belongs_to: belongs,
        box: [0, 0, 1, 1],
        confidence: conf,
        fix_en: belongs === bin ? "" : fix,
        fix_hi: "",
      });
    } else {
      const [label, material] = pick(OK[bin]);
      items.push({
        label,
        material,
        belongs_to: bin,
        box: [0, 0, 1, 1],
        confidence: conf,
        fix_en: "",
        fix_hi: "",
      });
    }
  }
  return items;
}

const reset = process.argv.includes("--reset");
let records: unknown[] = [];
if (!reset) {
  try {
    records = (
      JSON.parse(await fs.readFile(DATA, "utf8")) as { demo?: boolean }[]
    ).filter((r) => !r.demo);
  } catch {}
}

const flats = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J"].flatMap(
  (tower) =>
    Array.from(
      { length: 20 },
      (_, i) => `${tower}-${Math.floor(i / 2 + 1) * 100 + (i % 2) + 1}`,
    ),
);
const now = new Date();
let count = 0;
for (const flat of flats) {
  const start = 0.08 + rand() * 0.4; // how mixed this household's bins are in week 1
  const stubborn = rand() < 0.15; // a few households do not improve
  const end = stubborn
    ? start * (0.8 + rand() * 0.3)
    : start * (0.15 + rand() * 0.35);
  for (let day = WEEKS * 7 - 1; day >= 1; day--) {
    if (rand() > 0.16) continue; // approximately 32 observed household-days per day
    const progress = 1 - day / (WEEKS * 7);
    const p = start + (end - start) * Math.min(1, progress * 1.3);
    const bin = rand() < 0.5 ? "wet" : "dry";
    const when = new Date(now);
    when.setDate(now.getDate() - day);
    when.setHours(7 + Math.floor(rand() * 3), Math.floor(rand() * 60), 0, 0);
    const { items, score, status } = scoreItems(makeItems(bin, p), bin);
    const corrections = items.flatMap((item, index) =>
      item.counted && item.wrong && rand() < 0.55
        ? [
            {
              itemIndex: index,
              status: "verified",
              actor: "collector",
              method: "human",
              at: when.toISOString(),
              note: "Generated sample correction",
            },
          ]
        : [],
    );
    records.push({
      id: `demo${count++}`,
      createdAt: when.toISOString(),
      society: SOCIETY,
      flat,
      declared: bin,
      image: null,
      items,
      score,
      status,
      corrections,
      auditKind: rand() < 0.2 ? "random" : "priority",
      summary_en: "",
      summary_hi: "",
      demo: true,
    });
  }
}

await fs.mkdir(path.dirname(DATA), { recursive: true });
await fs.writeFile(DATA, JSON.stringify(records, null, 1));
console.log(`Wrote ${count} sample scans for ${flats.length} flats to ${DATA}`);
