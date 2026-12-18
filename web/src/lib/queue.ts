// The to-apply queue: what state each job is in, the next job to apply to, and the day's goal. Plain functions with no
// server imports, so the pages, the client components and the tests all use the same ones.

/** waiting: nobody has read the task yet. working: the user's AI read it. revising: its last hand-in failed the
 *  check. review: an AI hand-in passed (not the facts-as-written pack). applied: the user applied. */
export type AiState = "waiting" | "working" | "revising" | "review" | "applied";

/** After the AI read a task, this long without a hand-in and the page says it seems to have stopped. */
export const STALL_MINUTES = 15;

/** What the web page's own run of the user's AI is doing for a job (lib/tailor-run.ts); null when it was not asked to.
 *  step: the step it is at, or stopped at. error: why it failed, or why it was paused when that was not the user's doing
 *  (quota, signed_out). since: ISO time it has been in this state. */
export type Auto = { state: "queued" | "running" | "paused" | "failed"; step: "prepare" | "write" | "review" | "fix" | null; error: string | null; since: string | null };

export type TaskInfo = { failed: boolean; fetched: boolean; idle: boolean; auto?: Auto | null } | null;

/** Where a job stands, for every page (docs/specs/定制材料到自动申请.md):
 *    applied    the user applied             closed   the posting has closed
 *    ready      materials the AI wrote and the check passed: it can be applied to, whatever a new run for it is doing
 *    saved      in the saved list            paused   a run that was stopped and can go on
 *    tailoring  in line or being written by the page, or the user's AI is on it in a chat
 *    failed     the page's run did not work   idle    marked in a chat, nobody is on it (shown in the saved list)
 *  null: nothing was decided (or "not a fit"). */
export type Stage = "applied" | "closed" | "ready" | "saved" | "paused" | "tailoring" | "failed" | "idle";
export function stageOf(c: { decision: string; applied_at: string | null; prep?: string; prep_error?: string | null; pack_mode: string | null; job: { status: string } | null; custom?: unknown; task: TaskInfo }): Stage | null {
  if (c.applied_at) return "applied";
  if (c.decision !== "want" && c.decision !== "saved") return null;
  if (c.job ? c.job.status !== "open" : !c.custom) return "closed";
  if (c.prep === "failed" && c.prep_error === "job_closed") return "closed";
  if (c.decision === "saved") return "saved";
  if (c.pack_mode === "agent") return "ready";
  const auto = c.task?.auto;
  if (auto) return auto.state === "paused" || auto.state === "failed" ? auto.state : "tailoring";
  return c.task?.fetched && !c.task.idle ? "tailoring" : "idle";
}

export function aiStateOf(o: { applied_at: string | null; pack_mode: string | null; task: TaskInfo }): { ai: AiState; stalled: boolean; refused: boolean } {
  if (o.applied_at) return { ai: "applied", stalled: false, refused: false };
  // A pack the AI handed in and that passed is kept even when a later hand-in is refused: the job stays "ready", and
  // `refused` lets the page say the latest try did not pass.
  if (o.pack_mode === "agent" && !o.task) return { ai: "review", stalled: false, refused: false };
  if (o.pack_mode === "agent" && o.task?.failed) return { ai: "review", stalled: false, refused: true };
  if (o.task?.failed) return { ai: "revising", stalled: o.task.idle, refused: false };
  if (o.task?.fetched) return { ai: "working", stalled: o.task.idle, refused: false };
  if (o.pack_mode !== "agent" && (o.task?.auto?.state === "queued" || o.task?.auto?.state === "running")) return { ai: "working", stalled: false, refused: false };
  if (o.pack_mode === "agent") return { ai: "review", stalled: false, refused: false };
  return { ai: "waiting", stalled: false, refused: false };
}

type Q = { id: number; prep: string; ai: AiState; stalled?: boolean; refused?: boolean; applied_at?: string | null; job?: { status: string; ats?: string } | null; stage?: Stage | null; auto?: Auto | null };

/** A job the user can apply to now: the AI's pack passed, the job is still open. */
export const isReady = (c: Q) => c.prep === "ready" && c.ai === "review" && !c.applied_at && (!c.job || c.job.status === "open");
/** A job that waits for the user's AI (not closed, not failed). */
export const waitsForAi = (c: Q) => !c.applied_at && (c.ai === "waiting" || c.ai === "working" || c.ai === "revising")
  && c.prep !== "failed" && (!c.job || c.job.status === "open") && c.job?.ats !== "sample"; // a made-up sample job is never handed to the AI

/** The next ready job after the ones already seen in this run (applied or skipped) and the current one. */
export function nextReady<T extends Q>(cards: T[], from: number, run: number[]): T | null {
  return cards.find((c) => c.id !== from && !run.includes(c.id) && isReady(c)) ?? null;
}

/** "Job i of k" for a run: the ones already seen, this one, and the ready ones not yet seen. */
export function runPosition(cards: Q[], current: number, run: number[]) {
  const rest = cards.filter((c) => c.id !== current && !run.includes(c.id) && isReady(c)).length;
  return { i: run.length + 1, k: run.length + 1 + rest };
}

/** Applied plus in line has reached the user's goal: the next "want" asks first. */
export const overGoal = (q: { applied: number; queued: number; limit: number }) => q.applied + q.queued >= q.limit;

/** Where this browser keeps "don't ask again today": per user (so per data folder) and per local day, never shared. */
export const silenceKey = (q: { scope: string; day: string }) => `oj-add-ok:${q.scope}:${q.day}`;

/** What a "want" does at this count: go ahead, or ask first. `silenced`: the user ticked "don't ask again today" for this key. */
export const wantAction = (q: { applied: number; queued: number; limit: number }, silenced: boolean): "go" | "go_forced" | "ask" =>
  !overGoal(q) ? "go" : silenced ? "go_forced" : "ask";

/** How many wanted jobs still wait for the user's AI, counted the one way everywhere (the list, Today, the status poll). */
export const waitingCount = (cards: Q[]) => cards.filter(waitsForAi).length;

/** A string that changes whenever something a page shows about the queue changes (the pages poll it). */
export const applySig = (cards: Q[], appliedCount: number) =>
  `${appliedCount}|` + cards.map((c) => `${c.id}:${c.prep}:${c.ai}:${c.stalled ? 1 : 0}${c.refused ? "r" : ""}:${c.stage ?? ""}:${c.auto ? `${c.auto.state}.${c.auto.step ?? ""}.${c.auto.error ?? ""}` : ""}`).join(",");

/** How many jobs are at each stage, for the numbers the pages show. saved counts the idle ones too. */
export function stageCounts(cards: { stage?: Stage | null }[]) {
  const n = (...s: Stage[]) => cards.filter((c) => !!c.stage && s.includes(c.stage)).length;
  return { tailoring: n("tailoring"), paused: n("paused"), ready: n("ready"), saved: n("saved", "idle"), failed: n("failed") };
}

export const parseRun = (s: string | null | undefined) => (s ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0).slice(0, 200);
