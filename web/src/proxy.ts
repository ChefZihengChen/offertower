import { NextResponse, type NextRequest } from "next/server";
import { isPageLoad, pageCookieHeader } from "./lib/guard/page-cookie";

// The app has no sign-in: whoever can reach it is its user. It only listens on 127.0.0.1, so that means this
// computer. Two more doors are closed here:
// 1. Another website open in the same browser must not drive the app (cross-site requests): a request that changes
//    something (not GET or HEAD) and comes from a page of another origin is refused. The browser extension's own
//    routes (/api/ext) carry a signed per-card token instead and are left to check it.
// 2. A website must not reach the app through a host name that points at 127.0.0.1 (DNS rebinding): only the local
//    host names are accepted.
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function proxy(request: NextRequest) {
  const hostHeader = (request.headers.get("host") ?? "").toLowerCase();
  const host = hostHeader.replace(/:\d+$/, "");
  if (!LOCAL_HOSTS.has(host)) return new NextResponse("Forbidden: this app only answers on 127.0.0.1", { status: 403 });
  const method = request.method.toUpperCase();
  if (method !== "GET" && method !== "HEAD" && !request.nextUrl.pathname.startsWith("/api/ext/")) {
    const origin = request.headers.get("origin");
    if (origin && origin !== "null") {
      let ok = false;
      try {
        const o = new URL(origin);
        // the same local host and port as this app: another local server on another port is another site
        ok = o.host.toLowerCase() === hostHeader && (LOCAL_HOSTS.has(o.hostname.toLowerCase()) || LOCAL_HOSTS.has(`[${o.hostname}]`));
      } catch {
        ok = false;
      }
      if (!ok) return NextResponse.json({ error: "cross-site request refused" }, { status: 403 });
    } else if (origin === "null" || request.headers.get("sec-fetch-site") === "cross-site") {
      return NextResponse.json({ error: "cross-site request refused" }, { status: 403 });
    }
  }
  const res = NextResponse.next();
  // a page the user opened: hand the browser the cookie that the requests only the user may make (lib/guard/page-cookie.ts) must carry
  if (isPageLoad(request, request.nextUrl.pathname)) res.headers.append("set-cookie", pageCookieHeader());
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
