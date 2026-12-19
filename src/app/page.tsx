"use client";

import Link from "next/link";
import QRCode from "qrcode";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLang } from "@/components/LangProvider";
import { Sheet } from "@/components/Sheet";
import { LAYOUT_LIMITS, buildRoster, groupTowers, inferLayout, parseFlat, walkingOrder, type Layout } from "@/lib/building";
import { STREAMS, STREAM_INFO, type Stream } from "@/lib/rules";
import { indiaDay, planAudits, type AuditTask } from "@/lib/scheduler";
import { outcomeOf, hasOpenSafetyAlert, hasOpenContaminants } from "@/lib/inspection";
import { prepareImage, type PreparedImage } from "@/lib/image";
import type { QualityProblem } from "@/lib/quality";
import { loadHistory, saveHistory, saveJob, saveJobs, type CaptureJob } from "@/lib/outbox";
import { queueState, queueVersion, refreshJobs, runQueue, subscribeQueue } from "@/lib/workqueue";
import { ActivityTray } from "@/components/ActivityTray";
import { BulkUpload, pickedFromDrop, pickedFromInput, type BulkItem, type PickedPhoto } from "@/components/BulkUpload";
import { NoticesCard } from "@/components/NoticesCard";
import type { ScanRecord } from "@/lib/store";

const DEFAULT_SOCIETY = "Green Park Apartments";
const SAMPLE_SOCIETY = "Green Park Apartments (sample)";
const defaultRoster = [
  "A",
  "B",
  "C",
  "D",
  "E",
  "F",
  "G",
  "H",
  "I",
  "J",
].flatMap((tower) =>
  Array.from(
    { length: 20 },
    (_, i) => `${tower}-${Math.floor(i / 2 + 1) * 100 + (i % 2) + 1}`,
  ),
);
const GENERIC_ROSTER = Array.from(
  { length: 200 },
  (_, i) => `H-${String(i + 1).padStart(3, "0")}`,
);

