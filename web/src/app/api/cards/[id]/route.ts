import { after, NextResponse } from "next/server";
import { closeTailorTask, ensureTailorTask } from "@/lib/agent";
import { claimDraft, draftAnswers, prepare } from "@/app/apply/form-pack";
import { getUser } from "@/lib/auth";
import { cardView, claimPrep, PREP_COLS, touched } from "@/lib/cards";
import { one, q } from "@/lib/db";
import type { Form } from "@/lib/form";
import { logEvent } from "@/lib/events";
import { guard, pageOnly } from "@/lib/guard";
import { SKIP_REASONS } from "@/lib/labels";
import { quotaOf } from "@/lib/quota";
import { pause, resume, tailor, takeOver } from "@/lib/tailor-run";
import { track } from "@/lib/track";
import { JobClosed, remove, restore, save, skip, undo, unsave, unskip, want } from "@/lib/want";

// "want" and "retry" start a pack after the answer is sent; it may take a few minutes, so the request may live that
// long instead of the host's short default (P0-5). A pack cut off anyway shows as failed after 10 minutes (lib/cards.ts).
export const maxDuration = 300;

const PAGE_ONLY = ["tailor", "takeover", "undo_applied", "resume", "save", "unsave", "retry", "answers", "unskip"];
const STATE = `c.id::int, c.decision, c.skip_reasons, ${PREP_COLS}, c.apply_clicked::text, c.applied_at::text`;

