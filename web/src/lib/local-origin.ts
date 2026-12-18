/** The address the user's browser opened this app at, for a link we hand out: the Host header when it is this computer
 *  (the proxy refuses any other host anyway), else the request's own origin. Next's dev server writes req.url with
 *  "localhost" even when the user opened 127.0.0.1. */
export function localOrigin(req: Request): string {
  const host = req.headers.get("host") ?? "";
  return /^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(host) ? `http://${host}` : new URL(req.url).origin;
}
