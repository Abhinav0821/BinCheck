"use client";

import { useEffect, useRef, useState } from "react";
import { useLang } from "@/components/LangProvider";
import { ResultView } from "@/components/ResultView";
import { STREAMS, STREAM_INFO, type Stream } from "@/lib/rules";
import type { ScanRecord } from "@/lib/store";
import { prepareImage, type PreparedImage } from "@/lib/image";

export default function ScanPage() {
  const { t } = useLang();
  const [society, setSociety] = useState("");
  const [flat, setFlat] = useState("");
  const [declared, setDeclared] = useState<Stream>("dry");
  const [photo, setPhoto] = useState<PreparedImage | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<ScanRecord | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore the collector's last society once
    setSociety(localStorage.getItem("bincheck-society") ?? "Green Park Apartments");
  }, []);

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError(null);
    setResult(null);
    try {
      setPhoto(await prepareImage(file));
    } catch {
      setError(t("Could not open that image. Try a JPEG or PNG photo.", "यह फोटो नहीं खुली। JPEG या PNG फोटो लें।"));
    }
  }

  async function analyse() {
    if (!photo) return;
    if (!flat.trim()) {
      setError(t("Enter the flat or house number first.", "पहले फ्लैट या मकान नंबर लिखें।"));
      return;
    }
    setBusy(true);
    setError(null);
    localStorage.setItem("bincheck-society", society);
    const body = new FormData();
    body.append("photo", photo.blob, "bin.jpg");
    body.append("width", String(photo.width));
    body.append("height", String(photo.height));
    body.append("declared", declared);
    body.append("flat", flat);
    body.append("society", society);
    try {
      const res = await fetch("/api/scan", { method: "POST", body });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Scan failed");
      setResult(data as ScanRecord);
      setTimeout(() => resultRef.current?.scrollIntoView({ behavior: "smooth" }), 50);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function nextBin() {
    setPhoto(null);
    setResult(null);
    setFlat("");
    if (fileInput.current) fileInput.current.value = "";
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="space-y-8">
      <section className="space-y-2">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          {t("One wrong item can ruin a whole load.", "एक गलत चीज़ पूरा लोड खराब कर सकती है।")}
        </h1>
        <p className="max-w-2xl text-muted">
          {t(
            "Photograph a bin at the doorstep. BinCheck finds items in the wrong stream, scores the segregation, and tells the household exactly what to fix.",
            "दरवाज़े पर बिन की फोटो लें। BinCheck गलत बिन में पड़ी चीज़ें ढूँढता है, स्कोर देता है, और घर वालों को बताता है कि क्या ठीक करना है।",
          )}
        </p>
      </section>

      <section className="grid gap-6 rounded-2xl border border-line bg-card p-4 sm:p-6 md:grid-cols-2">
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3">
            <label className="col-span-2 block text-sm sm:col-span-1">
              <span className="text-muted">{t("Society", "सोसाइटी")}</span>
              <input
                value={society}
                onChange={(e) => setSociety(e.target.value)}
                className="mt-1 w-full rounded-md border border-line px-3 py-2"
              />
            </label>
            <label className="col-span-2 block text-sm sm:col-span-1">
              <span className="text-muted">{t("Flat / house no.", "फ्लैट / मकान नंबर")}</span>
              <input
                value={flat}
                onChange={(e) => setFlat(e.target.value)}
                placeholder="B-204"
                className="mt-1 w-full rounded-md border border-line px-3 py-2"
              />
            </label>
          </div>

          <fieldset>
            <legend className="mb-2 text-sm text-muted">{t("Which bin is this?", "यह कौन सा बिन है?")}</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {STREAMS.map((s) => {
                const info = STREAM_INFO[s];
                const on = declared === s;
                return (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setDeclared(s)}
                    aria-pressed={on}
                    className="rounded-lg border-2 px-3 py-2 text-left text-sm transition"
                    style={{ borderColor: on ? info.color : "var(--line)", background: on ? `${info.color}12` : undefined }}
                  >
                    <span className="block font-medium">{t(info.name, info.nameHi)}</span>
                    <span className="block text-xs text-muted">{info.bin.split(",")[0]}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => fileInput.current?.click()}
              className="rounded-md border border-line bg-card px-4 py-2.5 text-sm font-medium"
            >
              📷 {photo ? t("Retake photo", "फिर से फोटो लें") : t("Take or upload photo", "फोटो लें या अपलोड करें")}
            </button>
            <input
              ref={fileInput}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => onFile(e.target.files?.[0])}
            />
            <button
              type="button"
              disabled={!photo || busy}
              onClick={analyse}
              className="rounded-md bg-brand px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
            >
              {busy ? t("Checking…", "जाँच हो रही है…") : t("Check this bin", "बिन जाँचें")}
            </button>
          </div>
          {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</p>}
          <p className="text-xs text-muted">
            {t(
              "Tip: shoot from above in daylight so the top layer is visible. Items the camera cannot see clearly are never counted against the household.",
              "सुझाव: दिन की रोशनी में ऊपर की परत साफ़ दिखाएँ। जो चीज़ साफ़ न दिखे, वह घर के खिलाफ़ नहीं गिनी जाती।",
            )}
          </p>
        </div>

        <div className="relative grid min-h-56 place-items-center overflow-hidden rounded-xl border border-dashed border-line bg-background">
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element -- local object URL preview
            <img src={photo.url} alt={t("Selected bin photo", "चुनी गई फोटो")} className="max-h-96 w-full object-contain" />
          ) : (
            <p className="p-6 text-center text-sm text-muted">{t("Your photo will appear here", "आपकी फोटो यहाँ दिखेगी")}</p>
          )}
          {busy && (
            <div className="absolute inset-0 grid place-items-center bg-black/40 text-sm font-medium text-white">
              <span className="animate-pulse">{t("Looking at every item…", "हर चीज़ देखी जा रही है…")}</span>
            </div>
          )}
        </div>
      </section>

      {result && (
        <section ref={resultRef} className="space-y-4 scroll-mt-20">
          <div className="flex items-center justify-between">
            <h2 className="text-xl font-semibold">{t("Result", "नतीजा")}</h2>
            <button onClick={nextBin} className="rounded-md bg-foreground px-4 py-2 text-sm font-medium text-white">
              {t("Next bin →", "अगला बिन →")}
            </button>
          </div>
          <ResultView scan={result} />
        </section>
      )}
    </div>
  );
}
