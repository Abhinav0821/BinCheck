"use client";
import { useEffect, useState } from "react";
import { STREAM_INFO, type Stream } from "@/lib/rules";
import { useLang } from "./LangProvider";
import type { Correction } from "@/lib/store";
interface Item {
  index: number;
  label: string;
  labelHi: string;
  fixEn: string;
  fixHi: string;
  harm: number;
  status?: Correction["status"];
}
interface Note {
  text: string;
  source: "ai" | "template";
}
export function ResidentView({
  id,
  token,
  declared,
  items: initial,
  reviewRequired,
}: {
  id: string;
  token: string;
  declared: Stream;
  items: Item[];
  reviewRequired: boolean;
}) {
  const { t, lang } = useLang();
  const [items, setItems] = useState(initial);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notes, setNotes] = useState<Record<string, Note | null>>({});
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [speaking, setSpeaking] = useState(false);
  const wantsNote = items.length > 0 && !reviewRequired;
  const note = notes[lang];
  const loading = wantsNote && !(lang in notes);

  // Fetch (or reuse) the coaching note whenever the language changes.
  useEffect(() => {
    if (!wantsNote || lang in notes) return;
    let live = true;
    fetch(`/resident/${id}/${token}/coach`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lang }),
    })
      .then((r) => (r.ok ? r.json() : { note: null }))
      .then((d: { note: Note | null }) => live && setNotes((n) => ({ ...n, [lang]: d.note })))
      .catch(() => live && setNotes((n) => ({ ...n, [lang]: null })));
    return () => {
      live = false;
    };
  }, [id, token, lang, wantsNote, notes]);

  // Speech voices load asynchronously in most browsers.
  useEffect(() => {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : undefined;
    if (!synth) return;
    const load = () => setVoices(synth.getVoices());
    load();
    synth.addEventListener("voiceschanged", load);
    return () => {
      synth.removeEventListener("voiceschanged", load);
      synth.cancel();
    };
  }, []);
  const voice = voices.find((v) => v.lang.toLowerCase().replace("_", "-").startsWith(lang));
  function speak() {
    if (!note || !voice) return;
    const synth = window.speechSynthesis;
    if (speaking) {
      synth.cancel();
      setSpeaking(false);
      return;
    }
    const u = new SpeechSynthesisUtterance(note.text);
    u.voice = voice;
    u.lang = voice.lang;
    u.rate = 0.95;
    u.onend = u.onerror = () => setSpeaking(false);
    synth.cancel();
    synth.speak(u);
    setSpeaking(true);
  }

  async function report(index: number) {
    setBusy(index);
    setError("");
    try {
      const res = await fetch(`/resident/${id}/${token}/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ index }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setItems((old) => old.map((i) => (i.index === index ? { ...i, status: data.status } : i)));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="mx-auto max-w-2xl space-y-6 py-2">
      <header>
        <p className="eyebrow flex items-center gap-2">
          <span aria-hidden className="h-2.5 w-2.5 rounded-full" style={{ background: STREAM_INFO[declared].color }} />
          {t(STREAM_INFO[declared].name, STREAM_INFO[declared].nameHi)}
        </p>
        <h1 className="mt-2 text-4xl sm:text-5xl">{t("Your waste feedback", "आपके कचरे की प्रतिक्रिया")}</h1>
      </header>

      {reviewRequired && (
        <p className="rounded-xl border border-ochre/30 bg-ochre-soft p-4 text-sm text-ochre">
          {t(
            "The collector needs to review this inspection before its result is final.",
            "अंतिम नतीजे से पहले कर्मचारी को जाँच की समीक्षा करनी है।",
          )}
        </p>
      )}
      {!items.length && !reviewRequired && (
        <div className="panel p-6">
          <p className="display text-2xl">{t("Everything was in the right bin.")}</p>
          <p className="mt-1 text-muted">{t("No confirmed mistakes were recorded. Thank you!", "कोई पुष्टि हुई गलती नहीं मिली। धन्यवाद!")}</p>
        </div>
      )}

      {wantsNote && (
        <div className="panel relative overflow-hidden p-6 pl-7 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-brand" aria-live="polite">
          <div className="flex items-center justify-between gap-4">
            <p className="eyebrow">{t("A note for your household")}</p>
            {note && voice && (
              <button className="secondary min-h-0 py-1.5" onClick={speak} aria-pressed={speaking}>
                <svg aria-hidden viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  {speaking ? <path d="M7 6h3v12H7zM14 6h3v12h-3z" /> : <path d="M4 10v4h4l5 4V6L8 10H4zM16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />}
                </svg>
                {speaking ? t("Stop") : t("Listen")}
              </button>
            )}
          </div>
          {loading ? (
            <div className="mt-4 space-y-2" aria-label={t("Loading…")}>
              <div className="h-4 w-11/12 animate-pulse rounded bg-card-2" />
              <div className="h-4 w-9/12 animate-pulse rounded bg-card-2" />
              <div className="h-4 w-7/12 animate-pulse rounded bg-card-2" />
            </div>
          ) : note ? (
            <>
              <p className="mt-3 text-lg leading-relaxed">{note.text}</p>
              <p className="mt-3 text-xs text-muted">
                {note.source === "ai"
                  ? t("Written by AI from this inspection's results only, checked against the item list.")
                  : t("Standard note based on this inspection's results.")}
              </p>
            </>
          ) : (
            <p className="mt-3 text-muted">{t("The note could not be loaded. The details are below.")}</p>
          )}
        </div>
      )}

      {items.length > 0 && (
        <div className="space-y-3">
          <p className="eyebrow">{t("Items to fix")}</p>
          {items.map((i) => (
            <div className="panel space-y-3 p-5" key={i.index}>
              <h2 className="text-lg font-semibold">{t(i.label, i.labelHi)}</h2>
              <p className="text-muted">{t(i.fixEn, i.fixHi)}</p>
              {i.harm === 3 && (
                <p className="text-sm text-signal">
                  {t("Ask your authorized collector for safe handling.", "सुरक्षित संग्रह के लिए अधिकृत कर्मचारी से संपर्क करें।")}
                </p>
              )}
              <button
                className={i.status ? "secondary w-full" : "primary w-full"}
                disabled={busy !== null || i.status === "reported" || i.status === "verified"}
                onClick={() => void report(i.index)}
              >
                {i.status === "verified"
                  ? t("Collector verified", "कर्मचारी की पुष्टि")
                  : i.status === "reported"
                    ? t("Reported · awaiting collector verification", "सूचित · कर्मचारी की पुष्टि बाकी")
                    : t("I've fixed this", "मैंने इसे ठीक कर दिया")}
              </button>
            </div>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="text-signal">
          {error}
        </p>
      )}
      <p className="text-sm text-muted">
        {t(
          "Your report becomes a verified diversion when the collector confirms it.",
          "कर्मचारी की पुष्टि के बाद सुधार सत्यापित होगा।",
        )}
      </p>
    </section>
  );
}
