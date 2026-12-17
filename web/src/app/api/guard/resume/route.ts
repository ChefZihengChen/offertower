import { fromWebPage, guard, parseScope, takeToken } from "@/lib/guard";

// G2: let AI work again. Only a request from this app's own page that carries a one-time token from /api/guard/token, for the
// whole stop and for a single one alike ({ token, kind?, card? }; none of the two = the whole stop, and single stops stay).
// Nothing that was stopped starts again by itself: what was running when the user pressed stop stays dead.
export async function POST(req: Request) {
  if (!fromWebPage(req)) return Response.json({ error: "web_page_only" }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { token?: unknown } | null;
  const sc = parseScope(b);
  if (!sc) return Response.json({ error: "bad_request" }, { status: 400 });
  if (!takeToken(b?.token)) return Response.json({ error: "bad_token" }, { status: 403 });
  const st = await guard.resume(sc);
  if (!st) return Response.json({ error: "log_failed" }, { status: 500 });
  return Response.json({ ok: true, stopped: false, scope: { kind: sc.kind, card: sc.card } }, { headers: { "Cache-Control": "no-store" } });
}
