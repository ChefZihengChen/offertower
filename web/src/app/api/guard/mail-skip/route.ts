import { fromWebPage, guard } from "@/lib/guard";

// "Skip this run" for the mail job: only the run going on now ends; nothing is left paused and the next run starts as usual.
// It kills mail processes this app started and leaves a marker the mail script reads (`skipSince` in lib/guard/stopfile.mjs).
//   POST {}  ->  { ok: true, at, killed }
export async function POST(req: Request) {
  if (!fromWebPage(req)) return Response.json({ error: "web_page_only" }, { status: 403 });
  const r = await guard.skipMail();
  return Response.json(r, { headers: { "Cache-Control": "no-store" } });
}
