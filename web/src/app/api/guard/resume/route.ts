import { getUser } from "@/lib/auth";
import { fromWebPage, guard, parseScope, takeToken } from "@/lib/guard";
import { resume as resumeWriting } from "@/lib/tailor-run";

// G2: let AI work again. Only a request from this app's own page that carries a one-time token from /api/guard/token, for the
// whole stop and for a single one alike ({ token, kind?, card? }; none of the two = the whole stop, and single stops stay).
// Resuming all AI starts nothing by itself: what was running when the user pressed stop stays paused, and the user goes on from
// where it waits ("Resume" on a job's row or in the list).
// Resuming one thing that is writing (kind "tailor", or one job: the single pause is the tailoring's own pause, one state, not two:
// docs/specs/AI底线.md 4.1) is the same press as "Resume" on the job's row: the stop is lifted and the writing goes on from where it
// stopped, its draft kept. `writing` says what became of that: how many went on, or why none could (no tool, no facts).
export async function POST(req: Request) {
  if (!fromWebPage(req)) return Response.json({ error: "web_page_only" }, { status: 403 });
  const b = (await req.json().catch(() => null)) as { token?: unknown } | null;
  const sc = parseScope(b);
  if (!sc) return Response.json({ error: "bad_request" }, { status: 400 });
  if (!takeToken(b?.token)) return Response.json({ error: "bad_token" }, { status: 403 });
  const st = await guard.resume(sc);
  if (!st) return Response.json({ error: "log_failed" }, { status: 500 });
  let writing: { changed: number } | { error: string } | null = null;
  if (sc.kind === "tailor" || (sc.kind === null && sc.card !== null)) {
    writing = await getUser().then((u) => resumeWriting(u.id, sc.card)).catch(() => null);
  }
  return Response.json({ ok: true, stopped: false, scope: { kind: sc.kind, card: sc.card }, ...(writing ? { writing } : {}) }, { headers: { "Cache-Control": "no-store" } });
}
