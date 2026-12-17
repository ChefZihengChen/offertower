import { NextResponse } from "next/server";
import { closeTailorTask, ensureTailorTask } from "@/lib/agent";
import { getUser } from "@/lib/auth";
import { refuseKeys } from "@/lib/guard";
import { logEvent } from "@/lib/events";
import { clockOf, isStage, track } from "@/lib/track";

// What the user does to one applied job on /track. Every statement names the user as well as the card.
//   GET                                     the record of the job (what changed, when, by whom)
//   POST { action: "stage", to }            change the stage        -> { changed, update }  (update: the record to pass to "undo")
//   POST { action: "edit", note?, next_step?, due_on? }   the user's own words and date ("" clears)
//   POST { action: "snooze" }               "wait two more weeks"   -> { snooze_until }
//   POST { action: "undo" }                 take back the last change of this job
//   POST { action: "unapply" }              "I did not apply after all": back to the to-apply list (suggestions waiting for the user are kept, hidden)
//   POST { action: "reapply" }              take that back: applied again as it was (same day, stage, dates); no other parameter
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET(_req: Request, ctx: RouteContext<"/api/track/cards/[id]">) {
  const u = await getUser();
  const id = Number((await ctx.params).id);
  if (!Number.isSafeInteger(id)) return bad("not_found", 404);
  return NextResponse.json({ history: await track.history(u.id, id) });
}

export async function POST(req: Request, ctx: RouteContext<"/api/track/cards/[id]">) {
  const u = await getUser();
  const id = Number((await ctx.params).id);
  const b = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>;
  if (!Number.isSafeInteger(id)) return bad("not_found", 404);
  const keyBad = refuseKeys(b);   // nothing shaped like a credential is saved (lib/guard/key-shape.ts)
  if (keyBad) return keyBad;
  switch (b.action) {
    case "stage": {
      if (!isStage(b.to)) return bad("stage");
      const r = await track.setStage(u.id, id, b.to);
      if (!r) return bad("not_found", 404);
      return NextResponse.json({ changed: r.changed, update: r.id });
    }
    case "edit": {
      const r = await track.editCard(u.id, id, { note: b.note, next_step: b.next_step, due_on: b.due_on });
      if (typeof r === "object") return bad(r.problem, 422);
      return r ? NextResponse.json({ ok: true }) : bad("not_found", 404);
    }
    case "snooze": {
      const d = await track.snooze(u.id, id, await clockOf(u.id));
      return d ? NextResponse.json({ snooze_until: d }) : bad("not_found", 404);
    }
    case "undo": {
      const r = await track.undoLast(u.id, id);
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.code }, { status: 409 });
    }
    case "unapply": {
      if (!(await track.unapply(u.id, id))) return bad("not_found", 404);
      await ensureTailorTask(u.id, id);
      await logEvent(u.id, "unapplied", { cardId: id });
      return NextResponse.json({ ok: true });
    }
    case "reapply": {
      const r = await track.reapply(u.id, id);
      if (!r) return bad("not_found", 404);
      await closeTailorTask(u.id, id);
      await logEvent(u.id, "applied", { cardId: id, data: { via: "reapply" } });
      return NextResponse.json({ ok: true });
    }
    default:
      return bad("unknown action");
  }
}
