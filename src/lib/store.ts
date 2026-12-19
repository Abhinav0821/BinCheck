import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { BlobPreconditionFailedError, get, put } from "@vercel/blob";
import type { Score, ScoredItem, Stream, InspectionStatus } from "./rules.ts";
import type { AnalysisTelemetry } from "./analyze.ts";
import { enforceReuseReview } from "./inspection.ts";
import { findReuse } from "./reuse.ts";
import { indiaDay } from "./scheduler.ts";

export interface Correction {
  itemIndex: number;
  status: "reported" | "verified" | "unresolved";
  at: string;
  actor: "resident" | "collector";
  method: "reported" | "human";
  note: string;
}
export interface ScanRecord {
  id: string;
  createdAt: string;
  society: string;
  flat: string;
  declared: Stream;
  image: { file: string; width: number; height: number } | null;
  items: ScoredItem[];
  score: Score;
  summary_en: string;
  summary_hi: string;
  model?: string;
  demo?: boolean;
  status?: InspectionStatus;
  manualInspection?: boolean;
  imageUsable?: boolean;
  imageProblem?: string;
  telemetry?: AnalysisTelemetry;
  corrections?: Correction[];
  captureId?: string;
  residentToken?: string;
  interactionMs?: number;
  auditKind?: "random" | "priority" | "manual";
  auditDay?: string;
  reviewLog?: {
    itemIndex: number;
    at: string;
    previous: ScoredItem | null;
    decision: string;
  }[];
  massAudit?: { totalGrams: number; contaminantGrams: number; at: string };
  /** Colour-content signature of the photo (reuse detection). */
  fingerprint?: string;
  /** Photo-quality metrics measured on the server, and any warnings the
   * collector chose to override on the phone. */
  photoQuality?: { brightness: number; contrast: number; sharpnessNorm: number; highClip: number; overridden?: string[] };
  /** Set when the photo matches an earlier inspection of another flat/day. */
  reuseOf?: { id: string; flat: string; day: string; similarity: number };
  /** Collector attested a direct inspection after the reuse alert. */
  reuseReviewedAt?: string;
  /** Input and policy fingerprint for the cached coaching notes. */
  coachKey?: string;
  /** Collector-confirmed WhatsApp delivery. */
  noticeSentAt?: string;
  /** Resident coaching notes, cached per language. */
  coach?: Record<string, { text: string; source: "ai" | "template"; model?: string; at: string; usage?: { input: number; output: number } }>;
}

const DATA_DIR =
  process.env.BINCHECK_DATA_DIR ?? path.join(process.cwd(), "data");
const DB_FILE = path.join(DATA_DIR, "scans.json");
const IMAGE_DIR = path.join(DATA_DIR, "images");
const globalStore = globalThis as typeof globalThis & {
  bincheckWriteQueue?: Map<string, Promise<unknown>>;
};
const writeQueues = (globalStore.bincheckWriteQueue ??= new Map());

// Storage backends. Locally everything lives in data/ on disk. Hosted on
// Vercel there is no writable disk, so the sample society ships read-only
// with the app (sample/scans.json.gz) and new or changed inspections, plus
// photos, live in a private Vercel Blob store.
const BLOB =
  !!process.env.BLOB_READ_WRITE_TOKEN &&
  (!!process.env.VERCEL || process.env.BINCHECK_STORAGE === "blob");
// Hosted without a store: show the sample, refuse writes with a clear message.
const READ_ONLY = !!process.env.VERCEL && !BLOB;
const notConnected = () =>
  new Error("Storage is not connected. Connect a Vercel Blob store to this project, then redeploy.");
/** False when hosted without storage: callers must not start paid analysis. */
export const storageWritable = () => !READ_ONLY;
const SAMPLE_FILE = path.join(process.cwd(), "sample", "scans.json.gz");
const LIVE_KEY = "db/live.json";
let sampleCache: { records: ScanRecord[]; json: Map<string, string> } | null = null;
let liveCache: { records: ScanRecord[]; etag?: string; at: number } | null = null;

async function sample() {
  if (!sampleCache) {
    const records = (JSON.parse(gunzipSync(await fs.readFile(SAMPLE_FILE)).toString("utf8")) as ScanRecord[]).map(enforceReuseReview);
    sampleCache = { records, json: new Map(records.map((r) => [r.id, JSON.stringify(r)])) };
  }
  return sampleCache;
}
async function loadLive(fresh: boolean) {
  // Reads within two seconds share one fetch; writes always re-read.
  if (liveCache && !fresh && Date.now() - liveCache.at < 2000) return liveCache;
  const res = await get(LIVE_KEY, { access: "private", useCache: false, ifNoneMatch: liveCache?.etag });
  if (!res) liveCache = { records: [], at: Date.now() };
  else if (res.statusCode === 304 && liveCache) liveCache = { ...liveCache, at: Date.now() };
  else if (res.statusCode === 200)
    liveCache = { records: JSON.parse(await new Response(res.stream).text()), etag: res.blob.etag, at: Date.now() };
  return liveCache!;
}

