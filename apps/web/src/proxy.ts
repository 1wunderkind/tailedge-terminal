import { NextResponse, type NextRequest } from "next/server";
import { checkBasicAuth, PUBLIC_PATHS } from "./lib/auth.ts";

/**
 * Private access (mandate section 29). Every route except the liveness probe requires HTTP Basic auth.
 * Fails closed: without configured credentials the terminal returns 503 instead of serving data.
 */
export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if ((PUBLIC_PATHS as readonly string[]).includes(path)) return NextResponse.next();
  const decision = checkBasicAuth(request.headers.get("authorization"), {
    user: process.env["WEB_AUTH_USER"],
    passwordSha256: process.env["WEB_AUTH_PASSWORD_SHA256"],
  });
  if (decision === "allow") return NextResponse.next();
  if (decision === "not_configured") {
    return new NextResponse("TailEdge: authentication is not configured (set WEB_AUTH_USER and WEB_AUTH_PASSWORD_SHA256).", { status: 503 });
  }
  return new NextResponse("Authentication required", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="TailEdge Terminal", charset="UTF-8"' } });
}

export const config = {
  // Everything except Next's static assets.
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
