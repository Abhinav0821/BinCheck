"use client";

import { useEffect, useState } from "react";
import {
  HARM_LABEL,
  STREAM_INFO,
  STREAMS,
  CONDITIONS,
  type ScoredItem,
  type Stream,
} from "@/lib/rules";
import { inspectionStatus, isVerified, needsReuseReview, hasOpenSafetyAlert } from "@/lib/inspection";
import type { ScanRecord } from "@/lib/store";
import { useLang } from "./LangProvider";

const HARM_HI: Record<number, string> = {
  1: "मामूली",
  2: "मिलावट",
  3: "सुरक्षा खतरा",
};
const CONDITION_LABELS = {
  clean: "Clean",
  food_soiled: "Food-soiled",
  unwrapped: "Unwrapped",
  wrapped: "Wrapped",
  unknown: "Unknown",
};
const CONDITION_HI = {
  clean: "साफ़",
  food_soiled: "खाना लगा है",
  unwrapped: "बिना लपेटे",
  wrapped: "लपेटा हुआ",
  unknown: "अज्ञात",
};
function color(item: ScoredItem) {
  return !item.counted ? "#a1a1aa" : item.wrong ? "#dc2626" : "#22c55e";
}

export function ResultView({
  scan: initial,
  onUpdate,
  showShare = true,
}: {
  scan: ScanRecord;
  onUpdate?: (scan: ScanRecord) => void;
  showShare?: boolean;
}) {
  const { t } = useLang();
  const [scan, setScan] = useState(initial);
  const [origin, setOrigin] = useState("");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser origin is required only after hydration
    setOrigin(window.location.origin);
  }, []);
  const [active, setActive] = useState<number | null>(null);
  const [edit, setEdit] = useState<number | null>(null);
  const [stream, setStream] = useState<Stream>("dry");
  const [condition, setCondition] =
    useState<(typeof CONDITIONS)[number]>("clean");
  const [label, setLabel] = useState("");
  const [showAdd, setShowAdd] = useState(false);
  const [showCorrect, setShowCorrect] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [safe, setSafe] = useState<number | null>(null);
  const [totalMass, setTotalMass] = useState("");
  const [wrongMass, setWrongMass] = useState("");
  const [showMass, setShowMass] = useState(false);
  const status = inspectionStatus(scan);
  const reusePending = needsReuseReview(scan);
  const target = STREAM_INFO[scan.declared];
  const rows = scan.items
    .map((item, index) => ({ item, index }))
    .filter(({ item }) => !item.excluded);
  const flagged = rows
    .filter(({ item }) => !item.counted || item.wrong)
    .sort((a, b) => b.item.harm - a.item.harm);
  const correct = rows.filter(({ item }) => item.counted && !item.wrong);
  const verified = flagged.filter(({ index }) =>
    isVerified(scan, index),
  ).length;
  const unresolved = flagged.filter(
    ({ item, index }) =>
      !item.counted || (item.wrong && !isVerified(scan, index)),
  ).length;
  const instructions = t(
    `BinCheck · ${target.name}\n${status === "review" ? "Inspection needs review." : flagged.length ? flagged.map(({ item }) => `${item.label}: ${item.fix_en}`).join("\n") : "Visible items appear sorted correctly. Thank you!"}`,
    `BinCheck · ${target.nameHi}\n${status === "review" ? "जाँच की समीक्षा ज़रूरी है।" : flagged.length ? flagged.map(({ item }) => `${item.label_hi ?? item.label}: ${item.fix_hi}`).join("\n") : "दिख रही चीज़ें सही हैं। धन्यवाद!"}`,
  );
  const shareText =
    scan.residentToken && origin
      ? `${instructions}\n${origin}/resident/${scan.id}/${scan.residentToken}`
      : instructions;
  async function update(body: object) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/scan/${scan.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Update failed");
      setScan(data);
      onUpdate?.(data);
      setEdit(null);
      setShowAdd(false);
      setSafe(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function review(item: ScoredItem, index: number) {
    setEdit(index);
    setStream(item.belongs_to);
    setCondition(item.attributes?.condition ?? "clean");
    setShowAdd(false);
  }
  function choices() {
    return (
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="field-label">
          {t("Destination", "सही जगह")}
          <select
            className="field"
            value={stream}
            onChange={(e) => setStream(e.target.value as Stream)}
          >
            {STREAMS.map((s) => (
              <option value={s} key={s}>
                {t(STREAM_INFO[s].name, STREAM_INFO[s].nameHi)}
              </option>
            ))}
          </select>
        </label>
        <label className="field-label">
          {t("Condition", "स्थिति")}
          <select
            className="field"
            value={condition}
            onChange={(e) =>
              setCondition(e.target.value as (typeof CONDITIONS)[number])
            }
          >
            {CONDITIONS.map((c) => (
              <option value={c} key={c}>
                {t(CONDITION_LABELS[c], CONDITION_HI[c])}
              </option>
            ))}
          </select>
        </label>
      </div>
    );
  }
  function itemRow(item: ScoredItem, index: number) {
    const correction = scan.corrections?.find((c) => c.itemIndex === index);
    const checked = correction?.status === "verified";
    return (
      <li
        key={index}
        className={`rounded-xl border p-4 ${checked ? "border-brand/25 bg-brand-soft" : "border-line bg-card"}`}
        onMouseEnter={() => setActive(index)}
        onMouseLeave={() => setActive(null)}
      >
        <div className="flex justify-between gap-2">
          <strong className="text-sm">
            {index + 1}.{" "}
            <span className="item-name inline-block">
              {t(item.label, item.label_hi ?? item.label)}
            </span>
          </strong>
          <span
            className={`shrink-0 rounded-full px-2 py-1 text-xs font-semibold ${checked ? "bg-brand/25 text-brand" : !item.counted ? "bg-ochre/25 text-ochre" : item.harm === 3 ? "bg-signal/25 text-signal" : "bg-background text-muted"}`}
          >
            {checked
              ? t("Verified", "पुष्टि हुई")
              : !item.counted
                ? t("Review", "समीक्षा")
                : item.harm
                  ? t(HARM_LABEL[item.harm], HARM_HI[item.harm])
                  : t("Correct", "सही")}
          </span>
        </div>
        <p className="mt-1 text-sm text-muted">
          {t("Destination", "सही जगह")} ·{" "}
          <span
            className="font-semibold"
            style={{ color: STREAM_INFO[item.belongs_to].color }}
          >
            {t(
              STREAM_INFO[item.belongs_to].name,
              STREAM_INFO[item.belongs_to].nameHi,
            )}
          </span>
        </p>
        {(item.fix_en || item.fix_hi) && (
          <p className="mt-2 text-sm">{t(item.fix_en, item.fix_hi)}</p>
        )}
        {!item.counted && (
          <p className="mt-2 text-xs text-ochre">
            {t(
              "AI evidence is uncertain. Confirm the item in person before acting.",
              "AI की पहचान अनिश्चित है। कार्रवाई से पहले जाँचें।",
            )}
          </p>
        )}
        {checked && (
          <p className="mt-2 text-xs text-brand">
            {t(
              "Collector attested safe correction",
              "कर्मचारी ने सुधार की पुष्टि की",
            )}{" "}
            ·{" "}
            {formatIst(correction.at)}
          </p>
        )}
        {!checked && (
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              disabled={busy}
              className="secondary text-xs"
              onClick={() => review(item, index)}
            >
              {t("Confirm / edit detection", "पहचान की पुष्टि / सुधार")}
            </button>
            {item.counted && item.wrong && !reusePending && (
              <>
                <button
                  disabled={busy}
                  className="secondary text-xs"
                  onClick={() =>
                    void update({
                      action: "correction",
                      index,
                      status: "reported",
                    })
                  }
                >
                  {correction?.status === "reported"
                    ? t("Resident reported", "निवासी ने बताया")
                    : t("Report corrected", "सुधार की सूचना")}
                </button>
                <button
                  disabled={busy}
                  className="primary text-xs"
                  onClick={() =>
                    item.harm === 3
                      ? setSafe(index)
                      : void update({
                          action: "correction",
                          index,
                          status: "verified",
                        })
                  }
                >
                  {t("Collector: verify diversion", "कर्मचारी: पुष्टि करें")}
                </button>
              </>
            )}
          </div>
        )}
        {safe === index && (
          <div className="mt-3 rounded-lg bg-signal-soft p-3 text-sm text-signal">
            <p>
              {t(
                "Only confirm after the item has been safely separated and handed over through the authorized procedure. Do not handle sharps or hazardous material yourself.",
                "सुरक्षित रूप से अलग करके अधिकृत प्रक्रिया से सौंपने के बाद ही पुष्टि करें। धारदार या खतरनाक कचरा स्वयं न छुएँ।",
              )}
            </p>
            <button
              disabled={busy}
              className="primary mt-2"
              onClick={() =>
                void update({
                  action: "correction",
                  index,
                  status: "verified",
                  safeHandover: true,
                })
              }
            >
              {t("I verified safe handover", "सुरक्षित सौंपने की पुष्टि")}
            </button>
          </div>
        )}
        {edit === index && (
          <div className="mt-3 border-t border-line pt-3 space-y-3">
            {choices()}
            <div className="flex flex-wrap gap-2">
              <button
                disabled={busy}
                className="primary"
                onClick={() =>
                  void update({
                    action: "review",
                    index,
                    decision: "classify",
                    stream,
                    condition,
                  })
                }
              >
                {t("Save human observation", "मानव जाँच सहेजें")}
              </button>
              <button
                disabled={busy}
                className="secondary"
                onClick={() =>
                  void update({ action: "review", index, decision: "exclude" })
                }
              >
                {t("False detection", "गलत पहचान")}
              </button>
              <button className="secondary" onClick={() => setEdit(null)}>
                {t("Cancel", "रद्द")}
              </button>
            </div>
          </div>
        )}
      </li>
    );
  }
  return (
    <div className="grid gap-6 lg:grid-cols-[1.05fr_1fr]">
      <section className="space-y-4">
        <div
          className={`panel relative overflow-hidden p-6 pl-7 before:absolute before:inset-y-0 before:left-0 before:w-1 ${status === "review" ? "before:bg-ochre" : unresolved ? "before:bg-signal" : "before:bg-brand"}`}
        >
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="eyebrow">
                {t(target.name, target.nameHi)}
                {scan.demo && " · Sample"}
              </p>
              <h3 className="display mt-2 text-4xl">
                {status === "review"
                  ? t("Review required", "समीक्षा ज़रूरी")
                  : hasOpenSafetyAlert(scan)
                    ? t("Safety alert", "सुरक्षा चेतावनी")
                    : unresolved
                    ? t("Correction needed", "सुधार ज़रूरी")
                    : status === "correction"
                      ? t("Corrections verified", "सुधार की पुष्टि")
                      : t("Clear to collect", "संग्रह के लिए सही")}
              </h3>
            </div>
            <span className="text-right">
              <span className="display block text-5xl leading-none">
                {status === "review" ? "—" : `${scan.score.score ?? "—"}`}
                <span className="text-sm font-normal opacity-60">/100</span>
              </span>
              <span className="mt-1 block text-[11px] uppercase tracking-wider opacity-70">
                {t("Sorting score", "छँटाई स्कोर")}
              </span>
            </span>
          </div>
          <p className="mt-2 text-sm">
            {t(
              `${scan.score.itemsWrong} identified contaminants · ${verified} verified diversions · ${unresolved} open items`,
              `${scan.score.itemsWrong} गलत चीज़ें · ${verified} सुधार की पुष्टि · ${unresolved} बाकी`,
            )}
          </p>
          {status === "review" && hasOpenSafetyAlert(scan) && <p className="mt-2 font-semibold text-signal">{t("Safety alert")} · {t("Review required")}</p>}
          {scan.reuseOf && (
            <p className={`mt-2 text-sm ${reusePending ? "text-ochre" : "text-brand"}`}>
              {reusePending
                ? t(`Possible reused photo: matches ${scan.reuseOf.flat} on ${scan.reuseOf.day}.`, `संभावित पुरानी फोटो: ${scan.reuseOf.flat}, ${scan.reuseOf.day} से मेल खाती है।`)
                : t("Reused-photo alert resolved by in-person inspection.", "पुरानी फोटो की चेतावनी प्रत्यक्ष जाँच से हल हुई।")}
            </p>
          )}
          {scan.imageProblem && !scan.imageProblem.startsWith("Possible reused photo:") && (
            <p className="mt-2 text-sm text-ochre">{scan.imageProblem}</p>
          )}
          {status === "review" && !reusePending && (
            <p className="mt-2 text-sm">
              {t(
                "An incomplete or empty detection cannot certify a clean bin. Retake the photo or record direct observations.",
                "अधूरी पहचान से बिन सही नहीं माना जा सकता। फिर फोटो लें या मानव जाँच दर्ज करें।",
              )}
            </p>
          )}
        </div>
        {scan.image ? (
          <figure className="relative overflow-hidden rounded-2xl bg-black border border-line">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/api/images/${scan.image.file}`}
              className="block w-full"
              alt={t("Inspection photograph", "जाँच की फोटो")}
            />
            {rows
              .filter(
                (r) =>
                  r.item.box[2] > r.item.box[0] &&
                  r.item.box[3] > r.item.box[1],
              )
              .map(({ item, index }) => {
                const [x1, y1, x2, y2] = item.box;
                const { width, height } = scan.image!;
                return (
                  <button
                    aria-label={`${index + 1} ${item.label}`}
                    key={index}
                    onClick={() => setActive(active === index ? null : index)}
                    className="absolute rounded-sm text-left"
                    style={{
                      left: `${(x1 / width) * 100}%`,
                      top: `${(y1 / height) * 100}%`,
                      width: `${((x2 - x1) / width) * 100}%`,
                      height: `${((y2 - y1) / height) * 100}%`,
                      border: `${active === index ? 4 : 2}px ${item.counted ? "solid" : "dashed"} ${color(item)}`,
                      zIndex: active === index ? 5 : 1,
                    }}
                  >
                    <span
                      className="absolute top-0 left-0 text-xs text-white px-1"
                      style={{ background: color(item) }}
                    >
                      {index + 1}
                    </span>
                  </button>
                );
              })}
          </figure>
        ) : (
          <div className="panel grid min-h-44 place-items-center text-sm text-muted">
            {t("Sample record · no photograph", "सैंपल रिकॉर्ड · फोटो नहीं")}
          </div>
        )}
        {scan.telemetry && (
          <div className="panel grid grid-cols-3 gap-3 p-4 text-sm">
            <div>
              <strong>{(scan.telemetry.latencyMs / 1000).toFixed(1)}s</strong>
              <p className="text-xs text-muted">
                {t("Model latency", "AI समय")}
              </p>
            </div>
            <div>
              <strong>{scan.telemetry.calls}</strong>
              <p className="text-xs text-muted">{t("Model calls", "AI कॉल")}</p>
            </div>
            <div>
              <strong>
                {scan.telemetry.estimatedCostUsd === null
                  ? "—"
                  : `$${scan.telemetry.estimatedCostUsd.toFixed(4)}`}
              </strong>
              <p className="text-xs text-muted">
                {t("Est. cost", "अनुमानित लागत")}
              </p>
            </div>
          </div>
        )}
        {showShare && (
          <div className="flex gap-2 flex-wrap">
            <a
              className="primary"
              href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
              target="_blank"
              rel="noreferrer"
            >
              {t("Share instructions on WhatsApp", "WhatsApp पर निर्देश भेजें")}
            </a>
            <button
              className="secondary"
              onClick={() =>
                void navigator.clipboard
                  .writeText(shareText)
                  .catch(() => setError("Clipboard unavailable"))
              }
            >
              {t("Copy instructions", "निर्देश कॉपी करें")}
            </button>
          </div>
        )}
      </section>
      <section className="space-y-4">
        <div className="flex justify-between items-center gap-2">
          <h3 className="display text-3xl">
            {t("Review & resolve", "जाँच और सुधार")}
          </h3>
          <button
            className="secondary"
            onClick={() => {
              setShowAdd((v) => !v);
              setEdit(null);
              setLabel("");
            }}
          >
            {t("+ Missed item", "+ छूटी चीज़")}
          </button>
        </div>
        {error && (
          <p
            role="alert"
            className="rounded-lg bg-signal-soft p-3 text-sm text-signal"
          >
            {error}
          </p>
        )}
        {showAdd && (
          <div className="panel p-4 space-y-3">
            <label className="field-label">
              {t("Observed item", "देखी गई चीज़")}
              <input
                className="field"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            {choices()}
            <button
              disabled={busy || !label.trim()}
              className="primary"
              onClick={() =>
                void update({ action: "add", label, stream, condition })
              }
            >
              {t("Add human observation", "मानव जाँच जोड़ें")}
            </button>
          </div>
        )}
        {status === "review" && (
          <div className="rounded-xl border border-ochre/25 bg-ochre-soft p-3 text-sm">
            <p>
              {reusePending ? t("This photo may belong to another inspection. Inspect the bin in person, confirm or exclude every detection (including correct items), and add any missed items before resolving the alert.", "यह फोटो किसी अन्य जाँच की हो सकती है। बिन की प्रत्यक्ष जाँच करें, हर पहचान (सही चीज़ों सहित) की पुष्टि करें या हटाएँ, और छूटी चीज़ें जोड़ें।") : t(
                "After physically inspecting the visible contents, confirm or exclude every unresolved detection and add any missed items. If truly empty, confirm an empty bin.",
                "प्रत्यक्ष जाँच के बाद सभी अनिश्चित चीज़ों की पुष्टि करें या हटाएँ। छूटी चीज़ें जोड़ें। बिन खाली है तो पुष्टि करें।",
              )}
            </p>
            <button
              disabled={busy}
              className="secondary mt-2"
              onClick={() =>
                void update({ action: "complete_manual", attested: true })
              }
            >
              {reusePending ? t("Verify bin in person and resolve reused-photo alert", "प्रत्यक्ष जाँच करके पुरानी फोटो की चेतावनी हल करें") : t("Complete in-person inspection", "प्रत्यक्ष जाँच पूरी करें")}
            </button>
          </div>
        )}
        <ul className="space-y-3">
          {flagged.map(({ item, index }) => itemRow(item, index))}
        </ul>
        {correct.length > 0 && (
          <>
            <button
              className="text-sm text-brand font-semibold"
              onClick={() => setShowCorrect((v) => !v)}
            >
              {showCorrect ? "▾" : "▸"} {correct.length}{" "}
              {t("correct items", "सही चीज़ें")}
            </button>
            {showCorrect && (
              <ul className="space-y-3">
                {correct.map(({ item, index }) => itemRow(item, index))}
              </ul>
            )}
          </>
        )}
        <div className="panel p-4 space-y-3">
          <button
            className="text-brand font-semibold text-sm"
            onClick={() => setShowMass((v) => !v)}
          >
            {showMass ? "▾" : "▸"} {t("Measured weight audit", "वजन से जाँच")}
          </button>
          {scan.massAudit && (
            <p className="text-sm">
              {scan.massAudit.contaminantGrams}g / {scan.massAudit.totalGrams}g
              ·{" "}
              {(
                (100 * scan.massAudit.contaminantGrams) /
                scan.massAudit.totalGrams
              ).toFixed(1)}
              %
            </p>
          )}
          {showMass && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <label className="field-label">
                  {t("Total waste (g)", "कुल कचरा (g)")}
                  <input
                    className="field"
                    type="number"
                    min="1"
                    value={totalMass}
                    onChange={(e) => setTotalMass(e.target.value)}
                  />
                </label>
                <label className="field-label">
                  {t("Contaminants (g)", "गलत कचरा (g)")}
                  <input
                    className="field"
                    type="number"
                    min="0"
                    value={wrongMass}
                    onChange={(e) => setWrongMass(e.target.value)}
                  />
                </label>
              </div>
              <button
                disabled={busy || !totalMass || wrongMass === ""}
                className="primary"
                onClick={() =>
                  void update({
                    action: "mass",
                    totalGrams: Number(totalMass),
                    contaminantGrams: Number(wrongMass),
                  })
                }
              >
                {t("Save measured weights", "वजन सहेजें")}
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Deterministic IST timestamp: identical on the server and in every browser
 * engine (Intl output differs between Node and Safari and breaks hydration). */
function formatIst(iso: string) {
  const d = new Date(Date.parse(iso) + 330 * 60_000);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${hh}:${mm} IST`;
}
