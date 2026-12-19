import { test } from "node:test";
import assert from "node:assert/strict";
import { assignPhotos, flatFromPath, isImageFile, streamFromPath } from "../src/lib/filenames.ts";

const roster = ["A-101", "A-102", "A-1012", "B-201", "H-001"];

test("reads flats from file and folder names", () => {
  assert.equal(flatFromPath("A-101.jpg", roster), "A-101");
  assert.equal(flatFromPath("a101_dry.JPG", roster), "A-101");
  assert.equal(flatFromPath("a 102 wet.png", roster), "A-102");
  assert.equal(flatFromPath("Round/B-201/IMG_4410.jpg", roster), "B-201");
  assert.equal(flatFromPath("A-1012.jpg", roster), "A-1012");
  assert.equal(flatFromPath("h001.jpg", roster), "H-001");
  // Camera names and look-alikes never match.
  assert.equal(flatFromPath("IMG_1012.jpg", roster), undefined);
  assert.equal(flatFromPath("DSC_A1013.jpg", roster), undefined);
  assert.equal(flatFromPath("XA-101.jpg", roster), undefined);
  // The file name wins over its folder.
  assert.equal(flatFromPath("A-101/B-201.jpg", roster), "B-201");
});

test("reads bins from names", () => {
  assert.equal(streamFromPath("A-101_dry.jpg"), "dry");
  assert.equal(streamFromPath("Tower A/wet/A-101.jpg"), "wet");
  assert.equal(streamFromPath("A-101 e-waste.jpg"), "ewaste");
  assert.equal(streamFromPath("A-101-sanitary.jpg"), "sanitary");
  assert.equal(streamFromPath("A-101 special.jpg"), "hazardous");
  assert.equal(streamFromPath("Green Park/IMG_1.jpg"), undefined);
  assert.equal(streamFromPath("laundry.jpg"), undefined);
});

test("names first, then route order by capture time", () => {
  const route = [
    { flat: "A-101", declared: "wet" as const },
    { flat: "A-102", declared: "dry" as const },
    { flat: "B-201", declared: "wet" as const },
  ];
  const photos = [
    { path: "IMG_2.jpg", lastModified: 2 },
    { path: "A-101_dry.jpg", lastModified: 3 },
    { path: "IMG_1.jpg", lastModified: 1 },
    { path: "IMG_9.jpg", lastModified: 9 },
  ];
  const out = assignPhotos(photos, roster, route).map((r) => [r.photo.path, r.assignment.flat, r.assignment.declared, r.assignment.source]);
  assert.deepEqual(out, [
    ["IMG_1.jpg", "A-102", "dry", "route"],
    ["IMG_2.jpg", "B-201", "wet", "route"],
    ["A-101_dry.jpg", "A-101", "dry", "name"],
    ["IMG_9.jpg", "", "wet", "none"],
  ]);
  assert.ok(isImageFile("x.HEIC") && isImageFile("x", "image/png") && !isImageFile("notes.txt"));
});
