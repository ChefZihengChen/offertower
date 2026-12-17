import { fromWebPage, guard, parseScope } from "@/lib/guard";

// "Stop all AI" cut some work short; /api/guard/state lists it as `interrupted: [{ kind, card, at, company, title }]` and keeps
// it over a resume until that work is started again or the user closes the list here.
//   POST { kind?, card? }  one entry     POST { all: true }  the whole list
export async function POST(req: Request) {
  if (!fromWebPage(req)) return Response.json({ error: "web_page_only" }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { all?: unknown } | null;
  if (b?.all === true) await guard.dismissInterrupted(null);
  else {
    const sc = parseScope(b);
    if (!sc || (sc.kind === null && sc.card === null)) return Response.json({ error: "bad_request" }, { status: 400 });
    await guard.dismissInterrupted(sc);
  }
  return Response.json({ ok: true, interrupted: (await guard.status()).interrupted }, { headers: { "Cache-Control": "no-store" } });
}
