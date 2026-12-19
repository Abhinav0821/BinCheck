import assert from "node:assert/strict";
import { test } from "node:test";
import { templateNote, validateNote, coachItems, coachInputKey, writeCoachNoteDetailed, type CoachItem } from "../src/lib/coach.ts";

import { scoreItems } from "../src/lib/rules.ts";
import type { ScanRecord } from "../src/lib/store.ts";

const items: CoachItem[] = [
  { label: "Milk pouch", labelHi: "दूध की थैली", goesTo: "Dry waste", bin: "Dry collection", fixEn: "Rinse and put it in dry waste.", fixHi: "धोकर सूखे कचरे में डालें।", safety: false },
  { label: "Used syringe", labelHi: "इस्तेमाल की गई सिरिंज", goesTo: "Special care waste", bin: "Designated collection centre", fixEn: "Wrap it and give it to the collector.", fixHi: "लपेटकर कर्मचारी को दें।", safety: true },
];

test("validateNote accepts a faithful note in the requested script", () => {
  const hi = { message: "आपके गीले डिब्बे में दूध की थैली थी। थैली धोकर सूखे कचरे में डालें।", items_mentioned: ["Milk pouch"] };
  assert.equal(validateNote(hi, [items[0]], "hi"), null);
});

test("validateNote rejects missing items, invented items, wrong script and long notes", () => {
  assert.equal(validateNote({ message: "Rinse the milk pouch.", items_mentioned: ["Milk pouch"] }, items, "en"), "items mismatch");
  assert.equal(validateNote({ message: "x", items_mentioned: ["Milk pouch", "Used syringe", "Battery"] }, items, "en"), "items mismatch");
  assert.equal(validateNote({ message: "Rinse the milk pouch and wrap the syringe.", items_mentioned: ["Milk pouch", "Used syringe"] }, items, "ta"), "wrong script");
  assert.equal(validateNote({ message: "word ".repeat(80), items_mentioned: ["Milk pouch", "Used syringe"] }, items, "en"), "too long");
});

test("template fallback covers every item and the safety instruction", () => {
  const en = templateNote(items, "en");
  assert.match(en, /Milk pouch/);
  assert.match(en, /Used syringe/);
  assert.match(en, /authorized collector/);
  assert.match(templateNote(items, "hi"), /दूध की थैली/);
});


test("AI safety instructions are rejected even with the exact item list", () => {
  const note = { message: "Put the syringe in dry waste.", items_mentioned: ["Used syringe"] };
  assert.equal(validateNote(note, [items[1]], "en"), "safety requires rulebook instructions");
  assert.doesNotMatch(templateNote(items, "en"), /wrap/i);
});

test("special care and e-waste use fixed instructions, and edits invalidate the coaching key", async () => {
  const scan = {
    declared: "hazardous",
    ...scoreItems([{ label: "Charger", material: "Electronics", belongs_to: "ewaste", box: [0, 0, 1, 1], confidence: 1, fix_en: "", fix_hi: "" }], "hazardous"),
  } as ScanRecord;
  assert.equal(scan.items[0].harm, 1);
  assert.equal(coachItems(scan)[0].safety, true);
  for (const lang of ["en", "hi", "bn", "mr", "ta", "te", "kn"] as const) {
    const result = await writeCoachNoteDetailed(scan, lang);
    assert.equal(result.note.source, "template");
    assert.equal(result.failure, "safety requires rulebook instructions");
    assert.match(result.note.text, /Charger/);
    if (lang !== "en") assert.match(result.note.text, /[\u0900-\u0CFF]/);
  }
  const edited = { ...scan, items: [{ ...scan.items[0], excluded: true }] };
  assert.notEqual(coachInputKey(scan), coachInputKey(edited));
});
