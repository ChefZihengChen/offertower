import "server-only";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { one, q } from "./db";
import { forgetCompanies } from "./match";
import { readState, writeState } from "./refresh-state";
import { extraRetryPatch, runExtraReader } from "./refresh-core.mjs";
import type { ExtraPhase, ExtraProgress, ExtraView, ExtraReaderAnswer, RefreshState } from "./refresh-core.mjs";
import type { ExtraProgressNote } from "./extra-read.mjs";
import { writeOff } from "./extra-read.mjs";
import type { Guard } from "./guard/core.ts";

// The optional extra jobs: public job data that Stapply publishes, for the companies whose career pages this program cannot
// read itself. The switch is the user's: null (never asked) counts as on, only "off" is off; only the web page changes it
// (POST /api/refresh/extra), never the AI's door (lib/agent.ts, oj.mjs). The reading is lib/extra-read.mjs, a separate
// Node process; the rules are in docs/specs/大公司岗位.md and docs/specs/大公司岗位_自动补设计.md. Default: on (never asked
// counts as on); only the user's "off" is off. Nothing is downloaded until a page tells the program that it showed the pop-up
// (lib/extra-fill.ts).
const ROOT = path.resolve(process.cwd(), "..");
// __extraJob: the download that is under way (lib/extra-fill.ts); __extraProgress: what it reports; __extraWatchAt: when a page last
// looked at the progress (the automatic retries wait for a page that is open).
export type ExtraJob = { id: number; cancelled: boolean; day: string; why: string; rest?: boolean };
type G = { __extraPhase?: ExtraPhase; __extraChild?: { kill: () => void } | null; __jobsImport?: boolean;
  __extraJob?: ExtraJob | null; __extraProgress?: ExtraProgress | null; __extraWatchAt?: number; __extraClaim?: string | null; __extraAgain?: string | null; __extraCountsAt?: number; __extraCounts?: { in_library: number; will_remove: number; will_remove_undecided: number; will_keep: number } };
export const g = globalThis as unknown as G;

const workDir = () => process.env.OJ_PIPELINE_WORK || path.join(ROOT, "pipeline", ".work");
export const extraDir = () => path.join(workDir(), "extra");
/** Where a download is put first; moved to extraDir() when no pipeline run is reading it. */
export const stagingDir = () => path.join(workDir(), "extra.next");
export const libraryFile = () => path.join(process.env.OJ_PIPELINE_OUT || path.join(ROOT, "pipeline", "out"), "jobs.v1.jsonl.gz");
export const sourcesFile = () => process.env.OJ_EXTRA_SOURCES_FILE || path.join(ROOT, "pipeline", "extra_sources.json");   // (the variable is for the tests)
const READER = () => path.join(process.cwd(), "src", "lib", "extra-read-main.mjs");


