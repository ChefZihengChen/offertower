import "server-only";
import fs from "node:fs";
import path from "node:path";
import { prepare } from "@/app/apply/form-pack";
import { answerFits, closeTailorTask, isSampleCard, NOT_SAMPLE, readyForReview, taskFacts, taskGet, taskSubmit } from "./agent";
import { askAi, callLimit, chooseTool, detectTools, isAiTool, jobLimit, onStop, stopTask, type FoundTool } from "./ai-cli";
import { cardView, claimPrep, packInputs, PREP_COLS, savedList, touched, type CardRow } from "./cards";
import { DEV_DIR, json, one, q } from "./db";
import { getFacts, getProfile, stamp } from "./feed";
import { guard } from "./guard";
import { pageTailorSpec } from "./guard/undo-specs";
import { moment } from "./resume";
import * as C from "./tailor-run-core";
import type { CustomJob } from "./types";
import { customHash, want } from "./want";

// "Tailor materials" on the web page: the app starts the user's own AI tool in the background and hands its result in like
// anyone else's (docs/specs/定制材料到自动申请.md). Two jobs at a time, the rest in line, first pressed first done.
//
// Everything a run needs to go on is in its row of `tasks` (db/parts/80_tasks.sql): the state, the step, the draft so far. A run
// has a number; pausing, cancelling and starting again all raise it, and every write of a run names its own number inside the
// same statement, so what comes in after that changes nothing. Nothing here prints what is asked, answered or on file.
//
// Every run goes through the shared guard (lib/guard, docs/specs/AI底线.md): it begins there (refused while AI is stopped), every
// program it starts is the guard's to end, who pays is the guard's to decide, every write is one of the guard's commits (so a
// result that comes in after a stop is not written, and the finished materials can be taken back on the AI activity page), and
// it ends there: one line in the AI log for each tailoring, with codes only. A stop, of everything, of all writing or of one
// job, pauses what it covers here with the reason; nothing goes on by itself after the user resumes AI: they press Continue.

const AT_ONCE = 2;

// Shared by every copy of this file a dev server loads after an edit, so there is one queue.
// again: what this start of the app put back in line by itself (afterRestart), task -> its run number then. Any press of the user's since
// (pause, Continue) raised that number, so it no longer matches.
const g = globalThis as unknown as { __ojTailor?: { running: Set<object>; turn: Promise<void>; booted: boolean; again: Map<number, number> } };
const queue = (g.__ojTailor ??= { running: new Set(), turn: Promise.resolve(), booted: false, again: new Map() });
queue.again ??= new Map();   // a line made by the code before an update, while the dev server went on

const note = (card: number | null, what: string) => console.log(`[open-jobhunt] tailor #${card}: ${what}`);

// ---------------------------------------------------------------------------------------------------- the AI tool

export type AiTools = { tool: { id: string; name: string } | null; found: { id: string; name: string }[] };

async function toolOf(userId: string): Promise<{ tool: FoundTool | null; found: FoundTool[] }> {
  const found = detectTools();
  return { found, tool: chooseTool(found, (await getProfile(userId))?.onboarding?.ai_tool) };
}

/** What the profile page shows: the tool in use and the ones found (names only, no paths). */
export async function aiTools(userId: string): Promise<AiTools> {
  const { tool, found } = await toolOf(userId);
  const view = (t: FoundTool) => ({ id: t.id, name: t.name });
  return { tool: tool && view(tool), found: found.map(view) };
}

/** Use another tool from the next call on. False when it is not on this computer. */
export async function pickAiTool(userId: string, id: unknown): Promise<boolean> {
  if (!isAiTool(id) || !detectTools().some((t) => t.id === id)) return false;
  await q("update profiles set onboarding = onboarding || jsonb_build_object('ai_tool', $2::text) where user_id = $1", [userId, id]);
  return true;
}

// ---------------------------------------------------------------------------------------------------- the master switch

/** Is writing for this job stopped (everything, all writing, or this job), and who stopped it. card null: a job the user does not
 *  have yet. Read from the guard's marker: as cheap as looking at one small file. */
function stopOf(card: number | null): { level: C.StopLevel; by: "web" | "ai" } | null {
  const c = guard.check("tailor", card);
  if (!c.stopped) return null;
  const st = guard.stopState(), level = c.level ?? "all";
  const item = (st.items ?? []).find((i) => i.stopped && (level === "kind" ? i.kind === "tailor" && i.card === null : i.card === card && card !== null));
  return { level, by: (level === "all" ? st.by : item?.by) === "ai" ? "ai" : "web" };
}

