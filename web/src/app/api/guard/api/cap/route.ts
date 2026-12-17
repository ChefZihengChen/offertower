import { fromWebPage, guard } from "@/lib/guard";

// Change only the day's number of API-billed materials (1-50). It is not turning API on, so no new yes and no token: this
// app's own page is enough. Turning API on again after it was off still needs the whole notice (see ../route.ts).
//   POST { dailyCap: 5 }  ->  { ok: true, ...api }   |  422 { error: "bad_cap" }
export async function POST(req: Request) {
  if (!fromWebPage(req)) return Response.json({ error: "web_page_only" }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { dailyCap?: unknown } | null;
  if (!b) return Response.json({ error: "bad_request" }, { status: 400 });
  const r = await guard.setDailyCap(b.dailyCap);
  if (!r.ok) return Response.json({ error: r.code }, { status: 422 });
  return Response.json({ ok: true, ...(await guard.status()).api }, { headers: { "Cache-Control": "no-store" } });
}
