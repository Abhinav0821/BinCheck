// Society / tower / flat reports, built from inspection records.
// Pure functions: the report page renders them and exports CSV from them.
import { parseFlat } from "./building.ts";
import { inspectionStatus, isVerified, outcomeOf, hasSafetyAlert } from "./inspection.ts";
import { STREAM_INFO, type Stream } from "./rules.ts";
import { indiaDay } from "./scheduler.ts";
import type { ScanRecord } from "./store.ts";

export type ReportLevel = "society" | "tower" | "flat";
export interface ReportScope {
  society: string;
  tower?: string;
  flat?: string;
  /** Look-back window in days; null = all time. */
  days: number | null;
  now?: Date;
}
export { outcomeOf, type Outcome } from "./inspection.ts";

export interface Tally {
  inspections: number;
  households: number;
  clear: number;
  correction: number;
  review: number;
  safety: number;
  safetyAlerts: number;
  itemsChecked: number;
  itemsWrong: number;
  fixesVerified: number;
  /** Share of judged inspections (not under review) that were clean. */
  cleanRate: number | null;
  lastAt: string | null;
}
export interface Group extends Tally {
  key: string;
}
export interface Report {
  level: ReportLevel;
  scope: ReportScope;
  from: string | null;
  to: string;
  rows: ScanRecord[];
  summary: Tally;
  groups: Group[];
  topItems: { label: string; stream: Stream; count: number }[];
}

export const levelOf = (s: ReportScope): ReportLevel =>
  s.flat ? "flat" : s.tower ? "tower" : "society";

function tally(rows: ScanRecord[]): Tally {
  const t: Tally = {
    inspections: rows.length,
    households: new Set(rows.map((r) => r.flat)).size,
    clear: 0, correction: 0, review: 0, safety: 0, safetyAlerts: 0,
    itemsChecked: 0, itemsWrong: 0, fixesVerified: 0,
    cleanRate: null,
    lastAt: rows.reduce<string | null>((m, r) => (!m || r.createdAt > m ? r.createdAt : m), null),
  };
  for (const r of rows) {
    t[outcomeOf(r)]++;
    if (hasSafetyAlert(r)) t.safetyAlerts++;
    if (inspectionStatus(r) === "review") continue;
    t.itemsChecked += r.score.itemsCounted;
    t.itemsWrong += r.score.itemsWrong;
    t.fixesVerified += r.items.filter((_, i) => isVerified(r, i)).length;
  }
  const judged = t.clear + t.correction + t.safety;
  t.cleanRate = judged ? t.clear / judged : null;
  return t;
}

export function buildReport(records: ScanRecord[], scope: ReportScope): Report {
  const level = levelOf(scope);
  const now = scope.now ?? new Date();
  const to = indiaDay(now);
  let from: string | null = null;
  if (scope.days !== null) {
    const days = Number.isFinite(scope.days) && scope.days > 0 ? Math.max(1, Math.min(36500, Math.floor(scope.days))) : 30;
    const d = new Date(`${to}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - (days - 1));
    from = d.toISOString().slice(0, 10);
  }
  const rows = records
    .filter((r) => r.society === scope.society)
    .filter((r) => !scope.tower || parseFlat(r.flat).tower === scope.tower)
    .filter((r) => !scope.flat || r.flat === scope.flat)
    .filter((r) => {
      const day = indiaDay(new Date(r.createdAt));
      return (!from || day >= from) && day <= to;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  // Society → one row per tower; tower → one row per flat; flat → no groups (history instead).
  const groups: Group[] = [];
  if (level !== "flat") {
    const by = new Map<string, ScanRecord[]>();
    for (const r of rows) {
      const key = level === "society" ? parseFlat(r.flat).tower : r.flat;
      by.set(key, [...(by.get(key) ?? []), r]);
    }
    for (const [key, list] of by) groups.push({ key, ...tally(list) });
    groups.sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
  }

  const counts = new Map<string, { label: string; stream: Stream; count: number }>();
  for (const r of rows.filter((r) => inspectionStatus(r) !== "review"))
    for (const i of r.items) {
      if (i.excluded || !i.counted || !i.wrong) continue;
      const key = `${i.label.toLowerCase()}|${i.belongs_to}`;
      const c = counts.get(key) ?? { label: i.label, stream: i.belongs_to, count: 0 };
      c.count++;
      counts.set(key, c);
    }
  const topItems = [...counts.values()].sort((a, b) => b.count - a.count).slice(0, 8);

  return { level, scope, from, to, rows, summary: tally(rows), groups, topItems };
}

const csvCell = (v: unknown) => {
  const raw = v === null || v === undefined ? "" : String(v);
  // Spreadsheet apps interpret leading formula characters even in quoted cells.
  const s = typeof v === "string" && /^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** One line per inspection, for spreadsheets. */
export function reportCsv(report: Report): string {
  const head = ["date", "time", "society", "tower", "flat", "bin", "outcome", "safety_alert", "items_checked", "items_wrong", "wrong_items", "fixes_verified", "inspection_id"];
  const lines = report.rows.map((r) => {
    const d = new Date(r.createdAt);
    const provisional = inspectionStatus(r) === "review";
    const wrong = r.items.filter((i) => !i.excluded && i.counted && i.wrong).map((i) => `${i.label} → ${STREAM_INFO[i.belongs_to].name}`);
    return [
      indiaDay(d),
      d.toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" }),
      r.society, parseFlat(r.flat).tower, r.flat, STREAM_INFO[r.declared].name, outcomeOf(r), hasSafetyAlert(r),
      provisional ? null : r.score.itemsCounted, provisional ? null : r.score.itemsWrong, provisional ? "" : wrong.join("; "),
      provisional ? null : r.items.filter((_, i) => isVerified(r, i)).length, r.id,
    ].map(csvCell).join(",");
  });
  return [head.join(","), ...lines].join("\n") + "\n";
}