/** Everything in line or being written that a stop covers is paused, with the stop as the reason; its AI is ended and its draft is
 *  kept. Called by the guard at every stop, before anything is started (pump) and after a restart. Returns how many. */
async function pauseStopped(): Promise<number> {
  const st = guard.stopState();
  if (!st.stopped && !(st.items ?? []).some((i) => i.stopped)) return 0;
  let n = 0;
  for (const t of await q<{ id: number; card_id: number }>("select id::int, card_id::int from tasks where kind = 'tailor' and status = 'open' and auto_state in ('queued', 'running')")) {
    const s = stopOf(t.card_id);
    if (!s || !(await one(`update tasks set auto_state = 'paused', auto_error = $2, auto_at = now(), auto_run = auto_run + 1
      where id = $1 and status = 'open' and auto_state in ('queued', 'running') returning id`, [t.id, C.cutCode(s.level, s.by)]))) continue;
    n++;
    stopTask(t.id);
  }
  return n;
}
guard.onStop("tailor", pauseStopped);

/** Why nothing can be tailored now, told at the click: nothing is queued and no decision changes. While AI is stopped nothing is
 *  started; the answer says which stop, and the page says where to resume. */
async function blocked(userId: string, card: number | null): Promise<"no_facts" | "no_tool" | C.StoppedCode | null> {
  const s = stopOf(card);
  if (s) return C.stoppedCode(s.level);
  if (!(await one("select 1 as k from facts where user_id = $1 limit 1", [userId]))) return "no_facts";
  return (await toolOf(userId)).tool ? null : "no_tool";
}

// ---------------------------------------------------------------------------------------------------- what the pages ask for

export type TailorReply = { cardId: number; already: boolean } | { error: "not_found" | "no_facts" | "no_tool" | "sample_job" | "job_closed" | C.StoppedCode; cardId?: number };

/** The card this user has for a job, if any. */
export async function cardFor(userId: string, o: { cardId?: number; jobKey?: string; custom?: CustomJob }): Promise<CardRow | null> {
  const id = o.cardId ?? (await one<{ id: number }>(
    o.jobKey ? "select id::int from cards where user_id = $1 and job_key = $2" : "select id::int from cards where user_id = $1 and custom_hash = $2",
    [userId, o.jobKey ?? (o.custom ? customHash(o.custom) : "")]))?.id;
  return id === undefined ? null : cardView(userId, id);
}

/** "Tailor materials": mark the job and put it in line. By card number a job that is ready is tailored again; by job or link
 *  (the user may not know they have it) a job already on its way, paused, ready or applied to is only reported ("already").
 *  There is no daily limit: nothing is refused for how many were started today. */
export async function tailor(userId: string, source: "feed" | "search" | "paste", o: { cardId?: number; jobKey?: string; custom?: CustomJob }, view?: string | null): Promise<TailorReply> {
  const c = await cardFor(userId, o);
  if (c) {
    const same = c.stage === "applied" || c.stage === "tailoring" || (!o.cardId && (c.stage === "paused" || c.stage === "ready"))
      || c.auto?.state === "queued" || c.auto?.state === "running";
    if (same) return { cardId: c.id, already: true };
    if (c.stage === "closed" || (c.job && c.job.status !== "open")) return { error: "job_closed", cardId: c.id };
    if (await isSampleCard(userId, c.id)) return { error: "sample_job", cardId: c.id };
  } else {
    if (o.cardId) return { error: "not_found" };
    if (o.jobKey) {
      const j = await one<{ ats: string; status: string }>("select ats, status from jobs where job_key = $1", [o.jobKey]);
      if (!j) return { error: "not_found" };
      if (j.status !== "open") return { error: "job_closed" };
      if (j.ats === "sample" && process.env.OJ_SAMPLE_TASKS !== "1") return { error: "sample_job" };
    }
  }
  const why = await blocked(userId, c?.id ?? null);
  if (why) return { error: why, ...(c ? { cardId: c.id } : {}) };
  const id = await want(userId, source, c ? { cardId: c.id } : o, view);
  if (id === null) return { error: "not_found" };
  // the user's own press: a take-back of the AI that added this job does not delete it under the run (lib/cards.ts)
  await touched(userId, id);
  await enqueue(userId, id);
  pump();
  return { cardId: id, already: false };
}

/**
 * "改由网页来做" (night-run question 11, Zane 2026-12-20): a job the user's AI in a chat was given (`oj.mjs want`, or a `task get` that was not
 * handed back) is done by the page's own run instead. The chat's task is cancelled first, so a hand-in for it that comes later is refused
 * (task_closed) and nothing is written from two sides; then the job is put in line like any "Tailor materials". Refused as it is, with
 * the chat's task untouched, when the page could not start the work anyway (no tool, no facts, a stop).
 */
