// Collector sign-in. One shared collector password (BINCHECK_ACCESS_PIN); a
// signed, expiring cookie keeps the collector signed in. Changing the password
// signs everyone out, because the signing key is derived from it.
import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "bincheck_session";
/** Readable by the page, only so it can show a sign-out button. Grants nothing. */
export const SIGNED_IN_COOKIE = "bincheck_signed_in";
export const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000;
export const SESSION_MS = 12 * 60 * 60 * 1000;

const key = (secret: string) => createHash("sha256").update(`bincheck-session:${secret}`).digest();
const sign = (secret: string, payload: string) => createHmac("sha256", key(secret)).update(payload).digest("base64url");

function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function checkPassword(secret: string, supplied: string) {
  // Compare digests so the timing never depends on the password's length.
  return timingSafeEqual(createHash("sha256").update(supplied).digest(), createHash("sha256").update(secret).digest());
}

export function createSession(secret: string, expiresAt: number) {
  const payload = `v1.${expiresAt}`;
  return `${payload}.${sign(secret, payload)}`;
}

export function verifySession(secret: string, token: string | undefined, now = Date.now()) {
  if (!token) return false;
  const [version, expires, signature] = token.split(".");
  if (version !== "v1" || !expires || !signature || !/^\d+$/.test(expires)) return false;
  if (Number(expires) <= now) return false;
  return same(signature, sign(secret, `${version}.${expires}`));
}

/** Only same-site paths, so the sign-in page can never redirect elsewhere. */
export function safeNext(next: string | null | undefined) {
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
}
