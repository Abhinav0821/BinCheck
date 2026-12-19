"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Sheet } from "./Sheet";
import { useLang } from "./LangProvider";
import { STREAM_INFO } from "@/lib/rules";
import { outcomeOf, hasOpenSafetyAlert, type Outcome } from "@/lib/inspection";
import {
  discardJob,
  dismissFinished,
  queueState,
  queueVersion,
  retryJobs,
  subscribeQueue,
} from "@/lib/workqueue";

const DOT: Record<Outcome, string> = {
  clear: "bg-brand",
  correction: "bg-ochre",
  review: "bg-muted",
  safety: "bg-signal",
};

/** One small bar at the bottom of the round page: what is being analysed, how
 * far along it is, and what came back. Tap it for the per-photo list. */
export function ActivityTray({ typicalMs, online }: { typicalMs: number; online: boolean }) {
  const { t } = useLang();
  useSyncExternalStore(subscribeQueue, queueVersion, () => 0);
  const { jobs, active, finished } = queueState();
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(0);
  const baseTitle = useRef("");

  const failed = jobs.filter((j) => j.error);
  const waiting = jobs.filter((j) => !j.error && !active.has(j.id));
  const pending = waiting.length + active.size;
  const total = finished.length + jobs.length;

  // Tick once a second while anything is running (elapsed time per photo).
  useEffect(() => {
    if (!active.size) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- start the clock immediately
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [active.size]);

  // "(3) BinCheck" in the tab while photos are pending.
  useEffect(() => {
    baseTitle.current ||= document.title.replace(/^\(\d+\)\s*/, "");
    document.title = pending ? `(${pending}) ${baseTitle.current}` : baseTitle.current;
  }, [pending]);
  useEffect(() => () => void (document.title = baseTitle.current || document.title), []);

  if (!total) return null;

  const outcomeLabel: Record<Outcome, string> = {
    clear: t("Clear to collect"),
    correction: t("Correction needed"),
    review: t("Review required"),
    safety: t("Safety alert"),
  };
  const shortLabel: Record<Outcome, string> = {
    clear: t("clear"),
    correction: t("to fix"),
    review: t("to review"),
    safety: t("safety"),
  };
  const tally = { clear: 0, correction: 0, review: 0, safety: 0 } as Record<Outcome, number>;
  for (const f of finished) tally[outcomeOf(f.scan)]++;
  const progress = (id: string) => {
    const started = active.get(id);
    if (!started || !now) return 0.04;
    return Math.min(0.95, Math.max(0.04, (now - started) / typicalMs));
  };
  // Running share: finished photos count whole, running ones by elapsed time.
  const overall = total ? (finished.length + [...active.keys()].reduce((s, id) => s + progress(id), 0)) / total : 0;
  const single = pending === 0 && failed.length === 0 && finished.length === 1 ? finished[0].scan : null;

  return (
    <>
      <div role="status" aria-live="polite" className="rise fixed inset-x-4 bottom-24 z-40 sm:inset-x-auto sm:bottom-6 sm:right-6 sm:w-[24rem]">
        <div className="panel overflow-hidden shadow-2xl shadow-black/40">
          {single ? (
            <div className="flex items-center gap-4 p-4">
              <span className={`h-9 w-1 shrink-0 rounded-full ${DOT[outcomeOf(single)]}`} />
              <div className="min-w-0 flex-1">
                <p className="eyebrow">{single.flat}</p>
                <p className="mt-0.5 font-medium">{outcomeLabel[outcomeOf(single)]}{outcomeOf(single) === "review" && hasOpenSafetyAlert(single) && ` · ${t("Safety alert")}`}</p>
              </div>
              <Link href={`/scan/${single.id}`} className="secondary min-h-0 py-1.5">
                {t("View result")}
              </Link>
              <DismissButton label={t("Dismiss")} onClick={dismissFinished} />
            </div>
          ) : (
            <div className="flex items-center gap-3 p-4">
              <button className="min-w-0 flex-1 text-left" onClick={() => setOpen(true)}>
                <p className="flex items-baseline justify-between gap-3">
                  <span className="font-medium">
                    {pending > 0
                      ? online
                        ? `${t("Analysing photos")} · ${finished.length}/${total}`
                        : `${pending} ${t("saved · uploads when back online")}`
                      : `${finished.length} ${finished.length === 1 ? t("photo analysed") : t("photos analysed")}`}
                  </span>
                  <span className="shrink-0 text-xs text-muted underline-offset-4">{t("Details")}</span>
                </p>
                <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
                  {(["safety", "correction", "review", "clear"] as Outcome[])
                    .filter((o) => tally[o])
                    .map((o) => (
                      <span key={o} className="inline-flex items-center gap-1.5">
                        <span className={`h-1.5 w-1.5 rounded-full ${DOT[o]}`} />
                        {tally[o]} {shortLabel[o]}
                      </span>
                    ))}
                  {failed.length > 0 && <span className="text-signal">{failed.length} {t("failed")}</span>}
                  {pending > 0 && waiting.length > 0 && (
                    <span>
                      {waiting.length} {t("waiting")}
                    </span>
                  )}
                </p>
              </button>
              {pending === 0 && <DismissButton label={t("Dismiss")} onClick={dismissFinished} />}
            </div>
          )}
          {pending > 0 && online && (
            <div className="h-1 bg-line" aria-hidden>
              <div className="h-full bg-brand transition-[width] duration-1000 ease-linear" style={{ width: `${Math.round(overall * 100)}%` }} />
            </div>
          )}
        </div>
      </div>

      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={t("Photos")}
        description={t("Photos are kept on this device until analysis succeeds.")}
        footer={
          failed.length > 1 ? (
            <button className="primary" onClick={() => void retryJobs(failed)}>
              {t("Retry all")} ({failed.length})
            </button>
          ) : undefined
        }
      >
        <ul className="divide-y divide-line">
          {jobs.map((job) => {
            const running = active.has(job.id);
            return (
              <li key={job.id} className="py-3 text-sm">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2">
                    <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: STREAM_INFO[job.declared].color }} />
                    <span className="num font-medium">{job.flat}</span>
                  </span>
                  <span className={`eyebrow ${job.error ? "text-signal" : ""}`}>
                    {running ? `${t("Analysing…")} ${Math.max(0, Math.round((now - active.get(job.id)!) / 1000))}s` : job.error ? t("Failed") : t("Waiting")}
                  </span>
                </div>
                {running && (
                  <div className="mt-2 h-1 overflow-hidden rounded-full bg-line" aria-hidden>
                    <div className="h-full rounded-full bg-brand transition-[width] duration-1000 ease-linear" style={{ width: `${Math.round(progress(job.id) * 100)}%` }} />
                  </div>
                )}
                {job.error && (
                  <div className="mt-2 flex flex-wrap items-center gap-3">
                    <span className="text-xs text-signal">{job.error}</span>
                    <button onClick={() => void retryJobs([job])} className="text-xs font-medium underline">
                      {t("Retry")}
                    </button>
                    <button onClick={() => void discardJob(job.id)} className="text-xs text-muted underline">
                      {t("Discard")}
                    </button>
                  </div>
                )}
              </li>
            );
          })}
          {[...finished].reverse().map(({ scan }) => {
            const o = outcomeOf(scan);
            return (
              <li key={scan.id} className="flex items-center justify-between gap-3 py-3 text-sm">
                <span className="flex items-center gap-2">
                  <span aria-hidden className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: STREAM_INFO[scan.declared].color }} />
                  <span className="num font-medium">{scan.flat}</span>
                </span>
                <span className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 text-muted">
                    <span className={`h-2 w-2 rounded-full ${DOT[o]}`} />
                    {outcomeLabel[o]}{o === "review" && hasOpenSafetyAlert(scan) && ` · ${t("Safety alert")}`}
                  </span>
                  <Link href={`/scan/${scan.id}`} className="text-xs font-medium underline underline-offset-4">
                    {t("Open")}
                  </Link>
                </span>
              </li>
            );
          })}
        </ul>
      </Sheet>
    </>
  );
}

function DismissButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="ghost h-8 min-h-0 w-8 shrink-0 p-0" aria-label={label}>
      <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M5 5l10 10M15 5L5 15" />
      </svg>
    </button>
  );
}
