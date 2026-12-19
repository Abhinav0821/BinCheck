import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, SIGNED_IN_COOKIE } from "@/lib/session";

export async function POST(request: NextRequest) {
  const response = NextResponse.redirect(new URL("/login?signedOut=1", request.url), 303);
  response.cookies.delete(SESSION_COOKIE);
  response.cookies.delete(SIGNED_IN_COOKIE);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
