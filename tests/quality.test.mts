import assert from "node:assert/strict";
import { test } from "node:test";
import { assess, measure, signature, similarity } from "../src/lib/quality.ts";
import { findReuse } from "../src/lib/reuse.ts";
import type { ScanRecord } from "../src/lib/store.ts";

function image(w: number, h: number, px: (x: number, y: number) => [number, number, number]) {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [r, g, b] = px(x, y);
      data.set([r, g, b, 255], (y * w + x) * 4);
    }
  return data;
}
const scene = (x: number, y: number): [number, number, number] => [
  (x * 7 + y * 3) % 256,
  ((x ^ y) * 5) % 256,
  (Math.sin(x / 9) * 60 + Math.cos(y / 7) * 60 + 120) | 0,
];

test("a detailed, well-lit image passes; a black or flat one is flagged", () => {
  assert.deepEqual(assess(measure(image(320, 240, scene), 320, 240)), []);
  assert.ok(assess(measure(image(320, 240, () => [3, 3, 3]), 320, 240)).includes("dark"));
  assert.ok(assess(measure(image(320, 240, () => [180, 180, 180]), 320, 240)).includes("flat"));
});

test("signatures match re-exposed copies and separate different scenes", () => {
  const a = image(320, 240, scene);
  const brighter = image(320, 240, (x, y) => scene(x, y).map((v) => Math.min(255, v * 1.1 + 8)) as [number, number, number]);
  const other = image(320, 240, (x, y) => scene(y * 2, x / 2));
  const sa = signature(a, 320, 240);
  assert.equal(similarity(sa, sa), 1);
  assert.ok(similarity(sa, signature(brighter, 320, 240)) > 0.97);
  assert.ok(similarity(sa, signature(other, 320, 240)) < 0.95);
});

test("reuse: retake of the same flat that day is fine; another flat or day is flagged", () => {
  const sig = signature(image(320, 240, scene), 320, 240);
  const prior = { id: "p1", society: "S", flat: "A-101", createdAt: "2026-12-18T04:00:00.000Z", fingerprint: sig } as ScanRecord;
  assert.equal(findReuse([prior], sig, "A-101", "S", "2026-12-18T05:00:00.000Z"), null);
  assert.equal(findReuse([prior], sig, "B-202", "S", "2026-12-18T05:00:00.000Z")?.id, "p1");
  assert.equal(findReuse([prior], sig, "A-101", "S", "2026-12-19T05:00:00.000Z")?.flat, "A-101");
  assert.equal(findReuse([prior], sig, "B-202", "Other", "2026-12-18T05:00:00.000Z"), null);
});
