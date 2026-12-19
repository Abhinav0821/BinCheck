"use client";

import Link from "next/link";
import { BenchmarkPanel } from "@/components/BenchmarkPanel";
import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Legend,
  Line,
  LineChart,
} from "recharts";
import { useLang } from "@/components/LangProvider";
import { impactMetrics } from "@/lib/metrics";
import { indiaDay, replayAudits, simulateAuditPolicies } from "@/lib/scheduler";
import { inspectionStatus, isVerified, hasOpenSafetyAlert } from "@/lib/inspection";
import type { ScanRecord } from "@/lib/store";

const pct = (v: number | null) =>
  v === null ? "—" : `${(v * 100).toFixed(1)}%`;
const seconds = (v: number | null) =>
  v === null ? "—" : `${(v / 1000).toFixed(1)}s`;
const week = (iso: string) => {
  const date = new Date(`${indiaDay(new Date(iso))}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
};
export default function Dashboard() {
  const { t } = useLang();
  const [records, setRecords] = useState<ScanRecord[] | null>(null);
  const [society, setSociety] = useState("");
  const [dataset, setDataset] = useState<"live" | "sample">("live");
  const [budget, setBudget] = useState(25);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/scans", { cache: "no-store" })
      .then((r) => {
        if (!r.ok) throw new Error("Could not load inspections.");
        return r.json();
      })
      .then((data: ScanRecord[]) => {
        setRecords(data);
        const live = data.filter((s) => !s.demo);
        setDataset(live.length ? "live" : "sample");
        setSociety((live.length ? live : data)[0]?.society ?? "");
      })
      .catch((e) => setError(e.message));
  }, []);
  const choices = useMemo(
    () => [
      ...new Set(
        (records ?? [])
          .filter((s) => !!s.demo === (dataset === "sample"))
          .map((s) => s.society),
      ),
    ],
    [records, dataset],
  );
  const selected = choices.includes(society) ? society : (choices[0] ?? "");
  const rows = useMemo(
    () =>
      (records ?? []).filter(
        (s) => s.society === selected && !!s.demo === (dataset === "sample"),
      ),
    [records, selected, dataset],
  );
  const stats = useMemo(() => impactMetrics(rows), [rows]);
  const replay = useMemo(
    () => replayAudits(rows, selected, budget),
    [rows, selected, budget],
  );
  const weeks = useMemo(() => {
    const group = new Map<string, ScanRecord[]>();
    for (const s of rows) {
      const key = week(s.createdAt);
      group.set(key, [...(group.get(key) ?? []), s]);
    }
    return [...group.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, list]) => {
        const m = impactMetrics(list);
        return {
          date: date.slice(5),
          observed: m.observedRate === null ? null : m.observedRate * 100,
          random: m.sampleRate === null ? null : m.sampleRate * 100,
          verified: m.verified,
        };
      });
  }, [rows]);
  const simulation = useMemo(() => simulateAuditPolicies(budget), [budget]);
  const followups = rows
    .filter(
      (s) =>
        inspectionStatus(s) === "review" ||
        s.items.some(
          (i, index) => i.wrong && i.counted && !isVerified(s, index),
        ),
    )
    .slice(0, 12);
  const households = useMemo(() => {
    const group = new Map<string, ScanRecord[]>();
    for (const s of rows) group.set(s.flat, [...(group.get(s.flat) ?? []), s]);
    return [...group.entries()]
      .map(([flat, list]) => ({ flat, list, metrics: impactMetrics(list) }))
      .sort(
        (a, b) =>
          b.metrics.unresolvedSafety - a.metrics.unresolvedSafety ||
          b.metrics.repeatedMistakes - a.metrics.repeatedMistakes,
      )
      .slice(0, 20);
  }, [rows]);
  if (error)
    return (
      <p role="alert" className="text-signal">
        {error}
      </p>
    );
  if (!records)
    return (
      <p className="text-muted">
        {t("Loading impact data…", "डेटा लोड हो रहा है…")}
      </p>
    );
  const comparison = [
    {
      name: t("Contaminants", "मिलावट"),
      adaptive: replay.adaptive,
      random: Math.round(replay.random * 10) / 10,
    },
    {
      name: t("Harm points", "हानि अंक"),
      adaptive: replay.adaptiveHarm,
      random: Math.round(replay.randomHarm * 10) / 10,
    },
    {
      name: t("Safety risks", "सुरक्षा खतरे"),
      adaptive: replay.adaptiveSafety,
      random: Math.round(replay.randomSafety * 10) / 10,
    },
  ];
  return (
    <div className="space-y-7">
      <header className="flex flex-wrap items-end justify-between gap-6 border-b border-line pb-8">
        <div>
          <p className="eyebrow">{dataset === "sample" ? t("Sample / simulation", "सैंपल / सिमुलेशन") : t("Live audits", "वास्तविक जाँच")}</p>
          <h1 className="mt-3 text-[2.75rem] sm:text-6xl">
            {t("Prevention & impact", "रोकथाम और प्रभाव")}
          </h1>
          <p className="mt-2 text-muted">
            {t(
              "Track confirmed corrective action, risk and inspection efficiency.",
              "सुधार, जोखिम और जाँच क्षमता मापें।",
            )}
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <select
            aria-label="Dataset"
            className="h-10 cursor-pointer rounded-md border border-line-strong bg-card px-3 pr-8 text-sm"
            value={dataset}
            onChange={(e) => setDataset(e.target.value as "live" | "sample")}
          >
            <option value="live">{t("Live audits", "वास्तविक जाँच")}</option>
            <option value="sample">
              {t("Sample / simulation", "सैंपल / सिमुलेशन")}
            </option>
          </select>
          <select
            aria-label="Society"
            className="h-10 cursor-pointer rounded-md border border-line-strong bg-card px-3 pr-8 text-sm"
            value={selected}
            onChange={(e) => setSociety(e.target.value)}
          >
            {choices.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
          {selected && (
            <Link href={`/report?society=${encodeURIComponent(selected)}`} className="secondary h-10 min-h-0">
              {t("Society report")}
            </Link>
          )}
        </div>
      </header>
      {dataset === "sample" && (
        <p className="flex items-start gap-3 border-l-2 border-ochre pl-4 text-sm text-muted">
          {t(
            "Demonstration data and historical replay. These figures do not establish real-world impact.",
            "सैंपल और सिमुलेशन के आँकड़े वास्तविक प्रभाव का प्रमाण नहीं हैं।",
          )}
        </p>
      )}
      {!rows.length && (
        <div className="panel p-5">
          <p>
            {t(
              "No inspections for this dataset yet.",
              "इस डेटा में अभी जाँच नहीं है।",
            )}
          </p>
          <Link href="/" className="text-brand underline">
            {t("Start collection", "संग्रह शुरू करें")}
          </Link>
        </div>
      )}
      <div className="figures">
        <Tile
          label={t("Contaminants identified", "गलत चीज़ें")}
          value={stats.contaminants.toString()}
          note={`${rows.length} ${t("inspections", "जाँच")}`}
        />
        <Tile
          label={t("Verified diversions", "सुधार की पुष्टि")}
          value={stats.verified.toString()}
          note={t("Collector-attested", "कर्मचारी द्वारा पुष्टि")}
        />
        <Tile
          label={t("Open safety alerts", "सुरक्षा खतरे बाकी")}
          value={String(stats.unresolvedSafety)}
          note={`${stats.verifiedSafety} ${t("resolved", "हल")}`}
        />
        <Tile
          label={t("Correction success", "सुधार दर")}
          value={pct(stats.success)}
          note={`${stats.reported} ${t("resident-reported", "निवासी द्वारा सूचित")}`}
        />
        <Tile
          label={t("Visible contamination", "दिख रही मिलावट")}
          value={pct(stats.observedRate)}
          note={`${stats.validSize} ${t("review-complete audits", "पूर्ण जाँच")}`}
        />
        <Tile
          label={t("Random sample contamination", "यादृच्छिक नमूना मिलावट")}
          value={pct(stats.sampleRate)}
          note={`${stats.sampleSize} ${t("random audits", "यादृच्छिक जाँच")}`}
        />
        <Tile
          label={t("Measured mass contamination", "वजन से मिलावट")}
          value={pct(stats.weightRate)}
          note={`${stats.weightAudits} ${t("weighed audits", "वजन जाँच")}`}
        />
        <Tile
          label={t("Review required", "समीक्षा ज़रूरी")}
          value={String(stats.reviewRequired)}
          note={`${stats.repeatedMistakes} ${t("repeated household/stream mistakes", "बार-बार गलतियाँ")}`}
        />
      </div>
      <section className="grid gap-5 lg:grid-cols-2">
        <article className="panel p-5 space-y-3">
          <h2 className="display text-3xl">
            {t("Contamination trends", "मिलावट का रुझान")}
          </h2>
          <p className="text-xs text-muted">
            {t(
              "Visible item counts, weekly. Random sample is the more representative estimate; incomplete inspections are excluded.",
              "साप्ताहिक दिख रही चीज़ें। यादृच्छिक नमूना अधिक प्रतिनिधि है।",
            )}
          </p>
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={weeks}>
              <CartesianGrid stroke="var(--line)" vertical={false} />
              <XAxis dataKey="date" fontSize={11} tick={{ fill: "var(--muted)" }} stroke="var(--line-strong)" tickLine={false} />
              <YAxis unit="%" fontSize={11} tick={{ fill: "var(--muted)" }} stroke="var(--line-strong)" tickLine={false} />
              <Tooltip formatter={(v) => `${Number(v).toFixed(1)}%`} contentStyle={TOOLTIP} cursor={{ fill: "var(--card-2)", stroke: "var(--line-strong)" }} />
              <Legend iconType="circle" iconSize={8} formatter={(v) => <span style={{ color: "var(--muted)", fontSize: 12 }}>{v}</span>} />
              <Line
                type="monotone"
                dataKey="observed"
                name={t("All valid audits", "सभी जाँच")}
                stroke="var(--muted)"
                strokeWidth={2}
                connectNulls={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="random"
                name={t("Random audits", "यादृच्छिक जाँच")}
                stroke="var(--brand)"
                strokeWidth={3}
                connectNulls={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </article>
        <article className="panel p-5 space-y-3">
          <div className="flex justify-between gap-2 items-start">
            <div>
              <h2 className="display text-3xl">
                {t("Adaptive vs random", "अनुकूली बनाम यादृच्छिक")}
              </h2>
              <p className="text-xs text-muted">
                {t(
                  "Historical replay, same inspection budget",
                  "समान जाँच सीमा, ऐतिहासिक सिमुलेशन",
                )}
              </p>
            </div>
            <label className="text-xs text-muted">
              {t("Daily budget", "दैनिक सीमा")}
              <input
                className="field w-20"
                type="number"
                min={1}
                max={25}
                value={budget}
                onChange={(e) =>
                  setBudget(
                    Math.max(1, Math.min(25, Number(e.target.value) || 1)),
                  )
                }
              />
            </label>
          </div>
          <ResponsiveContainer width="100%" height={230}>
            <BarChart data={comparison} barGap={4}>
              <CartesianGrid stroke="var(--line)" vertical={false} />
              <XAxis dataKey="name" fontSize={11} tick={{ fill: "var(--muted)" }} stroke="var(--line-strong)" tickLine={false} />
              <YAxis fontSize={11} tick={{ fill: "var(--muted)" }} stroke="var(--line-strong)" tickLine={false} />
              <Tooltip contentStyle={TOOLTIP} cursor={{ fill: "var(--card-2)", stroke: "var(--line-strong)" }} />
              <Legend iconType="circle" iconSize={8} formatter={(v) => <span style={{ color: "var(--muted)", fontSize: 12 }}>{v}</span>} />
              <Bar
                dataKey="adaptive"
                name={t("Adaptive", "अनुकूली")}
                fill="var(--brand)"
                radius={[5, 5, 0, 0]}
                isAnimationActive={false}
              />
              <Bar
                dataKey="random"
                name={t("Uniform random (expected)", "यादृच्छिक (अनुमान)")}
                fill="var(--line-strong)"
                radius={[5, 5, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
          <p className="text-xs text-muted">
            {replay.inspections}{" "}
            {t("matched inspection slots across", "समान जाँच स्लॉट")}{" "}
            {replay.days}{" "}
            {t(
              "days. Uses only preceding days as history and restricts comparison to observed households; excludes incomplete audits. This is a replay of detections, not prevention.",
              "दिन। केवल पहले का इतिहास और देखे गए घर शामिल हैं।",
            )}
          </p>
        </article>
      </section>
      <section className="panel p-5 space-y-3">
        <div className="flex flex-wrap justify-between gap-2">
          <div>
            <h2 className="display text-3xl">
              {t("200-household policy simulation", "200 घरों की सिमुलेशन")}
            </h2>
            <p className="text-sm text-muted">
              {simulation.days} {t("simulated days", "सिमुलेशन दिन")} ·{" "}
              {simulation.slots}{" "}
              {t("equal slots per policy", "समान जाँच स्लॉट")}
            </p>
          </div>
          <span className="eyebrow self-start rounded-sm border border-ochre/40 px-2 py-1 text-ochre">
            {t("Synthetic outcomes", "कृत्रिम परिणाम")}
          </span>
        </div>
        <div className="figures md:!grid-cols-2">
          <Tile
            label={t("Adaptive contaminants found", "अनुकूली मिलावट")}
            value={String(simulation.adaptive)}
            note={`${simulation.adaptiveSafety} ${t("safety incidents", "सुरक्षा खतरे")}`}
          />
          <Tile
            label={t("Random contaminants found", "यादृच्छिक मिलावट")}
            value={String(simulation.uniform)}
            note={`${simulation.uniformSafety} ${t("safety incidents", "सुरक्षा खतरे")}`}
          />
        </div>
        <p className="text-xs text-muted">
          {t(
            "Both policies inspect the same number of households on identical generated daily outcomes. The adaptive scheduler learns only from its own past inspections. Assumed stationary household risks; this is a simulation, not observed waste diversion.",
            "समान कृत्रिम परिणाम और समान जाँच बजट। प्रत्येक नीति केवल अपनी पिछली जाँच से सीखती है।",
          )}
        </p>
      </section>
      <BenchmarkPanel />
      <section>
        <h2 className="display mb-4 text-3xl">
          {t("Operational performance", "कार्य क्षमता")}
        </h2>
        <div className="figures">
          <Tile
            label={t("Median capture interaction", "मध्य फोटो समय")}
            value={seconds(stats.interactionMedian)}
            note={`${stats.interactionCount} ${t("measured captures", "फोटो")}`}
          />
          <Tile
            label={t("AI latency median / P95", "AI मध्य / P95 समय")}
            value={`${seconds(stats.medianLatency)} / ${seconds(stats.p95Latency)}`}
            note={`${stats.latencyCount} ${t("measured audits", "जाँच")}`}
          />
          <Tile
            label={t("Estimated cost per audit", "प्रति जाँच अनुमानित खर्च")}
            value={
              stats.meanCost === null ? t("Unavailable", "उपलब्ध नहीं") : `$${stats.meanCost.toFixed(4)}`
            }
            note={stats.meanCost === null ? t("Provider pricing unavailable", "प्रदाता की कीमत उपलब्ध नहीं") : `${stats.costCount} ${t("priced audits", "लागत जाँच")} · ${t("List-rate estimate", "सूची दर अनुमान")}`}
          />
          <Tile
            label={t("Mean AI tokens per audit", "प्रति जाँच औसत AI टोकन")}
            value={stats.meanTokens === null ? "—" : stats.meanTokens.toLocaleString()}
            note={`${stats.tokenCount} ${t("measured audits", "जाँच")}`}
          />
          <Tile
            label={t("Contaminants per inspection", "प्रति जाँच गलत चीज़ें")}
            value={stats.yield === null ? "—" : stats.yield.toFixed(2)}
          />
        </div>
      </section>
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="panel p-5">
          <h2 className="display mb-4 text-3xl">
            {t("Follow-up required", "फिर जाँच ज़रूरी")}
          </h2>
          {!followups.length && (
            <p className="text-muted text-sm">
              {t("No open follow-ups", "कोई बाकी नहीं")}
            </p>
          )}
          {followups.map((s) => (
            <Link
              className="flex justify-between gap-3 py-3 border-b last:border-0 border-line text-sm"
              href={`/scan/${s.id}`}
              key={s.id}
            >
              <span className="font-semibold">
                {s.flat} · {new Date(s.createdAt).toLocaleDateString("en-IN")}
              </span>
              <span className="text-brand">
                {inspectionStatus(s) === "review"
                  ? `${t("Review", "समीक्षा")}${hasOpenSafetyAlert(s) ? ` · ${t("Safety alert")}` : ""}`
                  : `${s.score.itemsWrong} ${t("contaminants", "गलत चीज़ें")}`}{" "}
                →
              </span>
            </Link>
          ))}
        </section>
        <section className="panel p-5">
          <h2 className="display mb-4 text-3xl">
            {t("Household patterns", "घर की गलतियाँ")}
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted">
                  <th>{t("Flat", "फ्लैट")}</th>
                  <th>{t("Audits", "जाँच")}</th>
                  <th>{t("Repeat types", "दोहराव")}</th>
                  <th>{t("Open risks", "खतरे")}</th>
                </tr>
              </thead>
              <tbody>
                {households.map((h) => (
                  <tr key={h.flat} className="border-t border-line">
                    <td className="py-2 font-semibold">{h.flat}</td>
                    <td>{h.list.length}</td>
                    <td>{h.metrics.repeatedMistakes}</td>
                    <td>{h.metrics.unresolvedSafety}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
function Tile({
  label,
  value,
  note,
}: {
  label: string;
  value: string;
  note?: string;
}) {
  return (
    <div className="px-5 py-5">
      <p className="eyebrow">{label}</p>
      <p className="display mt-3 text-[2.5rem] leading-none">{value}</p>
      {note && <p className="mt-2 text-xs text-muted">{note}</p>}
    </div>
  );
}

const TOOLTIP = {
  background: "var(--card)",
  border: "1px solid var(--line-strong)",
  borderRadius: 12,
  color: "var(--foreground)",
  fontSize: 12,
};
