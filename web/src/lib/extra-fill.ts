import "server-only";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { one } from "./db";
import { jobsImport } from "./jobs-import";
import { readState, writeState } from "./refresh-state";
import { dateIn, endOfDay, extraDir, theGuard, extraHooks, g, readOnce, sourcesFile, stagingDir, userTz } from "./extra";
import { BUILD_ONLY, extraOutcome, isPythonShell, pythonCandidates, refreshOnce, swappedCount } from "./refresh-core.mjs";
import type { ExtraProgress } from "./refresh-core.mjs";
import { EXTRA_BASE, EXTRA_UA, peekExtra, sourcesSha, stagedInfo, swapStaged } from "./extra-read.mjs";
import { preflight } from "./guard/outbound.ts";

// The big-company jobs fill themselves in (default on), but only while the user is looking: the job library asks `visit`
// (is there something to download?), shows a pop-up if so and tells `shown`; only then does the download start. Nothing
// else starts a download: not the hourly look, not the first update after the profile is made. The rules and the words
// are in docs/specs/大公司岗位_自动补设计.md. Everything here is for the web page (POST /api/refresh/extra); the AI's door
// (lib/agent.ts, oj.mjs) cannot reach it.
const ROOT = path.resolve(process.cwd(), "..");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// the sizes the pop-up names (the real number is kept after each download in extra_bytes)
export const FIRST_MB = 200;
export const UPDATE_MB = 100;
const PEEK_TTL_MS = 10 * 60_000;
/** A page that asked within this long ago is "open": only then does a failed download start again by itself. */
export const WATCH_MS = 10 * 60_000;
export const MAX_AUTO_RETRIES = 2;

type Peek = { at: number; answer: Awaited<ReturnType<typeof peekExtra>> };
const gp = globalThis as unknown as { __extraPeek?: Peek | null; __extraJobSeq?: number; __refreshRunning?: boolean; __refreshChecking?: boolean; __refreshKick?: () => void };

/** For the tests only: a stand-in for the pipeline process and for the import, so nothing runs online or touches pipeline/out. */
export const seams: { preflight?: typeof preflight; spawn?: typeof spawn; python?: () => Promise<boolean>; busyWaitMs?: number;
  importJobs?: (onProgress: (n: { part: string; done: number | null; total: number | null }) => void) => Promise<{ imported: number; closed: number; extra_new: number; extra_skipped?: number }> } = {};

/** The list file of the source, asked for through the same door as the download (preflight, "public-data"): refused, nothing is asked. */
async function peek(): Promise<Awaited<ReturnType<typeof peekExtra>> | null> {
  if (!extraBase()) {
    try { await (seams.preflight ?? preflight)("public-data", EXTRA_BASE + "/", { headers: { "User-Agent": EXTRA_UA } }); } catch { return null; }
  }
  // the same test clock as the download (extra-read-main.mjs): a fixed OJ_EXTRA_NOW, else the real time
  const now = Number(process.env.OJ_EXTRA_NOW) > 0 ? Number(process.env.OJ_EXTRA_NOW) : undefined;
  return peekExtra({ dir: extraDir(), sourcesFile: sourcesFile(), base: extraBase(), now });
}

