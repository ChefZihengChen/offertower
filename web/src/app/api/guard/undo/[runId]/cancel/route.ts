import { fromWebPage, guard } from "@/lib/guard";

// G4: "Undo" within twelve seconds of a take-back: put back what it removed (where the user has not touched it since).
// The log only grows: this is one more row, nothing is deleted from it.
export async function POST(req: Request, ctx: RouteContext<"/api/guard/undo/[runId]/cancel">) {
  if (!fromWebPage(req)) return Response.json({ error: "web_page_only" }, { status: 403 });
  const { runId } = await ctx.params;
  if (runId !== "today" && !/^[A-Za-z0-9_-]{1,40}$/.test(runId)) return Response.json({ error: "bad_request" }, { status: 400 });
  // `failed: true` = it could not be put back (something else took the place); nothing was changed, the answer says so
  const r = await guard.undoCancel(runId);
  return Response.json(r, { status: "failed" in r && r.failed ? 409 : 200, headers: { "Cache-Control": "no-store" } });
}