export default function CollectPage() {
  const { t } = useLang();
  const [records, setRecords] = useState<ScanRecord[]>([]);
  const [society, setSociety] = useState(SAMPLE_SOCIETY);
  const [rosterText, setRosterText] = useState("");
  const [budget, setBudget] = useState(25);
  const [, setSelected] = useState<AuditTask | null>(null);
  const [flat, setFlat] = useState("");
  const [declared, setDeclared] = useState<Stream>("wet");
  const queueTick = useSyncExternalStore(subscribeQueue, queueVersion, () => 0);
  const { jobs, finished } = queueState();
  const [bulkFiles, setBulkFiles] = useState<PickedPhoto[] | null>(null);
  const [dropOver, setDropOver] = useState(false);
  const [captureBusy, setCaptureBusy] = useState(false);
  const [online, setOnline] = useState(true);
  const [settings, setSettings] = useState(false);
  const [error, setError] = useState("");
  const [selectedFlat, setSelectedFlat] = useState<string | null>(null);
  const [activeTower, setActiveTower] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [compact, setCompact] = useState(false);
  const [qualityCheck, setQualityCheck] = useState<{ photo: PreparedImage; problems: QualityProblem[] } | null>(null);
  const [layout, setLayout] = useState<Layout>({ towers: 10, floors: 10, perFloor: 2 });
  const [ready, setReady] = useState(false);
  const [qr, setQr] = useState<{
    image: string;
    url: string;
    label: string;
  } | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const start = useRef(0);
  const bulkInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const [date, setDate] = useState("");
  const isSample = society === SAMPLE_SOCIETY;
  const roster = useMemo(() => {
    const explicit = rosterText
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (explicit.length) return [...new Set(explicit)];
    const known = [
      ...new Set(
        records.filter((s) => s.society === society).map((s) => s.flat),
      ),
    ];
    return isSample ? (known.length ? known : defaultRoster) : known;
  }, [rosterText, records, society, isSample]);
  const plan = useMemo(
    () => planAudits(records, roster, society, budget, date),
    [records, roster, society, budget, date],
  );
  const today = records.filter(
    (s) => s.society === society && indiaDay(new Date(s.createdAt)) === date,
  );
  const done = new Set(records.filter((s) => s.society === society && s.auditKind && s.auditKind !== "manual" && (s.auditDay ?? indiaDay(new Date(s.createdAt))) === date).map((s) => s.flat));
  const queued = new Set(jobs.filter((j) => j.society === society && j.auditDay === date).map((j) => j.flat));
  const plannedQueued = new Set(jobs.filter((j) => j.society === society && j.auditDay === date && j.auditKind !== "manual").map((j) => j.flat));
  const walk = walkingOrder(plan.tasks);
  const remaining = walk.filter((task) => !done.has(task.flat) && !plannedQueued.has(task.flat));
  const next = remaining[0];

  const sync = useCallback(() => runQueue(), []);
  // Fold results finished by the background queue into the round.
  useEffect(() => {
    if (!finished.length) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- merge external queue results
    setRecords((previous) => {
      const fresh = finished.map((f) => f.scan).filter((scan) => !previous.some((s) => s.id === scan.id));
      return fresh.length ? [...fresh, ...previous] : previous;
    });
  }, [queueTick, finished]);

  useEffect(() => {
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production") {
      navigator.serviceWorker
        .register("/sw.js")
        .then(() => navigator.serviceWorker.ready)
        .then((reg) => {
          const urls = [
            "/",
            ...performance
              .getEntriesByType("resource")
              .map((e) => e.name)
              .filter((url) => url.includes("/_next/static/")),
          ];
          reg.active?.postMessage({ type: "CACHE_SHELL", urls });
        })
        .catch(() => undefined);
    }
    const refreshDay = () => setDate(indiaDay());
    refreshDay();
    const dayTimer = window.setInterval(refreshDay, 60_000);
    const saved = localStorage.getItem("bincheck-collector-v2");
    if (saved) {
      try {
        const prefs = JSON.parse(saved);
        // eslint-disable-next-line react-hooks/set-state-in-effect -- restore durable local preferences once
        setSociety(prefs.society);
        setRosterText(prefs.rosterText);
        setBudget(prefs.budget);
      } catch {}
    }
    // QR/deep links contain only the bin identity, never a resident's photograph.
    const params = new URLSearchParams(window.location.search);
    if (params.get("flat")) {
      setFlat(params.get("flat")!.slice(0, 20));
      if (params.get("society"))
        setSociety(params.get("society")!.slice(0, 60));
      const stream = params.get("stream") as Stream;
      if (STREAMS.includes(stream)) setDeclared(stream);
      start.current = performance.now();
    }
    void loadHistory()
      .catch(() => undefined)
      .then((cached) => {
        if (cached) setRecords(cached);
        return fetch("/api/scans", { cache: "no-store" });
      })
      .then((r) => {
        if (!r.ok) throw new Error();
        return r.json();
      })
      .then((data: ScanRecord[]) =>
        setRecords((old) => [
          ...data,
          ...old.filter((s) => !data.some((d) => d.id === s.id)),
        ]),
      )
      .catch(() => undefined)
      .finally(() => setReady(true));
    refreshJobs()
      .catch(() => setError("Offline storage unavailable."));
    const connection = () => {
      setOnline(navigator.onLine);
      if (navigator.onLine) void sync();
    };
    connection();
    window.addEventListener("online", connection);
    window.addEventListener("offline", connection);
    return () => {
      window.clearInterval(dayTimer);
      window.removeEventListener("online", connection);
      window.removeEventListener("offline", connection);
    };
  }, [sync]);

  useEffect(() => {
    if (ready) void saveHistory(records).catch(() => undefined);
  }, [records, ready]);

  // Opening a flat never triggers the camera; the panel offers it explicitly.
  function openFlat(id: string) {
    const task = plan.tasks.find((x) => x.flat === id);
    const last = records.find((s) => s.society === society && s.flat === id);
    setSelected(task ?? null);
    setSelectedFlat(id);
    setFlat(id);
    setDeclared(task?.declared ?? last?.declared ?? "wet");
    setQr(null);
    setError("");
    // eslint-disable-next-line react-hooks/purity -- only runs from click handlers
    start.current = performance.now();
    const tower = parseFlat(id).tower;
    setActiveTower(tower);
  }
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 1023px)");
    const sync = () => setCompact(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  function persistSettings(
    newSociety: string,
    newRoster: string,
    newBudget: number,
  ) {
    setSociety(newSociety);
    setRosterText(newRoster);
    setBudget(newBudget);
    setSelected(null);
    setFlat("");
    start.current = 0;
    localStorage.setItem(
      "bincheck-collector-v2",
      JSON.stringify({
        society: newSociety,
        rosterText: newRoster,
        budget: newBudget,
      }),
    );
  }
  async function makeLabel() {
    const url = new URL("/", window.location.origin);
    url.searchParams.set("society", society);
    url.searchParams.set("flat", flat.trim());
    url.searchParams.set("stream", declared);
    try {
      setQr({
        image: await QRCode.toDataURL(url.href, { width: 280, margin: 2 }),
        url: url.href,
        label: `${flat} · ${STREAM_INFO[declared].name}`,
      });
    } catch {
      setError("Could not generate QR label.");
    }
  }
  async function capture(file?: File, override?: { photo: PreparedImage; problems: QualityProblem[] }) {
    if ((!file && !override) || !flat.trim()) return;
    setCaptureBusy(true);
    setError("");
    const interactionMs = start.current
      ? // eslint-disable-next-line react-hooks/purity -- only runs from event handlers
        Math.round(performance.now() - start.current)
      : undefined;
    try {
      const photo = override?.photo ?? (await prepareImage(file!));
      // Warn (never block) when the photo looks unusable; the collector decides.
      if (!override && photo.problems.length) {
        setQualityCheck({ photo, problems: photo.problems });
        return;
      }
      URL.revokeObjectURL(photo.url);
      const planned = plan.tasks.find(
        (task) =>
          task.flat === flat.trim() &&
          task.declared === declared &&
          !done.has(task.flat) &&
          !plannedQueued.has(task.flat),
      );
      const job: CaptureJob = {
        id: newJobId(),
        photo: photo.blob,
        width: photo.width,
        height: photo.height,
        flat: flat.trim(),
        society,
        declared,
        capturedAt: new Date().toISOString(),
        interactionMs,
        auditKind: planned?.kind ?? "manual",
        auditDay: date,
        demo: isSample,
        qualityOverride: override?.problems,
      };
      await saveJob(job);
      try {
        await refreshJobs();
      } catch {
        setError("Photo was saved. Reload the round to refresh the queue.");
      }
      sync();
      // Walk on: open the next flat on the route, or close the panel.
      const following = planned ? nextOnRoute(job.flat) : undefined;
      if (following) openFlat(following);
      else {
        setSelected(null);
        setFlat("");
        setQr(null);
        setSelectedFlat(null);
        start.current = 0;
      }
    } catch (err) {
      setError((err as Error).message || "Could not save photo.");
    } finally {
      setCaptureBusy(false);
      if (input.current) input.current.value = "";
    }
  }
  function newJobId() {
    return (
      globalThis.crypto.randomUUID?.() ??
      Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join("")
    );
  }
  async function captureMany(items: BulkItem[]) {
    const claimed = new Set([...done, ...plannedQueued]);
    // Allocate at most one planned audit per flat across the entire batch.
    const batch: CaptureJob[] = items.map((item) => {
      const planned = plan.tasks.find((task) => task.flat === item.flat && task.declared === item.declared && !claimed.has(task.flat));
      if (planned) claimed.add(planned.flat);
      return {
        id: newJobId(),
        photo: item.photo.blob,
        width: item.photo.width,
        height: item.photo.height,
        flat: item.flat,
        society,
        declared: item.declared,
        capturedAt: new Date().toISOString(),
        auditKind: planned?.kind ?? "manual",
        auditDay: date,
        demo: isSample,
        qualityOverride: item.photo.problems.length ? item.photo.problems : undefined,
      };
    });
    await saveJobs(batch);
    // Saving is complete. A refresh failure must never invite re-submitting the batch.
    for (const item of items) URL.revokeObjectURL(item.photo.url);
    setBulkFiles(null);
    try {
      await refreshJobs();
    } catch {
      setError("Photos were saved. Reload the round to refresh the queue.");
    }
    sync();
  }
  // ── Derived view state ────────────────────────────────────────────
  const streamName = (s: Stream) => t(STREAM_INFO[s].name);
  const statusOf = (s: ScanRecord) => {
    const outcome = outcomeOf(s);
    if (outcome === "review") return { label: hasOpenSafetyAlert(s) ? `${t("Review required")} · ${t("Safety alert")}` : t("Review required"), tone: "ochre" as const };
    if (outcome === "safety" && hasOpenSafetyAlert(s)) return { label: t("Safety alert"), tone: "signal" as const };
    if (outcome !== "clear" && hasOpenContaminants(s)) return { label: t("Correction needed"), tone: "ochre" as const };
    return { label: outcome === "clear" ? t("Clear to collect") : t("Corrections verified"), tone: "brand" as const };
  };
  const toneBg = { signal: "bg-signal", ochre: "bg-ochre", brand: "bg-brand" };
  const dateLabel =
    date &&
    new Date(`${date}T12:00:00`).toLocaleDateString("en-GB", {
      weekday: "long",
      day: "numeric",
      month: "long",
    });

  const taskByFlat = new Map(plan.tasks.map((task) => [task.flat, task]));
  const latestToday = new Map<string, ScanRecord>();
  for (const s of [...today].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  ))
    {
      const previous = latestToday.get(s.flat);
      const severity = (r: ScanRecord) => hasOpenSafetyAlert(r) ? 3 : outcomeOf(r) === "review" ? 2 : hasOpenContaminants(r) ? 1 : 0;
      if (!previous || severity(s) >= severity(previous)) latestToday.set(s.flat, s);
    }
  type WindowState = "due" | "random" | "clear" | "action" | "uploading" | "idle";
  const stateOf = (id: string): WindowState => {
    if (queued.has(id)) return "uploading";
    const record = latestToday.get(id);
    if (record) return statusOf(record).tone === "brand" ? "clear" : "action";
    const task = taskByFlat.get(id);
    if (task) return task.kind === "random" ? "random" : "due";
    return "idle";
  };
  const counts = {
    due: remaining.filter((x) => x.kind === "priority").length,
    random: remaining.filter((x) => x.kind === "random").length,
    done: plan.tasks.filter((x) => done.has(x.flat)).length,
    uploading: plan.tasks.filter((x) => plannedQueued.has(x.flat)).length,
  };

  const towers = groupTowers(roster);
  const tower =
    towers.find((x) => x.tower === activeTower) ?? towers[0];
  const towerIndex = tower ? towers.indexOf(tower) : -1;
  const towerDue = tower
    ? tower.floors
        .flatMap((f) => f.units)
        .filter((u) => ["due", "random"].includes(stateOf(u.flat)))
        .map((u) => taskByFlat.get(u.flat)!)
        .sort((a, b) => b.probability - a.probability)
    : [];
  // Long single-floor rosters (e.g. H-001…H-200) wrap into rows of ten.
  const facadeRows = tower
    ? tower.floors.flatMap((f) => {
        const rows = [];
        for (let i = 0; i < f.units.length; i += 10)
          rows.push({ floor: i === 0 ? f.floor : undefined, units: f.units.slice(i, i + 10) });
        return rows;
      })
    : [];
  const facadeCols = Math.max(1, ...facadeRows.map((r) => r.units.length));
  // Wings either side of the stair core; on phones a wide floor stays in one row.
  const split = facadeCols > 1 && !(compact && facadeCols > 2);
  const leftCols = split ? Math.ceil(facadeCols / 2) : facadeCols;
  // Tall towers (13–20 floors) use slimmer windows so the facade stays scannable.
  const dense = facadeRows.length > 12;
  const rightCols = facadeCols - leftCols;
  const lastByFlat = new Map<string, ScanRecord>();
  for (const s of records)
    if (s.society === society && (!lastByFlat.has(s.flat) || lastByFlat.get(s.flat)!.createdAt < s.createdAt))
      lastByFlat.set(s.flat, s);
  const daysAgo = (iso: string) =>
    date ? Math.max(0, Math.round((Date.parse(date) - Date.parse(indiaDay(new Date(iso)))) / 86_400_000)) : null;
  const towerDone = tower ? tower.floors.flatMap((f) => f.units).filter((u) => latestToday.has(u.flat)).length : 0;

  const renderWindow = (u: { flat: string }) => {
    const st = stateOf(u.flat);
    const task = taskByFlat.get(u.flat);
    const risk = Math.round((task?.probability ?? 0) * 100);
    const last = lastByFlat.get(u.flat);
    const ago = last ? daysAgo(last.createdAt) : null;
    return (
      <button
        key={u.flat}
        className="window"
        data-state={st === "idle" ? undefined : st}
        data-next={next?.flat === u.flat ? "true" : undefined}
        aria-pressed={selectedFlat === u.flat}
        aria-label={`${u.flat}, ${stateLabel[st]}`}
        style={{
          ...(task && st === "due" ? { "--heat": `${Math.round(10 + task.probability * 38)}%` } : {}),
          ...(dense ? { minHeight: "3.4rem", paddingTop: "0.45rem", paddingBottom: "0.45rem", gap: "0.3rem" } : {}),
        } as React.CSSProperties}
        onClick={() => openFlat(u.flat)}
      >
        <span className="flex items-baseline justify-between gap-2 pr-3">
          <span className="num whitespace-nowrap text-[13px] font-medium sm:text-[15px]">{u.flat}</span>
          {(st === "due" || st === "random") && (
            <span className={`num text-xs ${st === "random" ? "hidden sm:inline" : ""}`}>{st === "random" ? t("Random") : `${risk}%`}</span>
          )}
        </span>
        {st === "due" || st === "random" ? (
          <span className="flex min-w-0 items-center gap-2.5">
            <span className="h-1 w-10 shrink-0 overflow-hidden rounded-full bg-foreground/10 sm:w-14" aria-hidden>
              <span className={`block h-full rounded-full ${st === "random" ? "bg-sky" : "bg-ochre"}`} style={{ width: `${risk}%` }} />
            </span>
            <span className="hidden min-w-0 truncate text-xs opacity-80 sm:inline">{task ? t(task.reason) : ""}</span>
          </span>
        ) : (
          <span className="truncate text-xs opacity-75">
            {st === "idle"
              ? last && ago !== null
                ? (
                    <>
                      <span className="hidden sm:inline">{t("Last checked")} </span>
                      {ago === 0 ? t("today") : `${ago}d ago`}
                    </>
                  )
                : (
                    <>
                      <span className="sm:hidden">{t("Never")}</span>
                      <span className="hidden sm:inline">{t("Never inspected")}</span>
                    </>
                  )
              : st === "uploading"
                ? t("Uploading")
                : statusOf(latestToday.get(u.flat)!).label}
          </span>
        )}
      </button>
    );
  };

  const q = query.trim().toLowerCase().replace(/\s+/g, "");
  const matches = q
    ? roster
        .filter((id) => id.toLowerCase().replace(/[\s-]/g, "").includes(q.replace(/-/g, "")))
        .slice(0, 7)
    : [];
  const pickFromSearch = (id: string) => {
    openFlat(id);
    setQuery("");
  };

  // Walking order: tower, then top floor down, then unit.
  const route = walk.reduce<[string, AuditTask[]][]>((groups, task) => {
    const tw = parseFlat(task.flat).tower;
    const last = groups[groups.length - 1];
    if (last && last[0] === tw) last[1].push(task);
    else groups.push([tw, [task]]);
    return groups;
  }, []);
  function nextOnRoute(current: string) {
    const at = walk.findIndex((task) => task.flat === current);
    const order = [...walk.slice(at + 1), ...walk.slice(0, Math.max(0, at))];
    return order.find((task) => task.flat !== current && !done.has(task.flat) && !plannedQueued.has(task.flat))?.flat;
  }
  const typicalMs = (() => {
    const times = records
      .filter((s) => !s.demo && s.telemetry?.latencyMs)
      .slice(0, 30)
      .map((s) => s.telemetry!.latencyMs)
      .sort((a, b) => a - b);
    return times.length >= 3 ? times[Math.floor(times.length / 2)] : 15_000;
  })();
  const selectedTask = selectedFlat ? taskByFlat.get(selectedFlat) : undefined;
  const selectedState = selectedFlat ? stateOf(selectedFlat) : "idle";
  const selectedUnit = selectedFlat ? parseFlat(selectedFlat) : null;
  const history = selectedFlat
    ? records
        .filter((s) => s.society === society && s.flat === selectedFlat)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 4)
    : [];
  const stateLabel: Record<WindowState, string> = {
    due: t("Due today"),
    random: t("Random check"),
    clear: t("Inspected today"),
    action: t("Needs follow-up"),
    uploading: t("Uploading"),
    idle: t("Not scheduled today"),
  };
  const closeFlat = () => {
    setSelectedFlat(null);
    setSelected(null);
    setFlat("");
    setQr(null);
    start.current = 0;
  };

  const openSettings = () => {
    setLayout(inferLayout(roster));
    setSettings(true);
  };
  const layoutRoster = buildRoster(layout);
  const layoutChanged = layoutRoster.join("\n") !== roster.join("\n");

  // ── Flat panel (sticky aside on desktop, sheet on phones) ────────
  const flatPanel = selectedFlat && (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="eyebrow">
            {selectedUnit?.floor != null
              ? `${t("Tower")} ${selectedUnit.tower} · ${t("Floor")} ${selectedUnit.floor}`
              : `${t("Tower")} ${selectedUnit?.tower}`}
            {!roster.includes(selectedFlat) && ` · ${t("not on roster")}`}
          </p>
          {!compact && (
            <p className="display mt-1 text-5xl leading-none">{selectedFlat}</p>
          )}
        </div>
        <StateChip state={selectedState} label={stateLabel[selectedState]} />
      </div>

      {selectedTask && selectedState !== "clear" && selectedState !== "action" && (
        <div className="rounded-xl bg-card-2 p-4">
          <div className="flex items-baseline justify-between">
            <span className="text-sm text-muted">{t("Contamination risk")}</span>
            <span className="num text-lg">{Math.round(selectedTask.probability * 100)}%</span>
          </div>
          <div className="mt-2.5 flex gap-1" aria-hidden>
            {Array.from({ length: 10 }, (_, i) => (
              <span
                key={i}
                className={`h-1.5 flex-1 rounded-full ${i < Math.round(selectedTask.probability * 10) ? (selectedTask.kind === "random" ? "bg-sky" : "bg-ochre") : "bg-line"}`}
              />
            ))}
          </div>
          <p className="mt-3 text-sm">{t(selectedTask.reason)}</p>
        </div>
      )}

      <fieldset>
        <legend className="field-label">{t("Which bin are you photographing?")}</legend>
        <div className="mt-2.5 flex flex-wrap gap-2" role="radiogroup">
          {STREAMS.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={declared === s}
              onClick={() => setDeclared(s)}
              className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm transition-colors ${declared === s ? "border-foreground bg-foreground text-background" : "border-line-strong hover:border-muted"}`}
            >
              <Swatch stream={s} />
              {streamName(s)}
            </button>
          ))}
        </div>
      </fieldset>

      <div
        className="rounded-xl border border-dashed border-line-strong p-4 text-center transition-colors data-[over=true]:border-brand data-[over=true]:bg-brand-soft"
        onDragOver={(e) => {
          e.preventDefault();
          e.currentTarget.dataset.over = "true";
        }}
        onDragLeave={(e) => delete e.currentTarget.dataset.over}
        onDrop={(e) => {
          e.preventDefault();
          delete e.currentTarget.dataset.over;
          void capture(e.dataTransfer.files?.[0]);
        }}
      >
        <button
          disabled={captureBusy || selectedState === "uploading"}
          onClick={() => input.current?.click()}
          className="primary h-12 w-full text-[0.9375rem]"
        >
          <CameraIcon />
          {captureBusy ? t("Saving photo…") : t("Take or upload photo")}
        </button>
        <p className="mt-3 text-xs leading-relaxed text-muted">
          {t(
            "Opens the camera on a phone, or lets you choose an image on a computer. You can also drop a photo here.",
          )}
        </p>
      </div>

      <div>
        <div className="flex items-center justify-between">
          <p className="eyebrow">{t("Recent inspections")}</p>
          <span className="flex gap-4">
            <Link
              href={`/report?society=${encodeURIComponent(society)}&flat=${encodeURIComponent(selectedFlat ?? "")}`}
              className="text-xs text-muted underline-offset-4 hover:text-foreground hover:underline"
            >
              {t("Flat report")}
            </Link>
            <button className="text-xs text-muted underline-offset-4 hover:text-foreground hover:underline" onClick={() => void makeLabel()}>
              {t("Bin QR label")}
            </button>
          </span>
        </div>
        {qr && (
          <div className="mt-3 flex items-center gap-4 rounded-xl bg-card-2 p-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="h-20 w-20 rounded-md bg-white" src={qr.image} alt="Bin identity QR code" />
            <div className="min-w-0 space-y-2 text-sm">
              <p className="font-medium">{qr.label}</p>
              <a href={qr.image} download="bincheck-label.png" className="secondary min-h-0 py-1.5">
                {t("Download")}
              </a>
            </div>
          </div>
        )}
        {history.length ? (
          <ul className="mt-2 divide-y divide-line">
            {history.map((s) => {
              const st = statusOf(s);
              return (
                <li key={s.id}>
                  <Link href={`/scan/${s.id}`} className="flex items-center gap-3 py-2.5 text-sm hover:text-brand">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${toneBg[st.tone]}`} />
                    <span className="flex-1">{st.label}</span>
                    <span className="num text-xs text-muted">{s.createdAt.slice(5, 10).split("-").reverse().join("/")}</span>
                    <span aria-hidden className="text-muted">→</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="mt-2 text-sm text-muted">{t("No previous inspections")}</p>
        )}
      </div>
    </div>
  );

  const nextCard = next ? (
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1">
        <p className="eyebrow">{t("Next stop")}</p>
        <p className="display mt-1 text-3xl leading-none">{next.flat}</p>
        <p className="mt-1.5 truncate text-sm text-muted">{t(next.reason)}</p>
      </div>
      <button className="primary shrink-0" onClick={() => openFlat(next.flat)}>
        {t("Open")}
      </button>
    </div>
  ) : (
    <div>
      <p className="eyebrow">{t("Next stop")}</p>
      <p className="display mt-1 text-2xl">
        {plan.tasks.length ? t("Round complete") : ready ? t("Add households in round settings.") : t("Loading round…")}
      </p>
    </div>
  );

  return (
    <div className="space-y-6 sm:space-y-8">
      {/* ── Header ─────────────────────────────────────────────────── */}
      <header className="grid items-end gap-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-10">
        <div className="min-w-0">
          <p className="eyebrow flex flex-wrap items-center gap-x-3 gap-y-1">
            <span suppressHydrationWarning>{dateLabel}</span>
            <span className="inline-flex items-center gap-1.5">
              <span className={`h-1.5 w-1.5 rounded-full ${online ? "bg-brand" : "bg-signal"}`} />
              {online ? t("Online") : t("Offline")}
            </span>
          </p>
          <div className="mt-2 flex items-center justify-between gap-4">
            <h1 className="text-4xl leading-none sm:text-[3.5rem]">{t("Today's round")}</h1>
            <button className="secondary h-10 w-10 shrink-0 px-0 sm:hidden" aria-label={t("Round settings")} onClick={() => openSettings()}>
              <svg aria-hidden viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
                <path d="M4 7h9M19 7h1M4 17h3M13 17h7" />
                <circle cx="16" cy="7" r="2.5" />
                <circle cx="10" cy="17" r="2.5" />
              </svg>
            </button>
          </div>
          <p className="mt-3 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
            <span className="text-foreground">{society}</span>
            <span aria-hidden>·</span>
            <span>
              {towers.length} {t("towers")} · {roster.length} {t("flats")}
            </span>
            {isSample && (
              <>
                <span aria-hidden>·</span>
                <button
                  className="text-ochre underline-offset-4 hover:underline"
                  onClick={() => {
                    persistSettings(DEFAULT_SOCIETY, "", budget);
                    openSettings();
                  }}
                >
                  {t("Demo data")} — {t("Set up your society")}
                </button>
              </>
            )}
          </p>
        </div>
        <div className="panel flex items-center gap-5 p-3 sm:gap-6 sm:p-4">
          <ProgressDial
            segments={plan.tasks.map((x) => stateOf(x.flat))}
            done={counts.done}
            total={plan.tasks.length}
            label={t("inspected")}
          />
          <dl className="grid flex-1 grid-cols-2 gap-x-5 gap-y-2.5 text-sm sm:flex-none sm:gap-x-8">
            <Legend tone="bg-ochre" label={t("Due")} value={counts.due} />
            <Legend tone="border border-dashed border-sky" label={t("Random")} value={counts.random} />
            <Legend tone="bg-brand" label={t("Done")} value={counts.done} />
            <Legend tone="bg-muted" label={t("Uploading")} value={counts.uploading} />
          </dl>
          <span aria-hidden className="hidden h-12 w-px bg-line sm:block" />
          <button className="secondary hidden h-11 w-11 shrink-0 px-0 sm:inline-flex" aria-label={t("Round settings")} title={t("Round settings")} onClick={() => openSettings()}>
            <svg aria-hidden viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round">
              <path d="M4 7h9M19 7h1M4 17h3M13 17h7" />
              <circle cx="16" cy="7" r="2.5" />
              <circle cx="10" cy="17" r="2.5" />
            </svg>
          </button>
        </div>
      </header>

      {error && (
        <p role="alert" className="flex items-center justify-between gap-4 rounded-xl border border-signal/30 bg-signal-soft px-4 py-3 text-sm text-signal">
          {error}
          <button className="text-xs underline" onClick={() => setError("")}>
            {t("Dismiss")}
          </button>
        </p>
      )}

      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => void capture(e.target.files?.[0])}
      />
      <input
        ref={bulkInput}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => {
          const picked = pickedFromInput(e.target.files);
          e.target.value = "";
          if (picked.length) setBulkFiles(picked);
        }}
      />
      <input
        ref={folderInput}
        type="file"
        multiple
        className="hidden"
        {...({ webkitdirectory: "", directory: "" } as object)}
        onChange={(e) => {
          const picked = pickedFromInput(e.target.files);
          const any = !!e.target.files?.length;
          e.target.value = "";
          if (any) setBulkFiles(picked);
        }}
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_23rem] lg:items-start xl:grid-cols-[minmax(0,1fr)_26rem] xl:gap-8">
        <div className="min-w-0 space-y-6">
          {/* ── Search + skyline ─────────────────────────────────── */}
          <section className="panel p-4 sm:p-5" aria-label={t("Society")}>
            <div className="relative">
              <svg aria-hidden viewBox="0 0 20 20" width="16" height="16" className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <circle cx="9" cy="9" r="5.5" />
                <path d="m13.5 13.5 3 3" />
              </svg>
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value.slice(0, 20))}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && query.trim()) pickFromSearch(matches[0] ?? query.trim().toUpperCase());
                  if (e.key === "Escape") setQuery("");
                }}
                placeholder={t("Find a flat")}
                aria-label={t("Find a flat")}
                className="field mt-0 rounded-full py-2.5 pl-10"
              />
              {q && (
                <ul className="absolute inset-x-0 top-full z-30 mt-2 overflow-hidden rounded-xl border border-line-strong bg-card shadow-2xl shadow-black/40">
                  {matches.map((id) => {
                    const st = stateOf(id);
                    return (
                      <li key={id}>
                        <button onClick={() => pickFromSearch(id)} className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-card-2">
                          <span className="num w-20 font-medium">{id}</span>
                          <span className="flex-1 text-muted">{stateLabel[st]}</span>
                          <span className="pip" data-state={st === "idle" ? undefined : st} />
                        </button>
                      </li>
                    );
                  })}
                  {!roster.some((id) => id.toLowerCase() === query.trim().toLowerCase()) && (
                    <li>
                      <button onClick={() => pickFromSearch(query.trim().toUpperCase())} className="flex w-full items-center gap-3 border-t border-line px-4 py-2.5 text-left text-sm hover:bg-card-2">
                        <span className="text-brand">+</span>
                        <span>
                          {t("Inspect")} <span className="num font-medium">{query.trim().toUpperCase()}</span>{" "}
                          <span className="text-muted">({t("not on roster")})</span>
                        </span>
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </div>

            {towers.length > 0 && (
              <div className="-mx-1 mt-4 flex items-end justify-around gap-1 overflow-x-auto px-1 pb-1 pt-3 sm:gap-2" role="tablist" aria-label={t("Tower")}>
                {towers.map((tw) => {
                  const active = tw.tower === tower?.tower;
                  const units = tw.floors.flatMap((f) => f.units);
                  const due = units.filter((u) => ["due", "random"].includes(stateOf(u.flat))).length;
                  const rows = tw.floors.length > 1 ? tw.floors : chunk(units, 10).map((u) => ({ floor: null, units: u }));
                  return (
                    <button
                      key={tw.tower}
                      role="tab"
                      aria-selected={active}
                      title={`${t("Tower")} ${tw.tower} · ${due} ${t("due")}`}
                      onClick={() => setActiveTower(tw.tower)}
                      className={`group flex min-w-[3.75rem] max-w-[8rem] flex-1 flex-col items-center gap-2.5 rounded-2xl px-2 pb-2.5 pt-3 transition-colors ${active ? "bg-card-2 ring-1 ring-line-strong" : "hover:bg-card-2/60"}`}
                    >
                      <span className="flex origin-bottom flex-col items-center transition-transform duration-200 ease-out group-hover:scale-[1.18]">
                        <span aria-hidden className={`h-2 w-px ${active ? "bg-muted" : "bg-line-strong"}`} />
                        <span className={`flex flex-col gap-[3px] rounded-t-lg border-x border-t px-[5px] pb-[5px] pt-[6px] ${active ? "border-muted bg-background/60" : "border-line-strong bg-background/30"}`}>
                          {rows.slice(0, 20).map((f, i) => (
                            <span key={i} className="flex justify-center gap-[3px]">
                              {f.units.slice(0, 10).map((u) => {
                                const st = stateOf(u.flat);
                                return <span key={u.flat} className="pip" style={rows.length > 12 ? { width: 6, height: 6 } : undefined} data-state={st === "idle" ? undefined : st} />;
                              })}
                            </span>
                          ))}
                        </span>
                      </span>
                      <span className="flex flex-col items-center leading-none">
                        <span className={`font-display text-lg font-semibold ${active ? "text-foreground" : "text-muted group-hover:text-foreground"}`}>{tw.tower}</span>
                        <span className={`num mt-1 text-[10px] ${due ? "text-ochre" : "text-muted/60"}`}>{due ? `${due} ${t("due")}` : "—"}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Phone: next stop sits above the building */}
          {compact && (
            <section className="panel space-y-4 divide-y divide-line p-4 [&>*+*]:pt-4">
              {nextCard}
              <NoticesCard records={isSample ? today : records.filter((s) => s.society === society && (indiaDay(new Date(s.createdAt)) === date || !s.noticeSentAt))} day={date} onUpdate={(scan) => setRecords((old) => old.map((r) => r.id === scan.id ? scan : r))} />
            </section>
          )}

          {/* ── Run analysis: photos taken earlier, one or many ────── */}
          <section
            aria-labelledby="run-analysis"
            data-over={dropOver || undefined}
            className="panel flex flex-wrap items-center gap-x-6 gap-y-3 p-4 transition-colors data-[over=true]:border-brand data-[over=true]:bg-brand-soft sm:p-5"
            onDragOver={(e) => {
              if (![...e.dataTransfer.types].includes("Files")) return;
              e.preventDefault();
              setDropOver(true);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node)) setDropOver(false);
            }}
            onDrop={async (e) => {
              e.preventDefault();
              setDropOver(false);
              setBulkFiles(await pickedFromDrop(e.dataTransfer));
            }}
          >
            <div className="min-w-[14rem] flex-1">
              <h2 id="run-analysis" className="text-lg font-medium">{t("Run analysis")}</h2>
              <p className="mt-0.5 text-sm text-muted">
                {t("Took photos earlier? Add one, several or a whole folder. Each photo is matched to a flat for you to check, then analysed in the background.")}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button className="secondary" onClick={() => bulkInput.current?.click()}>
                <svg aria-hidden viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
                  <circle cx="9" cy="10" r="1.6" />
                  <path d="m20.5 16-5-5-8 8.5" />
                </svg>
                {t("Choose photos")}
              </button>
              <button className="secondary hidden sm:inline-flex" onClick={() => folderInput.current?.click()}>
                <svg aria-hidden viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
                </svg>
                {t("Choose folder")}
              </button>
              <span className="hidden text-xs text-muted lg:inline">{t("or drop them here")}</span>
            </div>
          </section>

          {/* ── Facade of the selected tower ─────────────────────── */}
          {tower ? (
            <section className="panel overflow-hidden" aria-label={`${t("Tower")} ${tower.tower}`}>
              <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-4 sm:items-center sm:px-6">
                <div className="flex min-w-0 flex-wrap items-baseline gap-x-6 gap-y-2">
                  <h2 className="display text-3xl">
                    {t("Tower")} {tower.tower}
                  </h2>
                  <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm sm:gap-x-5">
                    {(
                      [
                        [t("Floors"), tower.floors.filter((f) => f.floor !== null).length || facadeRows.length],
                        [t("flats"), tower.size],
                        [t("Due"), towerDue.length],
                        [t("Done"), towerDone],
                      ] as const
                    ).map(([k, v]) => (
                      <div key={k} className="flex items-baseline gap-1.5">
                        <dd className="num text-foreground">{v}</dd>
                        <dt className="text-muted">{k.toLowerCase()}</dt>
                      </div>
                    ))}
                  </dl>
                </div>
                <div className="flex gap-1">
                  <Link
                    href={`/report?society=${encodeURIComponent(society)}&tower=${encodeURIComponent(tower.tower)}`}
                    className="secondary mr-1 h-9 min-h-0 px-3 text-sm"
                  >
                    {t("Report")}
                  </Link>
                  {[-1, 1].map((d) => (
                    <button
                      key={d}
                      disabled={towerIndex + d < 0 || towerIndex + d >= towers.length}
                      onClick={() => setActiveTower(towers[towerIndex + d].tower)}
                      className="secondary h-9 w-9 min-h-0 p-0 disabled:opacity-30"
                      aria-label={d < 0 ? "Previous tower" : "Next tower"}
                    >
                      <svg aria-hidden viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d={d < 0 ? "M12 5l-5 5 5 5" : "M8 5l5 5-5 5"} />
                      </svg>
                    </button>
                  ))}
                </div>
              </div>

              {towerDue.length > 0 && (
                <div className="flex items-center gap-3 overflow-x-auto border-b border-line px-4 py-3 sm:px-6">
                  <span className="eyebrow shrink-0">{t("Due today")}</span>
                  {towerDue.map((task) => (
                    <button
                      key={task.flat}
                      onClick={() => openFlat(task.flat)}
                      className={`inline-flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 text-sm transition-colors ${selectedFlat === task.flat ? "border-foreground" : "border-line-strong hover:border-muted"}`}
                    >
                      <span className={`h-2 w-2 rounded-full ${task.kind === "random" ? "border border-dashed border-sky" : "bg-ochre"}`} />
                      <span className="num">{task.flat}</span>
                      <span className="num text-xs text-muted">{Math.round(task.probability * 100)}%</span>
                    </button>
                  ))}
                </div>
              )}

              {/* Cross-section: west wing · stair core with floor number · east wing */}
              <div className="px-3 pb-5 pt-6 sm:px-6">
                <div aria-hidden className="mx-auto h-2.5 w-28 rounded-t-md border-x border-t border-line-strong" />
                <div className="rounded-t-2xl border-x border-t border-line-strong bg-background/40 px-2 pb-2 pt-3 sm:px-4 sm:pt-4">
                  {facadeRows.map((row, i) => (
                    <div key={i} className={`grid gap-2 py-1 sm:gap-3 ${dense ? "" : "sm:py-1.5"} ${rightCols ? "grid-cols-[minmax(0,1fr)_2.25rem_minmax(0,1fr)] sm:grid-cols-[minmax(0,1fr)_3.5rem_minmax(0,1fr)]" : "grid-cols-[2.25rem_minmax(0,1fr)] sm:grid-cols-[3.5rem_minmax(0,1fr)]"}`}>
                      {!rightCols && (
                        <div className="flex items-center justify-center border-r border-dashed border-line">
                          <span className="num text-xs text-muted">
                            {row.floor === undefined || row.floor === null ? "" : row.floor === 0 ? "G" : row.floor}
                          </span>
                        </div>
                      )}
                      <div className="grid gap-2 sm:gap-3" style={{ gridTemplateColumns: `repeat(${leftCols}, minmax(0, 1fr))` }}>
                        {row.units.slice(0, leftCols).map(renderWindow)}
                      </div>
                      {rightCols > 0 && (
                        <>
                          <div className="flex items-center justify-center border-x border-dashed border-line">
                            <span className="num text-xs text-muted">
                              {row.floor === undefined || row.floor === null ? "" : row.floor === 0 ? "G" : row.floor}
                            </span>
                          </div>
                          <div className="grid gap-2 sm:gap-3" style={{ gridTemplateColumns: `repeat(${rightCols}, minmax(0, 1fr))` }}>
                            {row.units.slice(leftCols).map(renderWindow)}
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
                <div aria-hidden className="h-px bg-line-strong" />
                <p className="mt-3 text-center text-xs text-muted">{t("Tap any window in the building to open a flat.")}</p>
              </div>
            </section>
          ) : (
            <section className="panel p-10 text-center text-sm text-muted">
              {ready ? t("Add households in round settings.") : t("Loading round…")}
            </section>
          )}
        </div>

        {/* ── Flat panel (desktop) ───────────────────────────────── */}
        {!compact && (
          <aside className="panel p-5 lg:sticky lg:top-24 xl:p-6" aria-live="polite">
            {selectedFlat ? (
              <>
                <button onClick={closeFlat} className="ghost -mr-2 -mt-2 float-right h-8 w-8 min-h-0 p-0" aria-label={t("Dismiss")}>
                  <svg aria-hidden viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                    <path d="M5 5l10 10M15 5L5 15" />
                  </svg>
                </button>
                {flatPanel}
              </>
            ) : (
              <div className="space-y-6">
                {nextCard}
                <NoticesCard records={isSample ? today : records.filter((s) => s.society === society && (indiaDay(new Date(s.createdAt)) === date || !s.noticeSentAt))} day={date} onUpdate={(scan) => setRecords((old) => old.map((r) => r.id === scan.id ? scan : r))} />
                {route.length > 0 && (
                  <div>
                    <div className="flex items-baseline justify-between">
                      <p className="eyebrow">{t("Today's route")}</p>
                      <p className="num text-xs text-muted">
                        {counts.done}/{plan.tasks.length}
                      </p>
                    </div>
                    <p className="mt-1 text-xs text-muted">{t("Ordered tower by tower, top floor down.")}</p>
                    <ol className="relative mt-4 space-y-4 border-l border-line pl-4">
                      {route.map(([tw, tasks]) => (
                        <li key={tw}>
                          <button onClick={() => setActiveTower(tw)} className="eyebrow -ml-[1.4rem] flex items-center gap-2 hover:text-foreground">
                            <span className={`h-2.5 w-2.5 rounded-full border-2 ${tw === tower?.tower ? "border-foreground bg-foreground" : "border-line-strong bg-card"}`} />
                            {t("Tower")} {tw}
                          </button>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {tasks.map((task) => {
                              const st = stateOf(task.flat);
                              return (
                                <button
                                  key={task.flat}
                                  onClick={() => openFlat(task.flat)}
                                  className={`num inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors ${st === "clear" ? "bg-brand-soft text-brand" : st === "action" ? "bg-signal-soft text-signal" : st === "uploading" ? "bg-card-2 text-muted" : st === "random" ? "border border-dashed border-sky/60 text-foreground hover:bg-sky-soft" : "bg-ochre-soft text-foreground hover:bg-ochre/25"} ${next?.flat === task.flat ? "ring-1 ring-ochre" : ""}`}
                                >
                                  {(st === "clear" || st === "action") && <span aria-hidden>✓</span>}
                                  {task.flat}
                                </button>
                              );
                            })}
                          </div>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}
                <p className="border-t border-line pt-4 text-xs text-muted">
                  {t("Tap any window in the building to open a flat.")}
                </p>
              </div>
            )}
          </aside>
        )}
      </div>

      {/* ── Flat panel (phone) ───────────────────────────────────── */}
      {compact && (
        <Sheet open={!!selectedFlat} onClose={closeFlat} title={selectedFlat ?? ""}>
          {flatPanel || <span />}
        </Sheet>
      )}

      {/* ── Photo quality warning ────────────────────────────────── */}
      <Sheet
        open={!!qualityCheck}
        onClose={() => {
          if (qualityCheck) URL.revokeObjectURL(qualityCheck.photo.url);
          setQualityCheck(null);
        }}
        title={t("Check this photo")}
        description={t("The analysis may not be able to read it.")}
        footer={
          <>
            <button
              className="ghost mr-auto"
              onClick={() => {
                const pending = qualityCheck;
                setQualityCheck(null);
                if (pending) void capture(undefined, pending);
              }}
            >
              {t("Use anyway")}
            </button>
            <button
              className="primary"
              onClick={() => {
                if (qualityCheck) URL.revokeObjectURL(qualityCheck.photo.url);
                setQualityCheck(null);
                input.current?.click();
              }}
            >
              <CameraIcon />
              {t("Retake photo")}
            </button>
          </>
        }
      >
        {qualityCheck && (
          <div className="flex gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qualityCheck.photo.url} alt="" className="h-28 w-28 shrink-0 rounded-xl object-cover" />
            <ul className="space-y-2 text-sm">
              {qualityCheck.problems.map((p) => (
                <li key={p} className="flex gap-2">
                  <span aria-hidden className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-ochre" />
                  {
                    {
                      dark: t("Too dark — turn on a light or use the flash."),
                      bright: t("Overexposed — avoid direct sunlight or flash glare."),
                      blurry: t("Blurry — hold the phone still above the bin."),
                      flat: t("Very low contrast — the bin contents are hard to see."),
                    }[p]
                  }
                </li>
              ))}
            </ul>
          </div>
        )}
      </Sheet>

      {/* ── Round settings ───────────────────────────────────────── */}
      <Sheet
        open={settings}
        onClose={() => setSettings(false)}
        title={t("Round settings")}
        footer={
          <button className="primary" onClick={() => setSettings(false)}>
            {t("Save")}
          </button>
        }
      >
        <div className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
            <label className="field-label">
              {t("Society")}
              <input value={society} maxLength={60} onChange={(e) => persistSettings(e.target.value, "", budget)} list="societies" className="field" />
              <datalist id="societies">
                {[...new Set([DEFAULT_SOCIETY, SAMPLE_SOCIETY, ...records.map((s) => s.society)])].map((s) => (
                  <option key={s} value={s} />
                ))}
              </datalist>
            </label>
            <label className="field-label">
              {t("Inspections per day")}
              <input
                type="number"
                min={1}
                max={200}
                value={budget}
                onChange={(e) => persistSettings(society, rosterText, Math.max(1, Math.min(200, Number(e.target.value) || 1)))}
                className="field num"
              />
            </label>
          </div>
          <fieldset className="rounded-xl border border-line p-4">
            <legend className="field-label px-1">{t("Building layout")}</legend>
            <div className="grid gap-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div className="space-y-3">
                <Stepper label={t("Towers")} value={layout.towers} limits={LAYOUT_LIMITS.towers} onChange={(v) => setLayout({ ...layout, towers: v })} />
                <Stepper label={t("Floors")} value={layout.floors} limits={LAYOUT_LIMITS.floors} onChange={(v) => setLayout({ ...layout, floors: v })} />
                <Stepper label={t("Flats per floor")} value={layout.perFloor} limits={LAYOUT_LIMITS.perFloor} onChange={(v) => setLayout({ ...layout, perFloor: v })} />
              </div>
              {/* Live preview of one tower */}
              <div className="flex flex-col items-center gap-2" aria-hidden>
                <span className="flex flex-col gap-[2px] rounded-t-md border-x border-t border-line-strong px-1.5 pb-1.5 pt-2">
                  {Array.from({ length: layout.floors }, (_, f) => (
                    <span key={f} className="flex justify-center gap-[2px]">
                      {Array.from({ length: layout.perFloor }, (_, u) => (
                        <span key={u} className="pip" style={{ width: 6, height: 6 }} data-state={f === 2 && u === 0 ? "due" : undefined} />
                      ))}
                    </span>
                  ))}
                </span>
                <span className="num text-[11px] text-muted">× {layout.towers}</span>
              </div>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
              <p className="text-xs text-muted">
                <span className="num text-foreground">{layoutRoster.length}</span> {t("flats")} · {layoutRoster[0]} – {layoutRoster.at(-1)}
              </p>
              <button
                className="secondary min-h-0 py-1.5"
                disabled={!layoutChanged}
                onClick={() => persistSettings(society, layoutRoster.join("\n"), budget)}
              >
                {layoutChanged ? t("Apply layout") : t("Applied")}
              </button>
            </div>
          </fieldset>
          <label className="field-label">
            <span className="flex items-baseline justify-between">
              {t("Household roster")}
              <span className="text-xs font-normal text-muted">{t("Or paste your own, one flat per line.")}</span>
            </span>
            <textarea value={rosterText} placeholder={roster.slice(0, 5).join("\n")} rows={5} onChange={(e) => persistSettings(society, e.target.value, budget)} className="field num text-sm" />
          </label>
          <button className="ghost -ml-3" onClick={() => persistSettings(society, GENERIC_ROSTER.join("\n"), budget)}>
            {t("Use example roster")}
          </button>
        </div>
      </Sheet>

      <ActivityTray typicalMs={typicalMs} online={online} />
      <BulkUpload
        files={bulkFiles}
        slots={remaining}
        roster={roster}
        onClose={() => setBulkFiles(null)}
        onSubmit={captureMany}
      />
    </div>
  );
}

function chunk<T>(list: T[], size: number) {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function Swatch({ stream }: { stream: Stream }) {
  return <span aria-hidden className="inline-block h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STREAM_INFO[stream].color }} />;
}

function Legend({ tone, label, value }: { tone: string; label: string; value: number }) {
  return (
    <div className="flex min-w-[5.75rem] items-center gap-2 sm:min-w-[6.25rem]">
      <span aria-hidden className={`h-2.5 w-2.5 shrink-0 rounded-[3px] ${tone}`} />
      <dt className="text-muted">{label}</dt>
      <dd className="num ml-auto pl-2">{value}</dd>
    </div>
  );
}

const CHIP: Record<string, string> = {
  due: "bg-ochre-soft text-ochre",
  random: "bg-sky-soft text-sky",
  clear: "bg-brand-soft text-brand",
  action: "bg-signal-soft text-signal",
  uploading: "bg-card-2 text-muted",
  idle: "bg-card-2 text-muted",
};
function StateChip({ state, label }: { state: string; label: string }) {
  return <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${CHIP[state]}`}>{label}</span>;
}

/** Ring with one segment per planned bin, coloured by its state today. */
function ProgressDial({ segments, done, total, label }: { segments: string[]; done: number; total: number; label: string }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  const n = Math.max(segments.length, 1);
  const gap = Math.min(3, (c / n) * 0.35);
  const len = c / n - gap;
  const colour: Record<string, string> = {
    clear: "var(--brand)",
    action: "var(--signal)",
    uploading: "var(--muted)",
    due: "var(--line-strong)",
    random: "var(--line-strong)",
    idle: "var(--line-strong)",
  };
  return (
    <div className="relative h-[76px] w-[76px] shrink-0" role="img" aria-label={`${done} / ${total} ${label}`}>
      <svg viewBox="0 0 76 76" className="h-full w-full -rotate-90">
        {segments.length === 0 && <circle cx="38" cy="38" r={r} fill="none" stroke="var(--line-strong)" strokeWidth="6" />}
        {segments.map((s, i) => (
          <circle
            key={i}
            cx="38"
            cy="38"
            r={r}
            fill="none"
            stroke={colour[s]}
            strokeWidth="6"
            strokeDasharray={`${len} ${c - len}`}
            strokeDashoffset={-i * (c / n)}
          />
        ))}
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className="font-display text-xl font-semibold">{done}</span>
        <span className="num mt-0.5 text-[10px] text-muted">/ {total}</span>
      </span>
    </div>
  );
}

function CameraIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
      <circle cx="12" cy="13" r="3.5" />
    </svg>
  );
}

function Stepper({ label, value, limits, onChange }: { label: string; value: number; limits: readonly [number, number]; onChange: (v: number) => void }) {
  const [min, max] = limits;
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-sm">
        {label} <span className="num text-xs text-muted">{min}–{max}</span>
      </span>
      <span className="flex items-center rounded-full border border-line-strong">
        <button type="button" className="h-8 w-8 rounded-full text-lg leading-none text-muted hover:text-foreground disabled:opacity-30" disabled={value <= min} onClick={() => onChange(value - 1)} aria-label={`${label} −`}>
          −
        </button>
        <span className="num w-7 text-center text-sm" aria-live="polite">{value}</span>
        <button type="button" className="h-8 w-8 rounded-full text-lg leading-none text-muted hover:text-foreground disabled:opacity-30" disabled={value >= max} onClick={() => onChange(value + 1)} aria-label={`${label} +`}>
          +
        </button>
      </span>
    </div>
  );
}
