"use client";
import { useEffect, useState } from "react";
import { useLang } from "./LangProvider";
interface Metrics {
  mode: string;
  n: number;
  contaminantPhotoPrecision: number | null;
  contaminantPhotoRecall: number | null;
  regionPrecision: number | null;
  regionRecall: number | null;
  review: number;
  falseClear: number;
  safetyRecall: number | null;
  safetyTotal: number;
  safetyPhotoRecall?: number | null;
  safetyPhotos?: number;
  actionRecall?: number | null;
  meanInputTokens?: number | null;
  meanOutputTokens?: number | null;
  medianLatencyMs: number | null;
  p95LatencyMs: number | null;
  meanCalls: number | null;
  estimatedCostPerAuditUsd: number | null;
}
interface ModelComparison {
  photos: Record<string, number>;
  systems: {
    name: string;
    heldout: { f1: number | null; falseClear: number; medianMs: number };
    household: { f1: number | null };
    safety: { safetyCaught: number; safetyN: number; falseClear: number };
  }[];
}
interface Report {
  model: string;
  benchmarkImages: number;
  matched: number;
  evaluatedAt: string;
  results: Metrics[];
  note: string;
  cohorts?: { development: Metrics[]; safetyChallenge: Metrics[] };
  modelComparison?: ModelComparison;
}
const pct = (v: number | null) =>
  v == null ? "—" : `${(v * 100).toFixed(1)}%`;
const time = (v: number | null) =>
  v == null ? "—" : `${(v / 1000).toFixed(2)}s`;