export async function takeOver(userId: string, cardId: number): Promise<TailorReply | { error: "not_chat" | "already_done"; cardId: number }> {
  const c = await cardView(userId, cardId);
  if (!c) return { error: "not_found" };
  if (!c.chat) return { error: "not_chat", cardId };
  const why = await blocked(userId, cardId);
  if (why) return { error: why, cardId };
  // nothing open to close: the chat's AI handed the materials in (or the task was closed) a moment ago, so there is nothing to redo
  if ((await closeTailorTask(userId, cardId)) === 0) return { error: "already_done", cardId };
  return tailor(userId, "feed", { cardId }, "takeover");
}

/** In line, in one statement. Nothing happens to a job that is already in line or running, nor to one that is not wanted any more. */
async function enqueue(userId: string, cardId: number) {
  await q(`insert into tasks (user_id, kind, card_id, auto_state, auto_step, auto_at, auto_run)
           select $1::uuid, 'tailor', c.id, 'queued', 'prepare', now(), 1
             from cards c where c.id = $2 and c.user_id = $1::uuid and c.decision = 'want' and c.applied_at is null and ${NOT_SAMPLE}
           on conflict (user_id, kind, coalesce(card_id, 0)) where status = 'open' do update
             set auto_state = 'queued', auto_at = now(), auto_error = null, auto_run = tasks.auto_run + 1, fetched_at = null, last_error = null,
                 auto_step = case when tasks.auto_state is null or tasks.auto_error = any($3::text[]) then 'prepare' else coalesce(tasks.auto_step, 'prepare') end,
                 auto_draft = case when tasks.auto_state is null or tasks.auto_error = any($3::text[]) then null else tasks.auto_draft end
           where tasks.auto_state is null or tasks.auto_state in ('paused', 'failed')`, [userId, cardId, [...C.STARTS_OVER]]);
}

/** Every job of the saved list that can be tailored goes in line, in the order the list shows. */
export async function tailorAll(userId: string): Promise<{ queued: number } | { error: "no_facts" | "no_tool" | C.StoppedCode }> {
  const list = (await savedList(userId)).filter((c) => (c.stage === "saved" || c.stage === "idle") && (c.job?.ats !== "sample" || process.env.OJ_SAMPLE_TASKS === "1"));
  if (!list.length) return { queued: 0 };
  // (a job stopped on its own is passed over below: the others go on)
  const why = await blocked(userId, null) ?? (list.every((c) => stopOf(c.id)) ? C.stoppedCode("job") : null);
  if (why) return { error: why };
  // (the page already told the user how many and asked once: the cost is shown before this is called)
  let queued = 0;
  for (const c of list) {
    const r = await tailor(userId, "feed", { cardId: c.id }, "saved").catch(() => null);   // closed a moment ago: the others go on
    if (r && !("error" in r) && !r.already) queued++;
  }
  return { queued };
}

/** Stop now, keep the draft. cardId null: every job in line or running. Returns how many were stopped. */
export async function pause(userId: string, cardId: number | null): Promise<number> {
  const rows = await q<{ id: number }>(`update tasks set auto_state = 'paused', auto_error = null, auto_at = now(), auto_run = auto_run + 1
    where user_id = $1 and kind = 'tailor' and status = 'open' and auto_state in ('queued', 'running') and ($2::bigint is null or card_id = $2::bigint) returning id::int`, [userId, cardId]);
  for (const t of rows) stopTask(t.id);
  return rows.length;
}

/** Every job whose writing is paused, whoever paused it (the row's "Pause", a stop of the guard, a used-up plan): the one state the
 *  header's list and the page's rows both show (docs/specs/AI底线.md 4.1: a single pause is the tailoring's own pause, not a second
 *  state). `error` is the reason code the row reads (null: the user's own pause); `step` where it stopped. Names are looked up now. */
export async function pausedWriting(userId: string): Promise<{ card: number; at: string | null; error: string | null; step: string | null; company: string | null; title: string | null }[]> {
  return q(`select t.card_id::int as card, ${stamp("t.auto_at")} as at, t.auto_error as error, t.auto_step as step,
              coalesce(j.company, c.custom->>'company') as company, coalesce(j.title, c.custom->>'title') as title
         from tasks t join cards c on c.id = t.card_id left join jobs j on j.job_key = c.job_key
        where t.user_id = $1 and t.kind = 'tailor' and t.status = 'open' and t.auto_state = 'paused' order by t.auto_at, t.id`, [userId]);
}

