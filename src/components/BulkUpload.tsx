"use client";

import { useEffect, useRef, useState } from "react";
import { Sheet } from "./Sheet";
import { useLang } from "./LangProvider";
import { prepareImage, type PreparedImage } from "@/lib/image";
import { STREAMS, STREAM_INFO, type Stream } from "@/lib/rules";
import { assignPhotos, isImageFile, type Assignment } from "@/lib/filenames";

export const BULK_LIMIT = 50;

export interface PickedPhoto {
  file: File;
  /** Folder-relative path when known, else the file name. */
  path: string;
}

export interface BulkItem {
  photo: PreparedImage;
  flat: string;
  declared: Stream;
}

/** One photo, many, or a whole folder. Each photo gets a flat from its file or
 * folder name, otherwise from today's walking route in file-timestamp order; the collector only fixes what is wrong, then starts analysis. */
export function BulkUpload({
  files,
  slots,
  roster,
  onClose,
  onSubmit,
}: {
  files: PickedPhoto[] | null;
  slots: { flat: string; declared: Stream }[];
  roster: string[];
  onClose: () => void;
  onSubmit: (items: BulkItem[]) => Promise<void>;
}) {
  const { t } = useLang();
  const [rows, setRows] = useState<(BulkItem & { key: number; source: Assignment["source"]; path: string })[]>([]);
  const [loading, setLoading] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submitting = useRef(false);

  useEffect(() => {
    if (!files) return;
    let cancelled = false;
    const urls = new Set<string>();
    const list = assignPhotos(
      files.map((f) => ({ ...f, lastModified: f.file.lastModified })),
      roster,
      slots,
    ).slice(0, BULK_LIMIT);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset when a new selection arrives
    setRows([]);
    setError("");
    setLoading(list.length);
    (async () => {
      for (const [i, { photo: picked, assignment }] of list.entries()) {
        try {
          const photo = await prepareImage(picked.file);
          if (cancelled) return URL.revokeObjectURL(photo.url);
          urls.add(photo.url);
          setRows((r) => [...r, { key: i, photo, flat: assignment.flat, declared: assignment.declared, source: assignment.source, path: picked.path }]);
        } catch {
          if (!cancelled) setError(t("Some files could not be read as photos and were skipped."));
        } finally {
          if (!cancelled) setLoading((n) => n - 1);
        }
      }
    })();
    return () => {
      cancelled = true;
      for (const url of urls) URL.revokeObjectURL(url);
    };
    // Slots are a snapshot taken when the photos were chosen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [files]);

  const close = () => {
    if (submitting.current) return;
    for (const r of rows) URL.revokeObjectURL(r.photo.url);
    setRows([]);
    onClose();
  };
  const update = (key: number, patch: Partial<BulkItem>) =>
    // A collector's change is final: the row no longer counts as auto-matched.
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch, source: r.source === "none" && patch.flat ? "route" : r.source } : r)));
  const fromName = rows.filter((r) => r.source === "name").length;
  const missing = rows.filter((r) => !r.flat).length;
  const seen = new Map<string, number>();
  for (const r of rows) seen.set(`${r.flat}|${r.declared}`, (seen.get(`${r.flat}|${r.declared}`) ?? 0) + 1);
  const ready = rows.length > 0 && loading === 0 && rows.every((r) => r.flat);
  const options = [...new Set([...slots.map((s) => s.flat), ...roster])];
  const warn: Record<string, string> = {
    dark: t("Too dark"),
    bright: t("Overexposed"),
    blurry: t("Blurry"),
    flat: t("Low contrast"),
  };

  return (
    <Sheet
      open={!!files}
      onClose={close}
      dismissible={!busy}
      title={t("Run analysis")}
      description={
        fromName
          ? `${fromName} ${t("matched from file names")} · ${rows.length - fromName - missing} ${t("from today's route")}${missing ? ` · ${missing} ${t("need a flat")}` : ""}`
          : t("Each photo is matched to the next flat on today's route. Change any that are wrong.")
      }
      footer={
        <>
          <button className="ghost mr-auto" onClick={close} disabled={busy}>
            {t("Cancel")}
          </button>
          <button
            className="primary"
            disabled={!ready || busy}
            onClick={async () => {
              if (submitting.current) return;
              submitting.current = true;
              setBusy(true);
              try {
                await onSubmit(rows);
                setRows([]);
              } catch (e) {
                setError((e as Error).message);
              } finally {
                submitting.current = false;
                setBusy(false);
              }
            }}
          >
            {loading > 0 ? t("Preparing photos…") : `${t("Analyse")} ${rows.length} ${rows.length === 1 ? t("photo") : t("photos")}`}
          </button>
        </>
      }
    >
      {files && files.length > BULK_LIMIT && (
        <p className="mb-3 text-sm text-ochre">
          {t("Only the first")} {BULK_LIMIT} {t("photos are used.")} {t("Run the rest as a second batch.")}
        </p>
      )}
      {files && files.length === 0 && <p className="py-6 text-center text-sm text-muted">{t("No photos found in that folder.")}</p>}
      {error && <p className="mb-3 text-sm text-signal">{error}</p>}
      <ul className="divide-y divide-line">
        {rows.map((r) => (
          <li key={r.key} className="flex items-center gap-3 py-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={r.photo.url} alt="" className="h-14 w-14 shrink-0 rounded-lg object-cover" />
            <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-2">
              <p className="truncate text-xs text-muted sm:col-span-2" title={r.path}>
                {r.path}
              </p>
              <select
                disabled={busy}
                aria-label={t("Flat")}
                value={r.flat}
                onChange={(e) => update(r.key, { flat: e.target.value })}
                className={`num h-9 rounded-md border bg-card px-2 text-sm ${r.flat ? "border-line-strong" : "border-signal"}`}
              >
                <option value="">{t("Choose flat")}</option>
                {options.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
              <select
                disabled={busy}
                aria-label={t("Bin")}
                value={r.declared}
                onChange={(e) => update(r.key, { declared: e.target.value as Stream })}
                className="h-9 rounded-md border border-line-strong bg-card px-2 text-sm"
              >
                {STREAMS.map((s) => (
                  <option key={s} value={s}>
                    {t(STREAM_INFO[s].name)}
                  </option>
                ))}
              </select>
              {(r.photo.problems.length > 0 || (seen.get(`${r.flat}|${r.declared}`) ?? 0) > 1) && (
                <p className="flex flex-wrap gap-1.5 sm:col-span-2">
                  {r.photo.problems.map((p) => (
                    <span key={p} className="rounded-full bg-ochre-soft px-2 py-0.5 text-xs text-ochre">
                      {warn[p]}
                    </span>
                  ))}
                  {(seen.get(`${r.flat}|${r.declared}`) ?? 0) > 1 && (
                    <span className="rounded-full bg-card-2 px-2 py-0.5 text-xs text-muted">{t("Same flat and bin twice")}</span>
                  )}
                </p>
              )}
            </div>
            <button
              className="ghost h-8 min-h-0 w-8 shrink-0 p-0"
              disabled={busy}
              aria-label={t("Remove")}
              onClick={() => {
                URL.revokeObjectURL(r.photo.url);
                setRows((rs) => rs.filter((x) => x.key !== r.key));
              }}
            >
              <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                <path d="M5 5l10 10M15 5L5 15" />
              </svg>
            </button>
          </li>
        ))}
        {Array.from({ length: loading }, (_, i) => (
          <li key={`l${i}`} className="flex items-center gap-3 py-3">
            <span className="h-14 w-14 animate-pulse rounded-lg bg-card-2" />
            <span className="h-9 flex-1 animate-pulse rounded-md bg-card-2" />
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

/** Photos from a file input (folder picks carry their relative path). */
export function pickedFromInput(list: FileList | null): PickedPhoto[] {
  return [...(list ?? [])]
    .filter((file) => isImageFile(file.name, file.type))
    .map((file) => ({ file, path: file.webkitRelativePath || file.name }));
}

/** Photos from a drag-and-drop, walking into dropped folders. */
export async function pickedFromDrop(data: DataTransfer): Promise<PickedPhoto[]> {
  const out: PickedPhoto[] = [];
  const entries = [...data.items].map((item) => item.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  if (!entries.length) return pickedFromInput(data.files);
  const walk = async (entry: FileSystemEntry): Promise<void> => {
    if (out.length >= 500) return;
    if (entry.isFile) {
      const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      if (isImageFile(file.name, file.type)) out.push({ file, path: entry.fullPath.replace(/^\//, "") });
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    // readEntries returns results in chunks until an empty batch.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (!batch.length) break;
      for (const child of batch) await walk(child);
    }
  };
  for (const entry of entries) await walk(entry);
  return out;
}
