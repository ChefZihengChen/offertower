import { after, NextResponse } from "next/server";
import { closeTailorTask, ensureTailorTask } from "@/lib/agent";
import { claimDraft, draftAnswers, prepare } from "@/app/apply/form-pack";
import { getUser } from "@/lib/auth";
import { claimPrep, PREP_COLS, touched } from "@/lib/cards";
import { one, q } from "@/lib/db";
import type { Form } from "@/lib/form";
import { logEvent } from "@/lib/events";
import { SKIP_REASONS } from "@/lib/labels";
import { quotaOf, QuotaFull } from "@/lib/quota";
import { track } from "@/lib/track";
import { JobClosed, want } from "@/lib/want";

// "want" and "retry" start a pack after the answer is sent; it may take a few minutes, so the request may live that
// long instead of the host's short default (P0-5). A pack cut off anyway shows as failed after 10 minutes (lib/cards.ts).
export const maxDuration = 300;

const STATE = `c.id::int, c.decision, c.skip_reasons, ${PREP_COLS}, c.apply_clicked::text, c.applied_at::text`;

// What a user does to one card: want / skip (with optional reasons) / undo, click through to apply, tick applied,
// retry a failed pack, write the form's open answers again. Wanting starts the pack in the background and is refused with 429 past today's limit.
// Every answer carries the day's quota so the page can show what is left.
// Every statement names the user as well as the card.
export async function POST(req: Request, ctx: RouteContext<"/api/cards/[id]">) {
  const u = await getUser();
  const id = Number((await ctx.params).id);
  const body = ((await req.json().catch(() => null)) ?? {}) as { action?: string; reasons?: unknown; view?: unknown; force?: unknown };
  if (!Number.isInteger(id)) return NextResponse.json({ error: "not found" }, { status: 404 });
  const card = await one<{ id: number; decision: string; prep: string; prep_error: string | null }>(
    `select c.id::int, c.decision, ${PREP_COLS} from cards c where c.id = $1 and c.user_id = $2`, [id, u.id]);
  if (!card) return NextResponse.json({ error: "not found" }, { status: 404 });
  const view = typeof body.view === "string" ? body.view.slice(0, 40) : null;
  const state = async () => ({ ...(await one<Record<string, unknown>>(`select ${STATE} from cards c where c.id = $1 and c.user_id = $2`, [id, u.id])), quota: await quotaOf(u.id) });

  switch (body.action) {
    case "want":
      // one database call checks the day's count, uses an extra when the day's own places are gone, and writes
      try {
        await want(u.id, "feed", { cardId: id }, view, body.force === true);
      } catch (e) {
        if (e instanceof QuotaFull) return NextResponse.json({ error: "quota_full", quota: e.quota }, { status: 429 });
        if (e instanceof JobClosed) return NextResponse.json({ ...(await state()), error: "job_closed" }, { status: 409 });
        throw e;
      }
      break;
    case "skip":
      // a card the user wanted gives its place (or its extra) back before it is skipped
      if (card.decision === "want") await q("select release_card($1::uuid, $2::bigint, false)", [u.id, id]);
      await q("update cards set decision = 'skip', decided_at = now() where id = $1 and user_id = $2", [id, u.id]);
      await closeTailorTask(u.id, id);
      await logEvent(u.id, "swipe", { cardId: id, view, data: { dir: "skip" } });
      break;
    case "reasons": {
      const reasons = (Array.isArray(body.reasons) ? body.reasons : []).filter((r): r is string => typeof r === "string" && r in SKIP_REASONS);
      await q("update cards set skip_reasons = $3::text[] where id = $1 and user_id = $2 and decision = 'skip'", [id, u.id, reasons]);
      await logEvent(u.id, "skip_reasons", { cardId: id, view, data: { reasons } });
      break;
    }
    case "undo":
      // back to pending; the place in today's limit, or the extra the card used, is given back in the same step
      await q("select release_card($1::uuid, $2::bigint, false)", [u.id, id]);
      await closeTailorTask(u.id, id);
      await logEvent(u.id, "undo", { cardId: id, view });
      break;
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
      await track.markApplied(u.id, id, "user");
      await closeTailorTask(u.id, id);
      await logEvent(u.id, "applied", { cardId: id });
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
  const c = await one(`select c.id::int, c.decision, ${PREP_COLS},
      (select case when d.state = 'running' and d.started_at < now() - interval '6 minutes' then 'failed' else d.state end
         from form_drafts d where d.card_id = c.id and d.user_id = c.user_id) as answers
    from cards c where c.id = $1 and c.user_id = $2`, [id, u.id]);
  return c ? NextResponse.json(c) : NextResponse.json({ error: "not found" }, { status: 404 });
}
