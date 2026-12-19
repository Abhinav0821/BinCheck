/**
 * Photo quality and fingerprinting, shared by the phone (canvas pixels) and
 * the server/benchmark (sharp pixels). Pure functions over RGBA so the
 * thresholds measured offline (benchmark/quality) are exactly what runs live.
 *
 * Inputs are expected at ANALYSIS_EDGE pixels on the long side.
 */
export const ANALYSIS_EDGE = 320;

export interface QualityMetrics {
  /** Mean luma, 0–255. */
  brightness: number;
  /** Standard deviation of luma, 0–128. */
  contrast: number;
  /** Variance of the 4-neighbour Laplacian of luma (higher = sharper). */
  sharpness: number;
  /** Share of pixels at the extremes (≤8 or ≥247). */
  clipped: number;
  /** Share of near-white pixels (≥250): blown highlights. */
  highClip: number;
  /** Laplacian variance ÷ luma variance: blur measure unaffected by dimming. */
  sharpnessNorm: number;
}
export type QualityProblem = "dark" | "bright" | "blurry" | "flat";

/**
 * Calibrated on 118 real waste photos (+ mild and severe synthetic variants):
 * each threshold sits 10% beyond the worst acceptable photo, so no original or
 * mildly degraded photo is flagged. See benchmark/quality/README.md.
 */
export const QUALITY_THRESHOLDS = {
  dark: 8.8, // mean luma below
  bright: 0.55, // share of blown-out pixels above
  blurry: 0.043, // normalised sharpness below
  flat: 4.8, // luma std below
};

export function luma(rgba: ArrayLike<number>, width: number, height: number) {
  const out = new Float32Array(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4)
    out[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
  return out;
}

export function measure(rgba: ArrayLike<number>, width: number, height: number): QualityMetrics {
  const y = luma(rgba, width, height);
  let sum = 0,
    sq = 0,
    clipped = 0,
    high = 0;
  for (const v of y) {
    sum += v;
    sq += v * v;
    if (v <= 8 || v >= 247) clipped++;
    if (v >= 250) high++;
  }
  const n = y.length;
  const brightness = sum / n;
  const contrast = Math.sqrt(Math.max(0, sq / n - brightness * brightness));
  let lsum = 0,
    lsq = 0,
    m = 0;
  for (let r = 1; r < height - 1; r++)
    for (let c = 1; c < width - 1; c++) {
      const i = r * width + c;
      const l = y[i - 1] + y[i + 1] + y[i - width] + y[i + width] - 4 * y[i];
      lsum += l;
      lsq += l * l;
      m++;
    }
  const lm = lsum / Math.max(1, m);
  const sharpness = lsq / Math.max(1, m) - lm * lm;
  return {
    brightness,
    contrast,
    sharpness,
    clipped: clipped / n,
    highClip: high / n,
    sharpnessNorm: sharpness / (contrast * contrast + 1),
  };
}

export function assess(m: QualityMetrics, t = QUALITY_THRESHOLDS): QualityProblem[] {
  const problems: QualityProblem[] = [];
  if (m.brightness < t.dark) problems.push("dark");
  else if (m.highClip > t.bright) problems.push("bright");
  if (m.contrast < t.flat) problems.push("flat");
  else if (m.sharpnessNorm < t.blurry) problems.push("blurry");
  return problems;
}

/**
 * Content signature for reuse detection: a 16×16 colour thumbnail, normalised
 * to zero mean / unit variance (so exposure changes don't matter), quantised to
 * int8 and base64-encoded (1 KB). Compared by Pearson correlation.
 * A layout hash was rejected: top-down bin photos share composition (dark bag,
 * central pile), so different bins collided — see benchmark/quality/README.md.
 */
const GRID = 16;
export function signature(rgba: ArrayLike<number>, width: number, height: number) {
  const cells = new Float64Array(GRID * GRID * 3);
  const counts = new Uint32Array(GRID * GRID);
  for (let r = 0; r < height; r++) {
    const cr = Math.min(GRID - 1, Math.floor((r * GRID) / height));
    for (let c = 0; c < width; c++) {
      const cc = Math.min(GRID - 1, Math.floor((c * GRID) / width));
      const k = cr * GRID + cc;
      const p = (r * width + c) * 4;
      cells[k * 3] += rgba[p];
      cells[k * 3 + 1] += rgba[p + 1];
      cells[k * 3 + 2] += rgba[p + 2];
      counts[k]++;
    }
  }
  for (let k = 0; k < counts.length; k++) for (let ch = 0; ch < 3; ch++) cells[k * 3 + ch] /= counts[k] || 1;
  let mean = 0;
  for (const v of cells) mean += v;
  mean /= cells.length;
  let sd = 0;
  for (const v of cells) sd += (v - mean) ** 2;
  sd = Math.sqrt(sd / cells.length) || 1;
  const q = new Int8Array(cells.length);
  for (let i = 0; i < cells.length; i++) q[i] = Math.max(-127, Math.min(127, Math.round(((cells[i] - mean) / sd) * 32)));
  let bin = "";
  for (const b of new Uint8Array(q.buffer)) bin += String.fromCharCode(b);
  return btoa(bin);
}
function decode(sig: string) {
  const bin = atob(sig);
  const u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return new Int8Array(u.buffer);
}
/** Pearson correlation of two signatures, −1…1. */
export function similarity(a: string, b: string) {
  const x = decode(a),
    y = decode(b);
  if (x.length !== y.length || !x.length) return 0;
  let mx = 0,
    my = 0;
  for (let i = 0; i < x.length; i++) {
    mx += x[i];
    my += y[i];
  }
  mx /= x.length;
  my /= y.length;
  let sxy = 0,
    sxx = 0,
    syy = 0;
  for (let i = 0; i < x.length; i++) {
    sxy += (x[i] - mx) * (y[i] - my);
    sxx += (x[i] - mx) ** 2;
    syy += (y[i] - my) ** 2;
  }
  return sxy / Math.sqrt(sxx * syy || 1);
}
/** Signatures at least this similar count as the same photo (calibrated). */
export const REUSE_SIMILARITY = 0.95;