// What a user does to one card: tailor (the page starts the user's own AI, lib/tailor-run.ts) / pause / resume / undo it,
// save / unsave, remove a ready job from the list / restore it, skip (with optional reasons), click through to apply, tick
// applied, retry a failed pack, write the form's open answers again. "want" marks a job without starting anything (the AI in
// a chat uses the same). Marking a job starts its pack in the background; there is no daily limit. "unskip" puts a job turned
// down back into the library. Every answer carries stage and auto (lib/queue.ts) and the day's numbers, so the page can show where the job stands.
// Every statement names the user as well as the card.
export async function POST(req: Request, ctx: RouteContext<"/api/cards/[id]">) {
  const u = await getUser();
  const id = Number((await ctx.params).id);
  const body = ((await req.json().catch(() => null)) ?? {}) as { action?: string; reasons?: unknown; view?: unknown };
  if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const card = await one<{ id: number; decision: string; prep: string; prep_error: string | null }>(
    `select c.id::int, c.decision, ${PREP_COLS} from cards c where c.id = $1 and c.user_id = $2`, [id, u.id]);
  if (!card) return NextResponse.json({ error: "not found" }, { status: 404 });
  // starting the user's AI, letting it go on, the saved list, and writing the pack or the form's answers again (in place of what is
  // there) are the user's own presses on the page (lib/guard pageOnly)
  if (PAGE_ONLY.includes(body.action ?? "")) { const no = pageOnly(req); if (no) return no; }
  const view = typeof body.view === "string" ? body.view.slice(0, 40) : null;
  const state = async () => {
    const [row, at, quota] = await Promise.all([
      one<Record<string, unknown>>(`select ${STATE} from cards c where c.id = $1 and c.user_id = $2`, [id, u.id]), cardView(u.id, id), quotaOf(u.id)]);
    return { ...row, stage: at?.stage ?? null, auto: at?.auto ?? null, chat: at?.chat ?? false, quota };
  };
  /** The action does not fit where the job stands: nothing changed, and the answer says where it stands. */
  const conflict = async (error: string) => NextResponse.json({ ...(await state()), error }, { status: 409 });

  switch (body.action) {
    case "tailor":
      try {
        const r = await tailor(u.id, "feed", { cardId: id }, view);
        if ("error" in r) return r.error === "not_found" ? NextResponse.json({ error: "not found" }, { status: 404 }) : conflict(r.error);
        if (r.already) return NextResponse.json({ ...(await state()), already: true });
      } catch (e) {
        if (e instanceof JobClosed) return conflict("job_closed");
        throw e;
      }
      break;
    case "takeover":   // "改由网页来做": the chat AI's task is void, the page's own run does it (lib/tailor-run.ts takeOver)
      try {
        const r = await takeOver(u.id, id);
        if ("error" in r) return r.error === "not_found" ? NextResponse.json({ error: "not found" }, { status: 404 }) : conflict(r.error);
      } catch (e) {
        if (e instanceof JobClosed) return conflict("job_closed");
        throw e;
      }
      break;
    case "pause":
      await pause(u.id, id);
      break;
    case "resume": {
      const r = await resume(u.id, id);
      if ("error" in r) return conflict(r.error);
      break;
    }
    case "save":
      try {
        await save(u.id, "feed", { cardId: id }, view);
      } catch (e) {
        if (e instanceof JobClosed) return conflict("job_closed");
        throw e;
      }
      break;
    case "unsave":
      await unsave(u.id, id, view);
      break;
    case "remove":
      if (!(await remove(u.id, id, view))) return conflict("not_wanted");
      break;
    case "restore":
      if (!(await restore(u.id, id, view))) return conflict("not_ready");
      break;
    case "want":
      try {
        await want(u.id, "feed", { cardId: id }, view);
      } catch (e) {
        if (e instanceof JobClosed) return NextResponse.json({ ...(await state()), error: "job_closed" }, { status: 409 });
        throw e;
      }
      break;
    case "skip": {
      // lib/want.ts skip: the AI working on it stops first, a card the user wanted gives its mark back; not for a job applied to
      const r = await skip(u.id, { cardId: id }, [], view);
      if ("error" in r) return conflict(r.error);
      break;
    }
    case "unskip": {
      // "put it back into the library" (the library's "not a fit" list)
      const r = await unskip(u.id, { cardId: id }, view);
      if ("error" in r) return conflict(r.error);
      break;
    }
    case "reasons": {
      const reasons = (Array.isArray(body.reasons) ? body.reasons : []).filter((r): r is string => typeof r === "string" && r in SKIP_REASONS);
      await q("update cards set skip_reasons = $3::text[] where id = $1 and user_id = $2 and decision = 'skip'", [id, u.id, reasons]);
      await logEvent(u.id, "skip_reasons", { cardId: id, view, data: { reasons } });
      break;
    }
    case "undo": {
      // back to the saved list or to undecided; the place in today's limit is given back in the same step (lib/want.ts)
      const run = (await cardView(u.id, id))?.auto;
      await undo(u.id, id, view);
      // the user took a tailoring back here: said in the AI log too (the job's number only), next to the line of the run it ended
      if (run) void guard.note({ event: "tailor_cancel", actor: "user", action: "tailor_cancel", subject: `card:${id}`, note: run.state });
      break;
    }
    case "retry":
      // only for a card the user wants, and never while a run that may still be alive is in progress (P1-10)
      if (card.decision !== "want") return NextResponse.json({ ...(await state()), error: "not_wanted" }, { status: 409 });
      // A pack the user's AI handed in and that passed stays until a new one passes: Regenerate only asks the AI again
      // (the job stays ready; a refused retry leaves the earlier version). Making the facts-only pack here would replace it.
      const kept = card.prep === "ready" && !!(await one("select 1 as k from packs where card_id = $1 and user_id = $2 and mode = 'agent'", [id, u.id]));
      if (!kept) {
        if (!(await claimPrep(u.id, id))) return NextResponse.json({ ...(await state()), error: "busy" }, { status: 409 });
        after(() => prepare(u.id, id));
      }
      await ensureTailorTask(u.id, id, true);   // the pack starts again from the facts: the AI is asked again
      await touched(u.id, id);
      await logEvent(u.id, "retry", { cardId: id, view });
      break;
    case "answers": {
      // Only the answers to the form's open questions, settled again from the form the pack already holds (QA P1-4).
      // The card is already one of the user's, so no place in the day's limit is used; the resume is not touched.
      if (card.decision !== "want") return NextResponse.json({ ...(await state()), error: "not_wanted" }, { status: 409 });
      const pack = card.prep === "ready" ? await one<{ form: Form | null }>("select form from packs where card_id = $1 and user_id = $2", [id, u.id]) : null;
      if (!pack?.form) return NextResponse.json({ ...(await state()), error: "not_ready" }, { status: 409 });
      if (!(await claimDraft(u.id, id))) return NextResponse.json({ ...(await state()), error: "busy" }, { status: 409 });
      after(() => draftAnswers(u.id, id));
      await touched(u.id, id);
      await logEvent(u.id, "retry_answers", { cardId: id, view });
      break;
    }
    case "apply_click":
      // a click after the user answered "I did not apply" to the daily question starts the question again
      await q("update cards set apply_clicked = case when ask_dismissed_at is not null then now() else coalesce(apply_clicked, now()) end, ask_dismissed_at = null where id = $1 and user_id = $2", [id, u.id]);
      await logEvent(u.id, "apply_click", { cardId: id });
      break;
    case "applied":
      await closeTailorTask(u.id, id);
      await track.markApplied(u.id, id, "user");
      await logEvent(u.id, "applied", { cardId: id });
      break;
    case "undo_applied":   // the 5-second Undo right after "I applied": everything goes back as it was (track.undoMark)
      await track.undoMark(u.id, id);
      await ensureTailorTask(u.id, id);
      break;
    case "unapplied":
      await track.unapply(u.id, id);
      await ensureTailorTask(u.id, id);
      break;
    default:
      return NextResponse.json({ error: "unknown action" }, { status: 400 });
  }
  return NextResponse.json(await state());
}

export async function GET(_req: Request, ctx: RouteContext<"/api/cards/[id]">) {
  const u = await getUser();
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  // answers: the state of the run that writes the form's open answers; one that never reported back counts as failed
  const c = await one<Record<string, unknown>>(`select c.id::int, c.decision, ${PREP_COLS},
      (select case when d.state = 'running' and d.started_at < now() - interval '6 minutes' then 'failed' else d.state end
         from form_drafts d where d.card_id = c.id and d.user_id = c.user_id) as answers
    from cards c where c.id = $1 and c.user_id = $2`, [id, u.id]);
  if (!c) return NextResponse.json({ error: "not found" }, { status: 404 });
  const at = await cardView(u.id, id);
  // what the last draft was refused for, when that is why the run ended
  const refused = at?.auto?.error === "check_failed"
    ? (await one<{ last_error: unknown }>("select last_error from tasks where user_id = $1 and card_id = $2 and kind = 'tailor' and status = 'open'", [u.id, id]))?.last_error : null;
  return NextResponse.json({ ...c, stage: at?.stage ?? null, auto: at?.auto ?? null, ...(Array.isArray(refused) ? { problems: refused.slice(0, 5) } : {}) });
}