/** A date as YYYY-MM-DD in the user's time zone (the source gives UTC times; in the evening in the US that is already "tomorrow"). */
export function dateIn(ms: number | null, tz: string | null | undefined): string | null {
  if (ms == null) return null;
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

let namesCache: { at: number; names: string[] } | null = null;
/** The companies of pipeline/extra_sources.json, once each, in file order. No network. */
export function companyNames(): string[] {
  try {
    const f = sourcesFile();
    const m = fs.statSync(f).mtimeMs;
    if (namesCache?.at === m) return namesCache.names;
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    const names = [...new Set<string>((Array.isArray(j.companies) ? j.companies : []).map((c: { name?: unknown }) => c?.name).filter((n: unknown): n is string => typeof n === "string" && !!n))];
    namesCache = { at: m, names };
    return names;
  } catch {
    return [];
  }
}

// A card that must stay: the user decided on it (want, skip), applied or clicked apply, had materials made, or follows it
// up. The job under it stays too. Only a card the user never answered and nothing was made for can go.
const KEPT_CARD = (c: string) => `(${c}.decision <> 'pending' or ${c}.applied_at is not null or ${c}.apply_clicked is not null
  or ${c}.prep <> 'none' or ${c}.stage is not null
  or exists (select 1 from public.packs p where p.card_id = ${c}.id)
  or exists (select 1 from public.card_updates u where u.card_id = ${c}.id)
  or exists (select 1 from public.form_drafts f where f.card_id = ${c}.id)
  or exists (select 1 from public.tasks t where t.card_id = ${c}.id))`;

/** What switching off would remove and keep; the two never overlap. */
export async function extraCounts() {
  const a = await one<{ in_library: number; will_keep: number }>(
    `select count(*) filter (where status = 'open')::int as in_library,
            count(*) filter (where status = 'open' and kept)::int as will_keep
       from (select j.status, exists (select 1 from public.cards c where c.job_key = j.job_key and ${KEPT_CARD("c")}) as kept
               from public.jobs j where j.source = 'stapply') j`);
  const b = await one<{ n: number }>(
    `select count(*)::int as n from public.cards c join public.jobs j on j.job_key = c.job_key
      where j.source = 'stapply' and c.decision = 'pending' and coalesce(c.expires_on, current_date) >= current_date and not ${KEPT_CARD("c")}`);
  const in_library = a?.in_library ?? 0, will_keep = a?.will_keep ?? 0;
  return { in_library, will_remove: in_library - will_keep, will_remove_undecided: b?.n ?? 0, will_keep };
}

/** The `extra` of refreshView(): everything the pages need, in the user's time zone. */
export async function extraView(s: RefreshState, o: { running: boolean; auto: boolean; now: number; swapped: number; aiStopped?: boolean }): Promise<ExtraView> {
  const p = await one<{ timezone: string | null }>("select timezone from public.profiles where onboarded_at is not null limit 1");
  const tz = p?.timezone ?? "UTC";
  const choice = s.extraChoice === "off" ? "off" : "on";   // never asked counts as on
  const job = g.__extraJob && !g.__extraJob.cancelled ? g.__extraJob : null;
  const progress = job ? g.__extraProgress ?? null : null;
  // "downloading" only while the reader really runs; waiting, sorting and putting into the library are "merging"
  const phase: ExtraPhase = !job ? null : progress?.step === "download" ? "downloading" : "merging";
  const today = dateIn(o.now, tz);
  const filling = !!job;   // (while a download runs the library is counted at most every ten seconds, not on every poll)
  return {
    choice, asked: s.extraChoice != null, phase, ever_ok: s.extraOkAt != null,
    first_done_at: s.extraFirstDoneAt, first_added: s.extraFirstAdded, problem: choice === "on" ? s.extraProblem : null,
    data_date: dateIn(s.extraDataAt, tz), source_date: dateIn(s.extraSourceAt, tz),
    companies: companyNames(),
    progress,
    quiet: s.extraQuiet, skipped_today: s.extraSkipUntil != null && s.extraSkipUntil > o.now,
    prompted_today: s.extraPromptDay === today, retries_today: s.extraRetryDay === today ? s.extraRetries : 0,
    pending: s.extraPendingAt != null, retry_due: s.extraDueAt != null, ai_stopped: !!o.aiStopped,
    // today's update began and has not ended well, and nothing runs now (stopped, or the program was closed): it is not done
    cut_short: !job && s.extraBusyDay != null && s.extraBusyDay === today,
    // jobs that went into the library TODAY, all tries of the day together (a count of an earlier day is 0, said by the program, not guessed by the page; null: no day known, as before the upgrade)
    last_added: s.extraAdded, rest: !!job?.rest,
    added: s.extraInDay == null ? null : s.extraInDay === today ? s.extraAdded ?? 0 : 0, last_bytes: s.extraBytes, ok_at: s.extraOkAt,
    // counting the library every two seconds while a download runs would be slow for nothing
    counts: filling && g.__extraCounts && o.now - (g.__extraCountsAt ?? 0) < 10_000 ? g.__extraCounts
      : choice === "on" || s.extraChoice === "off" ? ((g.__extraCountsAt = o.now), (g.__extraCounts = await extraCounts())) : ZERO,
  };
}
const ZERO = { in_library: 0, will_remove: 0, will_keep: 0, will_remove_undecided: 0 };

/** Start the reader as its own Node process and wait for its answer. It writes into stagingDir(), never into the folder run.py reads. */
/** The guard of this process (lib/guard). Loaded when first needed, so that a plain Node test can give its own (guardSeam.guard). */
export const guardSeam: { guard?: Guard } = {};
export const theGuard = async (): Promise<Guard> => guardSeam.guard ?? (await import("./guard")).guard;
/** Is "stop all AI" on? (the pages say so; nothing of the big-company update starts or goes on while it is) */
export const aiStopped = async (): Promise<boolean> => (await theGuard()).check(null, null).stopped;

export const readOnce = (onProgress?: (n: ExtraProgressNote) => void, onChildStarted?: (c: { pid?: number; kill: () => boolean; once?: (e: string, f: () => void) => unknown } | null) => void): Promise<ExtraReaderAnswer> => runExtraReader({
  spawn, execPath: process.execPath, script: READER(), cwd: process.cwd(),
  // measured: these two keep the process about a quarter smaller (the live data is about 150 MB; the rest is memory V8 would hold on to)
  nodeArgs: ["--max-old-space-size=400", "--max-semi-space-size=8"],
  env: { ...process.env, OJ_EXTRA_DIR: extraDir(), OJ_EXTRA_OUT_DIR: stagingDir(), OJ_EXTRA_SOURCES: sourcesFile(), OJ_EXTRA_LIBRARY: libraryFile() },
  onChild: (c) => { g.__extraChild = c; onChildStarted?.(c); },
  onProgress: onProgress as ((n: unknown) => void) | undefined,
});

/** The hooks refreshOnce (refresh-core.mjs) calls: nothing is downloaded there any more (lib/extra-fill.ts does that). */
export function extraHooks() {
  return {
    retry: async () => {
      const st = await readState();
      if (st.extraPendingAt == null) return;   // nothing waits for the library: nothing to plan
      const patch = extraRetryPatch(st, Date.now());
      if (patch) await writeState(patch);
    },
    /** After an import that worked: data that was waiting for the library is now in it. */
    imported: async (n: { extra_new?: number; extra_skipped?: number }) => {
      const st = await readState();
      if (st.extraChoice === "off" || st.extraPendingAt == null) return;
      // what earlier tries of this same day already added (jobs of the data that waited, and of an earlier part of it), and this one's.
      // The day is kept apart (extraInDay): a count of yesterday is never today's, and a try that adds nothing does not lose it.
      const today = dateIn(Date.now(), await userTz());
      const added = (st.extraInDay === today ? st.extraAdded ?? 0 : 0) + (n.extra_new ?? 0);
      const inDay = added > 0 ? today : st.extraInDay === today ? today : st.extraInDay;
      // "not today" while the import ran and it really left jobs out: the data keeps waiting (the import is done again later), and
      // what came in so far is counted, so the number at the end is right. A "not today" that came when every job was in already
      // changes nothing: it is done, and said so.
      if ((n.extra_skipped ?? 0) > 0) {
        await writeState({ extraAdded: added, extraInDay: inDay });
        return;
      }
      const patch: Partial<RefreshState> = { extraOkAt: Date.now(), extraDataAt: st.extraPendingAt, extraPendingAt: null, extraAdded: added, extraInDay: inDay };
      // the stop was for something that is finished now; if the whole data came in (no company missing) nothing is left to continue
      if (st.extraSkipUntil != null && st.extraSkipUntil > Date.now() && st.extraProblem == null) patch.extraSkipUntil = null;
      // "first time done" and the number added are for a read that took every company; one with a source missing says so instead
      const whole = st.extraProblem == null;
      if (whole) patch.extraFails = 0;
      if (whole && st.extraFirstDoneAt == null) {
        const c = await one<{ n: number }>("select count(*)::int as n from public.jobs where source = 'stapply' and status = 'open'");
        // jobs the library kept from an earlier time on do not count as added
        Object.assign(patch, { extraFirstDoneAt: Date.now(), extraFirstAdded: Math.max(0, (c?.n ?? 0) - (st.extraBase ?? 0)) });
      }
      await writeState(patch);
      forgetCompanies();
    },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * An import nobody asked the download for (`node oj.mjs jobs import`): if the jobs of the data that was waiting are in the library
 * now, the data is no longer waiting. The check is the data's date in the rows themselves.
 */
export async function manualImported(n: { extra_new?: number; extra_skipped?: number; extra_date?: string | null }) {
  const st = await readState();
  if (st.extraChoice === "off" || st.extraPendingAt == null || (n.extra_skipped ?? 0) > 0) return;
  // the file itself must carry the data that waits (its rows' own date), not only the library
  const day = new Date(st.extraPendingAt).toISOString().slice(0, 10);
  if (!n.extra_date || n.extra_date < day) return;
  await extraHooks().imported(n);
}

/** Live numbers for "never again": what would go and what would stay, counted now (also in the middle of a download). */
export async function liveCounts() {
  g.__extraCounts = await extraCounts();
  return g.__extraCounts;
}

/** The end of the user's day (a moment on the next day) for "not today". */
export function endOfDay(now: number, tz: string | null | undefined): number {
  const today = dateIn(now, tz);
  let t = Math.floor(now / 60_000) * 60_000;   // on a whole minute: the day ends on one (not 37 seconds into the next day)
  for (let i = 0; i < 100 && dateIn(t, tz) === today; i++) t += 15 * 60_000;
  // step back to the first quarter hour of the new day, then to the minute
  t -= 15 * 60_000;
  while (dateIn(t, tz) === today) t += 60_000;
  return t;
}
export async function userTz(): Promise<string> {
  const p = await one<{ timezone: string | null }>("select timezone from public.profiles where onboarded_at is not null limit 1");
  return p?.timezone ?? "UTC";
}

/** Switch on from the profile page: the choice is saved (a "not today" and "don't ask" are cleared); the caller starts the download. */
export async function turnOn() {
  const st = await readState();
  // never asked counts as on: nothing is reset (data that waits for the library, what was added ...), only "not today" is lifted
  if (st.extraChoice !== "off") {
    if (st.extraChoice !== "on" || st.extraSkipUntil != null) {
      // (first time it is said: the jobs from outside the library already holds are not "added" later)
      const held = st.extraBase == null ? await one<{ n: number }>("select count(*)::int as n from public.jobs where source = 'stapply' and status = 'open'") : null;
      await writeState({ extraChoice: "on", extraSkipUntil: null, ...(held ? { extraBase: held.n } : {}) });
    }
    return;
  }
  const held = await one<{ n: number }>("select count(*)::int as n from public.jobs where source = 'stapply' and status = 'open'");
  await writeState({
    extraBase: held?.n ?? 0,
    extraChoice: "on", extraProblem: null, extraFails: 0, extraDueAt: null, extraDataAt: null, extraOkAt: null, extraSkipUntil: null,
    extraFirstDoneAt: null, extraFirstAdded: null, extraPendingAt: null, extraAdded: null, extraInDay: null,
  });
}

/** "Try now": a refresh with the extra jobs is due now, whatever happened before. */
export async function retryNow() {
  const st = await readState();
  if (st.extraChoice === "off") return false;
  await writeState({ extraDueAt: null, extraFails: 0 });
  return true;
}

/**
 * Switch off: the choice is saved first (an import that is running looks at it again for every batch), the reader that is
 * downloading is stopped, then the jobs from outside go, except those the user decided on or has materials for.
 * Safe to repeat. Returns { removed, kept } (jobs).
 */
export async function turnOff() {
  g.__extraAgain = null;   // nothing waits to start after the run that is winding down
  await writeState({
    extraChoice: "off", extraProblem: null, extraFails: 0, extraDueAt: null, extraDataAt: null, extraOkAt: null,
    extraFirstDoneAt: null, extraFirstAdded: null, extraPendingAt: null, extraSkipUntil: null, extraQuiet: false, extraAdded: null, extraInDay: null,
  });
  if (g.__extraJob) g.__extraJob.cancelled = true;
  // the reader this program started: stopped, and waited for, so it cannot write the files again
  const child = g.__extraChild;
  if (child) {
    child.kill();
    for (let i = 0; i < 50 && g.__extraChild; i++) await sleep(100);
  }
  try { writeOff(extraDir()); fs.rmSync(stagingDir(), { recursive: true, force: true }); } catch (e) { console.error("[open-jobhunt] could not write the extra jobs switch file", e); }
  // an import under way was told by the saved choice; wait until it has finished before removing what it wrote
  for (let i = 0; i < 1200 && g.__jobsImport; i++) await sleep(100);
  // the cards nobody answered go first (a card whose job is deleted would be left pointing at nothing), then the jobs
  await q(`delete from public.cards c using public.jobs j
            where c.job_key = j.job_key and j.source = 'stapply' and c.decision = 'pending' and not ${KEPT_CARD("c")}`);
  const gone = await q<{ job_key: string }>(
    `delete from public.jobs j where j.source = 'stapply'
        and not exists (select 1 from public.cards c where c.job_key = j.job_key and ${KEPT_CARD("c")}) returning j.job_key`);
  const left = await one<{ n: number }>("select count(*)::int as n from public.jobs where source = 'stapply'");
  forgetCompanies();   // the companies that went must not be put first in a search any more
  return { removed: gone.length, kept: left?.n ?? 0 };
}
