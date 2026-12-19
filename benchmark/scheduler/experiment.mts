/**
 * Pre-registered comparison of audit planners. See README.md in this folder
 * for the gate. Run:
 *   node --experimental-strip-types benchmark/scheduler/experiment.mts
 */
import fs from "node:fs";
import { planAudits, replayAudits, type AuditPlan } from "../../src/lib/scheduler.ts";
import { planAuditsHierarchical, planAuditsPPS, rng } from "../../src/lib/risk-model.ts";
import { buildRoster } from "../../src/lib/building.ts";
import type { ScanRecord } from "../../src/lib/store.ts";

type Planner = (h: ScanRecord[], r: string[], s: string, b: number, d: string) => AuditPlan & { inclusion?: Map<string, number> };
const POLICIES: Record<string, Planner> = {
  current: planAudits,
  hier_ts: planAuditsHierarchical,
  hier_greedy: (h, r, s, b, d) => planAuditsHierarchical(h, r, s, b, d, { select: "greedy" }),
  flat_ts: (h, r, s, b, d) => planAuditsHierarchical(h, r, s, b, d, { pooling: false }),
  pps: planAuditsPPS,
  hier_formula: (h, r, s, b, d) => planAuditsHierarchical(h, r, s, b, d, { select: "formula" }),
};
const SEED_OFFSET = Number(process.env.SEED_OFFSET ?? 0);

interface Scenario {
  name: string;
  clustered: boolean;
  behaviour: boolean;
  coldStart: boolean;
  mixture?: boolean; // the original stationary three-class model, no structure
}
const SCENARIOS: Scenario[] = [
  { name: "S0 independent (original)", clustered: false, behaviour: false, coldStart: false, mixture: true },
  { name: "S1 clustered", clustered: true, behaviour: false, coldStart: false },
  { name: "S2 clustered + behaviour change", clustered: true, behaviour: true, coldStart: false },
  { name: "S3 clustered + new flats", clustered: true, behaviour: false, coldStart: true },
  { name: "S4 all of the above", clustered: true, behaviour: true, coldStart: true },
];

const SEEDS = Number(process.env.SEEDS ?? 40);
const DAYS = 42;
const BUDGET = Number(process.env.BUDGET ?? 25);
const LAYOUT = { towers: Number(process.env.TOWERS ?? 10), floors: Number(process.env.FLOORS ?? 10), perFloor: Number(process.env.PER ?? 2) };
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const logit = (p: number) => Math.log(p / (1 - p));
const gauss = (u: () => number) => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());

function world(sc: Scenario, seed: number) {
  const all = buildRoster(LAYOUT);
  const u = rng(`world|${sc.name}|${seed}`);
  const tower = new Map<string, number>();
  const floor = new Map<string, number>();
  const base = new Map<string, number>();
  const responder = new Map<string, boolean>();
  const joinDay = new Map<string, number>();
  for (const flat of all) {
    const [t, num] = flat.split("-");
    const f = `${t}|${Math.floor(Number(num) / 100)}`;
    if (!tower.has(t)) tower.set(t, gauss(u) * 0.8);
    if (!floor.has(f)) floor.set(f, gauss(u) * 0.6);
    let b: number;
    if (sc.mixture) {
      const latent = u();
      b = logit(latent < 0.2 ? 0.72 : latent < 0.55 ? 0.3 : 0.06);
    } else b = logit(0.2) + tower.get(t)! + floor.get(f)! + gauss(u) * 0.9;
    base.set(flat, b);
    responder.set(flat, u() < 0.6);
    joinDay.set(flat, sc.coldStart && u() < 0.3 ? 14 : 0);
  }
  // Exogenous drift (same for every policy): occasional lasting shifts.
  const drift = new Map<string, number[]>();
  for (const flat of all) {
    const d: number[] = [];
    let x = 0;
    for (let day = 0; day < DAYS; day++) {
      if (sc.behaviour && day % 7 === 0 && u() < 0.05) x += (u() < 0.5 ? -1 : 1) * 1.2;
      d.push(x);
    }
    drift.set(flat, d);
  }
  return { all, base, responder, joinDay, drift };
}

