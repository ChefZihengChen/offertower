import { NextResponse } from "next/server";
import { closeTailorTask } from "@/lib/agent";
import { getUser } from "@/lib/auth";
import { mail } from "@/lib/mail-auto";
import { track } from "@/lib/track";

// The user answers a suggestion from their AI ("waiting for you to confirm"). Only the user can: the AI's own door has no such command.
//   POST { action: "confirm", card? }  "yes, that is right"; card: the job the user picked when the suggestion was unsure -> { changed, card }
//   POST { action: "confirm", create: true }  a letter that confirms an application the app does not know: follow it as a new job
//   POST { action: "dismiss" }       "no, that is wrong": nothing changes
//   POST { action: "undo" }            take either answer back (a confirmed change goes back, the suggestion waits again)
const err = (error: string, status: number) => NextResponse.json({ error }, { status });

export async function POST(req: Request, ctx: RouteContext<"/api/track/updates/[id]">) {
  const u = await getUser();
  const id = Number((await ctx.params).id);
  const b = ((await req.json().catch(() => null)) ?? {}) as { action?: unknown; card?: unknown; create?: unknown };
  if (!Number.isSafeInteger(id)) return err("not_found", 404);
  switch (b.action) {
    case "confirm": {
      const card = typeof b.card === "number" && Number.isSafeInteger(b.card) ? b.card : undefined;
      const r = await track.confirmUpdate(u.id, id, card, b.create === true);
      if (r.ok && r.marked) await closeTailorTask(u.id, r.card);   // applied now: no AI tailors it any more
      return r.ok ? NextResponse.json({ ok: true, changed: r.changed, card: r.card })
        : NextResponse.json({ error: r.code, ...(r.code === "already_done" ? { reason: "already_done" } : {}) }, { status: r.code === "pick_card" ? 422 : r.code === "already_done" ? 409 : 404 });
    }
    case "dismiss": {
      const r = await track.dismissUpdate(u.id, id);
      return r === true ? NextResponse.json({ ok: true })
        : r === "already_done" ? NextResponse.json({ error: "already_done", reason: "already_done" }, { status: 409 }) : err("not_found", 404);
    }
    case "undo": {
      const r = await track.undoUpdate(u.id, id);
      if (r.ok) await mail.afterUndo(u.id, id);   // the AI log's record of that email check is marked as taken back too when nothing of it is left to take back
      return r.ok ? NextResponse.json(r.reopened ? { ok: true, reopened: true } : { ok: true }) : err(r.code, r.code === "not_found" ? 404 : 409);
    }
    default:
      return err("unknown action", 400);
  }
}
