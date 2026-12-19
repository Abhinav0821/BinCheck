import assert from "node:assert/strict";
import { test } from "node:test";
import {
  scoreItems,
  type DetectedItem,
  type Stream,
} from "../src/lib/rules.ts";

const item = (belongs_to: Stream, confidence = 0.9): DetectedItem => ({
  label: belongs_to,
  material: "x",
  belongs_to,
  box: [0, 0, 10, 10],
  confidence,
  fix_en: "",
  fix_hi: "",
});

test("a perfectly sorted bin scores 100 and grade A", () => {
  const { score } = scoreItems([item("dry"), item("dry"), item("dry")], "dry");
  assert.equal(score.score, 100);
  assert.equal(score.grade, "A");
  assert.equal(score.contaminationRate, 0);
});

test("one battery in ten clean dry items: 77 and capped at D", () => {
  const items = [
    ...Array.from({ length: 10 }, () => item("dry")),
    item("hazardous"),
  ];
  const { score } = scoreItems(items, "dry");
  assert.equal(score.score, 77);
  assert.equal(score.grade, "D");
  assert.equal(score.itemsWrong, 1);
  assert.equal(score.worst, 3);
});

test("food in the dry bin spoils the load (harm 2)", () => {
  const { items, score } = scoreItems(
    [item("dry"), item("dry"), item("dry"), item("wet")],
    "dry",
  );
  assert.equal(items[3].harm, 2);
  assert.equal(score.score, 60); // 3 / (3 + 2)
  assert.equal(score.grade, "C");
});

test("low-confidence items are shown but never counted", () => {
  const { items, score } = scoreItems(
    [item("dry"), item("sanitary", 0.3)],
    "dry",
  );
  assert.equal(items[1].counted, false);
  assert.equal(score.itemsCounted, 1);
  assert.equal(score.itemsWrong, 0);
  assert.equal(score.grade, "R");
});

test("an empty or unreadable bin is not penalised", () => {
  const { score } = scoreItems([], "wet");
  assert.equal(score.score, null);
  assert.equal(score.contaminationRate, null);
  assert.equal(score.grade, "R");
});

test("contamination rate is wrong over counted", () => {
  const { score } = scoreItems(
    [item("wet"), item("dry"), item("dry"), item("dry")],
    "wet",
  );
  assert.equal(score.contaminationRate, 0.75);
  assert.equal(score.grade, "F"); // 1 / (1 + 6) = 14
});

test("rules interpret observed attributes and penalize soiled dry packaging", () => {
  const dirty = {
    ...item("wet"),
    attributes: {
      materialType: "plastic",
      handling: "ordinary",
      condition: "food_soiled",
    },
  } as DetectedItem;
  const result = scoreItems([dirty], "dry");
  assert.equal(result.items[0].belongs_to, "dry");
  assert.equal(result.items[0].harm, 2);
  assert.equal(result.status, "correction");
});
test("unreadable images never certify a bin as clean", () => {
  const result = scoreItems([item("wet")], "wet", false);
  assert.equal(result.status, "review");
  assert.equal(result.score.score, null);
});
