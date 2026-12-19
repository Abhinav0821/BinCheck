import assert from "node:assert/strict";
import { test } from "node:test";
import { buildRoster, groupTowers, inferLayout, parseFlat } from "../src/lib/building.ts";

test("buildRoster generates tower × floor × unit flats", () => {
  const roster = buildRoster({ towers: 2, floors: 5, perFloor: 3 });
  assert.equal(roster.length, 30);
  assert.equal(roster[0], "A-101");
  assert.equal(roster.at(-1), "B-503");
});

test("buildRoster clamps to 5–20 floors and 1–4 flats per floor", () => {
  assert.equal(buildRoster({ towers: 1, floors: 2, perFloor: 9 }).length, 5 * 4);
  const tall = buildRoster({ towers: 1, floors: 40, perFloor: 0 });
  assert.equal(tall.length, 20);
  assert.deepEqual(parseFlat(tall.at(-1)!), { flat: "A-2001", tower: "A", floor: 20, unit: "01" });
});

test("groupTowers orders floors top-down and inferLayout round-trips", () => {
  const layout = { towers: 3, floors: 12, perFloor: 4 };
  const towers = groupTowers(buildRoster(layout));
  assert.equal(towers.length, 3);
  assert.equal(towers[0].floors[0].floor, 12);
  assert.equal(towers[0].floors[0].units.length, 4);
  assert.deepEqual(inferLayout(buildRoster(layout)), layout);
});

test("walking order preserves the selection but starts with the highest floor in the first tower", async () => {
  const { walkingOrder } = await import("../src/lib/building.ts");
  const tasks = [{ flat: "B-101" }, { flat: "A-102" }, { flat: "A-301" }, { flat: "A-101" }];
  assert.deepEqual(walkingOrder(tasks).map((x) => x.flat), ["A-301", "A-101", "A-102", "B-101"]);
  assert.equal(tasks[0].flat, "B-101");
});
