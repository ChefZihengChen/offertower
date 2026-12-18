// "Only this program's own pages": a request that changes the extra-jobs switch must carry an Origin that is this very host.
// A page in the browser always sends one; src/proxy.ts already refuses other sites, and this also refuses a request with no
// Origin at all (a command-line call), which the proxy lets through for the browser extension's sake.
export function isOwnPage(req: { headers: { get(name: string): string | null } }): boolean {
  const host = (req.headers.get("host") ?? "").toLowerCase();
  const origin = req.headers.get("origin");
  if (!host || !origin || origin === "null" || req.headers.get("sec-fetch-site") === "cross-site") return false;
  try { return new URL(origin).host.toLowerCase() === host; } catch { return false; }
}
