import { promises as fs } from "fs";
import path from "path";
import type { Score, ScoredItem, Stream } from "./rules";

// A deliberately small file-backed store: one JSON file of scan records plus a
// folder of the photos that were analysed. Enough for a housing society pilot;
// swapping in Postgres later only touches this file.

export interface ScanRecord {
  id: string;
  createdAt: string; // ISO
  society: string;
  flat: string;
  declared: Stream;
  image: { file: string; width: number; height: number } | null;
  items: ScoredItem[];
  score: Score;
  summary_en: string;
  summary_hi: string;
  model?: string; // which vision model produced the result
  demo?: boolean; // seeded sample data, shown with a label in the UI
}

const DATA_DIR = process.env.BINCHECK_DATA_DIR ?? path.join(process.cwd(), "data");
const DB_FILE = path.join(DATA_DIR, "scans.json");
export const IMAGE_DIR = path.join(DATA_DIR, "images");

let cache: ScanRecord[] | null = null;
let writing: Promise<void> = Promise.resolve();

async function load(): Promise<ScanRecord[]> {
  if (cache) return cache;
  try {
    cache = JSON.parse(await fs.readFile(DB_FILE, "utf8")) as ScanRecord[];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    cache = [];
  }
  return cache;
}

async function persist(records: ScanRecord[]) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmp = `${DB_FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(records, null, 1));
  await fs.rename(tmp, DB_FILE);
}

export async function listScans(): Promise<ScanRecord[]> {
  return [...(await load())].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getScan(id: string): Promise<ScanRecord | undefined> {
  return (await load()).find((s) => s.id === id);
}

export async function addScan(record: ScanRecord, imageBytes?: Buffer) {
  if (imageBytes && record.image) {
    await fs.mkdir(IMAGE_DIR, { recursive: true });
    await fs.writeFile(path.join(IMAGE_DIR, record.image.file), imageBytes);
  }
  const records = await load();
  records.push(record);
  // Serialise writes so two scans finishing together cannot clobber the file.
  writing = writing.then(() => persist(records));
  await writing;
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
