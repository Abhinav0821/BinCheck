import { promises as fs } from "fs";
import path from "path";
import { randomUUID } from "node:crypto";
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
export const IMAGE_DIR = path.join(DATA_DIR, "images");
const globalStore = globalThis as typeof globalThis & {
  bincheckWriteQueue?: Map<string, Promise<unknown>>;
};
const writeQueues = (globalStore.bincheckWriteQueue ??= new Map());

async function load(): Promise<ScanRecord[]> {
  try {
    return (JSON.parse(await fs.readFile(DB_FILE, "utf8")) as ScanRecord[]).map(enforceReuseReview);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    return [];
  }
}
async function persist(records: ScanRecord[]) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(records, null, 1));
  await fs.rename(tmp, DB_FILE);
}
function transaction<T>(fn: (records: ScanRecord[]) => Promise<T>): Promise<T> {
  const operation = (writeQueues.get(DB_FILE) ?? Promise.resolve()).then(
    async () => fn(await load()),
  );
  writeQueues.set(
    DB_FILE,
    operation.catch(() => undefined),
  );
  return operation;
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
    if (imageBytes && record.image) {
      await fs.mkdir(IMAGE_DIR, { recursive: true });
      await fs.writeFile(path.join(IMAGE_DIR, record.image.file), imageBytes);
    }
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
