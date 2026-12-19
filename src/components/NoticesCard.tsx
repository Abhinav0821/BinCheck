"use client";

import { useEffect, useState } from "react";
import { useLang } from "./LangProvider";
import { STREAM_INFO } from "@/lib/rules";
import { inspectionStatus, hasOpenSafetyAlert, hasOpenContaminants, isVerified } from "@/lib/inspection";
import type { ScanRecord } from "@/lib/store";

/** Confirm delivery explicitly after choosing the resident in WhatsApp. */
export function NoticesCard({ records, day, onUpdate }: { records: ScanRecord[]; day: string; onUpdate: (scan: ScanRecord) => void }) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [origin, setOrigin] = useState("");

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser origin is required only after hydration
    setOrigin(location.origin);
  }, []);

  const notices = records
    .filter((r) => r.residentToken && inspectionStatus(r) !== "review" && hasOpenContaminants(r))
    .sort((a, b) => a.flat.localeCompare(b.flat, undefined, { numeric: true }) || a.createdAt.localeCompare(b.createdAt));
  if (!notices.length || !day) return null;

  const message = (r: ScanRecord) => {
    const wrong = r.items.filter((i, index) => !i.excluded && i.counted && i.wrong && !isVerified(r, index));
    return [
      `${t("BinCheck: a note about your bin")} · ${r.flat} · ${t(STREAM_INFO[r.declared].name)}`,
      ...wrong.slice(0, 4).map((i) => `• ${i.label} → ${t(STREAM_INFO[i.belongs_to].name)}`),
      `${t("Details and tips:")} ${origin}/resident/${r.id}/${r.residentToken}`,
    ].join("\n");
  };
  async function mark(r: ScanRecord, sent: boolean) {
    setBusy(r.id);
    setError("");
    try {
      const res = await fetch(`/api/scan/${r.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "notice", sent }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Could not update notice.");
      onUpdate(data);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }
  const unsent = notices.filter((r) => !r.noticeSentAt).length;

  return (
    <div>
      <button className="flex w-full items-baseline justify-between gap-3 text-left" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <span>
          <span className="eyebrow">{t("Notices to send")}</span>
          <span className="mt-1 block text-sm">
            {unsent ? (
              <>
                <span className="num">{unsent}</span> {t("of")} <span className="num">{notices.length}</span> {t("not sent yet")}
              </>
            ) : (
              <span className="text-brand">✓ {t("All sent")}</span>
            )}
          </span>
        </span>
        <span className="text-xs text-muted">{open ? t("Hide") : t("Show")}</span>
      </button>
      {open && (
        <div className="mt-3">
          <ul className="divide-y divide-line border-y border-line">
            {notices.map((r) => {
              const isSent = !!r.noticeSentAt;
              return (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className={`h-2 w-2 shrink-0 rounded-full ${hasOpenSafetyAlert(r) ? "bg-signal" : "bg-ochre"}`} />
                    <span className="num font-medium">{r.flat} · {t(STREAM_INFO[r.declared].name)} · {new Date(r.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
                    {isSent && <span className="text-xs text-brand">✓ {t("sent")}</span>}
                  </span>
                  <div className="flex shrink-0 flex-wrap justify-end gap-1">
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(message(r))}`}
                    target="_blank"
                    rel="noreferrer"
                    className={`${isSent ? "ghost" : "secondary"} min-h-0 py-1 text-xs`}
                  >
                    WhatsApp
                  </a>
                  <button className="secondary min-h-0 py-1 text-xs" disabled={busy !== null} onClick={() => void mark(r, !isSent)}>
                    {isSent ? t("Undo sent", "भेजा गया हटाएँ") : t("Confirm sent", "भेजने की पुष्टि")}
                  </button>
                  </div>
                </li>
              );
            })}
          </ul>
          {error && <p role="alert" className="mt-2 text-xs text-signal">{error}</p>}
          <p className="mt-2 text-xs text-muted">{t("Each link is private to its flat. Send them one by one, never to a group.")} {t("Confirm after sending in WhatsApp.", "WhatsApp में भेजने के बाद पुष्टि करें।")}</p>
        </div>
      )}
    </div>
  );
}
