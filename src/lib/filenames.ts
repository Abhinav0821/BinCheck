// Matching photos to flats for batch analysis. A file's own name or folder
// often says which flat (and bin) it shows: "A-101.jpg", "a101_dry.jpg",
// "Tower A/A-101/wet.jpg". Whatever cannot be read from the name is filled
// from today's walking route, in file modification timestamp order.
import type { Stream } from "./rules.ts";

export interface PhotoSource {
  /** Folder-relative path when known (folder pick or drop), else the file name. */
  path: string;
  lastModified: number;
}
export interface Assignment {
  flat: string;
  declared: Stream;
  source: "name" | "route" | "none";
}

const IMAGE_EXT = /\.(jpe?g|png|webp|heic|heif|avif|gif|bmp)$/i;
export const isImageFile = (name: string, type = "") => type.startsWith("image/") || IMAGE_EXT.test(name);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Flat named in the path, preferring the file name over its folders and the
 * longest roster id over shorter ones ("A-1012" never matches "A-101"). */
export function flatFromPath(path: string, roster: string[]): string | undefined {
  const parts = path.replace(/\.[^./\\]+$/, "").split(/[/\\]/).reverse();
  const patterns = [...roster]
    .sort((a, b) => b.length - a.length)
    .map((flat) => ({
      flat,
      re: new RegExp(`(?<![A-Z0-9])${flat.toUpperCase().split(/[-\s/_.]+/).map(escape).join("[\\s_.-]?")}(?![0-9])`),
    }));
  for (const part of parts) {
    const upper = part.toUpperCase();
    const hit = patterns.find((p) => p.re.test(upper));
    if (hit) return hit.flat;
  }
  return undefined;
}

const STREAM_WORDS: [Stream, RegExp][] = [
  ["ewaste", /(?<![a-z])e[\s_-]?waste|electronic/],
  ["sanitary", /sanitary|diaper/],
  ["hazardous", /hazard|special/],
  ["wet", /(?<![a-z])wet(?![a-z])|organic|kitchen/],
  ["dry", /(?<![a-z])dry(?![a-z])|recycl/],
];
/** Bin named in the path ("dry", "wet", "e-waste", "sanitary", "special"). */
export function streamFromPath(path: string): Stream | undefined {
  const lower = path.toLowerCase();
  return STREAM_WORDS.find(([, re]) => re.test(lower))?.[0];
}

/** Order photos by file modification timestamp, then give each a flat and bin: from its name when
 * it has one, otherwise the next unused flat on the route. */
export function assignPhotos<T extends PhotoSource>(
  photos: T[],
  roster: string[],
  route: { flat: string; declared: Stream }[],
): { photo: T; assignment: Assignment }[] {
  const ordered = [...photos].sort(
    (a, b) => a.lastModified - b.lastModified || a.path.localeCompare(b.path, undefined, { numeric: true }),
  );
  const named = ordered.map((p) => flatFromPath(p.path, roster));
  const used = new Set(named.filter(Boolean));
  const free = route.filter((r) => !used.has(r.flat));
  let next = 0;
  return ordered.map((photo, i) => {
    const stream = streamFromPath(photo.path);
    const flat = named[i];
    if (flat) {
      const planned = route.find((r) => r.flat === flat);
      return { photo, assignment: { flat, declared: stream ?? planned?.declared ?? "wet", source: "name" } };
    }
    const slot = free[next++];
    if (slot) return { photo, assignment: { flat: slot.flat, declared: stream ?? slot.declared, source: "route" } };
    return { photo, assignment: { flat: "", declared: stream ?? "wet", source: "none" } };
  });
}