export function BenchmarkPanel() {
  const { t } = useLang();
  const [report, setReport] = useState<Report | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [cohort, setCohort] = useState<
    "all" | "development" | "safetyChallenge"
  >("all");
  const shown =
    report &&
    (cohort === "all"
      ? report.results
      : (report.cohorts?.[cohort] ?? report.results));
  useEffect(() => {
    fetch("/api/benchmark", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then(setReport)
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, []);
  const metrics: { label: string; get: (m: Metrics) => string }[] = [
    {
      label: t("Photo precision", "फोटो प्रिसीजन"),
      get: (m) => pct(m.contaminantPhotoPrecision),
    },
    {
      label: t("Photo recall", "फोटो रिकॉल"),
      get: (m) => pct(m.contaminantPhotoRecall),
    },
    {
      label: t("Region precision (IoU ≥ 0.3)", "क्षेत्र प्रिसीजन"),
      get: (m) => pct(m.regionPrecision),
    },
    {
      label: t("Region recall (IoU ≥ 0.3)", "क्षेत्र रिकॉल"),
      get: (m) => pct(m.regionRecall),
    },
    {
      label: t("Human reviews required", "मानव समीक्षा"),
      get: (m) => String(m.review),
    },
    {
      label: t("False clear decisions", "गलत साफ़ निर्णय"),
      get: (m) => String(m.falseClear),
    },
    {
      label: t("Safety region recall", "खतरा क्षेत्र रिकॉल"),
      get: (m) => `${pct(m.safetyRecall)} (${m.safetyTotal} regions)`,
    },
    {
      label: t("Safety photo recall", "खतरा फोटो रिकॉल"),
      get: (m) =>
        `${pct(m.safetyPhotoRecall ?? null)} (${m.safetyPhotos ?? 0} photos)`,
    },
    {
      label: t("Contaminant or review recall", "मिलावट या समीक्षा रिकॉल"),
      get: (m) => pct(m.actionRecall ?? null),
    },
    {
      label: t("Mean input / output tokens", "औसत इनपुट / आउटपुट टोकन"),
      get: (m) =>
        `${m.meanInputTokens?.toFixed(0) ?? "—"} / ${m.meanOutputTokens?.toFixed(0) ?? "—"}`,
    },
    {
      label: t("Median / P95 latency", "मध्य / P95 समय"),
      get: (m) => `${time(m.medianLatencyMs)} / ${time(m.p95LatencyMs)}`,
    },
    {
      label: t("Model calls per photo", "प्रति फोटो AI कॉल"),
      get: (m) => m.meanCalls?.toFixed(2) ?? "—",
    },
    {
      label: t("Estimated cost per photo", "प्रति फोटो अनुमानित लागत"),
      get: (m) =>
        m.estimatedCostPerAuditUsd == null
          ? "—"
          : `$${m.estimatedCostPerAuditUsd.toFixed(4)}`,
    },
  ];
  return (
    <section className="panel p-5 space-y-3">
      <h2 className="display text-3xl">
        {t("Real-photo vision benchmark", "वास्तविक फोटो बेंचमार्क")}
      </h2>
      {!loaded ? (
        <p className="text-sm text-muted">
          {t("Loading measurements…", "डेटा लोड…")}
        </p>
      ) : !report ? (
        <p className="text-sm text-muted">
          {t(
            "Run the reproducible benchmark to measure the two pipelines.",
            "दोनों AI पाइपलाइन का बेंचमार्क चलाएँ।",
          )}
        </p>
      ) : (
        <>
          <p className="text-sm text-muted">
            {report.model} · {report.matched}/{report.benchmarkImages}{" "}
            {t("paired public research images", "जोड़ीदार शोध फोटो")} ·{" "}
            {new Date(report.evaluatedAt).toLocaleDateString("en-IN")}
          </p>
          {report.cohorts && (
            <label className="field-label max-w-sm">
              {t("Evaluation cohort", "मूल्यांकन समूह")}
              <select
                className="field"
                value={cohort}
                onChange={(e) => setCohort(e.target.value as typeof cohort)}
              >
                <option value="all">
                  {t("All matched photographs", "सभी फोटो")}
                </option>
                <option value="development">
                  {t("Development set (repeated after tuning)", "विकास सेट")}
                </option>
                <option value="safetyChallenge">
                  {t(
                    "Safety challenge (counterfactual dry stream)",
                    "सुरक्षा चुनौती",
                  )}
                </option>
              </select>
            </label>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted">
                  <th className="py-2">{t("Metric", "माप")}</th>
                  {shown?.map((m) => (
                    <th key={m.mode} className="py-2">
                      {m.mode === "baseline"
                        ? t("Single-pass baseline", "एक AI जाँच")
                        : t("Enhanced pipeline", "उन्नत AI")}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {metrics.map((metric) => (
                  <tr key={metric.label} className="border-t border-line">
                    <td className="py-2">{metric.label}</td>
                    {shown?.map((m) => (
                      <td
                        key={m.mode}
                        className="py-2 tabular-nums font-medium"
                      >
                        {metric.get(m)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-xs text-muted">
            {t(
              "A review without a confirmed alert counts as a missed automated alert. Action recall counts either an alert or mandatory review. The 30-photo development set was re-evaluated after pipeline tuning. Safety challenge photos use a counterfactual dry-bin scenario. Region annotations are approximate.",
              "समीक्षा अलग दिखाई जाती है। यह बेंचमार्क वास्तविक प्रभाव नहीं मापता।",
            )}{" "}
            <a
              className="text-brand underline"
              href="https://doi.org/10.48436/27k90-dvw73"
            >
              TU Wien SmartTrashCan dataset
            </a>
            .
          </p>
          {report.modelComparison && (
            <div className="border-t border-line pt-4 space-y-3">
              <h3 className="display text-2xl">{t("Held-out model comparison", "अलग परीक्षण मॉडल तुलना")}</h3>
              <p className="text-sm text-muted">{report.modelComparison.photos.heldout} {t("held-out photos", "अलग परीक्षण फोटो")} · {report.modelComparison.photos.household} {t("household photos", "घरेलू फोटो")} · {report.modelComparison.photos.safety} {t("safety cases", "सुरक्षा मामले")}</p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-muted"><th className="py-2">{t("Metric", "माप")}</th>{report.modelComparison.systems.map((s) => <th key={s.name} className="py-2">{s.name}{s.name === "gemini-helium" && <span className="block text-xs text-brand">{t("Selected model", "चुना गया मॉडल")}</span>}</th>)}</tr></thead>
                  <tbody>
                    {([
                      [t("Held-out F1", "परीक्षण F1"), (s: ModelComparison["systems"][number]) => s.heldout.f1?.toFixed(3) ?? "—"],
                      [t("False clear decisions", "गलत साफ़ निर्णय"), (s: ModelComparison["systems"][number]) => s.heldout.falseClear],
                      [t("Median AI latency", "मध्य AI समय"), (s: ModelComparison["systems"][number]) => time(s.heldout.medianMs)],
                      [t("Household F1", "घरेलू F1"), (s: ModelComparison["systems"][number]) => s.household.f1?.toFixed(3) ?? "—"],
                      [t("Safety cases detected", "पहचाने गए सुरक्षा मामले"), (s: ModelComparison["systems"][number]) => `${s.safety.safetyCaught}/${s.safety.safetyN}`],
                      [t("Safety cases incorrectly cleared", "गलत साफ़ सुरक्षा मामले"), (s: ModelComparison["systems"][number]) => `${s.safety.falseClear}/${s.safety.safetyN}`],
                    ] as const).map(([label, get]) => <tr key={label} className="border-t border-line"><td className="py-2">{label}</td>{report.modelComparison!.systems.map((s) => <td key={s.name} className="py-2 tabular-nums font-medium">{get(s)}</td>)}</tr>)}
                  </tbody>
                </table>
              </div>
              <p className="text-xs text-muted">{t("Small, partly Austrian-household dataset. Safety cases include challenge photos assigned to a dry-bin scenario. Helium was retained after the paired comparison; the F1 improvement from Pro was inconclusive on the selection sample.", "यह छोटा परीक्षण समूह है। सुरक्षा फोटो में काल्पनिक सूखे बिन के उदाहरण हैं। चयन के लिए Helium रखा गया।")}</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
