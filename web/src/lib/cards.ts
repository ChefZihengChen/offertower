import "server-only";
import { cleanCompany } from "@/app/add/posting";
import { applyBy } from "./apply-by";
import { one, q } from "./db";
import { aiStateOf, handedToChat, stageOf, type AiState, type Auto, type Stage, type TaskInfo } from "./queue";
import { JOB_COLS } from "./match";
import { freshReason } from "./place-text.mjs";
import type { CardView, Job } from "./types";

/** The user did something on this job that the progress columns do not show (a new resume, the answers written again): from now on a
 *  take-back of the AI that added the job does not delete it with what was made for it (db/parts/95_guard.sql, user_touched_at). */
export async function touched(userId: string, cardId: number) {
  await q("update cards set user_touched_at = coalesce(user_touched_at, now()) where id = $1 and user_id = $2", [cardId, userId]);
}

// Cards: one user and one job, from the feed, a search or a pasted link (PRD "对象：推荐卡片").
// Three separate state columns: decision (the user), prep (the system), apply_clicked / applied_at.

// A pack is made inside one request that the host stops after 5 minutes (maxDuration on the routes), and nothing
// then records the failure. So a card "running" for more than 10 minutes is not running: everywhere a status is
// read it is reported as failed with the error "timeout", and a retry may claim it (claimPrep).
const STALE = "c.prep = 'running' and (c.prep_started is null or c.prep_started < now() - interval '10 minutes')";
/** The prep columns as every reader must see them; for queries on "cards c". */
export const PREP_COLS = `case when ${STALE} then 'failed' else c.prep end as prep,
  case when ${STALE} then 'timeout' else c.prep_error end as prep_error`;

// A pack is stale when what it was made from (the facts, the resume header, school, degree, major, graduation) is not what
// the user has now: packs.made_from is the digest of it, taken before the facts were read (packInputs; db/parts/60_forms.sql).
// A pack from before that column is called stale only when that is certain: a fact was changed after the pack was written.
export const STALE_PACK = `exists (select 1 from packs pk where pk.card_id = c.id and case when pk.made_from is not null then pk.made_from <> pack_inputs(c.user_id)
     else exists (select 1 from facts f where f.user_id = c.user_id and f.updated_at > pk.updated_at) end)`;
/** What a pack written now is made from. Asked before the facts are read: a change in between then marks the pack, never the other way round. */
export const packInputs = async (userId: string) => (await one<{ d: string | null }>("select pack_inputs($1::uuid) as d", [userId]))?.d ?? null;
/** A card as the apply pages read it: stale says its pack was prepared before the profile last changed. Which lines of its resume
 *  do not hold is asked of lib/resume.ts issuesNow. stage and auto: lib/queue.ts. */
export type CardRow = CardView & { stale: boolean; ai: AiState; stalled: boolean; refused: boolean; stage: Stage | null; auto: Auto | null;
  /** handed to the user's AI in a chat and not handed back yet (lib/queue.ts handedToChat) */
  chat: boolean };

const CARD_COLS = `c.id::int, c.job_key, c.custom, c.source, c.score, c.score_parts, c.reason, c.decision, c.saved_at::text, c.skip_reasons,
  ${PREP_COLS}, c.apply_clicked::text, c.applied_at::text, c.created_at::text, c.rank, c.feed_id::int, (${STALE_PACK}) as stale,
  (select pk.mode from packs pk where pk.card_id = c.id) as pack_mode,
  (select pk.form is null from packs pk where pk.card_id = c.id) as pack_no_form,
  (select json_build_object('chat', t.auto_state is null, 'failed', t.last_error is not null, 'fetched', t.fetched_at is not null,
            'idle', coalesce(t.fetched_at < now() - interval '15 minutes', false),
            'auto', case when t.auto_state is null then null else json_build_object('state', t.auto_state, 'step', t.auto_step, 'error', t.auto_error, 'since', t.auto_at) end)
     from tasks t where t.card_id = c.id and t.kind = 'tailor' and t.status = 'open' limit 1) as task`;

/** Claim a card's pack for a new run, in one statement: only a card this user wants, and never while a run that may
 *  still be alive is in progress. True when the caller got it and must now run makePack. */
export async function claimPrep(userId: string, cardId: number) {
  return !!(await one(
    `update cards c set prep = 'running', prep_error = null, prep_started = now()
      where c.id = $1 and c.user_id = $2 and c.decision = 'want' and (c.prep <> 'running' or ${STALE})
      returning c.id`, [cardId, userId]));
}

const jobSelect = JOB_COLS.split(",").map((c) => {
  const col = c.trim().split("::")[0];
  return `'${col}', j.${col}`;
}).join(", ");

