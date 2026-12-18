"use client";

import { useState } from "react";
import { HARM_LABEL, STREAM_INFO, type ScoredItem } from "@/lib/rules";
import type { ScanRecord } from "@/lib/store";
import { useLang } from "./LangProvider";

const HARM_HI: Record<number, string> = { 1: "मामूली", 2: "पूरा लोड खराब करता है", 3: "सुरक्षा खतरा" };
const GRADE_COLOR: Record<string, string> = {
  A: "bg-green-600",
  B: "bg-lime-600",
  C: "bg-amber-500",
  D: "bg-orange-600",
  F: "bg-red-600",
};

function itemColor(i: ScoredItem) {
  if (!i.counted) return "#9ca3af";
  return i.wrong ? "#dc2626" : "#16a34a";
}

export function ResultView({ scan, showShare = true }: { scan: ScanRecord; showShare?: boolean }) {
  const { t } = useLang();
  const [hover, setHover] = useState<number | null>(null);
  const [showCorrect, setShowCorrect] = useState(false);
  const declared = STREAM_INFO[scan.declared];
  const wrong = scan.items
    .map((it, idx) => ({ it, idx }))
    .filter(({ it }) => it.wrong && it.counted)
    .sort((a, b) => b.it.harm - a.it.harm);
  const correct = scan.items.map((it, idx) => ({ it, idx })).filter(({ it }) => !it.wrong && it.counted);
  const unsure = scan.items.map((it, idx) => ({ it, idx })).filter(({ it }) => !it.counted);
  const s = scan.score;

  const shareUrl = typeof window !== "undefined" ? `${window.location.origin}/scan/${scan.id}` : "";
  const shareText =
    s.itemsWrong === 0
      ? `BinCheck: Flat ${scan.flat}'s ${declared.name} bin is perfectly segregated today. Thank you! ${shareUrl}`
      : `BinCheck: Flat ${scan.flat}'s ${declared.name} bin had ${s.itemsWrong} item(s) in the wrong bin today. See what to fix: ${shareUrl}`;

  return (
    <div className="grid gap-6 lg:grid-cols-[1.15fr_1fr]">
      <section className="space-y-3">
        {scan.image ? (
          <figure className="relative overflow-hidden rounded-xl border border-line bg-black">
            {/* eslint-disable-next-line @next/next/no-img-element -- boxes are positioned over the exact pixels Claude saw */}
            <img
              src={`/api/images/${scan.image.file}`}
              alt={t(`Photo of the ${declared.name} bin from flat ${scan.flat}`, `फ्लैट ${scan.flat} के ${declared.nameHi} बिन की फोटो`)}
              className="block w-full"
            />
            {scan.items.map((it, idx) => {
              const [x1, y1, x2, y2] = it.box;
              const W = scan.image!.width;
              const H = scan.image!.height;
              const active = hover === idx;
              return (
                <div
                  key={idx}
                  onMouseEnter={() => setHover(idx)}
                  onMouseLeave={() => setHover(null)}
                  className="absolute rounded-sm transition-shadow"
                  style={{
                    left: `${(x1 / W) * 100}%`,
                    top: `${(y1 / H) * 100}%`,
                    width: `${((x2 - x1) / W) * 100}%`,
                    height: `${((y2 - y1) / H) * 100}%`,
                    border: `${active ? 3 : 2}px ${it.counted ? "solid" : "dashed"} ${itemColor(it)}`,
                    boxShadow: active ? "0 0 0 9999px rgba(0,0,0,.35)" : undefined,
                    zIndex: active ? 10 : it.wrong ? 5 : 1,
                  }}
                >
                  {(it.wrong || active) && (
                    <span
                      className="absolute -top-px left-0 max-w-[12rem] -translate-y-full truncate rounded-t px-1.5 py-0.5 text-[11px] font-medium text-white"
                      style={{ background: itemColor(it) }}
                    >
                      {idx + 1}. {it.label}
                    </span>
                  )}
                </div>
              );
            })}
          </figure>
        ) : (
          <div className="grid aspect-[4/3] place-items-center rounded-xl border border-dashed border-line text-sm text-muted">
            {t("Sample record: no photo stored", "सैंपल रिकॉर्ड: फोटो नहीं है")}
          </div>
        )}
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
          <Legend color="#dc2626" label={t("Wrong bin", "गलत बिन")} />
          <Legend color="#16a34a" label={t("Correct", "सही")} />
          <Legend color="#9ca3af" dashed label={t("Not sure, not scored", "पक्का नहीं, गिना नहीं")} />
        </p>
      </section>

      <section className="space-y-5">
        <div className="flex items-center gap-4 rounded-xl border border-line bg-card p-4">
          <div className={`grid h-16 w-16 shrink-0 place-items-center rounded-full text-3xl font-bold text-white ${GRADE_COLOR[s.grade]}`}>
            {s.grade}
          </div>
          <div className="min-w-0">
            <p className="text-sm text-muted">
              {t("Flat", "फ्लैट")} {scan.flat} · {t(declared.name, declared.nameHi)} · {new Date(scan.createdAt).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}
              {scan.demo && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[11px] text-amber-800">{t("sample data", "सैंपल डेटा")}</span>}
            </p>
            <p className="text-2xl font-semibold tabular-nums">
              {s.score}
              <span className="text-base font-normal text-muted">/100</span>
            </p>
            <p className="text-sm">
              {s.itemsWrong === 0
                ? t("No items in the wrong bin.", "कोई चीज़ गलत बिन में नहीं है।")
                : t(
                    `${s.itemsWrong} of ${s.itemsCounted} items are in the wrong bin (${Math.round(s.contaminationRate * 100)}% contamination).`,
                    `${s.itemsCounted} में से ${s.itemsWrong} चीज़ें गलत बिन में हैं (${Math.round(s.contaminationRate * 100)}% मिलावट)।`,
                  )}
            </p>
          </div>
        </div>

        {(scan.summary_en || scan.summary_hi) && (
          <p className="rounded-lg bg-brand/5 p-3 text-sm leading-relaxed">{t(scan.summary_en, scan.summary_hi)}</p>
        )}

        {wrong.length > 0 && (
          <div>
            <h3 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">{t("What to fix", "क्या ठीक करें")}</h3>
            <ul className="space-y-2">
              {wrong.map(({ it, idx }) => (
                <ItemRow key={idx} it={it} idx={idx} onHover={setHover} />
              ))}
            </ul>
          </div>
        )}

        {correct.length > 0 && (
          <div>
            <button className="text-sm font-medium text-brand" onClick={() => setShowCorrect((v) => !v)}>
              {showCorrect ? "▾" : "▸"} {t(`${correct.length} items in the right bin`, `${correct.length} चीज़ें सही बिन में`)}
            </button>
            {showCorrect && (
              <ul className="mt-2 space-y-1 text-sm">
                {correct.map(({ it, idx }) => (
                  <li key={idx} onMouseEnter={() => setHover(idx)} onMouseLeave={() => setHover(null)} className="text-muted">
                    {idx + 1}. {it.label} <span className="text-xs">({it.material})</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {unsure.length > 0 && (
          <p className="text-xs text-muted">
            {t("Not scored because the photo was unclear:", "फोटो साफ़ नहीं थी, इसलिए नहीं गिना:")} {unsure.map(({ it }) => it.label).join(", ")}
          </p>
        )}

        {showShare && (
          <div className="flex flex-wrap gap-2 border-t border-line pt-4">
            <a
              href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
              target="_blank"
              rel="noreferrer"
              className="rounded-md bg-[#1f9d55] px-3 py-2 text-sm font-medium text-white"
            >
              {t("Send to resident on WhatsApp", "WhatsApp पर निवासी को भेजें")}
            </a>
            <button
              onClick={() => navigator.clipboard.writeText(shareUrl)}
              className="rounded-md border border-line bg-card px-3 py-2 text-sm"
            >
              {t("Copy link", "लिंक कॉपी करें")}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}

function ItemRow({ it, idx, onHover }: { it: ScoredItem; idx: number; onHover: (i: number | null) => void }) {
  const { t } = useLang();
  const target = STREAM_INFO[it.belongs_to];
  return (
    <li
      onMouseEnter={() => onHover(idx)}
      onMouseLeave={() => onHover(null)}
      className="rounded-lg border border-line bg-card p-3"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="font-medium">
          {idx + 1}. {it.label}
        </p>
        <span
          className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${
            it.harm === 3 ? "bg-red-100 text-red-800" : it.harm === 2 ? "bg-orange-100 text-orange-800" : "bg-gray-100 text-gray-700"
          }`}
        >
          {it.harm === 3 ? "⚠ " : ""}
          {t(HARM_LABEL[it.harm], HARM_HI[it.harm])}
        </span>
      </div>
      <p className="mt-1 text-sm">
        <span className="text-muted">{t("Belongs in", "सही जगह")}: </span>
        <span className="font-medium" style={{ color: target.color }}>
          {t(target.name, target.nameHi)}
        </span>
      </p>
      {(it.fix_en || it.fix_hi) && <p className="mt-1 text-sm text-muted">{t(it.fix_en, it.fix_hi)}</p>}
    </li>
  );
}

function Legend({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className="inline-block h-3 w-4 rounded-sm" style={{ border: `2px ${dashed ? "dashed" : "solid"} ${color}` }} />
      {label}
    </span>
  );
}
