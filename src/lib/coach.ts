/**
 * Resident coach: a short, kind note in the household's language explaining
 * what was in the wrong bin and where it goes. Built only from the detected
 * item list and the rulebook (never the photo, flat number or society), then
 * validated; anything that fails validation falls back to a fixed template.
 */
import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { createHash } from "node:crypto";
import { LANGUAGES, translate, type Lang } from "./i18n.ts";
import { RULEBOOK_VERSION, STREAM_INFO } from "./rules.ts";
import type { ScanRecord } from "./store.ts";

export interface CoachItem {
  label: string;
  labelHi: string;
  goesTo: string;
  bin: string;
  fixEn: string;
  fixHi: string;
  safety: boolean;
}
export interface CoachNote {
  text: string;
  source: "ai" | "template";
  model?: string;
  at: string;
  usage?: { input: number; output: number };
}

export function coachItems(scan: ScanRecord): CoachItem[] {
  return scan.items
    .filter((i) => i.wrong && i.counted && !i.excluded)
    .map((i) => {
      const safety = i.harm === 3 || ["hazardous", "sanitary", "ewaste"].includes(i.belongs_to);
      return {
        label: i.label,
        labelHi: i.label_hi ?? i.label,
        goesTo: STREAM_INFO[i.belongs_to].name,
        bin: STREAM_INFO[i.belongs_to].bin,
        fixEn: safety
          ? `Keep separate. Ask the authorized collector to arrange safe ${STREAM_INFO[i.belongs_to].name.toLowerCase()} handover.`
          : i.fix_en,
        fixHi: safety ? "अलग रखें। सुरक्षित संग्रह के लिए अधिकृत कर्मचारी से संपर्क करें।" : i.fix_hi,
        safety,
      };
    });
}

/** Invalidates legacy notes and notes produced from different inspection inputs. */
export function coachInputKey(scan: ScanRecord): string {
  return createHash("sha256")
    .update(JSON.stringify(["coach-v2", RULEBOOK_VERSION, scan.declared, coachItems(scan)]))
    .digest("hex");
}

/** Deterministic instructions, using the existing rulebook translations. */
export function templateNote(items: CoachItem[], lang: Lang): string {
  return items.map((i) => {
    const label = translate(lang, i.label, i.labelHi);
    // Even a legacy item with outdated instructions gets safe collector guidance.
    const fixEn = i.safety
      ? `Keep separate. Ask the authorized collector to arrange safe ${i.goesTo.toLowerCase()} handover.`
      : i.fixEn;
    const fixHi = i.safety ? "अलग रखें। सुरक्षित संग्रह के लिए अधिकृत कर्मचारी से संपर्क करें।" : i.fixHi;
    return `${label}: ${translate(lang, fixEn, fixHi)}`;
  }).join(" ");
}

// Unicode blocks for the script check.
const SCRIPT: Partial<Record<Lang, RegExp>> = {
  hi: /[\u0900-\u097F]/g,
  mr: /[\u0900-\u097F]/g,
  bn: /[\u0980-\u09FF]/g,
  ta: /[\u0B80-\u0BFF]/g,
  te: /[\u0C00-\u0C7F]/g,
  kn: /[\u0C80-\u0CFF]/g,
};
export const MAX_WORDS = 70;

/** Checks an AI note against the request; returns the reason it fails, if any. */
export function validateNote(
  note: { message: string; items_mentioned: string[] },
  items: CoachItem[],
  lang: Lang,
): string | null {
  const text = note.message.trim();
  if (!text) return "empty";
  if (text.split(/\s+/).length > MAX_WORDS) return "too long";
  const want = new Set(items.map((i) => i.label));
  const got = new Set(note.items_mentioned);
  if (got.size !== want.size || [...want].some((l) => !got.has(l))) return "items mismatch";
  const script = SCRIPT[lang];
  if (script) {
    const letters = (text.match(/\p{L}/gu) ?? []).length;
    const native = (text.match(script) ?? []).length;
    if (letters === 0 || native / letters < 0.6) return "wrong script";
  } else if (/[\u0900-\u0CFF]/.test(text)) return "wrong script";
  if (items.some((i) => i.safety)) return "safety requires rulebook instructions";
  return null;
}

const Schema = z.object({
  message: z.string().describe("The note for the household, in the requested language and script."),
  items_mentioned: z.array(z.string()).describe("The exact English labels of every item the note covers."),
});

let client: GoogleGenAI | null = null;

export async function writeCoachNote(scan: ScanRecord, lang: Lang): Promise<CoachNote> {
  return (await writeCoachNoteDetailed(scan, lang)).note;
}

/** Same as writeCoachNote, plus why it fell back to the template (for evaluation). */
export async function writeCoachNoteDetailed(scan: ScanRecord, lang: Lang): Promise<{ note: CoachNote; failure?: string; ms: number }> {
  const started = Date.now();
  const items = coachItems(scan);
  const at = new Date().toISOString();
  const fallback = (failure: string) => ({ note: { text: templateNote(items, lang), source: "template" as const, at }, failure, ms: Date.now() - started });
  if (!items.length) return fallback("no items");
  if (items.some((i) => i.safety)) return fallback("safety requires rulebook instructions");
  if (!process.env.GEMINI_API_KEY) return fallback("no API key");
  const language = LANGUAGES.find((l) => l.code === lang)!.label;
  const model = process.env.BINCHECK_COACH_MODEL ?? process.env.BINCHECK_MODEL ?? "gemini-helium";
  client ??= new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  try {
    const interaction = await client.interactions.create({
      model,
      store: false,
      system_instruction: [
        "You write short, kind feedback notes for households in Indian housing societies about waste segregation (India SWM Rules 2026: wet, dry, sanitary, special care, e-waste).",
        "Use ONLY the items and instructions provided. Do not add items, rules, fines, threats or blame.",
        `Write in ${language}, in its native script; common English words like "plastic" may stay as they are.`,
        `2–3 sentences, at most 55 words. Name each item in everyday words and say which bin it belongs in.`,
        "Do not suggest actions beyond the supplied instructions. If unsure, ask the resident to consult the collector.",
        "Return the exact English label of every item you covered in items_mentioned.",
      ].join("\n"),
      input: [
        {
          type: "text",
          text: JSON.stringify({
            bin_checked: STREAM_INFO[scan.declared].name,
            items: items.map((i) => ({ label: i.label, belongs_in: `${i.goesTo} — ${i.bin}`, instruction: i.fixEn, safety: i.safety })),
          }),
        },
      ],
      response_format: { type: "text", mime_type: "application/json", schema: z.toJSONSchema(Schema) },
      generation_config: { thinking_level: "low" },
    });
    const parsed = Schema.safeParse(JSON.parse(interaction.output_text ?? "null"));
    if (!parsed.success) return fallback("malformed output");
    const invalid = validateNote(parsed.data, items, lang);
    if (invalid) return fallback(`${invalid}: ${parsed.data.message.slice(0, 160)}`);
    const u = interaction.usage;
    return {
      note: {
        text: parsed.data.message.trim(),
        source: "ai",
        model,
        at,
        usage: { input: u?.total_input_tokens ?? 0, output: (u?.total_output_tokens ?? 0) + (u?.total_thought_tokens ?? 0) },
      },
      ms: Date.now() - started,
    };
  } catch (err) {
    return fallback(`API error: ${(err as Error).message.slice(0, 120)}`);
  }
}
