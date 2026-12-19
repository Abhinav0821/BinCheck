// SWM Rules 2026: four municipal streams. Keep historical IDs stable.
// Electronics have a separate authorized e-waste handover pathway.
export const PRIMARY_STREAMS = ["wet", "dry", "sanitary", "hazardous"] as const;
export const STREAMS = [...PRIMARY_STREAMS, "ewaste"] as const;
export type Stream = (typeof STREAMS)[number];
export const RULEBOOK_VERSION = "India SWM 2026 / BinCheck 2";

export interface StreamInfo {
  id: Stream;
  name: string;
  nameHi: string;
  bin: string;
  binHi: string;
  color: string;
  examples: string;
}
export const STREAM_INFO: Record<Stream, StreamInfo> = {
  wet: {
    id: "wet",
    name: "Wet waste",
    nameHi: "गीला कचरा",
    bin: "Wet collection",
    binHi: "गीला संग्रह",
    color: "#4f7d5a",
    examples:
      "Food leftovers, fruit and vegetable peels, tea leaves, flowers, eggshells",
  },
  dry: {
    id: "dry",
    name: "Dry waste",
    nameHi: "सूखा कचरा",
    bin: "Dry collection",
    binHi: "सूखा संग्रह",
    color: "#4a6c9e",
    examples: "Plastic, paper, cardboard, metal, glass, textiles, wood, rubber",
  },
  hazardous: {
    id: "hazardous",
    name: "Special care waste",
    nameHi: "विशेष देखभाल कचरा",
    bin: "Designated collection centre",
    binHi: "निर्धारित संग्रह केंद्र",
    color: "#b5782b",
    examples:
      "Batteries, medicines, bulbs, paint cans, mercury thermometers, needles and sharps",
  },
  sanitary: {
    id: "sanitary",
    name: "Sanitary waste",
    nameHi: "सैनिटरी कचरा",
    bin: "Securely wrapped, stored separately",
    binHi: "सुरक्षित लपेटकर अलग रखें",
    color: "#8a5a9c",
    examples: "Diapers, pads, tampons, condoms",
  },
  ewaste: {
    id: "ewaste",
    name: "E-waste",
    nameHi: "ई-कचरा",
    bin: "Authorized e-waste collector",
    binHi: "अधिकृत ई-कचरा संग्रहकर्ता",
    color: "#b9563a",
    examples: "Phones, chargers, cables, circuit boards and electronics",
  },
};
export const HARM: Record<Stream, Record<Stream, number>> = {
  wet: { wet: 0, dry: 2, hazardous: 1, sanitary: 1, ewaste: 1 },
  dry: { wet: 2, dry: 0, hazardous: 1, sanitary: 1, ewaste: 1 },
  hazardous: { wet: 3, dry: 3, hazardous: 0, sanitary: 3, ewaste: 3 },
  sanitary: { wet: 3, dry: 3, hazardous: 3, sanitary: 0, ewaste: 3 },
  ewaste: { wet: 3, dry: 3, hazardous: 1, sanitary: 3, ewaste: 0 },
};
export const HARM_LABEL: Record<number, string> = {
  1: "Minor",
  2: "Load contamination",
  3: "Safety risk",
};
// A heuristic review threshold, not a calibrated probability.
export const MIN_CONFIDENCE = 0.65;
export const MATERIAL_TYPES = [
  "organic",
  "plastic",
  "paper",
  "metal",
  "glass",
  "textile",
  "wood",
  "rubber",
  "composite",
  "other",
  "unknown",
] as const;
export const HANDLING_TYPES = [
  "ordinary",
  "special_care",
  "sanitary",
  "electronic",
  "unknown",
] as const;
export const CONDITIONS = [
  "clean",
  "food_soiled",
  "unwrapped",
  "wrapped",
  "unknown",
] as const;
export type Attributes = {
  materialType: (typeof MATERIAL_TYPES)[number];
  handling: (typeof HANDLING_TYPES)[number];
  condition: (typeof CONDITIONS)[number];
};
export type Box = [number, number, number, number];
export interface DetectedItem {
  label: string;
  label_hi?: string;
  material: string;
  belongs_to: Stream;
  box: Box;
  confidence: number;
  fix_en: string;
  fix_hi: string;
  attributes?: Attributes;
  verification?: "not_needed" | "agreed" | "disputed" | "unavailable" | "human";
  needsReview?: boolean;
  excluded?: boolean;
}
export interface ScoredItem extends DetectedItem {
  wrong: boolean;
  harm: number;
  counted: boolean;
}
export interface Score {
  itemsCounted: number;
  itemsWrong: number;
  contaminationRate: number | null;
  harmPoints: number;
  score: number | null;
  grade: "A" | "B" | "C" | "D" | "F" | "R";
  worst: number;
}
export type InspectionStatus = "clear" | "correction" | "review";

