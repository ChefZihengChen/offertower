import "server-only";
import crypto from "node:crypto";
import { after } from "next/server";
import { prepare } from "@/app/apply/form-pack";
import { closeTailorTask, ensureTailorTask } from "./agent";
import { cardView } from "./cards";
import { json, one, q } from "./db";
import { logEvent } from "./events";
import type { CustomJob } from "./types";

/** Thrown when the job has closed (from a search or a link), or its text is gone: no pack can be made for it. */
export class JobClosed extends Error {
  constructor() { super("job_closed"); }
}

type Outcome = { outcome: "ok" | "already" | "closed" | "not_found"; card_id?: number | null; start_prep?: boolean };

/** The same posting pasted twice is one card: what identifies it is its text, whatever the spacing or capitals. */
export const customHash = (c: CustomJob) =>
  crypto.createHash("sha256").update(c.jd_text.toLowerCase().replace(/\s+/g, " ").trim()).digest("hex");

/** The one place a card becomes "want" (want_card, db/parts/30_packs.sql: the find-or-make and the write are one database call).
 *  There is no daily limit. Starts the pack when this call is the one that set it running. Returns the card id, or null when
 *  there is no such card or job; throws JobClosed. */
export async function want(userId: string, source: "feed" | "search" | "paste", o: { cardId?: number; jobKey?: string; custom?: CustomJob }, view?: string | null) {
  const row = await one<{ r: Outcome }>(
    "select want_card($1::uuid, $2::bigint, $3::text, $4::jsonb, $5::text, $6::text) as r",
    [userId, o.cardId ?? null, o.jobKey ?? null, o.custom ? json(o.custom) : null, o.custom ? customHash(o.custom) : null, source]);
  const r = row?.r;
  if (!r || r.outcome === "not_found") return null;
  if (r.outcome === "closed") throw new JobClosed();
  const id = Number(r.card_id);
  // the pack and, beside it, the answers to the form's open questions (app/apply/form-pack.ts)
  if (r.start_prep) after(() => prepare(userId, id));
  // the user's own AI gets the task at once: one click, no "hand it to your AI" step (lib/agent.ts)
  await ensureTailorTask(userId, id);
  if (r.outcome === "ok") {
    if (o.cardId) await logEvent(userId, "swipe", { cardId: id, view, data: { dir: "want" } });
    else await logEvent(userId, "want", { cardId: id, data: { source } });
  }
  return id;
}

/** Put a job in the saved list (save_card, db/parts/30_packs.sql): nothing is prepared, nothing counts toward the day. A job
 *  already being tailored, ready or applied to stays what it is. Returns the card id, or null when there is no such job;
 *  throws JobClosed. */
export async function save(userId: string, source: "feed" | "search" | "paste", o: { cardId?: number; jobKey?: string; custom?: CustomJob }, view?: string | null) {
  const r = (await one<{ r: Outcome }>("select save_card($1::uuid, $2::bigint, $3::text, $4::jsonb, $5::text, $6::text) as r",
    [userId, o.cardId ?? null, o.jobKey ?? null, o.custom ? json(o.custom) : null, o.custom ? customHash(o.custom) : null, source]))?.r;
  if (!r || r.outcome === "not_found") return null;
  if (r.outcome === "closed") throw new JobClosed();
  const id = Number(r.card_id);
  // marked in a chat, nobody on it and nothing made: the pages show it in the saved list already, now it is really there
  const idle = r.outcome === "already" && (await cardView(userId, id))?.stage === "idle";
  if (idle) {
    await closeTailorTask(userId, id);
    await q(`update cards c set decision = 'saved', saved_at = coalesce(c.saved_at, now()), decided_at = null
      where c.id = $1 and c.user_id = $2 and c.decision = 'want' and c.applied_at is null and not exists (select 1 from packs p where p.card_id = c.id and p.mode = 'agent')`, [id, userId]);
  }
  if (r.outcome === "ok" || idle) await logEvent(userId, "save", { cardId: id, view, data: { source } });
  return id;
}

/** Take a job out of the saved list: undecided again. Also a job marked in a chat that nobody is on, or one being tailored
 *  (its run stops). Materials that passed the check, and a job applied to, are not touched. */
export async function unsave(userId: string, cardId: number, view?: string | null) {
  await closeUnlessReady(userId, cardId);
  const done = await one(`update cards c set decision = 'pending', saved_at = null, decided_at = null, skip_reasons = '{}'
    where c.id = $1 and c.user_id = $2 and c.applied_at is null
      and (c.decision = 'saved' or (c.decision = 'want' and not exists (select 1 from packs p where p.card_id = c.id and p.mode = 'agent'))) returning c.id`, [cardId, userId]);
  if (done) await logEvent(userId, "unsave", { cardId, view });
}
async function closeUnlessReady(userId: string, cardId: number) {
  if (!(await one("select 1 as k from cards c join packs p on p.card_id = c.id and p.mode = 'agent' where c.id = $1 and c.user_id = $2 and c.decision = 'want'", [cardId, userId])))
    await closeTailorTask(userId, cardId);
}

/** Take back "tailor this one" (running, waiting, paused or failed): the AI stops first, then the job goes back to where it
 *  was, the saved list or undecided. When materials that passed the check are there, only the new run is cancelled: the
 *  materials and the decision stay. Taking back a save that was just made makes the job undecided. */