function run(sc: Scenario, seed: number, planner: Planner) {
  const w = world(sc, seed);
  const history: ScanRecord[] = [];
  const offset = new Map<string, number>(w.all.map((f) => [f, 0]));
  let found = 0,
    items = 0,
    safety = 0,
    exposure = 0;
  const estErr: number[] = [];
  const daily: { prevalence: number; obs: { y: number; pi?: number; random: boolean }[] }[] = [];
  for (let day = 0; day < DAYS; day++) {
    const date = new Date(Date.UTC(2026, 0, 1 + day)).toISOString().slice(0, 10);
    const roster = w.all.filter((f) => w.joinDay.get(f)! <= day);
    const prob = new Map<string, number>();
    for (const f of roster) {
      if (sc.behaviour) offset.set(f, offset.get(f)! * Math.pow(0.5, 1 / 20));
      prob.set(f, sigmoid(w.base.get(f)! + w.drift.get(f)![day] + offset.get(f)!));
    }
    const prevalence = roster.reduce((s, f) => s + prob.get(f)!, 0) / roster.length;
    exposure += prevalence;
    const plan = planner(history, roster, "Sim", BUDGET, date);
    const obs: { y: number; pi?: number; random: boolean }[] = [];
    for (const task of plan.tasks) {
      const f = task.flat;
      const o = rng(`outcome|${sc.name}|${seed}|${f}|${day}`); // common random numbers
      const p = prob.get(f)!;
      const dirty = o() < p;
      const hazard = dirty && o() < 0.03 + 0.25 * p;
      const wrong = dirty ? 1 + Number(o() > 0.6) : 0;
      found += Number(dirty);
      items += wrong;
      safety += Number(hazard);
      obs.push({ y: Number(dirty), pi: plan.inclusion?.get(f), random: task.kind === "random" });
      if (dirty && sc.behaviour && w.responder.get(f)) offset.set(f, offset.get(f)! - 1.5);
      history.push({
        id: `${date}-${f}`,
        createdAt: `${date}T07:00:00+05:30`,
        society: "Sim",
        flat: f,
        declared: "wet",
        image: null,
        summary_en: "",
        summary_hi: "",
        demo: true,
        status: wrong ? "correction" : "clear",
        items: hazard
          ? [{ label: "hazard", material: "", belongs_to: "hazardous", confidence: 1, box: [0, 0, 0, 0], fix_en: "", fix_hi: "", counted: true, wrong: true, harm: 3 }]
          : [],
        score: { itemsCounted: 8, itemsWrong: wrong, contaminationRate: wrong / 8, harmPoints: hazard ? 3 : wrong * 2, score: 0, grade: "A", worst: hazard ? 3 : wrong ? 2 : 0 },
      } as ScanRecord);
    }
    daily.push({ prevalence, obs });
    // Society-wide estimate over a trailing 14-day window.
    if (day >= 13) {
      const win = daily.slice(-14);
      const truth = win.reduce((s, d) => s + d.prevalence, 0) / win.length;
      const all = win.flatMap((d) => d.obs);
      let est: number;
      if (all.some((x) => x.pi !== undefined)) {
        const num = all.reduce((s, x) => s + x.y / x.pi!, 0);
        const den = all.reduce((s, x) => s + 1 / x.pi!, 0);
        est = num / den;
      } else {
        const r = all.filter((x) => x.random);
        est = r.reduce((s, x) => s + x.y, 0) / Math.max(1, r.length);
      }
      estErr.push((est - truth) ** 2);
    }
  }
  return { found, items, safety, exposure: exposure / DAYS, mse: estErr.reduce((s, x) => s + x, 0) / estErr.length };
}

const ci = (xs: number[]) => {
  const m = xs.reduce((s, x) => s + x, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
  return { mean: m, lo: m - (1.96 * sd) / Math.sqrt(xs.length), hi: m + (1.96 * sd) / Math.sqrt(xs.length) };
};
const fmt = (c: { mean: number; lo: number; hi: number }, d = 1) => `${c.mean.toFixed(d)} [${c.lo.toFixed(d)}, ${c.hi.toFixed(d)}]`;

const out: Record<string, unknown> = { seeds: SEEDS, seedOffset: SEED_OFFSET, days: DAYS, budget: BUDGET, layout: LAYOUT, scenarios: {} };
for (const sc of SCENARIOS) {
  const res: Record<string, ReturnType<typeof run>[]> = {};
  for (const [name, planner] of Object.entries(POLICIES)) res[name] = Array.from({ length: SEEDS }, (_, s) => run(sc, s + SEED_OFFSET, planner));
  console.log(`\n== ${sc.name}  (${SEEDS} seeds, ${DAYS} days, budget ${BUDGET}, ${buildRoster(LAYOUT).length} flats)`);
  const rows: Record<string, unknown> = {};
  for (const name of Object.keys(POLICIES)) {
    const r = res[name];
    const d = r.map((x, i) => x.found - res.current[i].found);
    const ds = r.map((x, i) => x.safety - res.current[i].safety);
    const rmse = Math.sqrt(r.reduce((s, x) => s + x.mse, 0) / r.length);
    const row = {
      found: ci(r.map((x) => x.found)),
      diffFound: ci(d),
      diffSafety: ci(ds),
      exposure: ci(r.map((x) => x.exposure * 100)),
      rmsePct: rmse * 100,
    };
    rows[name] = row;
    console.log(
      `${name.padEnd(12)} dirty bins found ${fmt(row.found)} | Δ vs current ${fmt(row.diffFound)} | Δ safety ${fmt(row.diffSafety)} | avg prevalence ${fmt(row.exposure, 2)}% | estimate RMSE ${row.rmsePct.toFixed(2)} pts`,
    );
  }
  (out.scenarios as Record<string, unknown>)[sc.name] = rows;
}

// Historical replay on the stored demo society (real recorded inspections).
const records = JSON.parse(fs.readFileSync("data/scans.json", "utf8")) as ScanRecord[];
const society = "Green Park Apartments (sample)";
const replay: Record<string, unknown> = {};
console.log(`\n== Historical replay: ${society}`);
for (const [name, planner] of Object.entries(POLICIES)) {
  if (name === "pps") continue; // replay compares fixed-size selections only
  const r = replayAudits(records, society, 25, planner);
  replay[name] = r;
  console.log(`${name.padEnd(12)} contaminants ${r.adaptive} (uniform expectation ${r.random.toFixed(1)}) | harm ${r.adaptiveHarm} | safety ${r.adaptiveSafety} over ${r.days} days`);
}
out.replay = replay;
fs.writeFileSync(`benchmark/scheduler/results${process.env.TAG ? "-" + process.env.TAG : ""}.json`, JSON.stringify(out, null, 2));
