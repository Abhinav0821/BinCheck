import { ANALYSIS_EDGE, assess, measure, type QualityProblem } from "./quality.ts";
// Client-side photo preparation. We resize to exactly the size Claude would
// resize to anyway, so the bounding boxes it returns are in the pixels of the
// image we store and draw on: no rescaling guesswork afterwards.
//
// Limits for Claude 4.7 and later models (high-resolution tier):
const MAX_EDGE = 2576;
const MAX_TOKENS = 4784;
const PATCH = 28;

function roundHalfEven(x: number) {
  const r = Math.round(x);
  return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
}

function fits(w: number, h: number) {
  return (
    Math.ceil(w / PATCH) * PATCH <= MAX_EDGE &&
    Math.ceil(h / PATCH) * PATCH <= MAX_EDGE &&
    Math.ceil(w / PATCH) * Math.ceil(h / PATCH) <= MAX_TOKENS
  );
}

export function claudeSize(width: number, height: number): [number, number] {
  if (fits(width, height)) return [width, height];
  if (height > width) {
    const [h, w] = claudeSize(height, width);
    return [w, h];
  }
  const aspect = width / height;
  let lo = 1;
  let hi = width;
  while (lo + 1 < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (fits(mid, Math.max(roundHalfEven(mid / aspect), 1))) lo = mid;
    else hi = mid;
  }
  return [lo, Math.max(roundHalfEven(lo / aspect), 1)];
}

export interface PreparedImage {
  blob: Blob;
  url: string;
  width: number;
  height: number;
  /** On-device quality warnings (empty = fine). */
  problems: QualityProblem[];
}

export async function prepareImage(file: File): Promise<PreparedImage> {
  // imageOrientation applies the EXIF rotation phones write.
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const [width, height] = claudeSize(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, 0, 0, width, height);
  // Quality check on a small copy: same maths as the calibrated benchmark.
  const scale = ANALYSIS_EDGE / Math.max(bitmap.width, bitmap.height);
  const sw = Math.max(1, Math.round(bitmap.width * Math.min(1, scale)));
  const sh = Math.max(1, Math.round(bitmap.height * Math.min(1, scale)));
  const small = document.createElement("canvas");
  small.width = sw;
  small.height = sh;
  const sctx = small.getContext("2d", { willReadFrequently: true })!;
  sctx.imageSmoothingQuality = "high";
  sctx.drawImage(bitmap, 0, 0, sw, sh);
  const problems = assess(measure(sctx.getImageData(0, 0, sw, sh).data, sw, sh));
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("encode failed"))), "image/jpeg", 0.86),
  );
  return { blob, url: URL.createObjectURL(blob), width, height, problems };
}
