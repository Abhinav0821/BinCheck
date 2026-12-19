import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspectionStatus } from "../src/lib/inspection.ts";
import { scoreItems } from "../src/lib/rules.ts";
import type { ScanRecord } from "../src/lib/store.ts";

test("concurrent and repeated capture writes preserve one record per capture", async () => {
  const directory = await mkdtemp(join(tmpdir(), "bincheck-test-"));
  process.env.BINCHECK_DATA_DIR = directory;
  try {
    const { addScan, listScans, updateScan } =
      await import("../src/lib/store.ts");
    const make = (id: string, captureId: string): ScanRecord => ({
      id,
      captureId,
      society: "Test",
      flat: "A101",
      declared: "wet",
      createdAt: "2026-12-18T00:00:00Z",
      image: null,
      summary_en: "",
      summary_hi: "",
      ...scoreItems([], "wet"),
    });
    const first = make("scan1", "capture1");
    const result = await Promise.all([
      addScan(first),
      addScan(make("duplicate", "capture1")),
      addScan(make("scan2", "capture2")),
    ]);
    assert.equal(result[1].id, "scan1");
    await Promise.all([
      updateScan("scan1", (scan) => ({ ...scan, summary_en: "Updated" })),
      updateScan("scan2", (scan) => ({ ...scan, summary_en: "Second update" })),
    ]);
    const rows = await listScans();
    assert.equal(rows.length, 2);
    assert.equal(rows.find((row) => row.id === "scan1")?.summary_en, "Updated");
    assert.equal(
      rows.find((row) => row.id === "scan2")?.summary_en,
      "Second update",
    );
    const fingerprint = btoa(String.fromCharCode(1, 2, 3, 4));
    const clear = scoreItems([{ label: "Peel", belongs_to: "wet", material: "Organic", box: [0, 0, 1, 1], confidence: 1, fix_en: "", fix_hi: "" }], "wet");
    const [original, duplicate] = await Promise.all([
      addScan({ ...make("photo1", "capture3"), ...clear, fingerprint }),
      addScan({ ...make("photo2", "capture4"), ...clear, fingerprint, flat: "B202" }),
    ]);
    assert.equal(original.status, "clear");
    assert.equal(duplicate.reuseOf?.id, original.id);
    assert.equal(duplicate.status, "review");
    assert.equal(duplicate.score.grade, "R");
    assert.equal(duplicate.score.score, null);
    const edited = await updateScan(duplicate.id, (scan) => ({ ...scan, ...clear }));
    assert.equal(edited?.status, "review");
    assert.equal(edited?.score.score, null);
    assert.equal(inspectionStatus({ ...duplicate, ...clear }), "review");
    const resolved = await updateScan(duplicate.id, (scan) => ({ ...scan, ...clear, reuseReviewedAt: new Date().toISOString() }));
    assert.equal(resolved?.status, "clear");
    assert.equal(resolved?.score.grade, "A");
    const audits = await Promise.all([
      addScan({ ...make("planned1", "capture5"), ...clear, auditKind: "random", auditDay: "2026-12-18" }),
      addScan({ ...make("planned2", "capture6"), ...clear, auditKind: "random", auditDay: "2026-12-18" }),
    ]);
    assert.deepEqual(audits.map((scan) => scan.auditKind), ["random", "manual"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
