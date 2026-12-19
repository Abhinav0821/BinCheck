// The hosted storage path (sample shipped read-only + private Vercel Blob
// overlay), run against an in-memory stand-in for the Blob API.
import { mock, test } from "node:test";
import assert from "node:assert/strict";

const blobs = new Map<string, { body: Buffer; etag: string }>();
let n = 0;
class BlobPreconditionFailedError extends Error {}
const toBuffer = async (body: unknown) =>
  typeof body === "string" ? Buffer.from(body) : Buffer.isBuffer(body) ? body : Buffer.from(await new Response(body as BodyInit).arrayBuffer());

mock.module("@vercel/blob", {
  namedExports: {
    BlobPreconditionFailedError,
    async put(key: string, body: unknown, opts: { ifMatch?: string; allowOverwrite?: boolean }) {
      const current = blobs.get(key);
      if (opts.ifMatch && current?.etag !== opts.ifMatch) throw new BlobPreconditionFailedError("etag mismatch");
      if (!opts.ifMatch && current && !opts.allowOverwrite) throw new Error("This blob already exists");
      const etag = `e${++n}`;
      blobs.set(key, { body: await toBuffer(body), etag });
      return { etag, url: key, pathname: key };
    },
    async get(key: string, opts: { ifNoneMatch?: string }) {
      const b = blobs.get(key);
      if (!b) return null;
      if (opts.ifNoneMatch === b.etag) return { statusCode: 304, stream: null, blob: { etag: b.etag } };
      return { statusCode: 200, stream: new Response(new Uint8Array(b.body)).body, blob: { etag: b.etag } };
    },
  },
});
process.env.BLOB_READ_WRITE_TOKEN = "test";
process.env.BINCHECK_STORAGE = "blob";
const store = await import("../src/lib/store.ts");
const live = () => JSON.parse(blobs.get("db/live.json")?.body.toString() ?? "[]") as { id: string }[];

test("sample ships read-only; only new and changed records are stored", async () => {
  const all = await store.listScans();
  assert.equal(all.length, 1273);
  assert.equal(blobs.size, 0);

  const base = all[0];
  const record = { ...base, id: store.newId(), demo: false, captureId: "cap-test-1", image: { file: "abc123.jpg", width: 1, height: 1 } };
  await store.addScan(record, Buffer.from("jpeg-bytes"));
  assert.deepEqual(live().map((r) => r.id), [record.id]);
  assert.equal(Buffer.from((await store.readImage("abc123.jpg"))!).toString(), "jpeg-bytes");
  assert.equal(await store.readImage("missing.jpg"), null);

  // Same capture again is deduplicated.
  await store.addScan({ ...record, id: store.newId() });
  assert.equal(live().length, 1);

  // Editing a sample record copies just that record into the overlay.
  await store.updateScan(base.id, (s) => ({ ...s, summary_en: "edited" }));
  assert.equal(live().length, 2);
  assert.equal((await store.getScan(base.id))?.summary_en, "edited");
  assert.equal((await store.listScans()).length, 1274);
});

test("a write from another server instance is not lost", async () => {
  // Another instance writes first: the overlay gains a record behind our back.
  const other = { ...live()[0], id: "otherinstance000000000000000000ab", captureId: "cap-other" };
  const current = blobs.get("db/live.json")!;
  blobs.set("db/live.json", { body: Buffer.from(JSON.stringify([...live(), other])), etag: "external" });
  assert.notEqual(current.etag, "external");

  const mine = { ...other, id: store.newId(), captureId: "cap-mine" };
  await store.addScan(mine as never);
  const ids = live().map((r) => r.id);
  assert.ok(ids.includes(other.id) && ids.includes(mine.id), "both writes survive");
  assert.equal(ids.length, 4);
});
