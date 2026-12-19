import { NextResponse, type NextRequest } from "next/server";
import { checkPassword, SESSION_COOKIE, verifySession } from "@/lib/session";

// Collector pages and APIs need the shared collector password in production.
// Browsers sign in on /login (signed session cookie); scripts may still send
// HTTP Basic credentials (username "collector"). Deploy with HTTPS.
export function proxy(request: NextRequest) {
  const secret = process.env.BINCHECK_ACCESS_PIN;
  if (!secret) {
    if (process.env.NODE_ENV !== "production") return NextResponse.next();
    return new NextResponse("Collector access is not configured. Set BINCHECK_ACCESS_PIN on the server.", { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const { pathname, search } = request.nextUrl;
  if (pathname.startsWith("/api/auth/")) return NextResponse.next();
  if (verifySession(secret, request.cookies.get(SESSION_COOKIE)?.value) || basicAuthOk(request, secret))
    return NextResponse.next({ headers: { "Cache-Control": "private, no-store" } });
  if (pathname.startsWith("/api/"))
    return NextResponse.json({ error: "Sign in required." }, { status: 401, headers: { "Cache-Control": "no-store" } });
  const login = new URL("/login", request.url);
  login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

function basicAuthOk(request: NextRequest, secret: string) {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Basic ")) return false;
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const sep = decoded.indexOf(":");
  return sep > 0 && decoded.slice(0, sep) === "collector" && checkPassword(secret, decoded.slice(sep + 1));
}

export const config = {
  matcher: ["/", "/dashboard/:path*", "/report/:path*", "/scan/:path*", "/api/:path*"],
};
