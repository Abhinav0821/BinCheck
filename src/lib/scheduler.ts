import type { ScanRecord } from "./store.ts";
import type { Stream } from "./rules.ts";
import { inspectionStatus } from "./inspection.ts";

export interface AuditTask {
  flat: string;
  declared: Stream;
  kind: "random" | "priority";
  probability: number;
  priority: number;
  observations: number;
  daysSince: number | null;
  reason: string;
}
export interface AuditPlan {
  day: string;
  society: string;
  population: number;
  budget: number;
  randomCount: number;
  tasks: AuditTask[];
}
// India Standard Time is a fixed UTC+05:30 with no daylight saving, so plain
// arithmetic matches Intl's "Asia/Kolkata" result and is orders of magnitude
// faster (this runs inside every replay and simulation loop).
const IST_OFFSET_MS = 330 * 60_000;
export function indiaDay(date = new Date()) {
  return new Date(date.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}
const dayMs = 86_400_000;
function hash(str: string) {
  let result = 2166136261;
  for (let i = 0; i < str.length; i++)
    result = Math.imul(result ^ str.charCodeAt(i), 16777619);
  result ^= result >>> 16;
  result = Math.imul(result, 0x85ebca6b);
  result ^= result >>> 13;
  result = Math.imul(result, 0xc2b2ae35);
  return (result ^ (result >>> 16)) >>> 0;
}
export function randomOrder<T>(
  rows: T[],
  seed: string,
  key: (item: T) => string,
): T[] {
  const result = [...rows].sort((a, b) => key(a).localeCompare(key(b)));
  let state = hash(seed) || 1;
  for (let i = result.length - 1; i > 0; i--) {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    const j = Math.floor(((state >>> 0) / 4294967296) * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
export function planAudits(
  history: ScanRecord[],
  roster: string[],
  society: string,
  budget: number,
  day: string,
  randomFraction = 0.2,
  seed = "daily",
): AuditPlan {
  const flats = [
    ...new Set(roster.map((f) => f.trim()).filter(Boolean)),
  ].sort();
  const limit = Math.min(flats.length, Math.max(0, Math.floor(budget)));
  const randomCount = Math.min(
    limit,
    Math.max(limit ? 1 : 0, Math.ceil(limit * randomFraction)),
  );
  const prior = history.filter(
    (s) => s.society === society && indiaDay(new Date(s.createdAt)) < day,
  );
  const grouped = new Map<string, ScanRecord[]>();
  for (const s of prior)
    grouped.set(s.flat, [...(grouped.get(s.flat) ?? []), s]);
  const candidates: AuditTask[] = flats.map((flat) => {
    const visits = (grouped.get(flat) ?? []).sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    const observations = visits
      .filter(
        (s) => inspectionStatus(s) !== "review" && s.score.itemsCounted > 0,
      )
      .slice(0, 20);
    const contaminated = observations.filter(
      (s) => s.score.itemsWrong > 0,
    ).length;
    // Beta(1,1) prior, Bernoulli event = an audited bin has contamination.
    const alpha = 1 + contaminated,
      beta = 1 + observations.length - contaminated;
    const probability = alpha / (alpha + beta);
    const uncertainty = Math.sqrt(
      (alpha * beta) / ((alpha + beta) ** 2 * (alpha + beta + 1)),
    );
    const recent = visits[0];
    const daysSince = recent
      ? Math.max(
          0,
          Math.round(
            (Date.parse(day) -
              Date.parse(indiaDay(new Date(recent.createdAt)))) /
              dayMs,
          ),
        )
      : null;
    const safety = visits
      .slice(0, 5)
      .filter((s) => s.items.some((i) => i.harm === 3 && !i.excluded)).length;
    const repeated = observations
      .slice(0, 5)
      .filter((s) => s.score.itemsWrong > 0).length;
    const overdue = Math.min((daysSince ?? 14) / 14, 1);
    const priority =
      probability +
      0.7 * uncertainty +
      0.25 * overdue +
      0.15 * safety +
      0.06 * repeated;
    const reason = safety
      ? "Safety follow-up"
      : repeated >= 2
        ? "Repeated contamination"
        : daysSince === null
          ? "New household"
          : daysSince > 7
            ? "Overdue inspection"
            : "Estimated contamination risk";
    // Focus the historically problem-prone stream; alternate for equal/no data.
    const stream =
      [...observations].sort(
        (a, b) => b.score.harmPoints - a.score.harmPoints,
      )[0]?.declared ?? (hash(flat + day) % 2 ? "wet" : "dry");
    return {
      flat,
      declared: stream,
      kind: "priority",
      probability,
      priority,
      observations: observations.length,
      daysSince,
      reason,
    };
  });
  const sample = randomOrder(
    candidates,
    `${society}|${day}|${seed}`,
    (t) => t.flat,
  )
    .slice(0, randomCount)
    .map((t) => ({
      ...t,
      kind: "random" as const,
      reason: "Representative random sample",
    }));
  const selected = new Set(sample.map((t) => t.flat));
  const priority = candidates
    .filter((t) => !selected.has(t.flat))
    .sort((a, b) => b.priority - a.priority || a.flat.localeCompare(b.flat))
    .slice(0, limit - randomCount);
  return {
    day,
    society,
    population: flats.length,
    budget: limit,
    randomCount,
    tasks: [...priority, ...sample],
  };
}

// Held-out historical replay, restricted to household/day observations actually
// available. Each strategy gets the same budget and sees only earlier days.
export function replayAudits(
  records: ScanRecord[],
  society: string,
  budget: number,
  planner: (
    history: ScanRecord[],
    roster: string[],
    society: string,
    budget: number,
    day: string,
  ) => AuditPlan = planAudits,
) {
  const rows = records.filter(
    (s) =>
      s.society === society &&
      inspectionStatus(s) !== "review" &&
      s.score.itemsCounted > 0,
  );
  const days = [
    ...new Set(rows.map((s) => indiaDay(new Date(s.createdAt)))),
  ].sort();
  let inspections = 0,
    adaptive = 0,
    random = 0,
    adaptiveHarm = 0,
    randomHarm = 0,
    adaptiveSafety = 0,
    randomSafety = 0,
    evaluatedDays = 0;
  for (const day of days) {
    const today = new Map<string, ScanRecord>();
    for (const s of rows
      .filter((s) => indiaDay(new Date(s.createdAt)) === day)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt)))
      if (!today.has(s.flat)) today.set(s.flat, s);
    // Skip all-household inspection days (no meaningful selection comparison).
    const limit = Math.min(budget, today.size - 1);
    if (limit < 1) continue;
    const roster = [...today.keys()];
    const plan = planner(rows, roster, society, limit, day);
    for (const task of plan.tasks) {
      const s = today.get(task.flat)!;
      adaptive += s.score.itemsWrong;
      adaptiveHarm += s.score.harmPoints;
      adaptiveSafety += s.items.filter((i) => i.counted && i.harm === 3).length;
    }
    // Expected value of uniform random sampling, exact and free of random variance.
    const fraction = limit / today.size;
    for (const s of today.values()) {
      random += s.score.itemsWrong * fraction;
      randomHarm += s.score.harmPoints * fraction;
      randomSafety +=
        s.items.filter((i) => i.counted && i.harm === 3).length * fraction;
    }
    inspections += limit;
    evaluatedDays++;
  }
  return {
    inspections,
    days: evaluatedDays,
    adaptive,
    random,
    adaptiveHarm,
    randomHarm,
    adaptiveSafety,
    randomSafety,
  };
}

// Synthetic counterfactual audit-policy experiment. Both policies see identical
// latent outcomes but learn only from households they actually inspect. This
// measures allocation efficiency under an explicit, stationary risk model.
export function simulateAuditPolicies(
  budget = 25,
  population = 200,
  days = 42,
) {
  const roster = Array.from(
    { length: population },
    (_, i) => `H-${String(i + 1).padStart(3, "0")}`,
  );
  const society = "Simulation";
  const adaptiveHistory: ScanRecord[] = [];
  const randomHistory: ScanRecord[] = [];
  let adaptive = 0,
    uniform = 0,
    adaptiveSafety = 0,
    uniformSafety = 0,
    slots = 0;
  const unit = (key: string) => hash(key) / 4294967296;
  for (let day = 0; day < days; day++) {
    const date = new Date(Date.UTC(2026, 0, 1 + day))
      .toISOString()
      .slice(0, 10);
    const outcomes = new Map(
      roster.map((flat) => {
        const latent = unit(`risk|${flat}`);
        const probability = latent < 0.2 ? 0.72 : latent < 0.55 ? 0.3 : 0.06;
        // Mix the day-specific key before sampling to avoid correlated nearby IDs.
        const dirty = unit(`outcome|${flat}|${date}`) < probability;
        const hazard =
          dirty &&
          unit(`severity|${date}|${flat}`) < (latent < 0.2 ? 0.22 : 0.07);
        const wrong = dirty
          ? 1 + Number(unit(`items|${date}|${flat}`) > 0.6)
          : 0;
        const score = {
          itemsCounted: 8,
          itemsWrong: wrong,
          contaminationRate: wrong / 8,
          harmPoints: hazard ? 3 + Math.max(0, wrong - 1) * 2 : wrong * 2,
          score: Math.round(
            (100 * (8 - wrong)) /
              (8 -
                wrong +
                (hazard ? 3 + Math.max(0, wrong - 1) * 2 : wrong * 2)),
          ),
          grade: hazard
            ? ("D" as const)
            : wrong
              ? ("B" as const)
              : ("A" as const),
          worst: hazard ? 3 : wrong ? 2 : 0,
        };
        const record: ScanRecord = {
          id: `${date}-${flat}`,
          createdAt: `${date}T07:00:00+05:30`,
          society,
          flat,
          declared: "wet",
          image: null,
          summary_en: "",
          summary_hi: "",
          demo: true,
          status: wrong ? "correction" : "clear",
          items: [],
          score,
        };
        if (hazard)
          record.items = [
            {
              label: "Synthetic safety risk",
              material: "synthetic",
              belongs_to: "hazardous",
              confidence: 1,
              box: [0, 0, 0, 0],
              fix_en: "",
              fix_hi: "",
              counted: true,
              wrong: true,
              harm: 3,
            },
          ];
        return [flat, record] as const;
      }),
    );
    const plan = planAudits(adaptiveHistory, roster, society, budget, date);
    const control = randomOrder(
      roster,
      `control|${date}`,
      (flat) => flat,
    ).slice(0, plan.budget);
    for (const task of plan.tasks) {
      const s = outcomes.get(task.flat)!;
      adaptiveHistory.push(s);
      adaptive += s.score.itemsWrong;
      adaptiveSafety += Number(s.score.worst === 3);
    }
    for (const flat of control) {
      const s = outcomes.get(flat)!;
      randomHistory.push(s);
      uniform += s.score.itemsWrong;
      uniformSafety += Number(s.score.worst === 3);
    }
    slots += plan.budget;
  }
  return {
    population,
    days,
    slots,
    adaptive,
    uniform,
    adaptiveSafety,
    uniformSafety,
  };
}
