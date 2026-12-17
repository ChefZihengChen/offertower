import { fromWebPage, guard } from "@/lib/guard";

// G4, G5: take back what a run wrote (`runId` from the list), or everything of today (`today`).
//   POST /api/guard/undo/<runId>            -> { done, partial: [{ why, table, column? }], kept, refused, running }
//   POST /api/guard/undo/today?preview=1    -> the same shape, nothing changed: what would be put back, what would not, what is running
// The take-back happens at once and can be changed back for twelve seconds (…/cancel). Only the page may ask: the AI cannot
// take back its own work, nor anyone else's.
export async function POST(req: Request, ctx: RouteContext<"/api/guard/undo/[runId]">) {
  if (!fromWebPage(req)) return Response.json({ error: "web_page_only" }, { status: 403 });
  const { runId } = await ctx.params;
  if (runId !== "today" && !/^[A-Za-z0-9_-]{1,40}$/.test(runId)) return Response.json({ error: "bad_request" }, { status: 400 });
  const preview = new URL(req.url).searchParams.get("preview") === "1";
  const r = await guard.undoRun(runId, { preview });
  return Response.json(r, { headers: { "Cache-Control": "no-store" } });
}
