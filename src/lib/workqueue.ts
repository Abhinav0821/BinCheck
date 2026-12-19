// Background analysis queue: up to CONCURRENCY photos are analysed at once.
// State lives at module level so it survives navigating away from the round
// page and back (a remount must never re-send a photo that is in flight).
import { listJobs, removeJob, saveJob, uploadJob, type CaptureJob } from "./outbox.ts";
import type { ScanRecord } from "./store.ts";

export const CONCURRENCY = 3;

interface QueueState {
  /** Job id → time its analysis started (ms since epoch). */
  active: Map<string, number>;
  /** Results finished in this session, oldest first, until dismissed. */
  finished: { jobId: string; scan: ScanRecord }[];
  jobs: CaptureJob[];
  error: string;
}

const state: QueueState = { active: new Map(), finished: [], jobs: [], error: "" };
let running = false;
let restartRequested = false;
let version = 0;
const listeners = new Set<() => void>();

function emit() {
  version++;
  for (const l of listeners) l();
}
export function subscribeQueue(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
export const queueVersion = () => version;
export const queueState = (): Readonly<QueueState> => state;

export async function refreshJobs() {
  state.jobs = await listJobs();
  emit();
}

async function worker() {
  try {
    while (navigator.onLine) {
      const job = (await listJobs()).find((j) => !j.error && !state.active.has(j.id));
      if (!job) break;
      // Claimed synchronously after the read, so two workers never share a job.
      state.active.set(job.id, Date.now());
      emit();
      try {
        const scan = await uploadJob(job);
        await removeJob(job.id);
        state.finished = [...state.finished.filter((f) => f.scan.id !== scan.id), { jobId: job.id, scan }];
      } catch (err) {
        // Offline failures stay queued untouched and resume when back online.
        if (navigator.onLine) await saveJob({ ...job, error: (err as Error).message || "Upload failed" });
      } finally {
        state.active.delete(job.id);
        state.jobs = await listJobs();
        emit();
      }
    }
  } catch (err) {
    state.error = (err as Error).message;
    emit();
  }
}

async function drain() {
  try {
    await refreshJobs();
    // Three workers share the browser's durable capture queue. A new job added
    // just as the workers finish requests another drain.
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
  } catch (err) {
    state.error = (err as Error).message;
    emit();
  }
}

/** One pool across browser tabs where Web Locks is supported. */
export function runQueue() {
  if (typeof navigator === "undefined" || !navigator.onLine) return;
  if (running) {
    restartRequested = true;
    return;
  }
  running = true;
  state.error = "";
  const operation = navigator.locks
    ? navigator.locks.request("bincheck-capture-queue", drain)
    : drain();
  void operation.catch((err) => {
    state.error = (err as Error).message;
    emit();
  }).finally(() => {
    running = false;
    if (restartRequested) {
      restartRequested = false;
      runQueue();
    }
  });
}

export async function retryJobs(jobs: CaptureJob[]) {
  for (const job of jobs) await saveJob({ ...job, error: undefined });
  await refreshJobs();
  runQueue();
}
export async function discardJob(id: string) {
  await removeJob(id);
  await refreshJobs();
}
export function dismissFinished() {
  state.finished = [];
  emit();
}