// Observable attributes are interpreted by code. Local collection instructions
// can be customized in the stream table, without changing the detector.
export function streamFor(attributes: Attributes): Stream | null {
  switch (attributes.handling) {
    case "special_care":
      return "hazardous";
    case "sanitary":
      return "sanitary";
    case "electronic":
      return "ewaste";
    case "unknown":
      return null;
    case "ordinary":
      if (
        attributes.materialType === "unknown" ||
        attributes.materialType === "other"
      )
        return null;
      return attributes.materialType === "organic" ? "wet" : "dry";
  }
}

export function interpretItem(
  item: DetectedItem,
  declared: Stream,
): DetectedItem {
  const stream = item.attributes ? streamFor(item.attributes) : item.belongs_to;
  const belongs_to = stream ?? item.belongs_to;
  const condition = item.attributes?.condition;
  const target = STREAM_INFO[belongs_to];
  const special = ["hazardous", "sanitary", "ewaste"].includes(belongs_to);
  const wrong = belongs_to !== declared;
  const dirty = belongs_to === "dry" && condition === "food_soiled";
  const unwrapped = belongs_to === "sanitary" && condition === "unwrapped";
  return {
    ...item,
    belongs_to,
    needsReview:
      item.needsReview ||
      stream === null ||
      (special && condition === "unknown" && belongs_to === "sanitary"),
    fix_en:
      special && (wrong || unwrapped)
        ? `Keep separate. Ask the authorized collector to arrange safe ${target.name.toLowerCase()} handover.`
        : dirty
          ? "Empty food into wet waste, clean the packaging if appropriate, then use dry collection."
          : wrong
            ? `Move to ${target.name.toLowerCase()} (${target.bin}).`
            : "",
    fix_hi:
      special && (wrong || unwrapped)
        ? `अलग रखें। सुरक्षित संग्रह के लिए अधिकृत कर्मचारी से संपर्क करें।`
        : dirty
          ? "खाना गीले कचरे में डालें, पैकेज साफ़ करके सूखे कचरे में रखें।"
          : wrong
            ? `${target.nameHi} में डालें। ${target.binHi}।`
            : "",
  };
}

export function scoreItems(
  items: DetectedItem[],
  declared: Stream,
  imageUsable = true,
): { items: ScoredItem[]; score: Score; status: InspectionStatus } {
  const scored = items.map((item): ScoredItem => {
    const it = interpretItem(item, declared);
    const counted =
      !it.excluded &&
      (it.verification === "human" ||
        (imageUsable && it.confidence >= MIN_CONFIDENCE && !it.needsReview));
    const conditionHarm =
      it.belongs_to === "dry" && it.attributes?.condition === "food_soiled"
        ? 2
        : it.belongs_to === "sanitary" &&
            it.attributes?.condition === "unwrapped"
          ? 3
          : 0;
    const harm = Math.max(HARM[it.belongs_to][declared], conditionHarm);
    return { ...it, counted, wrong: harm > 0, harm };
  });
  const counted = scored.filter((i) => i.counted);
  const wrong = counted.filter((i) => i.wrong);
  const correct = counted.length - wrong.length;
  const harmPoints = wrong.reduce((sum, i) => sum + i.harm, 0);
  const review =
    !imageUsable ||
    !counted.length ||
    scored.some((i) => !i.counted && !i.excluded);
  const score = counted.length
    ? Math.round((100 * correct) / (correct + harmPoints))
    : null;
  const worst = wrong.reduce((max, i) => Math.max(max, i.harm), 0);
  let grade: Score["grade"] = "R";
  if (!review && score !== null) {
    if (score < 30) grade = "F";
    else if (worst === 3 || score < 50) grade = "D";
    else if (score < 70) grade = "C";
    else if (wrong.length) grade = "B";
    else grade = "A";
  }
  return {
    items: scored,
    score: {
      itemsCounted: counted.length,
      itemsWrong: wrong.length,
      contaminationRate: counted.length ? wrong.length / counted.length : null,
      harmPoints,
      score: review ? null : score,
      grade,
      worst,
    },
    status: review ? "review" : wrong.length ? "correction" : "clear",
  };
}

export const RULES_CARD = STREAMS.map(
  (s) => `${s}: ${STREAM_INFO[s].examples}.`,
).join("\n");