/** Go on from where it was stopped: the user's press, never the app's own doing. While AI is stopped (everything, all writing, or
 *  that job) nothing goes on: the answer says which stop. cardId null: every paused job that no stop covers. */
export async function resume(userId: string, cardId: number | null): Promise<{ changed: number } | { error: "no_facts" | "no_tool" | C.StoppedCode }> {
  const which = "user_id = $1 and kind = 'tailor' and status = 'open' and auto_state = 'paused' and ($2::bigint is null or card_id = $2::bigint)";
  const paused = await q<{ id: number; card_id: number }>(`select id::int, card_id::int from tasks where ${which}`, [userId, cardId]);
  if (!paused.length) return { changed: 0 };
  const free = paused.filter((t) => !stopOf(t.card_id));
  const why = free.length ? await blocked(userId, free[0].card_id) : C.stoppedCode(stopOf(paused[0].card_id)!.level);
  if (why) return { error: why };
  const rows = await q(`update tasks set auto_state = 'queued', auto_error = null, auto_at = now(), auto_run = auto_run + 1 where ${which} and id = any($3::bigint[]) returning id`, [userId, cardId, free.map((t) => t.id)]);
  pump();
  return { changed: rows.length };
}

// ---------------------------------------------------------------------------------------------------- the queue

/** guard: the run as the shared guard knows it, from its begin to its end (runOne). */
type Task = { id: number; user_id: string; card_id: number; run: number; draft: unknown; guard?: { runId: string; epoch: number }; words?: Record<string, string>;
  /** the step the run is at now (keep sets it), for the AI log's step rows */
  at?: string };

/** Start what there is room for. Returns at once; one look at a time, whoever asks. Never before the guard has looked at what the
 *  last run of the app left (it ends AI programs that outlived a crash), and never what a stop covers: that is paused first. */
export function pump() {
  queue.turn = queue.turn.then(async () => {
    await guard.ready();
    await afterRestart();
    await pauseStopped();
    while (queue.running.size < AT_ONCE) {
      const t = await one<Task>(
        `update tasks set auto_state = 'running', auto_at = now(), auto_error = null, auto_run = auto_run + 1
          where id = (select id from tasks where status = 'open' and auto_state = 'queued' order by auto_at, id limit 1) and status = 'open' and auto_state = 'queued'
          returning id::int, user_id::text, card_id::int, auto_run as run, auto_draft as draft`);
      if (!t) return;
      const place = {};
      queue.running.add(place);
      void runOne(t).finally(() => { queue.running.delete(place); pump(); });
    }
  }).catch((e) => console.error("[open-jobhunt] the tailoring queue could not be read", e instanceof Error ? e.name : "error"));
}

/** Once per start of the app: what was running when it stopped goes first in line again, with its draft; paused stays paused.
 *  (pump then pauses what a stop covers before it starts anything: with AI stopped, a restart goes on with nothing.) */
async function afterRestart() {
  if (queue.booted) return;
  const started = new Date(Date.now() - process.uptime() * 1000).toISOString();
  // a pack that was being made when the app stopped is not being made any more
  await q(`update cards set prep = 'failed', prep_error = 'timeout' where prep = 'running' and (prep_started is null or prep_started < $1::timestamptz)
             and id in (select card_id from tasks where status = 'open' and auto_state in ('queued', 'running'))`, [started]);
  const back = await q<{ id: number; run: number }>(`update tasks set auto_state = 'queued', auto_run = auto_run + 1,
             auto_at = least(auto_at, (select min(w.auto_at) - interval '1 second' from tasks w where w.status = 'open' and w.auto_state = 'queued'))
            where status = 'open' and auto_state = 'running' returning id::int, auto_run as run`);
  queue.again = new Map(back.map((t) => [t.id, t.run]));
  queue.booted = true;
}

/** Called when the server starts (src/instrumentation.ts). A data folder without a database has nothing to go on with. */
export function resumeAfterStart() {
  if (!queue.booted && fs.existsSync(path.join(DEV_DIR, "pg"))) setTimeout(pump, 1500).unref();
}

// ---------------------------------------------------------------------------------------------------- one job

class Stopped extends Error {}
class Failed extends Error {
  constructor(public code: C.FailCode, public problems: C.Problem[] = []) { super(code); }
}

type From = { digest: string | null; read: string } | null;
type Brought = { step: "prepare" | "write" | "review" | "fix"; state?: C.RunState } | { result: Record<string, unknown>; from: From };

