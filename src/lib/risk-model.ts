/**
 * Hierarchical audit planner (experimental — adopted only if it passes the
 * pre-registered gate in benchmark/scheduler/README.md).
 *
 * Contamination risk is estimated in layers — society → tower → floor → flat —
 * with empirical-Bayes partial pooling: a flat with little history borrows
 * strength from its floor and tower, a flat with a long history stands on its
 * own. Older inspections are down-weighted (half-life decay) so improvement
 * after a correction shows up. Priority slots are chosen by Thompson sampling
 * from each flat's posterior; the representative random sample is unchanged.
 */
import type { ScanRecord } from "./store.ts";
import type { Stream } from "./rules.ts";
import { inspectionStatus } from "./inspection.ts";
import { indiaDay, randomOrder, type AuditPlan, type AuditTask } from "./scheduler.ts";
import { parseFlat } from "./building.ts";

const dayMs = 86_400_000;

export interface HierarchicalOptions {
  randomFraction?: number;
  halfLifeDays?: number;
  seed?: string;
  /** "thompson", "greedy" (posterior mean + safety bonus) or "formula"
   * (the current planner's priority formula on the pooled posterior). */
  select?: "thompson" | "greedy" | "formula";
  /** Disable pooling above the flat (ablation). */
  pooling?: boolean;
}

