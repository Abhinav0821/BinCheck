// Segregation rules and scoring. Everything that decides a score lives here, in
// plain code, so a resident can see exactly why their bin got the grade it did.
// The vision model only says what each item is and where it belongs; it never
// computes the score.
//
// Stream definitions follow India's Solid Waste Management Rules, 2016
// (segregation at source into biodegradable, non-biodegradable and domestic
// hazardous waste, with sanitary waste wrapped separately) and the E-Waste
// (Management) Rules, 2022 for electronics.

export const STREAMS = ["wet", "dry", "hazardous", "sanitary", "ewaste"] as const;
export type Stream = (typeof STREAMS)[number];

export interface StreamInfo {
  id: Stream;
  name: string;
  nameHi: string;
  bin: string; // colour convention used by most Indian municipalities
  color: string; // UI colour
  examples: string;
}

export const STREAM_INFO: Record<Stream, StreamInfo> = {
  wet: {
    id: "wet",
    name: "Wet (biodegradable)",
    nameHi: "गीला कचरा",
    bin: "Green bin",
    color: "#16a34a",
    examples:
      "Vegetable and fruit peels, cooked food leftovers, tea leaves, coffee grounds, eggshells, bones, flowers, garden leaves, used tissue with food",
  },
  dry: {
    id: "dry",
    name: "Dry (non-biodegradable)",
    nameHi: "सूखा कचरा",
    bin: "Blue bin",
    color: "#2563eb",
    examples:
      "Clean plastic bottles and wrappers, milk pouches (rinsed), paper, cardboard, newspaper, glass bottles, metal cans, Tetra Pak cartons, foil, thermocol, rubber, old clothes",
  },
  hazardous: {
    id: "hazardous",
    name: "Domestic hazardous",
    nameHi: "घरेलू खतरनाक कचरा",
    bin: "Black / red bag, kept separate",
    color: "#dc2626",
    examples:
      "Batteries, CFL and tube lights, expired medicines, syringes and needles, paint and solvent cans, pesticide and mosquito-repellent containers, aerosol cans, thermometers, broken glass wrapped up",
  },
  sanitary: {
    id: "sanitary",
    name: "Sanitary",
    nameHi: "सैनिटरी कचरा",
    bin: "Wrapped in newspaper, marked with a red dot",
    color: "#9333ea",
    examples: "Diapers, sanitary pads, tampons, condoms, cotton or bandages with blood or body fluids",
  },
  ewaste: {
    id: "ewaste",
    name: "E-waste",
    nameHi: "ई-कचरा",
    bin: "Hand over to an authorised e-waste collector",
    color: "#ea580c",
    examples: "Phones, chargers, cables, earphones, remotes, small electronics, circuit boards, bulbs with electronics (LED)",
  },
};

// How much harm one wrong item does, by where it really belongs (row) and the
// bin it was found in (column). 0 means "correct". The weights are deliberately
// coarse so they are easy to explain:
//   3: a safety risk for waste workers or a source of toxic leakage
//   2: ruins a whole load for composting or recycling
//   1: a nuisance that sorting can still fix
export const HARM: Record<Stream, Record<Stream, number>> = {
  wet: { wet: 0, dry: 2, hazardous: 1, sanitary: 1, ewaste: 1 },
  dry: { wet: 2, dry: 0, hazardous: 1, sanitary: 1, ewaste: 1 },
  hazardous: { wet: 3, dry: 3, hazardous: 0, sanitary: 3, ewaste: 2 },
  sanitary: { wet: 3, dry: 3, hazardous: 2, sanitary: 0, ewaste: 3 },
  ewaste: { wet: 3, dry: 2, hazardous: 1, sanitary: 3, ewaste: 0 },
};

export const HARM_LABEL: Record<number, string> = {
  1: "Minor",
  2: "Spoils the load",
  3: "Safety risk",
};

// Items the model is unsure about do not count towards the score: a resident
// should never be marked down for something the camera could not see clearly.
export const MIN_CONFIDENCE = 0.5;

export interface DetectedItem {
  label: string;
  material: string;
  belongs_to: Stream;
  box: [number, number, number, number]; // x1, y1, x2, y2 in image pixels
  confidence: number;
  fix_en: string;
  fix_hi: string;
}

export interface ScoredItem extends DetectedItem {
  wrong: boolean;
  harm: number; // 0 when correct
  counted: boolean; // false when confidence is below MIN_CONFIDENCE
}

export interface Score {
  itemsCounted: number;
  itemsWrong: number;
  contaminationRate: number; // wrong / counted, 0..1
  harmPoints: number;
  score: number; // 0..100, higher is better
  grade: "A" | "B" | "C" | "D" | "F";
  worst: number; // highest harm among wrong items
}

export function scoreItems(items: DetectedItem[], declared: Stream): { items: ScoredItem[]; score: Score } {
  const scored: ScoredItem[] = items.map((it) => {
    const counted = it.confidence >= MIN_CONFIDENCE;
    const harm = HARM[it.belongs_to][declared];
    return { ...it, counted, wrong: harm > 0, harm };
  });

  const counted = scored.filter((i) => i.counted);
  const wrong = counted.filter((i) => i.wrong);
  const correct = counted.length - wrong.length;
  const harmPoints = wrong.reduce((s, i) => s + i.harm, 0);

  // Each correct item is worth one point; each wrong item costs its harm weight.
  // A single battery in a dry bin of ten clean items still drops the score
  // to 77, which is the behaviour we want.
  const score = counted.length === 0 ? 100 : Math.round((100 * correct) / (correct + harmPoints));
  const worst = wrong.reduce((m, i) => Math.max(m, i.harm), 0);

  let grade: Score["grade"] = "A";
  if (worst === 3 || score < 50) grade = score < 30 ? "F" : "D";
  else if (score < 70) grade = "C";
  else if (score < 90 || wrong.length > 0) grade = "B";

  return {
    items: scored,
    score: {
      itemsCounted: counted.length,
      itemsWrong: wrong.length,
      contaminationRate: counted.length === 0 ? 0 : wrong.length / counted.length,
      harmPoints,
      score,
      grade,
      worst,
    },
  };
}

// The reference card given to the model. Kept as a single constant string so
// the prompt prefix stays byte-identical between requests and caches well.
export const RULES_CARD = STREAMS.map((s) => {
  const i = STREAM_INFO[s];
  return `- ${s} = ${i.name} (${i.bin}). Examples: ${i.examples}.`;
}).join("\n");
