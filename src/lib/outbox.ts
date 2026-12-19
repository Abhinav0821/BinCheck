import type { Stream } from "./rules";
import type { AuditTask } from "./scheduler";
import type { ScanRecord } from "./store";

export interface CaptureJob {
  id: string;
  photo: Blob;
  width: number;
  height: number;
  flat: string;
  society: string;
  declared: Stream;
  capturedAt: string;
  interactionMs?: number;
  auditKind: AuditTask["kind"] | "manual";
  auditDay: string;
  demo?: boolean;
  error?: string;
  /** Quality warnings shown on the phone that the collector chose to override. */
  qualityOverride?: string[];
}
function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open("bincheck-capture", 2);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("jobs"))
        req.result.createObjectStore("jobs", { keyPath: "id" });
      if (!req.result.objectStoreNames.contains("history"))
        req.result.createObjectStore("history");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function transaction<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
  name = "jobs",
) {
  const db = await openDB();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(name, mode);
      const req = operation(tx.objectStore(name));
      tx.oncomplete = () => resolve(req.result);
      tx.onabort = tx.onerror = () => reject(tx.error ?? req.error);
    });
  } finally {
    db.close();
  }
}
export const saveJob = (job: CaptureJob) =>
  transaction("readwrite", (store) => store.put(job));
/** One IndexedDB commit for the entire batch. Either every photo is saved or none are. */
export async function saveJobs(jobs: CaptureJob[]) {
  if (!jobs.length) return;
  await transaction("readwrite", (store) => {
    for (const job of jobs.slice(0, -1)) store.put(job);
    return store.put(jobs[jobs.length - 1]);
  });
}
export const removeJob = (id: string) =>
  transaction("readwrite", (store) => store.delete(id));
export const listJobs = () =>
  transaction("readonly", (store) => store.getAll()) as Promise<CaptureJob[]>;
export async function uploadJob(job: CaptureJob): Promise<ScanRecord> {
  const body = new FormData();
  body.append("photo", job.photo, "bin.jpg");
  for (const [key, value] of Object.entries({
    captureId: job.id,
    width: job.width,
    height: job.height,
    flat: job.flat,
    society: job.society,
    declared: job.declared,
    capturedAt: job.capturedAt,
    interactionMs: job.interactionMs,
    auditKind: job.auditKind,
    auditDay: job.auditDay,
    demo: job.demo ? "true" : "false",
    qualityOverride: (job.qualityOverride ?? []).join(","),
  }))
    if (value !== undefined) body.append(key, String(value));
  const res = await fetch("/api/scan", { method: "POST", body });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data) throw new Error(data?.error ?? `Upload failed (HTTP ${res.status})`);
  return data as ScanRecord;
}

export const loadHistory = () =>
  transaction("readonly", (store) => store.get("scans"), "history") as Promise<
    ScanRecord[] | undefined
  >;
export const saveHistory = (records: ScanRecord[]) =>
  transaction(
    "readwrite",
    (store) =>
      store.put(
        records.map((record) => ({
          ...record,
          residentToken: undefined,
          reviewLog: undefined,
          image: null,
        })),
        "scans",
      ),
    "history",
  );
