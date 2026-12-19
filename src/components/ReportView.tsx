"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useLang } from "./LangProvider";
import { buildReport, outcomeOf, reportCsv, type Outcome } from "@/lib/report";
import { STREAM_INFO } from "@/lib/rules";
import { isVerified, hasSafetyAlert } from "@/lib/inspection";
import type { ScanRecord } from "@/lib/store";

const RANGES: { days: number | null; label: string }[] = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
  { days: null, label: "All time" },
];
const TONE: Record<Outcome, string> = {
  clear: "var(--brand)",
  correction: "var(--ochre)",
  review: "var(--muted)",
  safety: "var(--signal)",
};

export function ReportView() {
  const { t, lang } = useLang();
  const params = useSearchParams();
  const [records, setRecords] = useState<ScanRecord[] | null>(null);
  const [error, setError] = useState("");
  const [savedSociety, setSavedSociety] = useState<string | null>(null);
  const tower = params.get("tower") ?? undefined;
  const flat = params.get("flat") ?? undefined;
  const daysParam = params.get("days");
  const [days, setDays] = useState<number | null>(daysParam === "all" ? null : Number(daysParam) || 30);

  useEffect(() => {
    try {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read the collector's saved society once
      setSavedSociety(JSON.parse(localStorage.getItem("bincheck-collector-v2") ?? "{}").society ?? null);
    } catch {}
    fetch("/api/scans", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("Could not load inspections."))))
      .then(setRecords)
      .catch((e: Error) => setError(e.message));
  }, []);

  const society = params.get("society") ?? savedSociety ?? records?.[0]?.society ?? "";
  const report = useMemo(
    () => (records ? buildReport(records, { society, tower, flat, days }) : null),
    [records, society, tower, flat, days],
  );

  const locale = lang === "en" ? "en-GB" : `${lang}-IN`;
  const fmtDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
  const fmtAt = (iso: string) => new Date(iso).toLocaleString(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
  const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)}%`);
  const outcomeLabel: Record<Outcome, string> = {
    clear: t("Clear to collect"),
    correction: t("Correction needed"),
    review: t("Review required"),
    safety: t("Safety alert"),
  };
  const levelLabel = flat ? t("Flat report") : tower ? t("Tower report") : t("Society report");
  const title = flat ? `${t("Flat")} ${flat}` : tower ? `${t("Tower")} ${tower}` : society;

  function downloadCsv() {
    if (!report) return;
    const blob = new Blob([reportCsv(report)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `bincheck-${(flat ?? tower ?? society).replace(/[^\w-]+/g, "-").toLowerCase()}-${report.to}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const back = flat || tower ? "/" : "/dashboard";
  return (
    <div className="mx-auto max-w-4xl space-y-5">
      {/* Toolbar: never printed */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link href={back} className="ghost -ml-3">
          <span aria-hidden>←</span> {t("Back")}
        </Link>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-full border border-line p-0.5" role="radiogroup" aria-label={t("Period")}>
            {RANGES.map((r) => (
              <button
                key={r.label}
                role="radio"
                aria-checked={days === r.days}
                onClick={() => setDays(r.days)}
                className={`rounded-full px-3 py-1.5 text-sm transition-colors ${days === r.days ? "bg-foreground text-background" : "text-muted hover:text-foreground"}`}
              >
                {t(r.label)}
              </button>
            ))}
          </div>
          <button className="secondary" onClick={downloadCsv} disabled={!report?.rows.length}>
            CSV
          </button>
          <button className="primary" onClick={() => window.print()} disabled={!report}>
            {t("Save as PDF")}
          </button>
        </div>
      </div>
      <p className="no-print -mt-2 text-right text-xs text-muted">{t("In the print window, choose “Save as PDF”.")}</p>

      {error && <p role="alert" className="text-signal">{error}</p>}
      {!report && !error && <div className="panel h-96 animate-pulse" />}

      {report && (
        <article data-theme="light" className="report-paper panel space-y-8 bg-background p-6 text-foreground sm:p-10">
          <header className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
            <div>
              <p className="eyebrow">BinCheck · {levelLabel}</p>
              <h1 className="mt-2 text-4xl">{title}</h1>
              {(flat || tower) && <p className="mt-1 text-muted">{society}</p>}
            </div>
            <div className="text-right text-sm text-muted">
              <p>{report.from ? `${fmtDay(report.from)} – ${fmtDay(report.to)}` : t("All time")}</p>
              <p className="text-xs">{t("Generated")} {fmtAt(new Date().toISOString())}</p>
            </div>
          </header>

          {report.rows.some((r) => r.demo) && <p className="rounded-lg bg-ochre-soft p-3 text-sm">{t("Sample data — simulated results, not measured impact.", "नमूना डेटा — सिमुलेटेड परिणाम, वास्तविक प्रभाव नहीं।")}</p>}
          {report.rows.length === 0 ? (
            <p className="py-16 text-center text-muted">{t("No inspections in this period.")}</p>
          ) : (
            <>
              <section className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line sm:grid-cols-5">
                {(
                  [
                    [t("Inspections"), report.summary.inspections, `${report.summary.households} ${report.summary.households === 1 ? t("household") : t("households")}`],
                    [t("Clean bins"), pct(report.summary.cleanRate), `${report.summary.clear} ${t("clear")}`],
                    [t("Correction needed"), report.summary.correction, `${report.summary.itemsWrong} ${t("items")}`],
                    [t("Safety alerts"), report.summary.safetyAlerts, `${report.summary.review} ${t("under review")}`],
                    [t("Fixes verified"), report.summary.fixesVerified, t("by collectors")],
                  ] as const
                ).map(([k, v, sub]) => (
                  <div key={k} className="bg-background p-4 last:col-span-2 sm:last:col-span-1">
                    <p className="text-xs text-muted">{k}</p>
                    <p className="num mt-1 text-2xl">{v}</p>
                    <p className="mt-0.5 text-xs text-muted">{sub}</p>
                  </div>
                ))}
              </section>

              {report.groups.length > 0 && (
                <section>
                  <h2 className="eyebrow mb-3">{report.level === "society" ? t("By tower") : t("By flat")}</h2>
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="border-b border-line text-left text-xs text-muted">
                        <th className="py-2 font-normal">{report.level === "society" ? t("Tower") : t("Flat")}</th>
                        <th className="py-2 text-right font-normal">{t("Inspections")}</th>
                        <th className="py-2 pl-4 font-normal">{t("Clean bins")}</th>
                        <th className="py-2 pl-3 text-right font-normal">{t("Corrections")}</th>
                        <th className="py-2 pl-3 text-right font-normal">{t("Safety")}</th>
                        <th className="hidden py-2 text-right font-normal sm:table-cell print:table-cell">{t("Last inspected")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.groups.map((g) => (
                        <tr key={g.key} className="border-b border-line">
                          <td className="num whitespace-nowrap py-2.5 pr-2 font-medium">
                            {report.level === "society" ? (
                              <Link className="hover:underline" href={`/report?society=${encodeURIComponent(society)}&tower=${g.key}&days=${days ?? "all"}`}>{g.key}</Link>
                            ) : (
                              <Link className="hover:underline" href={`/report?society=${encodeURIComponent(society)}&flat=${g.key}&days=${days ?? "all"}`}>{g.key}</Link>
                            )}
                          </td>
                          <td className="num py-2.5 text-right">{g.inspections}</td>
                          <td className="py-2.5 pl-4">
                            <span className="flex items-center gap-2">
                              <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-line sm:block print:block" aria-hidden>
                                <span className="block h-full rounded-full bg-brand" style={{ width: pct(g.cleanRate) === "—" ? 0 : pct(g.cleanRate) }} />
                              </span>
                              <span className="num">{pct(g.cleanRate)}</span>
                            </span>
                          </td>
                          <td className="num py-2.5 text-right">{g.correction}</td>
                          <td className={`num py-2.5 text-right ${g.safetyAlerts ? "text-signal" : ""}`}>{g.safetyAlerts}</td>
                          <td className="num hidden py-2.5 text-right text-muted sm:table-cell print:table-cell">{g.lastAt ? fmtAt(g.lastAt) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
              )}

              {report.level === "flat" && (
                <section>
                  <h2 className="eyebrow mb-3">{t("Inspection history")}</h2>
                  <ul className="divide-y divide-line border-y border-line">
                    {report.rows.map((r) => {
                      const o = outcomeOf(r);
                      const wrong = r.items.map((item, index) => ({ item, index })).filter(({ item }) => !item.excluded && item.counted && item.wrong);
                      return (
                        <li key={r.id} className="flex gap-4 py-3">
                          {r.image ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={`/api/images/${r.image.file}`} alt="" className="h-16 w-16 shrink-0 rounded-lg object-cover" onError={(e) => (e.currentTarget.style.display = "none")} />
                          ) : null}
                          <div className="min-w-0 flex-1 text-sm">
                            <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
                              <span className="num font-medium">{fmtAt(r.createdAt)}</span>
                              <span className="text-muted">{t(STREAM_INFO[r.declared].name)}</span>
                              <span className="inline-flex items-center gap-1.5">
                                <span className="h-2 w-2 rounded-full" style={{ background: TONE[o] }} />
                                {outcomeLabel[o]}
                                {o === "review" && hasSafetyAlert(r) && <span className="text-signal"> · {t("Safety alert")}</span>}
                              </span>
                            </p>
                            {wrong.length > 0 && (
                              <ul className="mt-1.5 space-y-0.5 text-muted">
                                {wrong.map(({ item, index }) => (
                                  <li key={index}>
                                    {item.label} → {t(STREAM_INFO[item.belongs_to].name)}
                                    {isVerified(r, index) && <span className="ml-2 text-brand">✓ {t("verified")}</span>}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {report.topItems.length > 0 && (
                <section>
                  <h2 className="eyebrow mb-3">{t("Most common mistakes")}</h2>
                  <ol className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
                    {report.topItems.map((i) => (
                      <li key={`${i.label}|${i.stream}`} className="flex items-baseline justify-between gap-3 border-b border-dashed border-line pb-1.5">
                        <span>
                          {i.label} <span className="text-muted">→ {t(STREAM_INFO[i.stream].name)}</span>
                        </span>
                        <span className="num">{i.count}×</span>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
            </>
          )}

          <footer className="border-t border-line pt-4 text-xs leading-relaxed text-muted">
            {t("Clean bins is the share of judged inspections with nothing in the wrong bin. Inspections under review are excluded until a person checks them. Results come from photo analysis and collector corrections.")}
          </footer>
        </article>
      )}
    </div>
  );
}