/** Is there a Python? Asked for real (once, kept for ten minutes) when nothing has ever shown that there is one. */
let pyCache: { at: number; ok: boolean } | null = null;
async function pythonOk(): Promise<boolean> {
  if (seams.python) return seams.python();
  if (pyCache && Date.now() - pyCache.at < PEEK_TTL_MS) return pyCache.ok;
  let ok = false;
  for (const py of pythonCandidates(process.platform)) {
    const r = await new Promise<{ code: number | null; text: string } | null>((resolve) => {
      let text = "";
      try {
        const c = spawn(py, ["--version"], { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
        const t = setTimeout(() => { try { c.kill(); } catch { /* gone */ } resolve(null); }, 5000);
        c.stdout?.on("data", (d) => { text += d; });
        c.stderr?.on("data", (d) => { text += d; });
        c.on("error", () => { clearTimeout(t); resolve(null); });
        c.on("close", (code) => { clearTimeout(t); resolve({ code, text }); });
      } catch { resolve(null); }
    });
    if (r && r.code === 0 && !isPythonShell(r.text)) { ok = true; break; }
  }
  pyCache = { at: Date.now(), ok };
  return ok;
}

const extraBase = () => (/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(process.env.OJ_EXTRA_BASE ?? "") ? process.env.OJ_EXTRA_BASE : undefined);

/** last_mb: what the last daily update really downloaded (null: none measured, or the last one was the first time or not whole). */
export type Offer = { need: boolean; first: boolean; pending: boolean; approx_mb: number; last_mb: number | null; data_date: string | null; offline: boolean };
/** again_at: when the page should ask again though it stays open (the day is over, or the "not today" ends); null: no need. */
export type VisitAnswer = { show: "modal" | "bar" | "none"; why: string; offer: Offer | null; again_at?: number | null; day?: string };

type Gate = { ok: true; tz: string; today: string } | { ok: false; why: string };
/** Everything that must hold before a download may start; `force`: the user asked for it just now (profile switch, "continue"). */
async function gate(force: boolean): Promise<Gate> {
  if (process.env.OJ_AUTO_REFRESH === "0") return { ok: false, why: "auto_off" };
  // the user pressed "stop all AI" (lib/guard): nothing starts until they let it go on (a download is not an AI action, but it
  // goes through the same door: one switch, one log)
  if ((await theGuard()).check(null, null).stopped) return { ok: false, why: "ai_stopped" };
  const p = await one<{ timezone: string | null; notice: string | null }>(
    "select timezone, onboarding->>'notice_read_at' as notice from public.profiles where onboarded_at is not null limit 1");
  if (!p) return { ok: false, why: "no_profile" };
  const st = await readState();
  if (st.extraChoice === "off") return { ok: false, why: "off" };
  // no Python: the pipeline could not sort what was downloaded (it would only fill the disk)
  if (st.status === "no_python") return { ok: false, why: "no_python" };
  const tz = p.timezone ?? "UTC";
  const now = Date.now();
  // from a button, before anything has ever run: look for Python for real instead of downloading for nothing
  if (force && st.lastSuccessAt == null && !(await pythonOk())) return { ok: false, why: "no_python" };
  if (!force) {
    if (st.extraSkipUntil != null && st.extraSkipUntil > now) return { ok: false, why: "skipped_today" };
    if (!p.notice) return { ok: false, why: "notice" };
    // a new user: only after the first real batch of jobs is in, and its green line is over, the next opening of Today asks
    if (st.lastSuccessAt == null || swappedCount(st, now) > 0) return { ok: false, why: "first_batch" };
    const sample = await one("select 1 as x from public.cards c join public.jobs j on j.job_key = c.job_key where j.ats = 'sample' and c.decision = 'pending' limit 1");
    if (sample) return { ok: false, why: "first_batch" };
  }
  return { ok: true, tz, today: dateIn(now, tz) ?? new Date(now).toISOString().slice(0, 10) };
}

const running = () => !!(g.__extraJob && !g.__extraJob.cancelled);

/**
 * The user's last word, read where it is kept: false when they turned it off or said "not today" (and the day is not over).
 * Everything that would start or go on with work asks this, right before it does, so the last choice always wins, whatever order
 * the requests came in.
 */
async function userWants(): Promise<boolean> {
  const st = await readState();
  return st.extraChoice !== "off" && !(st.extraSkipUntil != null && st.extraSkipUntil > Date.now());
}

/** Today page opened: is there something to download, and should the page show the pop-up? Reads only the list file (a few KB). */
export async function visit(): Promise<VisitAnswer> {
  g.__extraWatchAt = Date.now();
  // (the page asks again once the run has ended: it may end after midnight, when a new day wants its own pop-up; see visitDue)
  if (running()) return { show: "bar", why: "running", offer: null, again_at: null };
  const gt = await gate(false);
  if (!gt.ok) {
    // "not today" ends at the end of the user's day: a page that stays open over midnight asks again right then, by this clock
    if (gt.why === "skipped_today") return { show: "none", why: gt.why, offer: null, again_at: ((await readState()).extraSkipUntil ?? Date.now()) + 500 };
    return { show: "none", why: gt.why, offer: null };
  }
  const st = await readState();
  const again_at = endOfDay(Date.now(), gt.tz) + 500;
  // The program was closed (or crashed) while today's download was under way, and the user did not stop it: carry on, with the
  // small bar. A download cut short starts from scratch; one that was downloaded waits in its folder and is sorted.
  // (also: data that waits for the library with nothing planned and no problem noted: the run was cut short while it sorted)
  // (data left from an earlier day is not carried on silently: it is a new day, with its own pop-up)
  if (st.extraBusyDay === gt.today || (st.extraPromptDay === gt.today && st.extraPendingAt != null && st.extraDueAt == null && st.extraProblem == null)) {
    await markBusy(gt.today);
    startFill("resume");
    return { show: "bar", why: "resumed", offer: null, again_at, day: gt.today };
  }
  if (st.extraPromptDay === gt.today) return { show: "none", why: "prompted_today", offer: null, again_at, day: gt.today };
  let pk = gp.__extraPeek;
  if (!pk || Date.now() - pk.at > PEEK_TTL_MS) {
    const answer = await peek();
    if (!answer) return { show: "none", why: "blocked", offer: null, again_at, day: gt.today };   // the door said no: nothing was asked
    pk = { at: Date.now(), answer };
    if (answer.status === "ok") gp.__extraPeek = pk;
  }
  const a = pk.answer;
  // a finished download that waits beside the files in use counts only while it is the one wanted now (same data date, same list)
  const staged = stagedUsable(a.status === "ok" ? a.dataAt : null);
  const pending = st.extraPendingAt != null || staged;
  if (a.status !== "ok" && !pending) {
    const offer = { need: false, first: a.first, pending: false, approx_mb: 0, last_mb: null, data_date: null, offline: a.status === "offline" };
    return { show: "none", why: a.status === "offline" ? "offline" : "peek_failed", offer, again_at, day: gt.today };
  }
  // a stop for "too old" or "same as before": nothing to show
  const need = pending || (a.status === "ok" && a.need);
  // nothing more to download when the data wanted is already here (in the files in use and waiting for the library, or beside them)
  const noDownload = staged || (st.extraPendingAt != null && !(a.status === "ok" && a.need));
  const first = a.first && !pending;
  const shownAt = staged ? stagedInfo(stagingDir())?.generatedAt ?? null : st.extraPendingAt != null && noDownload ? new Date(st.extraPendingAt).toISOString() : a.dataAt;
  const offer: Offer = { need, first, pending, approx_mb: !need ? 0 : noDownload ? 0 : first ? FIRST_MB : UPDATE_MB,
    last_mb: !first && st.extraBytes ? Math.max(1, Math.round(st.extraBytes / 1e6)) : null,
    data_date: dateIn(shownAt ? Date.parse(shownAt) : null, gt.tz), offline: false };
  if (!need) return { show: "none", why: a.reason === "stale" ? "stale" : "up_to_date", offer, again_at, day: gt.today };
  if (st.extraQuiet) {
    // "no pop-up each day": start straight away, with the small bar only
    await markPrompted(gt.today);
    startFill("quiet");
    return { show: "bar", why: "quiet", offer, again_at, day: gt.today };
  }
  return { show: "modal", why: "need", offer, again_at, day: gt.today };
}

async function markPrompted(today: string) {
  await writeState({ extraPromptDay: today, extraRetryDay: today, extraRetries: 0, extraBusyDay: today });
}
async function markBusy(today: string) {
  await writeState({ extraBusyDay: today });
}

/** Is the download waiting in the side folder the one the source offers now (same date, same list of companies)? */
function stagedUsable(offeredAt: string | null): boolean {
  const info = stagedInfo(stagingDir());
  if (!info) return false;
  try { if (info.sha !== sourcesSha(sourcesFile())) return false; } catch { return false; }
  return offeredAt == null || Date.parse(info.generatedAt) === Date.parse(offeredAt);
}

/** The pop-up is on the screen: now the download starts. Only the first tab of the day gets `started`. */
export async function shown(): Promise<{ ok: boolean; started: boolean; reason?: string }> {
  g.__extraWatchAt = Date.now();
  if (running()) return { ok: true, started: false, reason: "running" };
  const gt = await gate(false);
  if (!gt.ok) return { ok: true, started: false, reason: gt.why };
  if (g.__extraClaim === gt.today) return { ok: true, started: false, reason: "other_tab" };
  g.__extraClaim = gt.today;   // set before any await below: two tabs cannot both pass
  const st = await readState();
  if (st.extraPromptDay === gt.today) return { ok: true, started: false, reason: "prompted_today" };
  await markPrompted(gt.today);
  return { ok: true, started: startFill("shown") };
}

/** Start from a page that is open and where the user just chose to: the Settings switch, "continue", "try now". With the reason when it did not start ("no_python", "off", ...). */
export async function startNowWhy(why: string): Promise<{ started: boolean; reason?: string }> {
  g.__extraWatchAt = Date.now();
  const gt = await gate(true);
  if (!gt.ok) return { started: false, reason: gt.why };
  await markPrompted(gt.today);
  g.__extraClaim = gt.today;
  // one is running (it may have left rows out because of an earlier "not today"): this one is done after it, if it is still wanted
  if (running()) { g.__extraAgain = why; return { started: true }; }
  return { started: startFill(why) };
}

/** "Not today": stop now, until the end of the user's day. */
export async function skipToday(): Promise<void> {
  g.__extraAgain = null;   // whatever was waiting to start after the run is off
  const tz = await userTz();
  const now = Date.now();
  await writeState({ extraSkipUntil: endOfDay(now, tz), extraPromptDay: dateIn(now, tz) });   // first: an import under way sees it at the next batch
  const job = g.__extraJob;
  if (!job) return;
  const p = g.__extraProgress;
  // downloading (or waiting for another update): stop and throw the half file away; sorting and importing go on to the end,
  // only the jobs from outside are left out of the library
  if (!p || p.step === "download" || p.part === "wait") {
    job.cancelled = true;
    g.__extraChild?.kill();
    for (let i = 0; i < 100 && g.__extraJob === job; i++) await sleep(100);
  }
}

/** "Continue" after "not today": the held back data is sorted and put in; downloaded again only if the download was cut. */
export async function continueFill(): Promise<{ started: boolean; reason?: string }> {
  await writeState({ extraSkipUntil: null });
  // still sorting or importing: whatever the import left out is done again when this run ends
  if (running()) { g.__extraAgain = "continue"; return { started: true }; }
  return startNowWhy("continue");
}

export async function setQuiet(on: boolean) {
  await writeState({ extraQuiet: on });
}

/** A download that stopped on its own (no internet, a source down) starts again by itself, only while a page is open, at most
 *  twice a day, with the waits of extraRetryPatch. Called from the status poll; cheap when there is nothing to do. */
export async function autoRetry(): Promise<boolean> {
  if (running() || process.env.OJ_AUTO_REFRESH === "0") return false;
  if (g.__extraWatchAt == null || Date.now() - g.__extraWatchAt > WATCH_MS) return false;
  const st = await readState();
  if (st.extraChoice === "off" || st.extraDueAt == null || st.extraDueAt > Date.now()) return false;
  if (st.extraProblem === "format" || st.extraPromptDay == null) return false;
  const gt = await gate(false);
  if (!gt.ok) return false;
  const used = st.extraRetryDay === gt.today ? st.extraRetries : 0;
  if (used >= MAX_AUTO_RETRIES || st.extraPromptDay !== gt.today) return false;   // only the day the user was asked (or started it)
  await writeState({ extraRetryDay: gt.today, extraRetries: used + 1, extraBusyDay: gt.today });
  return startFill("auto_retry");
}

// ---------------------------------------------------------------- the download itself

function setProgress(job: { id: number }, p: Omit<ExtraProgress, "movedAt" | "bytes"> & { bytes?: number }) {
  if (g.__extraJob?.id !== job.id) return;
  const old = g.__extraProgress;
  let done = p.done;
  // never backward inside a part
  if (old && old.step === p.step && old.part === p.part && old.done != null && done != null && done < old.done) done = old.done;
  const bytes = Math.max(p.bytes ?? old?.bytes ?? 0, old?.bytes ?? 0);
  const moved = !old || old.step !== p.step || old.part !== p.part || old.done !== done || old.total !== p.total || old.bytes !== bytes || (old.frac ?? 0) !== (p.frac ?? 0);
  g.__extraProgress = { ...p, done, bytes, movedAt: moved ? Date.now() : old!.movedAt };
}

/** Claim the download (synchronously) and run it in the background. false: one is already running. */
function startFill(why: string): boolean {
  if (g.__extraJob) {
    // one that was stopped (off, not today) is still winding down: this request waits for it and starts when it ends, it is not lost
    if (g.__extraJob.cancelled) g.__extraAgain = why;
    return g.__extraJob.cancelled;
  }
  const job = { id: (gp.__extraJobSeq = (gp.__extraJobSeq ?? 0) + 1), cancelled: false, day: "", why };
  g.__extraJob = job;
  g.__extraProgress = null;
  setProgress(job, { step: "download", part: "look", done: null, total: null, unit: "sources" });
  void runFill(job).catch((e) => console.error("[open-jobhunt] big-company download failed", e)).finally(async () => {
    if (g.__extraJob?.id === job.id) { g.__extraJob = null; g.__extraProgress = null; g.__extraChild = null; }
    gp.__extraPeek = null;
    // the end is a proper end: the "busy" mark goes (a restart finding it set knows the run was cut short)
    // (a run that was stopped for no reason the user gave is not a proper end: the mark stays)
    const after = await readState().catch(() => null);
    const stoppedByUser = !!after && (after.extraChoice === "off" || (after.extraSkipUntil != null && after.extraSkipUntil > Date.now()));
    if (!job.cancelled || stoppedByUser) await writeState({ extraBusyDay: null }).catch(() => {});
    const again = g.__extraAgain;
    g.__extraAgain = null;
    if (!job.cancelled) gp.__refreshKick?.();   // now the career pages, if they are due (more than 20 hours): in the background, holding nothing up
    if (!again) return;
    // asked for during this run (turned on again, "continue"): now it starts, unless the user's last word was to stop
    if (!(await userWants().catch(() => false))) return;
    const gt = await gate(true).catch(() => null);
    if (gt?.ok) { await markBusy(gt.today).catch(() => {}); startFill(again); }
  });
  return true;
}

const stagingReady = () => fs.existsSync(path.join(stagingDir(), "meta.json")) && fs.existsSync(path.join(stagingDir(), "jobs.jsonl.gz"));

type FillJob = { id: number; cancelled: boolean; rest?: boolean; stopped?: boolean; end?: string };

/** One download, inside the guard (lib/guard/README.md): a log row at the start and at the end (no personal information, only the
 *  host and a result code), the reader process is registered so that "stop all AI" ends it, and nothing starts while it is stopped. */
async function runFill(job: FillJob) {
  const guard = await theGuard();
  const begun = await guard.begin({ actor: "system", action: "extra_update", step: "download", kind: null });
  if (!begun.ok) { job.cancelled = true; job.stopped = true; return; }   // stopped (or no log row possible): nothing is downloaded
  try { await runFillInner(job, begun.runId); }
  catch (e) { job.end = "error"; throw e; }
  finally { await guard.end(begun.runId, { status: job.stopped ? "stopped" : !job.end || job.end === "ok" ? "ok" : job.end === "blocked" ? "blocked" : "failed", host: extraBase() ? null : "storage.stapply.ai", note: job.end ?? (job.stopped ? "stopped" : "ok") }); }
}

const wholeStop = async () => (await theGuard()).check(null, null).stopped;

async function runFillInner(job: FillJob, runId: string) {
  {
    // part of today's jobs is in and a company is missing: this run adds the rest, and says so until it ends (the problem it starts
    // with is cleared as soon as the download is whole, which must not turn the words back to "starting over")
    const st0 = await readState();
    const tz0 = await userTz();
    job.rest = st0.extraProblem === "partial" && (st0.extraAdded ?? 0) > 0 && st0.extraInDay != null && st0.extraInDay === dateIn(Date.now(), tz0);
  }
  let ready = stagingReady();   // an earlier download that was waiting for its turn (a "not today" while it waited)
  if (ready) {
    // only if it is still what the source offers (same date) and was made for this list of companies; otherwise from scratch
    const pk = await peek();
    if (!stagedUsable(pk?.status === "ok" ? pk.dataAt : null)) { fs.rmSync(stagingDir(), { recursive: true, force: true }); ready = false; }
  }
  if (!ready) {
    fs.rmSync(stagingDir(), { recursive: true, force: true });   // half of an earlier one: from scratch
    const t0 = Date.now();
    // The reader runs in its own process (Node 20 cannot load lib/guard/outbound.ts there), so the request is checked here, before it
    // starts, by the same door: host list (storage.stapply.ai only), GET only, nothing of the user's in the address. The reader itself
    // talks to one host only and follows no redirect (extra-read.mjs makeNet). A test's own server on this computer is not checked.
    if (!extraBase()) {
      try { await (seams.preflight ?? preflight)("public-data", EXTRA_BASE + "/", { headers: { "User-Agent": EXTRA_UA } }); }
      catch { job.cancelled = true; job.end = "blocked"; return; }
    }
    if (await wholeStop()) { job.cancelled = true; job.stopped = true; return; }
    const gd = await theGuard();
    const a = await readOnce((n) => {
      if (n.part === "look") setProgress(job, { step: "download", part: "look", done: n.done, total: n.total, unit: "sources", bytes: n.bytes, frac: n.frac ?? 0 });
      else setProgress(job, { step: "download", part: "jobs", done: n.done, total: n.total, unit: "jobs", bytes: n.bytes });
    }, (c) => { if (c) gd.child(runId, c, { group: false }); });
    job.end = a.status === "ok" ? "ok" : a.code ?? a.status;
    // "stop all AI" ended the reader (or came while it ended): what it left is thrown away, nothing is counted as a failure
    if (await wholeStop()) { fs.rmSync(stagingDir(), { recursive: true, force: true }); job.cancelled = true; job.stopped = true; return; }
    if (job.cancelled) { fs.rmSync(stagingDir(), { recursive: true, force: true }); return; }
    console.log(`[open-jobhunt] extra jobs: ${a.status}${a.code ? ` (${a.code})` : ""}${a.unchanged ? " unchanged" : ""}, ${a.jobs ?? 0} jobs, ${Math.round((a.bytes ?? 0) / 1e6)} MB in ${a.requests ?? 0} requests, ${Math.round((Date.now() - t0) / 1000)} s`);
    const st = await readState();
    if (st.extraChoice === "off") { fs.rmSync(stagingDir(), { recursive: true, force: true }); return; }
    const tz = await userTz();
    // jobs of this very day are already in the library (an earlier try of today put in part of them): a try that fails keeps saying so
    const inToday = (st.extraAdded ?? 0) > 0 && st.extraInDay != null && st.extraInDay === dateIn(Date.now(), tz);
    const patch = extraOutcome(a, st, Date.now(), inToday);
    // Nothing has been put into the library by this run (yet): the number of an import from an EARLIER DAY must not be shown as
    // today's. (One from today stays: a second run right behind a good one, for example a "continue" asked for while it was
    // still importing, finds nothing new, and must not wipe the number the first one brought.)
    if (st.extraPendingAt == null && dateIn(st.extraOkAt, tz) !== dateIn(Date.now(), tz)) patch.extraAdded = 0;
    // the size of a daily update, only from a download that is one: whole (no company missing), not the first time, and not the
    // retry of a partial one. A cut one fetched only part, the first one is the big one: neither says what an update costs.
    if (a.bytes && a.bytes > 0 && !a.unchanged && a.status === "ok" && !(a.failed?.length) && st.extraOkAt != null && st.extraProblem !== "partial") patch.extraBytes = a.bytes;
    await writeState(patch);
    if (a.status !== "ok") { fs.rmSync(stagingDir(), { recursive: true, force: true }); return; }
    ready = stagingReady();
    // the source has not changed since the last import, and nothing waits for the library: nothing to sort or add
    if (!ready && st.extraPendingAt == null) return;
  }
  if (await wholeStop()) { job.cancelled = true; job.stopped = true; return; }   // what was downloaded waits in the staging folder
  await merge(job, ready);
}

/** Wait for the slot (no pipeline run may be reading the files), move the download in, sort it, put it into the library. */
async function merge(job: FillJob, ready: boolean) {
  const gd = await theGuard();
  let lastPart = "";
  setProgress(job, { step: "sort", part: "wait", done: null, total: null, unit: null });
  // Another update builds its files (hourly refresh, first batch): this one waits for that, a few minutes at most, and its files are not
  // touched meanwhile. (Reading the career pages does not hold the slot, lib/refresh.ts.)
  // The slot is claimed in one step (no await between the test and the claim), as lib/refresh.ts does.
  while (gp.__refreshChecking) {
    if (job.cancelled) return;
    await sleep(1000);
  }
  if (job.cancelled) return;
  gp.__refreshChecking = true;
  gp.__refreshRunning = true;
  try {
    if (ready) {
      let at: number | null = null;
      try { at = Date.parse(JSON.parse(fs.readFileSync(path.join(stagingDir(), "meta.json"), "utf8")).generated_at); } catch { /* no date */ }
      if (swapStaged(stagingDir(), extraDir())) await writeState({ extraPendingAt: at != null && !isNaN(at) ? at : Date.now() });   // (extraAdded keeps the day's count: extraInDay says whose day it is)
      fs.rmSync(stagingDir(), { recursive: true, force: true });
    }
    setProgress(job, { step: "sort", part: "boards", done: null, total: null, unit: "pages" });
    // the pipeline's lines (@@oj-progress) and the import's bytes, as the page's three steps
    const note = (n: { part: string; done: number | null; total: number | null }) => {
      lastPart = n.part;
      if (n.part === "boards") setProgress(job, { step: "sort", part: "boards", done: n.done, total: n.total, unit: "pages" });
      else if (n.part === "filter") setProgress(job, { step: "sort", part: "filter", done: n.done, total: n.total, unit: "jobs" });
      else if (n.part === "merge" || n.part === "write") setProgress(job, { step: "sort", part: n.part, done: null, total: null, unit: null });
      else if (n.part === "import") setProgress(job, { step: "import", part: "bytes", done: n.done, total: n.total, unit: "bytes" });
      else if (n.part === "index") setProgress(job, { step: "import", part: "index", done: null, total: null, unit: null });
    };
    // run.py busy (somebody else holds its lock): wait for it here, showing "waiting", instead of failing and using up a retry
    let retryAsked = false;
    const hooks = extraHooks();
    // "Stop all AI" while sorting: run.py is ended (everything it writes is made in a temporary file and renamed, so nothing is left
    // half done; the one gap, between the jobs file and the employers file, is closed by the next run, which writes both again before
    // anything is imported). Not while it writes its two files ("write"): it is let finish, a few seconds. The import is not started.
    const watched = ((...a: Parameters<typeof spawn>) => {
      const c = (seams.spawn ?? spawn)(...a);
      const iv = setInterval(() => {
        if (job.stopped || !gd.check(null, null).stopped || lastPart === "write") return;
        job.stopped = true; job.cancelled = true;
        try { c.kill(); } catch { /* gone */ }
      }, 200);
      c.once("close", () => clearInterval(iv));
      c.once("error", () => clearInterval(iv));
      return c;
    }) as typeof spawn;
    const run = () => refreshOnce({
      // only sorted, from what is on this computer: the career pages are not read here (that waited for the slowest of thousands).
      // It is no refresh of them either: they stay due, and runFill's end asks for that look (gp.__refreshKick)
      args: BUILD_ONLY, boardsRead: false,
      now: Date.now, spawn: watched, platform: process.platform, cwd: ROOT, env: process.env,
      // a run that was stopped is not a failure: nothing is written about it, and no retry is planned
      state: { set: (p: Parameters<typeof writeState>[0]) => (job.stopped ? Promise.resolve() : writeState(p)) },
      extra: { imported: hooks.imported, retry: async () => { if (!job.stopped) retryAsked = true; } },
      onProgress: note,
      importJobs: async () => {
        // sorted, but "stop all AI" came: the sorted file waits, nothing is put into the library (a put that has begun is not cut off)
        if (await wholeStop()) { job.stopped = true; job.cancelled = true; throw Object.assign(new Error("stopped"), { code: "stopped" }); }
        setProgress(job, { step: "import", part: "bytes", done: 0, total: null, unit: "bytes" });
        if (seams.importJobs) return seams.importJobs(note);
        const out = await jobsImport({}, note, true);
        if (!out.body.ok) throw Object.assign(new Error(String(out.body.message ?? "import failed")), { code: String(out.body.code ?? "failed") });
        return { imported: Number(out.body.imported ?? 0), closed: Number(out.body.closed ?? 0), extra_new: Number(out.body.extra_new ?? 0), extra_skipped: Number(out.body.extra_skipped ?? 0) };
      },
    });
    let r = await run();
    for (let i = 0; r.status === "busy" && i < 30 && !job.cancelled; i++) {
      setProgress(job, { step: "sort", part: "wait", done: null, total: null, unit: null });
      await sleep(seams.busyWaitMs ?? 20_000);
      // stopped while waiting (not today, off): no run.py for nothing
      if (job.cancelled || !(await userWants())) return;
      retryAsked = false;
      r = await run();
    }
    if (retryAsked && !job.cancelled && !job.stopped && (await userWants())) await hooks.retry();
    console.log(`[open-jobhunt] extra jobs merge: ${r.status}${r.code ? ` (${r.code})` : ""}`);
  } finally {
    gp.__refreshRunning = false;
    gp.__refreshChecking = false;
  }
}