/** THE ONLY PLACE WHAT AN AI WROTE IN A BACKGROUND RUN IS KEPT: the draft on its way (tasks.auto_draft) and the finished result
 *  (through taskSubmit, with every check). Nothing else may write it. Both write only while the task still belongs to this run, in
 *  one statement; otherwise the run ends here and nothing of it stays.
 *  EVERY WRITE IS A COMMIT OF THE SHARED GUARD (store): refused when AI was stopped since the run began (a result that comes in late
 *  writes nothing), one transaction with its row in the AI log, and for the finished materials with what they replaced, so that the
 *  user can take them back on the AI activity page (lib/guard/undo-specs.ts pageTailorSpec). */
async function keep(t: Task, what: Brought): Promise<{ ok: true } | { ok: false; issues: unknown }> {
  const run = t.guard;
  if (!run) throw new Failed("other");   // a run the guard does not know writes nothing
  const store = async <T>(write: () => Promise<T>, materials = false): Promise<T> => {
    const r = await guard.commit(run.runId, run.epoch, write, materials && "result" in what ? { ...pageTailorSpec(t.user_id, t.card_id), content: what.result } : { watch: [] });
    if (r.ok) return r.value;
    if (r.code === "stopped") throw new Stopped();
    throw new Failed("other");   // the log row could not be written: what cannot be recorded is not done
  };
  if (!("result" in what)) {
    const mine = await store(() => one(`update tasks set auto_step = $3, auto_draft = case when $4::jsonb is null then auto_draft else $4::jsonb end
      where id = $1 and status = 'open' and auto_state = 'running' and auto_run = $2 returning id`, [t.id, t.run, what.step, what.state ? json(what.state) : null]));
    if (!mine) throw new Stopped();
    t.at = what.step;
    guard.progress(run.runId, t.words?.[what.step] ?? "", what.step);   // what the page's list of running AI shows; kept in memory only
    return { ok: true };
  }
  const r = await taskSubmit(t.user_id, t.id, what.result, t.run, what.from, store);
  if (r.body.ok) return { ok: true };
  if (r.body.code === "check_failed") return { ok: false, issues: r.body.issues };
  if (r.body.code === "review_missing") return { ok: false, issues: [{ where: "resume", problem: { zh: "简历是空的。", en: "The resume has no lines." } }] };
  if (r.body.code === "task_closed" || r.body.code === "no_task") throw new Stopped();
  throw new Failed(r.body.code === "no_pack" ? "no_pack" : "other");
}

/** What the page's list of running AI says a run is doing (GET /api/guard/state, running[].step), in the user's language. */
const STEP_WORDS = {
  zh: { prepare: "正在读这个岗位", write: "正在写简历和答案", review: "正在对照你的经历检查", fix: "正在改没过检查的几处" },
  en: { prepare: "Reading the job", write: "Writing the resume and answers", review: "Checking against your experience", fix: "Fixing what did not pass" },
};

/** One tailoring, from the guard's begin to its end: one line in the AI log, whatever happens (done, stopped, refused by the
 *  check, failed). Nothing of the user, the posting or the AI goes in it: the job's number, the tool's name, codes. */
