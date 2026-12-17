import { apiDocVersion, fromWebPage, guard, takeToken } from "@/lib/guard";

// G7, G10: allow or forbid API billing. Only this app's own page, with a one-time token, can turn it ON, with both
// acknowledgements ticked and a daily number (1-50); `node oj.mjs` has no command for it. Turning it off needs no token (it is
// always safe) and stops what runs on the API at once.
//   POST { on: true, ackBudget: true, ackBilling: true, dailyCap: 10, docVersion: "<the notice's version>", token }
//   POST { on: false }
export async function POST(req: Request) {
  if (!fromWebPage(req)) return Response.json({ error: "web_page_only" }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { on?: unknown; ackBudget?: unknown; ackBilling?: unknown; dailyCap?: unknown; docVersion?: unknown; token?: unknown } | null;
  if (!b || typeof b.on !== "boolean") return Response.json({ error: "bad_request" }, { status: 400 });
  if (b.on && !takeToken(b.token)) return Response.json({ error: "bad_token" }, { status: 403 });
  const r = await guard.setApi({ on: b.on, ackBudget: b.ackBudget === true, ackBilling: b.ackBilling === true, dailyCap: b.dailyCap, docVersion: typeof b.docVersion === "string" ? b.docVersion : undefined });
  if (!r.ok) return Response.json({ error: r.code, docVersion: apiDocVersion() }, { status: 422 });
  return Response.json({ ok: true, ...(await guard.status()).api }, { headers: { "Cache-Control": "no-store" } });
}