// ── Deterministic randomness (plans must be stable across reloads) ──────────
function hash(str: string) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
export function rng(seed: string) {
  let a = hash(seed) || 1;
  return () => {
    // mulberry32
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function normal(u: () => number) {
  const r = Math.sqrt(-2 * Math.log(1 - u()));
  return r * Math.cos(2 * Math.PI * u());
}
// Marsaglia–Tsang gamma sampler.
function gamma(k: number, u: () => number): number {
  if (k < 1) return gamma(k + 1, u) * Math.pow(u() || 1e-12, 1 / k);
  const d = k - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number, v: number;
    do {
      x = normal(u);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const w = u();
    if (w < 1 - 0.0331 * x ** 4 || Math.log(w) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
export function betaSample(a: number, b: number, u: () => number) {
  const x = gamma(a, u);
  return x / (x + gamma(b, u));
}

// ── Empirical-Bayes pooling ─────────────────────────────────────────────────
interface Cell {
  y: number; // decayed contaminated inspections
  n: number; // decayed inspections
  parent: number; // parent-level mean
}
/** Method-of-moments Beta concentration for groups around their parents. */
function concentration(cells: Cell[], min = 2, max = 400) {
  const used = cells.filter((c) => c.n > 0.5);
  const N = used.reduce((s, c) => s + c.n, 0);
  if (used.length < 3 || N < 5) return max / 4;
  let between = 0,
    sampling = 0,
    mean = 0;
  for (const c of used) {
    const r = c.y / c.n;
    between += c.n * (r - c.parent) ** 2;
    sampling += c.parent * (1 - c.parent);
    mean += c.n * c.parent;
  }
  mean /= N;
  const tau2 = (between - sampling) / N;
  if (tau2 <= 1e-6) return max;
  return Math.min(max, Math.max(min, (mean * (1 - mean)) / tau2 - 1));
}

export interface FlatPosterior {
  flat: string;
  alpha: number;
  beta: number;
  mean: number;
  observations: number;
  neighbourMean: number; // pooled floor-level estimate
  societyMean: number;
  safety: number;
  repeated: number;
  daysSince: number | null;
  stream: Stream;
}

export function fitHierarchy(
  history: ScanRecord[],
  roster: string[],
  society: string,
  day: string,
  { halfLifeDays = 30, pooling = true }: Pick<HierarchicalOptions, "halfLifeDays" | "pooling"> = {},
): FlatPosterior[] {
  const flats = [...new Set(roster.map((f) => f.trim()).filter(Boolean))].sort();
  const today = Date.parse(day);
  const byFlat = new Map<string, ScanRecord[]>();
  for (const s of history) {
    if (s.society !== society) continue;
    if (indiaDay(new Date(s.createdAt)) >= day) continue;
    const list = byFlat.get(s.flat);
    if (list) list.push(s);
    else byFlat.set(s.flat, [s]);
  }
  const stats = flats.map((flat) => {
    const visits = (byFlat.get(flat) ?? []).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const obs = visits.filter((s) => inspectionStatus(s) !== "review" && s.score.itemsCounted > 0).slice(0, 40);
    let y = 0,
      n = 0;
    for (const s of obs) {
      const age = Math.max(0, (today - Date.parse(indiaDay(new Date(s.createdAt)))) / dayMs);
      const w = Math.pow(0.5, age / halfLifeDays);
      n += w;
      if (s.score.itemsWrong > 0) y += w;
    }
    const recent = visits[0];
    const daysSince = recent
      ? Math.max(0, Math.round((today - Date.parse(indiaDay(new Date(recent.createdAt)))) / dayMs))
      : null;
    const unit = parseFlat(flat);
    return {
      flat,
      y,
      n,
      observations: obs.length,
      tower: unit.tower,
      floor: `${unit.tower}|${unit.floor ?? "?"}`,
      safety: visits.slice(0, 5).filter((s) => s.items.some((i) => i.harm === 3 && !i.excluded)).length,
      repeated: obs.slice(0, 5).filter((s) => s.score.itemsWrong > 0).length,
      daysSince,
      stream: ([...obs].sort((a, b) => b.score.harmPoints - a.score.harmPoints)[0]?.declared ??
        (hash(flat + day) % 2 ? "wet" : "dry")) as Stream,
    };
  });

  const Y = stats.reduce((s, f) => s + f.y, 0);
  const Nn = stats.reduce((s, f) => s + f.n, 0);
  const societyMean = (Y + 1) / (Nn + 2);

  const sum = (key: "tower" | "floor") => {
    const m = new Map<string, { y: number; n: number }>();
    for (const f of stats) {
      const g = m.get(f[key]) ?? { y: 0, n: 0 };
      g.y += f.y;
      g.n += f.n;
      m.set(f[key], g);
    }
    return m;
  };
  const towers = sum("tower");
  const floors = sum("floor");

  const towerMean = new Map<string, number>();
  const floorMean = new Map<string, number>();
  if (pooling) {
    const kT = concentration([...towers.values()].map((g) => ({ ...g, parent: societyMean })));
    for (const [k, g] of towers) towerMean.set(k, (g.y + kT * societyMean) / (g.n + kT));
    const floorTower = new Map(stats.map((f) => [f.floor, f.tower]));
    const kF = concentration(
      [...floors.entries()].map(([k, g]) => ({ ...g, parent: towerMean.get(floorTower.get(k)!)! })),
    );
    for (const [k, g] of floors) {
      const parent = towerMean.get(floorTower.get(k)!)!;
      floorMean.set(k, (g.y + kF * parent) / (g.n + kF));
    }
  }
  const parentOf = (f: (typeof stats)[number]) => (pooling ? floorMean.get(f.floor)! : societyMean);
  const kH = pooling
    ? concentration(stats.map((f) => ({ y: f.y, n: f.n, parent: parentOf(f) })), 2, 200)
    : 2;

  return stats.map((f) => {
    const parent = Math.min(0.98, Math.max(0.02, parentOf(f)));
    const alpha = kH * parent + f.y;
    const beta = kH * (1 - parent) + (f.n - f.y);
    return {
      flat: f.flat,
      alpha,
      beta,
      mean: alpha / (alpha + beta),
      observations: f.observations,
      neighbourMean: parent,
      societyMean,
      safety: f.safety,
      repeated: f.repeated,
      daysSince: f.daysSince,
      stream: f.stream,
    };
  });
}

export function planAuditsHierarchical(
  history: ScanRecord[],
  roster: string[],
  society: string,
  budget: number,
  day: string,
  { randomFraction = 0.2, halfLifeDays = 30, seed = "daily", select = "thompson", pooling = true }: HierarchicalOptions = {},
): AuditPlan {
  const posteriors = fitHierarchy(history, roster, society, day, { halfLifeDays, pooling });
  const limit = Math.min(posteriors.length, Math.max(0, Math.floor(budget)));
  const randomCount = Math.min(limit, Math.max(limit ? 1 : 0, Math.ceil(limit * randomFraction)));
  const draw = rng(`${society}|${day}|${seed}|thompson`);

  const candidates: AuditTask[] = posteriors.map((p) => {
    const sd = Math.sqrt((p.alpha * p.beta) / ((p.alpha + p.beta) ** 2 * (p.alpha + p.beta + 1)));
    const overdue = Math.min((p.daysSince ?? 14) / 14, 1);
    const sampled =
      select === "thompson"
        ? betaSample(p.alpha, p.beta, draw)
        : select === "formula"
          ? p.mean + 0.7 * sd + 0.25 * overdue + 0.06 * p.repeated
          : p.mean;
    const reason = p.safety
      ? "Safety follow-up"
      : p.repeated >= 2
        ? "Repeated contamination"
        : p.observations < 2 && p.neighbourMean > p.societyMean * 1.25
          ? "High-risk floor"
          : p.daysSince === null
            ? "New household"
            : p.daysSince > 7
              ? "Overdue inspection"
              : "Estimated contamination risk";
    return {
      flat: p.flat,
      declared: p.stream,
      kind: "priority",
      probability: p.mean,
      priority: sampled + 0.15 * p.safety,
      observations: p.observations,
      daysSince: p.daysSince,
      reason,
    };
  });
  const sample = randomOrder(candidates, `${society}|${day}|${seed}`, (t) => t.flat)
    .slice(0, randomCount)
    .map((t) => ({ ...t, kind: "random" as const, reason: "Representative random sample" }));
  const selected = new Set(sample.map((t) => t.flat));
  const priority = candidates
    .filter((t) => !selected.has(t.flat))
    .sort((a, b) => b.priority - a.priority || a.flat.localeCompare(b.flat))
    .slice(0, limit - randomCount);
  return { day, society, population: posteriors.length, budget: limit, randomCount, tasks: [...priority, ...sample] };
}

/**
 * Probability-proportional-to-size design (variant P2): every slot is drawn
 * with a known inclusion probability, so a Hájek estimator over *all*
 * inspections estimates society-wide contamination without a random block.
 */
export function planAuditsPPS(
  history: ScanRecord[],
  roster: string[],
  society: string,
  budget: number,
  day: string,
  { halfLifeDays = 30, seed = "daily", floorShare = 0.3 }: { halfLifeDays?: number; seed?: string; floorShare?: number } = {},
): AuditPlan & { inclusion: Map<string, number> } {
  const posteriors = fitHierarchy(history, roster, society, day, { halfLifeDays });
  const k = Math.min(posteriors.length, Math.max(0, Math.floor(budget)));
  const raw = posteriors.map((p) => p.mean + 0.15 * p.safety);
  const avg = raw.reduce((s, x) => s + x, 0) / Math.max(1, raw.length);
  const size = raw.map((x) => Math.max(x, floorShare * avg));
  // Inclusion probabilities π_i = min(1, c·size_i) with Σπ = k (iterative capping).
  const pi = new Array(size.length).fill(0);
  let capped = new Set<number>();
  for (let iter = 0; iter < 20; iter++) {
    const free = size.reduce((s, x, i) => (capped.has(i) ? s : s + x), 0);
    const c = (k - capped.size) / (free || 1);
    const next = new Set(capped);
    size.forEach((x, i) => {
      pi[i] = capped.has(i) ? 1 : Math.min(1, c * x);
      if (pi[i] >= 1) next.add(i);
    });
    if (next.size === capped.size) break;
    capped = next;
  }
  // Systematic sampling on a random permutation gives exactly k picks with these π.
  const order = randomOrder(posteriors.map((_, i) => i), `${society}|${day}|${seed}|pps`, (i) => posteriors[i].flat);
  const u = rng(`${society}|${day}|${seed}|start`)();
  const picks: number[] = [];
  let cum = 0,
    next = u;
  for (const i of order) {
    cum += pi[i];
    while (next < cum - 1e-12 && picks.length < k) {
      picks.push(i);
      next += 1;
    }
  }
  const inclusion = new Map(posteriors.map((p, i) => [p.flat, pi[i]]));
  const tasks: AuditTask[] = picks.map((i) => {
    const p = posteriors[i];
    return {
      flat: p.flat,
      declared: p.stream,
      kind: "priority",
      probability: p.mean,
      priority: raw[i],
      observations: p.observations,
      daysSince: p.daysSince,
      reason: p.safety ? "Safety follow-up" : "Estimated contamination risk",
    };
  });
  return { day, society, population: posteriors.length, budget: k, randomCount: 0, tasks, inclusion };
}