async function runOne(t: Task) {
  const stop = new AbortController();
  const off = onStop(t.id, () => stop.abort());
  const began = Date.now();
  let calls = 0, end: { status: string; note?: string } = { status: "ok" };
  // ended by the guard: by a stop (which one, and whose), or for who pays (the user turned billing by use off while it paid)
  let cut = null as C.Cut;
  // a step's row could not be written: the guard ends the run then too, which is no stop and no word on who pays
  let unlogged = false as boolean;
  // what went wrong in the tool's or the program's own words, and everything this run asked and was answered: the guard keeps the words
  // only without personal information and without a piece of these (lib/guard/fail-note.ts)
  let detail: string | null = null;
  const asked: string[] = [];
  try {
    const { tool } = await toolOf(t.user_id);
    if (!tool) throw new Failed("no_tool");
    t.words = STEP_WORDS[(await getProfile(t.user_id))?.locale === "en" ? "en" : "zh"];
    // who started it: the user's press, or the app itself going on with what a restart cut off (taking it from the line raised the number by one)
    const trigger = queue.again.get(t.id) === t.run - 1 ? "auto" : "button";
    // refused while AI is stopped (everything, all writing, or this job), and when the log cannot be written
    const b = await guard.begin({ actor: "background_ai", action: "tailor", subject: `card:${t.card_id}`, tool: tool.id, kind: "tailor", card: t.card_id, step: t.words.prepare, trigger });
    if (!b.ok && b.code === "stopped") { cut = stopOf(t.card_id) ?? { level: b.level ?? "all", by: "web" }; throw new Stopped(); }
    if (!b.ok) throw new Failed(b.code === "restart_needed" ? "restart_needed" : "other");
    const run = t.guard = { runId: b.runId, epoch: b.epoch };
    // the run itself is the guard's to end, whatever step it is at (between two calls, or waiting for the job's form): a stop reaches it here
    // (the guard also ends it when the app is closed: that is no stop and no word on who pays)
    guard.child(run.runId, { kill: () => { if (!guard.isClosing() && !guard.runEnded(run.runId)) cut ??= stopOf(t.card_id) ?? "billing"; stop.abort(); return true; } }, { group: false });
    const tries: Record<string, number> = {};   // how many times each step was done in this run
    const count = (step: string) => (tries[step] = (tries[step] ?? 0) + 1);
    let last = "ok";   // how the newest row ended
    /** A step's row in the log: codes and numbers only; the first time says no number. What cannot be recorded is not done: the run ends. */
    const row = async (step: string, nth: number, o: { status: string; left?: number; tokens?: number | null; model?: string | null }) => {
      last = o.status;
      if (await guard.step(run.runId, { step, ...(nth > 1 ? { round: nth } : {}), ...o })) return;
      unlogged = true;
      throw new Failed("other");
    };
    const ask: Ask = async (system, input, o = {}) => {
      const limitMs = Math.min(callLimit(), jobLimit() - (Date.now() - began));
      if (limitMs <= 0) throw new Failed("timeout");
      calls++;
      const step = o.step ?? t.at ?? "prepare", nth = count(step);
      guard.progress(run.runId, t.words?.[t.at ?? "prepare"] ?? "", step);   // where it is when it is cut off here
      let used: { model: string | null; tokens: number | null } = { model: null, tokens: null };
      asked.push(system, input);
      const a = await askAi({ tool, system, input, signal: stop.signal, limitMs,
        guard: { apiAllowed: await guard.apiAllowed(), child: (p) => guard.child(run.runId, p), billing: (seen) => guard.billingSeen(run.runId, seen), used: (u) => { used = u; } } });
      // one step row per question asked: which step, how it ended (for a review: what it found, not only that it answered), the model and
      // tokens as the tool said them
      const found = a.ok ? o.judge?.(a.text) : undefined;
      await row(step, nth, { status: a.ok ? found?.status ?? "ok" : a.code, ...(found?.left ? { left: found.left } : {}), tokens: used.tokens, model: used.model });
      if (a.ok) { asked.push(a.text); return a.text; }
      detail = a.said ?? null;
      if (a.code === "stopped") throw new Stopped();
      throw new Failed(a.code);
    };
    // the app's own check of what was handed in turned it away (no AI was asked): without its row the log reads "passed", then "fix"
    await work(t, stop.signal, ask, (left) => row("check", count("check"), { status: "not_passed", ...(left ? { left } : {}) }));
    // kept, though the newest row says something did not pass: the app put a safe wording there itself, without asking an AI, and that passed the
    // check. Said too, so that the steps do not end on "did not pass". (The materials and their row are in already: a failure here undoes nothing.)
    if (last !== "ok") await row("check", count("check"), { status: "ok" }).catch(() => undefined);
    note(t.card_id, `done, ${calls} calls, ${Math.round((Date.now() - began) / 1000)} s`);
  } catch (e) {
    // (set from the guard's own call, which the compiler does not follow.) A stop that reached this run another way counts the same: the
    // marker file written without the app being told (`node oj.mjs stop` when the app did not answer) is seen first by a write the guard
    // refuses, or by pauseStopped; neither goes through the guard's ending of the run. So: ended while a stop covers this job = that stop
    // (the rule, and its test: tailor-run-core.ts stopThatEnded).
    if (unlogged && (cut as C.Cut) === "billing") cut = null;
    const s = C.stopThatEnded(cut as C.Cut, e instanceof Stopped || stop.signal.aborted, stopOf(t.card_id));
    // the guard's word on who pays ended it: said by the call itself (not_subscription, api_cap), or the switch was turned off under it
    const f = e instanceof Failed && !(s === "billing" && e.code === "other") ? e : new Failed(s === "billing" ? "not_subscription" : "other");
    if (t.guard && guard.runEnded(t.guard.runId)) {
      // the user ended this one run in the list: paused at the job with its draft, like the job's own "Pause". No stop is left
      // behind, and its end row is written already (core.ts stopRun)
      await one(`update tasks set auto_state = 'paused', auto_error = null, auto_at = now(), auto_run = auto_run + 1
        where id = $1 and status = 'open' and auto_state = 'running' and auto_run = $2 returning id`, [t.id, t.run]).catch(() => null);
      note(t.card_id, `ended by the user, ${calls} calls`);
    } else if (guard.isClosing()) {
      // the app is being closed (Ctrl+C, kill, a closed terminal): nobody stopped it and nothing is wrong with it. The task is left
      // as it is, so that the next start goes on with its draft (afterRestart), unless AI is stopped by then
      end = { status: "stopped", note: "app_closed" };
      note(t.card_id, `the app is closing, ${calls} calls`);
    } else if (s && s !== "billing") {
      // a stop of the guard: paused with that reason (the guard's own call to pauseStopped may have been first), the draft is kept.
      // It stays paused when AI is resumed: only the user's "Continue" goes on.
      await one(`update tasks set auto_state = 'paused', auto_error = $3, auto_at = now(), auto_run = auto_run + 1
        where id = $1 and status = 'open' and auto_state = 'running' and auto_run = $2 returning id`, [t.id, t.run, C.cutCode(s.level, s.by)]).catch(() => null);
      // (cut_<level>: it was running when the stop came; the AI log then says it was cut off, at this moment, not "AI was stopped at the time")
      end = { status: "stopped", note: s.level === "job" ? "cut_job" : s.level === "kind" ? "cut_kind" : "cut_all" };
      note(t.card_id, `stopped, ${calls} calls`);
    } else if (s !== "billing" && !unlogged && (e instanceof Stopped || stop.signal.aborted)) {
      // the user here (pause, undo, not a fit), or the task is another run's by now: whoever did it wrote the task's state
      end = { status: "stopped", note: "ended_here" };
      note(t.card_id, `stopped, ${calls} calls`);
    } else {
      end = { status: f.code === "check_failed" || f.code === "not_subscription" || f.code === "api_cap" ? "refused" : "error", note: f.code };
      // not one of the reasons above: the program's own error (a fault in the app)
      if (!(e instanceof Failed) && e instanceof Error) detail ??= `${e.name}: ${e.message}`;
      note(t.card_id, `${f.code}${e instanceof Failed ? "" : ` (${e instanceof Error ? e.name : "error"})`}, ${calls} calls, ${Math.round((Date.now() - began) / 1000)} s`);
      await fail(t, f).catch((x) => console.error("[open-jobhunt] a tailoring run could not record its end", x instanceof Error ? x.name : "error"));
    }
  } finally {
    off();
    if (t.guard) await guard.end(t.guard.runId, { ...end, ...(end.status === "ok" ? {} : { detail, asked }) });
  }
}