export async function undo(userId: string, cardId: number, view?: string | null) {
  await closeTailorTask(userId, cardId);
  const unsaved = await one("update cards set decision = 'pending', saved_at = null, decided_at = null where id = $1 and user_id = $2 and decision = 'saved' and decided_at is not null returning id", [cardId, userId]);
  // asked after the task is closed, so a result that came in a moment before counts as materials
  const ready = !unsaved && await one(`select 1 as k from cards c join packs p on p.card_id = c.id and p.mode = 'agent' left join jobs j on j.job_key = c.job_key
    where c.id = $1 and c.user_id = $2 and c.decision = 'want' and (j.job_key is null or j.status = 'open')`, [cardId, userId]);
  if (!unsaved && !ready) await q("select release_card($1::uuid, $2::bigint, false)", [userId, cardId]);
  await logEvent(userId, "undo", { cardId, view });
}

/** "Remove" on the list of jobs to apply to: undecided again, whatever it was before; materials are kept, so restore() can
 *  put it back without writing anything again. */
export async function remove(userId: string, cardId: number, view?: string | null) {
  await closeTailorTask(userId, cardId);
  const r = await one("update cards set decision = 'pending', saved_at = null where id = $1 and user_id = $2 and decision = 'want' and applied_at is null returning id", [cardId, userId]);
  if (r) await logEvent(userId, "remove", { cardId, view });
  return !!r;
}

/** Put a removed job with materials that passed the check back on the list. No run starts. False when there are no such materials. */
export async function restore(userId: string, cardId: number, view?: string | null) {
  const r = await one(`update cards c set decision = 'want', decided_at = coalesce(c.decided_at, now())
    where c.id = $1 and c.user_id = $2 and c.applied_at is null and exists (select 1 from packs p where p.card_id = c.id and p.mode = 'agent') returning c.id`, [cardId, userId]);
  if (r) await logEvent(userId, "restore", { cardId, view });
  return !!r;
}

/** A job the user wants from a search or a pasted link: a card already decided "want", with its pack started.
 *  A job already wanted keeps its card. */
export async function wantJob(userId: string, source: "search" | "paste", o: { jobKey?: string; custom?: CustomJob }) {
  const id = await want(userId, source, o, null);
  if (id === null) throw new Error("job not found");
  return id;
}

/** "Not for me", by card or by job (a library job that has no card yet gets one, undecided jobs of the library are only jobs).
 *  The AI working on it stops first; a job the user wanted gives back its mark. The reasons (SKIP_REASONS keys) are kept as given.
 *  Refused for a job already applied to. Returns the card id, or an error word. The library page keeps the row where it was
 *  (lib/library.ts reads the card live; the order of the list is not touched); a list opened fresh does not have it. */
export async function skip(userId: string, o: { cardId?: number; jobKey?: string }, reasons: string[] = [], view?: string | null): Promise<{ cardId: number } | { error: "not_found" | "applied" }> {
  const c = o.cardId !== undefined
    ? await one<{ id: number; decision: string; applied_at: string | null }>("select id::int, decision, applied_at::text from cards where id = $1 and user_id = $2", [o.cardId, userId])
    : await one<{ id: number; decision: string; applied_at: string | null }>("select id::int, decision, applied_at::text from cards where job_key = $1 and user_id = $2", [o.jobKey ?? "", userId]);
  let id: number;
  if (c) {
    if (c.applied_at) return { error: "applied" };
    await closeTailorTask(userId, c.id);   // first: the AI working on it stops, and nothing it brings is kept
    if (c.decision === "want") await q("select release_card($1::uuid, $2::bigint, false)", [userId, c.id]);
    await q("update cards set decision = 'skip', decided_at = now(), skip_reasons = $3::text[] where id = $1 and user_id = $2", [c.id, userId, reasons]);
    id = c.id;
  } else {
    if (!o.jobKey || !(await one("select 1 as k from jobs where job_key = $1", [o.jobKey]))) return { error: "not_found" };
    // "on conflict": a card made at this very moment (a double press) is turned down too
    id = (await one<{ id: number }>(`insert into cards (user_id, job_key, source, decision, decided_at, skip_reasons) values ($1, $2, 'search', 'skip', now(), $3::text[])
      on conflict (user_id, job_key) do update set decision = 'skip', decided_at = now(), skip_reasons = excluded.skip_reasons
      returning id::int`, [userId, o.jobKey, reasons]))!.id;
  }
  await logEvent(userId, "swipe", { cardId: id, view, data: { dir: "skip" } });
  return { cardId: id };
}

/** "Put it back into the library": a job turned down is undecided again (the saved list when it was saved before), and the reasons
 *  given for it no longer count. False when it was not turned down. */
export async function unskip(userId: string, o: { cardId?: number; jobKey?: string }, view?: string | null): Promise<{ cardId: number } | { error: "not_found" | "not_skipped" }> {
  const c = o.cardId !== undefined
    ? await one<{ id: number; decision: string }>("select id::int, decision from cards where id = $1 and user_id = $2", [o.cardId, userId])
    : await one<{ id: number; decision: string }>("select id::int, decision from cards where job_key = $1 and user_id = $2", [o.jobKey ?? "", userId]);
  if (!c) return { error: "not_found" };
  const done = await one(`update cards set decision = case when saved_at is not null then 'saved' else 'pending' end, decided_at = null, skip_reasons = '{}'
    where id = $1 and user_id = $2 and decision = 'skip' and applied_at is null returning id`, [c.id, userId]);
  if (!done) return { error: "not_skipped" };
  await logEvent(userId, "unskip", { cardId: c.id, view });
  return { cardId: c.id };
}