async function load(fresh = false): Promise<ScanRecord[]> {
  if (BLOB) {
    const [base, live] = await Promise.all([sample(), loadLive(fresh)]);
    const overlay = new Set(live.records.map((r) => r.id));
    return [...base.records.filter((r) => !overlay.has(r.id)), ...live.records.map(enforceReuseReview)];
  }
  if (READ_ONLY) return [...(await sample()).records];
  try {
    return (JSON.parse(await fs.readFile(DB_FILE, "utf8")) as ScanRecord[]).map(enforceReuseReview);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    return [];
  }
}
async function persist(records: ScanRecord[]) {
  if (BLOB) {
    // Only records that are new or differ from the shipped sample are stored.
    const base = await sample();
    const overlay = records.filter((r) => base.json.get(r.id) !== JSON.stringify(r));
    const etag = liveCache?.etag;
    const res = await put(LIVE_KEY, JSON.stringify(overlay), {
      access: "private",
      addRandomSuffix: false,
      contentType: "application/json",
      ...(etag ? { ifMatch: etag } : { allowOverwrite: false }),
    });
    liveCache = { records: overlay, etag: res.etag, at: Date.now() };
    return;
  }
  if (READ_ONLY) throw notConnected();
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(records, null, 1));
  await fs.rename(tmp, DB_FILE);
}
// Another server instance wrote first: reload and apply the change again.
const isConflict = (err: unknown) =>
  err instanceof BlobPreconditionFailedError || /already exists/i.test((err as Error)?.message ?? "");

function transaction<T>(fn: (records: ScanRecord[]) => Promise<T>): Promise<T> {
  const operation = (writeQueues.get(DB_FILE) ?? Promise.resolve()).then(async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await fn(await load(BLOB));
      } catch (err) {
        if (!BLOB || attempt >= 3 || !isConflict(err)) throw err;
      }
    }
  });
  writeQueues.set(
    DB_FILE,
    operation.catch(() => undefined),
  );
  return operation;
}

async function saveImage(file: string, bytes: Buffer) {
  if (BLOB) {
    await put(`images/${file}`, bytes, { access: "private", addRandomSuffix: false, allowOverwrite: true });
    return;
  }
  if (READ_ONLY) throw notConnected();
  await fs.mkdir(IMAGE_DIR, { recursive: true });
  await fs.writeFile(path.join(IMAGE_DIR, file), bytes);
}
/** Photo bytes by generated file name, or null when missing. */
export async function readImage(file: string): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    if (BLOB) {
      const res = await get(`images/${file}`, { access: "private" });
      return res?.statusCode === 200 ? new Uint8Array(await new Response(res.stream).arrayBuffer()) : null;
    }
    return new Uint8Array(await fs.readFile(path.join(IMAGE_DIR, file)));
  } catch {
    return null;
  }
}
export async function listScans() {
  return (await load()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export async function getScan(id: string) {
  return (await load()).find((s) => s.id === id);
}
export async function getCapture(captureId: string) {
  return (await load()).find((s) => s.captureId === captureId);
}
export async function addScan(
  record: ScanRecord,
  imageBytes?: Buffer,
): Promise<ScanRecord> {
  return transaction(async (records) => {
    const existing = records.find(
      (s) =>
        s.id === record.id ||
        (record.captureId && s.captureId === record.captureId),
    );
    if (existing) return existing;
    // A planned round contains at most one audit per household and day. Retakes
    // still get their own inspection record, classified as manual observations.
    if (record.auditKind && record.auditKind !== "manual" && records.some((s) =>
      s.society === record.society && s.flat === record.flat && s.auditKind && s.auditKind !== "manual" &&
      (s.auditDay ?? indiaDay(new Date(s.createdAt))) === (record.auditDay ?? indiaDay(new Date(record.createdAt))))) {
      record = { ...record, auditKind: "manual" };
    }
    // Compare within the same serialized transaction as the insert, including
    // photos submitted concurrently from different devices.
    if (record.fingerprint) {
      const reuseOf = findReuse(records, record.fingerprint, record.flat, record.society, record.createdAt);
      if (reuseOf) record = enforceReuseReview({ ...record, reuseOf });
    }
    if (imageBytes && record.image) await saveImage(record.image.file, imageBytes);
    await persist([...records, record]);
    return record;
  });
}
export function updateScan(
  id: string,
  update: (scan: ScanRecord) => ScanRecord,
): Promise<ScanRecord | undefined> {
  return transaction(async (records) => {
    const index = records.findIndex((s) => s.id === id);
    if (index < 0) return undefined;
    const updated = enforceReuseReview(update(records[index]));
    records[index] = updated;
    await persist(records);
    return updated;
  });
}
export const newId = () => randomUUID().replaceAll("-", "");
