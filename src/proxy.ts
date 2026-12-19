import { NextResponse, type NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";

// A shared collector account is required for production. Deploy with TLS.
export function proxy(request: NextRequest) {
  const secret = process.env.BINCHECK_ACCESS_PIN;
  if (!secret) {
    if (process.env.NODE_ENV !== "production") return NextResponse.next();
    return new NextResponse("Collector access is not configured. Set BINCHECK_ACCESS_PIN on the server.", { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const expected = Buffer.from(
    `Basic ${Buffer.from(`collector:${secret}`).toString("base64")}`,
  );
  const supplied = Buffer.from(request.headers.get("authorization") ?? "");
  if (
    expected.length === supplied.length &&
    timingSafeEqual(expected, supplied)
  )
    return NextResponse.next({ headers: { "Cache-Control": "private, no-store" } });
  return new NextResponse("Collector access required", {
    status: 401,
    headers: {
      "WWW-Authenticate": 'Basic realm="BinCheck collector", charset="UTF-8"',
      "Cache-Control": "no-store",
    },
  });
}
export const config = {
  matcher: ["/", "/dashboard/:path*", "/report/:path*", "/scan/:path*", "/api/:path*"],
};