/** Record why it ended, unless the task is not this run's any more. A reason that is about the tool stops the ones in line
 *  too, with the same reason, instead of sending each into the same wall. */
async function fail(t: Task, f: Failed) {
  await q(`with me as (
             update tasks set auto_state = $3, auto_error = $4, auto_at = now(), auto_run = auto_run + 1, last_error = coalesce($5::jsonb, last_error)
              where id = $1 and status = 'open' and auto_state = 'running' and auto_run = $2 returning user_id)
           update tasks w set auto_state = $3, auto_error = $4, auto_at = now(), auto_run = w.auto_run + 1
             from me where $6::boolean and w.user_id = me.user_id and w.status = 'open' and w.auto_state = 'queued'`,
    [t.id, t.run, C.PAUSES.includes(f.code) ? "paused" : "failed", f.code, f.problems.length ? json(f.problems.map((p) => ({ where: p.where, ...(p.text ? { text: p.text.slice(0, 600) } : {}), problem: p.said }))) : null, C.STOPS_QUEUE.includes(f.code)]);
}

/** The job's own form has been read and its starting pack made (want() starts that); made here when it is missing or failed. */
async function packReady(t: Task, signal: AbortSignal) {
  let tried = false;
  for (const until = Date.now() + 120_000; Date.now() < until;) {
    if (signal.aborted) throw new Stopped();
    const c = await one<{ prep: string; prep_error: string | null; pack: boolean }>(
      `select ${PREP_COLS}, exists (select 1 from packs p where p.card_id = c.id) as pack from cards c where c.id = $1 and c.user_id = $2`, [t.card_id, t.user_id]);
    if (!c) throw new Stopped();
    if (c.prep === "ready" && c.pack) return;
    if (c.prep !== "running") {
      if (tried) throw new Failed(c.prep_error === "no_facts" ? "no_facts" : "no_pack");
      tried = true;
      if (await claimPrep(t.user_id, t.card_id)) await prepare(t.user_id, t.card_id);
    } else await new Promise((r) => setTimeout(r, 250));
  }
  throw new Failed("no_pack");
}

