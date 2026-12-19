/** Turns a flat roster into towers → floors → units for the building map.
 * Understands the common Indian society format "B-204" (tower B, floor 2,
 * unit 04) and "J-1001" (floor 10). Anything else is grouped by its prefix. */
export interface Unit {
  flat: string;
  tower: string;
  floor: number | null;
  unit: string;
}
export interface Floor {
  floor: number | null;
  units: Unit[];
}
export interface Tower {
  tower: string;
  floors: Floor[];
  size: number;
}

export function parseFlat(flat: string): Unit {
  const m = flat.trim().match(/^([A-Za-z]{1,3})[-\s/]?(\d{3,4})$/);
  if (m) {
    const n = Number(m[2]);
    const floor = Math.floor(n / 100);
    return { flat, tower: m[1].toUpperCase(), floor, unit: String(n % 100).padStart(2, "0") };
  }
  const prefix = flat.match(/^([A-Za-z]+)/)?.[1]?.toUpperCase() ?? "#";
  return { flat, tower: prefix, floor: null, unit: flat };
}

export function groupTowers(flats: string[]): Tower[] {
  const towers = new Map<string, Map<number | null, Unit[]>>();
  for (const flat of flats) {
    const u = parseFlat(flat);
    const floors = towers.get(u.tower) ?? new Map<number | null, Unit[]>();
    floors.set(u.floor, [...(floors.get(u.floor) ?? []), u]);
    towers.set(u.tower, floors);
  }
  return [...towers.entries()]
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([tower, floors]) => {
      const list = [...floors.entries()]
        .sort(([a], [b]) => (b ?? -1) - (a ?? -1))
        .map(([floor, units]) => ({
          floor,
          units: units.sort((a, b) => a.flat.localeCompare(b.flat, undefined, { numeric: true })),
        }));
      return { tower, floors: list, size: list.reduce((n, f) => n + f.units.length, 0) };
    });
}

export const LAYOUT_LIMITS = {
  towers: [1, 12],
  floors: [5, 20],
  perFloor: [1, 4],
} as const;
export interface Layout {
  towers: number;
  floors: number;
  perFloor: number;
}
const clamp = (n: number, [lo, hi]: readonly [number, number]) =>
  Math.min(hi, Math.max(lo, Math.round(n) || lo));

/** Generates "A-101 … L-2004" for a uniform society layout. */
export function buildRoster(layout: Layout): string[] {
  const towers = clamp(layout.towers, LAYOUT_LIMITS.towers);
  const floors = clamp(layout.floors, LAYOUT_LIMITS.floors);
  const perFloor = clamp(layout.perFloor, LAYOUT_LIMITS.perFloor);
  const out: string[] = [];
  for (let t = 0; t < towers; t++)
    for (let f = 1; f <= floors; f++)
      for (let u = 1; u <= perFloor; u++)
        out.push(`${String.fromCharCode(65 + t)}-${f * 100 + u}`);
  return out;
}

/** Best guess at the layout behind an existing roster (for the settings form). */
export function inferLayout(flats: string[]): Layout {
  const towers = groupTowers(flats).filter((t) => t.floors.some((f) => f.floor !== null));
  if (!towers.length) return { towers: 10, floors: 10, perFloor: 2 };
  const floors = Math.max(...towers.map((t) => t.floors.length));
  const perFloor = Math.max(...towers.flatMap((t) => t.floors.map((f) => f.units.length)));
  return {
    towers: clamp(towers.length, LAYOUT_LIMITS.towers),
    floors: clamp(floors, LAYOUT_LIMITS.floors),
    perFloor: clamp(perFloor, LAYOUT_LIMITS.perFloor),
  };
}

/** Collection order is independent of the risk-based selection order. */
export function walkingOrder<T extends { flat: string }>(tasks: T[]): T[] {
  return [...tasks].sort((a, b) => {
    const x = parseFlat(a.flat);
    const y = parseFlat(b.flat);
    return x.tower.localeCompare(y.tower, undefined, { numeric: true }) || (y.floor ?? 0) - (x.floor ?? 0) || x.unit.localeCompare(y.unit, undefined, { numeric: true });
  });
}
