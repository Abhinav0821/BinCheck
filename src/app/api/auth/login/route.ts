import { NextResponse, type NextRequest } from "next/server";
import { checkPassword, createSession, REMEMBER_MS, safeNext, SESSION_COOKIE, SESSION_MS, SIGNED_IN_COOKIE } from "@/lib/session";

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const next = safeNext(String(form?.get("next") ?? "/"));
  const secret = process.env.BINCHECK_ACCESS_PIN;
  if (!secret) return NextResponse.redirect(new URL(next, request.url), 303);

  const password = String(form?.get("password") ?? "");
  if (!checkPassword(secret, password)) {
    // A short pause makes guessing slow; the password itself is long and random.
    await new Promise((r) => setTimeout(r, 600));
    const back = new URL("/login", request.url);
    back.searchParams.set("error", "1");
    back.searchParams.set("next", next);
    return NextResponse.redirect(back, 303);
  }

  const remember = form?.get("remember") === "on";
  const expiresAt = Date.now() + (remember ? REMEMBER_MS : SESSION_MS);
  const response = NextResponse.redirect(new URL(next, request.url), 303);
  const base = {
    path: "/",
    sameSite: "lax" as const,
    secure: request.nextUrl.protocol === "https:",
    // "Stay signed in" keeps the cookie after the browser closes.
    ...(remember ? { maxAge: REMEMBER_MS / 1000 } : {}),
  };
  response.cookies.set(SESSION_COOKIE, createSession(secret, expiresAt), { ...base, httpOnly: true });
  response.cookies.set(SIGNED_IN_COOKIE, "1", base);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