/** One question to the AI. step: its name in the log when it is not the run's step. judge: what the answer says of the step, for its row in the
 *  log (status other than "ok", and how many places did not pass); it is read before the row is written. */
type Ask = (system: string, input: string, o?: { step?: string; judge?: (text: string) => { status: string; left?: number } }) => Promise<string>;

/** Write, have it reviewed by a call that never sees how it was written, hand it in, put right what was refused; from
 *  wherever the draft on file says it was. At most MAX_ROUNDS drafts are judged. */
async function work(t: Task, signal: AbortSignal, ask: Ask, turnedAway: (left: number) => Promise<void>) {
  let s = C.readState(t.draft);
  if (!s) await keep(t, { step: "prepare" });
  await packReady(t, signal);
  const got = await taskGet(t.user_id, t.id, { byPage: true });
  if (!got.body.ok) {
    if (got.body.code === "task_closed" || got.body.code === "no_task") throw new Stopped();
    throw new Failed(got.body.code === "no_facts" ? "no_facts" : "no_pack");
  }
  let from: From = null;   // the digest of what the task below holds, and when it was read: they go with the pack
  /** The task with the facts and the profile as they are now. */
  const now = async (was: C.TailorTask): Promise<C.TailorTask> => {
    from = { digest: await packInputs(t.user_id), read: moment() };
    const [facts, who] = await Promise.all([getFacts(t.user_id), getProfile(t.user_id)]);
    if (!facts.length) throw new Failed("no_facts");
    return { ...was, ...(taskFacts(facts) as Pick<C.TailorTask, "facts" | "needs_english">), fits: answerFits(facts, was.job, was.posting), tidy: readyForReview(facts, who) };
  };
  let task = await now(got.body as unknown as C.TailorTask);
  const step = { review: "review", submit: "review", fix: "fix" } as const;

  if (!s) {
    await keep(t, { step: "write" });
    // what the odd work-authorization questions of the form ask, first and on its own: this call sees their words and nothing of the user. No use of
    // it, or no answer from it, leaves those questions to the user; it never ends the run (a tool that does not work at all ends it at the next call)
    const asked = task.legal_questions?.questions ?? [];
    const legal = asked.length ? C.readLegal(C.extractJson(await ask(C.LEGAL_SYSTEM, C.legalInput(asked), { step: "sort" }).catch((e) => { if (e instanceof Stopped || signal.aborted) throw e; return ""; })), asked) : [];
    s = C.afterWrite(C.extractJson(await ask(C.writerSystem(task), C.writerInput(task))), task);
    if (legal.length) s = { ...s, legal };
    await keep(t, { step: step[s.next], state: s });
  }
  for (;;) {
    // the facts as they are now: the user may have changed one since the last step, and a line that passed before that does
    // not count any more (C.refresh). Handing in comes right after this look.
    task = await now(task);
    s = C.refresh(s, task);
    if (s.next === "review") {
      const { open, facts: own, wrong } = C.toReview(s, task), was = s;
      await keep(t, { step: "review" });
      const read = (text: string) => C.readReview(C.extractJson(text), open.length);
      /** The log's word on a review: passed, how many places did not, or no verdict on every line. */
      const judge = (text: string) => {
        const v = read(text), left = v ? C.afterReview(was, open, own, v, wrong).problems.length : 0;
        return !v ? { status: "unreadable" } : left ? { status: "not_passed", left } : { status: "ok" };
      };
      let verdicts: ReturnType<typeof C.readReview> = open.length ? null : [];
      for (let i = 0; i < 2 && !verdicts; i++) verdicts = read(await ask(C.reviewerSystem(task), C.reviewerInput(task, open), { judge }));
      if (!verdicts) throw new Failed("other");   // twice without a verdict on every line: an unreviewed draft is not handed in
      s = C.afterReview(s, open, own, verdicts, wrong);
      await keep(t, { step: step[s.next], state: s });
    } else if (s.next === "submit") {
      const r = await keep(t, { result: C.submitBody(s, task), from });   // a line without a review throws: nothing is handed in, the run ends as "other"
      if (r.ok) return;
      s = { ...s, next: "fix", problems: C.problemsOf(r.issues, C.linesOf(s.draft, task)) };
      await turnedAway(s.problems.length);
      await keep(t, { step: "fix", state: s });
    } else {
      const next = C.nextRound(s, task);
      if (!next) throw new Failed("check_failed", s.problems);
      await keep(t, { step: "fix" });
      s = next.ask.length ? C.afterFix(next.state, C.extractJson(await ask(C.writerSystem(task), C.fixInput(task, next.state.draft, next.ask))), task) : next.state;
      await keep(t, { step: step[s.next], state: s });
    }
  }
}
