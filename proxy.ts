import { NextResponse, type NextRequest } from "next/server";
import { approvedRequestOrigin, isApprovedRequestOrigin } from "./lib/server/request-origin";

function deny(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

export function proxy(request: NextRequest) {
  const result = approvedRequestOrigin(request.headers.get("host"));
  if (!result.ok) return deny(result.status);
  const { site } = result;
  const mutation = !["GET", "HEAD", "OPTIONS"].includes(request.method);
  if (!isApprovedRequestOrigin(request.headers, site, mutation)) return deny(403);
  if (request.nextUrl.pathname === "/") {
    return NextResponse.redirect(new URL("/login", site), { status: 307, headers: { "Cache-Control": "no-store" } });
  }

  // The upstream router must not use unchecked forwarded values for absolute URLs.
  const headers = new Headers(request.headers);
  for (const name of request.headers.keys()) {
    if (name === "forwarded" || name.startsWith("x-forwarded-")) headers.delete(name);
  }
  headers.set("x-forwarded-host", site.host);
  headers.set("x-forwarded-proto", site.protocol.slice(0, -1));
  headers.set("x-forwarded-port", site.port || (site.protocol === "https:" ? "443" : "80"));
  return NextResponse.next({ request: { headers } });
}
