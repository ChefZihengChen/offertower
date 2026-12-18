import { NextResponse } from "next/server";
import { closeTailorTask, ensureTailorTask } from "@/lib/agent";
import { getUser } from "@/lib/auth";
import { logEvent } from "@/lib/events";
import { clockOf, track } from "@/lib/track";

// "Did you apply to these?" once a day (the box on the job library, to-apply and /track).
//   GET                                      -> { day, closed, cards: [{ id, company, title, clicked_on }], more }
//   POST { action: "answer", card, applied } one answer: true = applied (dated the day the apply page was opened), false = not applied
//   POST { action: "none" }                  "none of them": all still asked count as not applied, and the box closes for today
//   POST { action: "close" }                 the x: not today
//   POST { action: "undo_no", card }         take a "not applied" back
//   POST { action: "undo_yes", card }        take an "applied" back: only while that answer is the job's latest change (else 409 cannot_undo);
//                                            the click on apply stays, the job is asked about again, its tailor task opens again
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function GET() {
  const u = await getUser();
  return NextResponse.json(await track.askToday(u.id, await clockOf(u.id)));
}

export async function POST(req: Request) {
  const u = await getUser();
  const b = ((await req.json().catch(() => null)) ?? {}) as { action?: unknown; card?: unknown; applied?: unknown };
  const clock = await clockOf(u.id);
  const card = typeof b.card === "number" && Number.isSafeInteger(b.card) ? b.card : null;
  switch (b.action) {
    case "answer": {
      if (!card || typeof b.applied !== "boolean") return bad("answer");
      const r = await track.askAnswer(u.id, card, b.applied);
      if (!r) return bad("not_found", 404);
      if (b.applied && r.changed) {
        await closeTailorTask(u.id, card);
        await logEvent(u.id, "applied", { cardId: card, data: { via: "daily_ask" } });
      }
      return NextResponse.json({ ok: true });
    }
    case "none":
      await track.askNone(u.id, clock);
      return NextResponse.json({ ok: true });
    case "close":
      await track.askClose(u.id, clock);
      return NextResponse.json({ ok: true });
    case "undo_no":
      if (!card) return bad("answer");
      return (await track.askUndoNo(u.id, card)) ? NextResponse.json({ ok: true }) : bad("not_found", 404);
    case "undo_yes": {
      if (!card) return bad("answer");
      if (!(await track.askUndoYes(u.id, card))) return bad("cannot_undo", 409);
      await ensureTailorTask(u.id, card);   // the job is not applied again: its tailor task opens again (if it was wanted)
      return NextResponse.json({ ok: true });
    }
    default:
      return bad("unknown action");
  }
}