async function views(where: string, params: unknown[], order: string): Promise<CardRow[]> {
  const rows = await q<CardView & { stale: boolean; j: Job | null; pack_mode: string | null; pack_no_form: boolean | null; task: TaskInfo }>(
    `select ${CARD_COLS}, case when j.job_key is null then null else json_build_object(${jobSelect}) end as j
       from cards c left join jobs j on j.job_key = c.job_key
      where ${where} order by ${order}`, params);
  // a pack that is made but holds no form (the form could not be read) is not one the extension can fill, whatever the system:
  // it would only fail when handed over. (A Workday job is "account" and has no form by design: it keeps that.)
  return rows.map(({ j, pack_mode, pack_no_form, task, ...c }) => ({ ...c, reason: freshReason(c.reason), job: j, apply_by: applyBy(j) === "extension" && pack_no_form ? "other" as const : applyBy(j), ...aiStateOf({ applied_at: c.applied_at, pack_mode, task }),
    stage: stageOf({ ...c, job: j, pack_mode, task }), auto: task?.auto ?? null, chat: handedToChat({ decision: c.decision, applied_at: c.applied_at, pack_mode, task }) }));
}

/** Undecided feed cards that have not expired, newest feed first; plus how many of today's are decided. */
export async function todayCards(userId: string, day: string) {
  const pending = await views(
    "c.user_id = $1 and c.source = 'feed' and c.decision = 'pending' and (c.expires_on is null or c.expires_on >= $2::date)",
    [userId, day], "c.feed_id desc, c.rank asc");
  const today = await one<{ id: number; n: number; decided: number; wanted: number }>(
    `select f.id::int, f.n, (select count(*)::int from cards c where c.feed_id = f.id and c.decision <> 'pending') as decided,
            (select count(*)::int from cards c where c.feed_id = f.id and c.decision = 'want') as wanted
       from feeds f where f.user_id = $1 and f.day = $2`, [userId, day]);
  return { pending, today };
}

export async function decidedToday(userId: string, feedId: number) {
  return views("c.user_id = $1 and c.feed_id = $2 and c.decision <> 'pending'", [userId, feedId], "c.decided_at desc nulls last");
}

/** The order of the to-apply queue (`oj.mjs tasks`, what is tailored first): the job the user wanted first comes first. The finished list
 *  on /apply (and "Open the first 5 at once") is shown newest materials first instead (app/apply/page.tsx). */
export const TO_APPLY_ORDER = "c.decided_at asc nulls last, c.id asc";

export async function toApply(userId: string) {
  return views("c.user_id = $1 and c.decision = 'want' and c.applied_at is null", [userId], TO_APPLY_ORDER);
}

export async function applied(userId: string) {
  return views("c.user_id = $1 and c.decision = 'want' and c.applied_at is not null", [userId], "c.applied_at desc");
}

/** The saved list: the jobs the user saved (closed ones too) and the ones marked in a chat that nobody is on; newest first. */
export async function savedList(userId: string) {
  const rows = await views("c.user_id = $1 and c.decision in ('saved', 'want') and c.applied_at is null", [userId], "coalesce(c.saved_at, c.decided_at, c.created_at) desc, c.id desc");
  return rows.filter((c) => c.decision === "saved" || c.stage === "idle");
}

/** Every job the pages may show a changing state for: wanted, saved, and the last 40 applied ones. */
export async function liveCards(userId: string) {
  const [open, done] = await Promise.all([
    views("c.user_id = $1 and c.decision in ('saved', 'want') and c.applied_at is null", [userId], TO_APPLY_ORDER),
    views("c.user_id = $1 and c.applied_at is not null", [userId], "c.applied_at desc limit 40")]);
  return [...open, ...done];
}

/** Where the jobs of a list (the search page) stand for this user, by job_key; a job without a card is not in it. */
export async function stagesFor(userId: string, jobKeys: string[]): Promise<Record<string, { cardId: number; stage: Stage | null; auto: Auto | null; saved: boolean; chat: boolean }>> {
  if (!jobKeys.length) return {};
  const rows = await views("c.user_id = $1 and c.job_key = any($2::text[])", [userId, jobKeys], "c.id");
  return Object.fromEntries(rows.map((c) => [c.job_key!, { cardId: c.id, stage: c.stage, auto: c.auto, saved: c.decision === "saved" || c.stage === "idle", chat: c.chat }]));
}

export async function cardView(userId: string, id: number) {
  return (await views("c.user_id = $1 and c.id = $2", [userId, id], "c.id"))[0] ?? null;
}

/** The job a card is about, whether it is in the job table or pasted. */
export function jobOf(c: CardView) {
  // the name without the posting channel some boards carry in it ("CTC Lateral - Website & LinkedIn", QA P2)
  if (c.job) return { company: cleanCompany(c.job.company), title: c.job.title, url: c.job.url, closed: c.job.status !== "open" };
  return { company: cleanCompany(c.custom?.company), title: c.custom?.title ?? "", url: c.custom?.url ?? null, closed: false };
}
