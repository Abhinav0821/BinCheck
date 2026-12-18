"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useLang } from "@/components/LangProvider";
import { STREAM_INFO } from "@/lib/rules";
import type { ScanRecord } from "@/lib/store";

const SERIES = "#257de0";
const TARGET = 0.1; // 10% contamination: the level most composting and MRF operators accept

function weekStart(iso: string) {
  const d = new Date(iso);
  const day = (d.getDay() + 6) % 7; // Monday = 0
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - day);
  return d.toISOString().slice(0, 10);
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export default function Dashboard() {
  const { t } = useLang();
  const [scans, setScans] = useState<ScanRecord[] | null>(null);
  const [society, setSociety] = useState<string>("");
  const [showTable, setShowTable] = useState(false);

  useEffect(() => {
    fetch("/api/scans")
      .then((r) => r.json())
      .then((data: ScanRecord[]) => {
        setScans(data);
        const counts = new Map<string, number>();
        data.forEach((s) => counts.set(s.society, (counts.get(s.society) ?? 0) + 1));
        setSociety([...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "");
      });
  }, []);

  const societies = useMemo(() => [...new Set((scans ?? []).map((s) => s.society))].sort(), [scans]);
  const rows = useMemo(() => (scans ?? []).filter((s) => s.society === society), [scans, society]);

  const stats = useMemo(() => {
    const byWeek = new Map<string, { counted: number; wrong: number; bins: number }>();
    const contaminants = new Map<string, { n: number; harm: number }>();
    const byFlat = new Map<string, ScanRecord[]>();
    let safety = 0;
    for (const s of rows) {
      const w = weekStart(s.createdAt);
      const e = byWeek.get(w) ?? { counted: 0, wrong: 0, bins: 0 };
      e.counted += s.score.itemsCounted;
      e.wrong += s.score.itemsWrong;
      e.bins += 1;
      byWeek.set(w, e);
      for (const it of s.items) {
        if (!it.counted || !it.wrong) continue;
        const key = it.label.toLowerCase();
        const c = contaminants.get(key) ?? { n: 0, harm: 0 };
        c.n += 1;
        c.harm = Math.max(c.harm, it.harm);
        contaminants.set(key, c);
        if (it.harm === 3) safety += 1;
      }
      byFlat.set(s.flat, [...(byFlat.get(s.flat) ?? []), s]);
    }
    const weeks = [...byWeek.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([week, e]) => ({
        week,
        label: new Date(week).toLocaleDateString("en-IN", { day: "numeric", month: "short" }),
        rate: e.counted ? e.wrong / e.counted : 0,
        bins: e.bins,
      }));
    const top = [...contaminants.entries()]
      .sort((a, b) => b[1].n - a[1].n)
      .slice(0, 8)
      .map(([label, c]) => ({ label: label.charAt(0).toUpperCase() + label.slice(1), n: c.n, harm: c.harm }));
    const flats = [...byFlat.entries()].map(([flat, list]) => {
      const sorted = [...list].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const half = Math.max(1, Math.floor(sorted.length / 2));
      const rate = (l: ScanRecord[]) => {
        const c = l.reduce((s, x) => s + x.score.itemsCounted, 0);
        return c ? l.reduce((s, x) => s + x.score.itemsWrong, 0) / c : 0;
      };
      const latest = sorted[sorted.length - 1];
      return {
        flat,
        scans: sorted.length,
        before: rate(sorted.slice(0, half)),
        recent: rate(sorted.slice(-half)),
        latest,
      };
    });
    flats.sort((a, b) => b.recent - a.recent || a.flat.localeCompare(b.flat));
    const clean = rows.filter((s) => s.score.itemsWrong === 0).length;
    return { weeks, top, flats, safety, clean };
  }, [rows]);

  if (!scans) return <p className="text-muted">{t("Loading…", "लोड हो रहा है…")}</p>;
  if (scans.length === 0)
    return (
      <div className="space-y-3">
        <h1 className="text-2xl font-semibold">{t("Society dashboard", "सोसाइटी डैशबोर्ड")}</h1>
        <p className="text-muted">
          {t("No scans yet.", "अभी कोई स्कैन नहीं।")}{" "}
          <Link href="/" className="text-brand underline">
            {t("Check the first bin", "पहला बिन जाँचें")}
          </Link>
          {t(", or run `npm run seed` to load sample data.", ", या सैंपल डेटा के लिए `npm run seed` चलाएँ।")}
        </p>
      </div>
    );

  const first = stats.weeks[0];
  const last = stats.weeks[stats.weeks.length - 1];
  const demoShare = rows.filter((r) => r.demo).length / Math.max(rows.length, 1);

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{t("Society dashboard", "सोसाइटी डैशबोर्ड")}</h1>
          <p className="text-sm text-muted">
            {t("Contamination rate = share of counted items found in the wrong bin.", "मिलावट दर = गिनी गई चीज़ों में से कितनी गलत बिन में मिलीं।")}
          </p>
        </div>
        <select
          value={society}
          onChange={(e) => setSociety(e.target.value)}
          className="rounded-md border border-line bg-card px-3 py-2 text-sm"
          aria-label={t("Society", "सोसाइटी")}
        >
          {societies.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>

      {demoShare > 0 && (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {t(
            `${Math.round(demoShare * 100)}% of the records shown are generated sample data, included to demonstrate the trend views. Real scans appear alongside them.`,
            `दिखाए गए ${Math.round(demoShare * 100)}% रिकॉर्ड सैंपल डेटा हैं, ताकि ट्रेंड दिखाया जा सके। असली स्कैन भी साथ में दिखते हैं।`,
          )}
        </p>
      )}

      <section className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Tile label={t("Bins checked", "जाँचे गए बिन")} value={rows.length.toLocaleString("en-IN")} />
        <Tile
          label={t("Contamination, latest week", "मिलावट, पिछला हफ़्ता")}
          value={last ? pct(last.rate) : "—"}
          note={
            first && last && first !== last
              ? t(`from ${pct(first.rate)} in week 1`, `पहले हफ़्ते ${pct(first.rate)} से`)
              : undefined
          }
        />
        <Tile label={t("Perfectly sorted bins", "पूरी तरह सही बिन")} value={pct(stats.clean / Math.max(rows.length, 1))} />
        <Tile label={t("Safety-risk items caught", "पकड़ी गई खतरनाक चीज़ें")} value={String(stats.safety)} note={t("batteries, sharps, diapers…", "बैटरी, सुई, डायपर…")} />
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <Card title={t("Contamination rate by week", "हर हफ़्ते मिलावट दर")} subtitle={t(`Dashed line: ${pct(TARGET)} target`, `डैश लाइन: ${pct(TARGET)} लक्ष्य`)}>
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={stats.weeks} margin={{ top: 10, right: 16, bottom: 0, left: -12 }}>
              <CartesianGrid stroke="#eceee9" vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 12, fill: "#5f665c" }} tickLine={false} axisLine={{ stroke: "#d4d8d0" }} />
              <YAxis tickFormatter={pct} ticks={[0, 0.1, 0.2, 0.3, 0.4, 0.5].filter((v) => v <= Math.max(0.3, Math.ceil(Math.max(...stats.weeks.map((w) => w.rate)) * 10) / 10))} domain={[0, "dataMax"]} allowDataOverflow={false} tick={{ fontSize: 12, fill: "#5f665c" }} tickLine={false} axisLine={false} />
              <ReferenceLine y={TARGET} stroke="#9ca3af" strokeDasharray="4 4" />
              <Tooltip
                formatter={(v) => [pct(Number(v)), t("Contamination", "मिलावट")]}
                labelFormatter={(l, p) => `${t("Week of", "हफ़्ता")} ${l} · ${p?.[0]?.payload?.bins ?? 0} ${t("bins", "बिन")}`}
                contentStyle={{ borderRadius: 8, borderColor: "#e2e5df", fontSize: 13 }}
              />
              <Line isAnimationActive={false} type="monotone" dataKey="rate" stroke={SERIES} strokeWidth={2} dot={{ r: 4, fill: SERIES, stroke: "#fff", strokeWidth: 2 }} activeDot={{ r: 6 }} />
            </LineChart>
          </ResponsiveContainer>
        </Card>

        <Card title={t("Most common wrong items", "सबसे आम गलत चीज़ें")} subtitle={t("Count of times found in the wrong bin", "कितनी बार गलत बिन में मिलीं")}>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={stats.top} layout="vertical" margin={{ top: 0, right: 24, bottom: 0, left: 8 }} barCategoryGap={4}>
              <CartesianGrid stroke="#eceee9" horizontal={false} />
              <XAxis type="number" allowDecimals={false} tick={{ fontSize: 12, fill: "#5f665c" }} tickLine={false} axisLine={false} />
              <YAxis type="category" dataKey="label" width={130} tick={{ fontSize: 12, fill: "#1b1f1a" }} tickLine={false} axisLine={false} />
              <Tooltip
                cursor={{ fill: "rgba(0,0,0,.04)" }}
                formatter={(v, _n, p) => [`${v}× · ${p.payload.harm === 3 ? t("safety risk", "सुरक्षा खतरा") : t("contaminant", "मिलावट")}`, t("Found", "मिला")]}
                contentStyle={{ borderRadius: 8, borderColor: "#e2e5df", fontSize: 13 }}
              />
              <Bar isAnimationActive={false} dataKey="n" fill={SERIES} radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </Card>
      </section>

      <button onClick={() => setShowTable((v) => !v)} className="text-sm font-medium text-brand">
        {showTable ? "▾" : "▸"} {t("Show chart data as a table", "चार्ट का डेटा तालिका में देखें")}
      </button>
      {showTable && (
        <table className="w-full max-w-md text-sm">
          <thead>
            <tr className="text-left text-muted">
              <th className="py-1">{t("Week of", "हफ़्ता")}</th>
              <th>{t("Bins", "बिन")}</th>
              <th>{t("Contamination", "मिलावट")}</th>
            </tr>
          </thead>
          <tbody>
            {stats.weeks.map((w) => (
              <tr key={w.week} className="border-t border-line tabular-nums">
                <td className="py-1">{w.label}</td>
                <td>{w.bins}</td>
                <td>{pct(w.rate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">{t("Households", "घर")}</h2>
        <p className="text-sm text-muted">
          {t(
            "Sorted by recent contamination, so the collector knows whose door to knock on first. Compare the first half of a household's scans with the second.",
            "हाल की मिलावट के हिसाब से क्रम, ताकि पता रहे पहले किसके यहाँ जाना है।",
          )}
        </p>
        <div className="overflow-x-auto rounded-xl border border-line bg-card">
          <table className="w-full text-sm">
            <thead className="text-left text-muted">
              <tr>
                <th className="p-3">{t("Flat", "फ्लैट")}</th>
                <th className="p-3">{t("Scans", "स्कैन")}</th>
                <th className="p-3">{t("Earlier", "पहले")}</th>
                <th className="p-3">{t("Recent", "हाल में")}</th>
                <th className="p-3">{t("Latest bin", "आखिरी बिन")}</th>
              </tr>
            </thead>
            <tbody>
              {stats.flats.slice(0, 25).map((f) => {
                const better = f.recent < f.before - 0.02;
                const worse = f.recent > f.before + 0.02;
                return (
                  <tr key={f.flat} className="border-t border-line tabular-nums">
                    <td className="p-3 font-medium">{f.flat}</td>
                    <td className="p-3">{f.scans}</td>
                    <td className="p-3">{pct(f.before)}</td>
                    <td className="p-3">
                      {pct(f.recent)}{" "}
                      <span className={better ? "text-green-700" : worse ? "text-red-700" : "text-muted"}>
                        {better ? `▼ ${t("better", "बेहतर")}` : worse ? `▲ ${t("worse", "खराब")}` : "→"}
                      </span>
                    </td>
                    <td className="p-3">
                      {f.latest.demo ? (
                        <span className="text-muted">
                          {f.latest.score.grade} · {t(STREAM_INFO[f.latest.declared].name, STREAM_INFO[f.latest.declared].nameHi)}
                        </span>
                      ) : (
                        <Link href={`/scan/${f.latest.id}`} className="text-brand underline">
                          {f.latest.score.grade} · {t(STREAM_INFO[f.latest.declared].name, STREAM_INFO[f.latest.declared].nameHi)}
                        </Link>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-xl border border-line bg-card p-4">
      <p className="text-xs text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {note && <p className="text-xs text-muted">{note}</p>}
    </div>
  );
}

function Card({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-card p-4">
      <h3 className="font-medium">{title}</h3>
      {subtitle && <p className="mb-2 text-xs text-muted">{subtitle}</p>}
      {children}
    </div>
  );
}
