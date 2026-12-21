import "server-only";
import { spawn } from "node:child_process";
import path from "node:path";
import { one } from "./db";
import { jobsImport } from "./jobs-import";
import { readState, writeState } from "./refresh-state";
import { aiStopped, extraHooks, extraView, g as gx, liveCounts, retryNow, turnOff, turnOn } from "./extra";
import { autoRetry, continueFill, setQuiet, shown, skipToday, startNowWhy, visit, type VisitAnswer } from "./extra-fill";
import {
  BUILD_ONLY, CHECK_EVERY_MS, READ_ONLY, refreshBoards, refreshNote, refreshOnce, runPipeline, shouldRefresh, swappedCount,
  type ExtraView, type RefreshBoards, type RefreshNote,
} from "./refresh-core.mjs";

// The job library refreshes itself in the background while the web app runs (started from instrumentation.ts): 15 seconds
// after start and then every hour it looks, and when the user has a profile and the last good refresh is more than 20
// hours old (or there never was one) it runs `python3 pipeline/run.py` and imports the file. Pages never wait for it.
// OJ_AUTO_REFRESH=0 switches it off (tests, CI). The pipeline needs the internet but no AI and no key.
// It runs in two halves (pipeline/run.py): reading the boards takes minutes and holds nothing up; building and importing takes the
// slot (__refreshChecking), which the big-company jobs (lib/extra-fill.ts) use too. So those never wait for the slowest board.
const ROOT = path.resolve(process.cwd(), "..");
// __refreshLooking: a check is under way (deciding, or refreshing), only one at a time. __refreshChecking: the slot: somebody builds
// the files and imports them. __refreshRunning: a build is under way; __refreshBoards: the boards are being read (with how far it is);
// either shows on the page as "updating". __refreshAgain: someone asked for a check while one was under way. __refreshKick: look soon
// (set when the hourly look is started, so nothing else in a test ever starts the real pipeline).
const g = globalThis as unknown as {
  __refreshRunning?: boolean; __refreshChecking?: boolean; __refreshLooking?: boolean; __refreshBoards?: RefreshBoards | null; __refreshKick?: () => void;
  __refreshAgain?: "soon" | "any"; __refreshChecked?: boolean; __refreshTimer?: NodeJS.Timeout;
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Build the files from what was read and import them, in the slot (waits until the big-company jobs are done with it). */
async function build(o: { boardsRead: boolean; before?: { imported?: number } }) {
  while (g.__refreshChecking) await sleep(500);
  g.__refreshChecking = true;   // (no await between the test and the claim)
  g.__refreshRunning = true;
  try {
    return await refreshOnce({
      now: Date.now, spawn, platform: process.platform, cwd: ROOT, env: process.env, args: BUILD_ONLY, ...o,
      state: { set: writeState },
      extra: extraHooks(),
      importJobs: async () => {
        const out = await jobsImport({}, undefined, true);
        if (!out.body.ok) throw Object.assign(new Error(String(out.body.message ?? "import failed")), { code: String(out.body.code ?? "failed") });
        return { imported: Number(out.body.imported ?? 0), closed: Number(out.body.closed ?? 0), extra_new: Number(out.body.extra_new ?? 0), extra_skipped: Number(out.body.extra_skipped ?? 0) };
      },
    });
  } finally {
    g.__refreshRunning = false;
    g.__refreshChecking = false;
  }
}

/** What the page and /api/refresh/status show. */
export async function refreshView(): Promise<{ running: boolean; auto: boolean; lastSuccessAt: number | null; status: string | null; now: number; code: string | null; swapped: number; imported: number; boards: RefreshBoards | null; note: RefreshNote | null; extra: ExtraView }> {
  const s = await readState();
  const boards = g.__refreshBoards ?? null;
  const running = !!g.__refreshRunning || !!boards;
  const now = Date.now();
  const auto = process.env.OJ_AUTO_REFRESH !== "0";
  const swapped = swappedCount(s, now);
  gx.__extraWatchAt = now;   // a page is looking: a download that stopped may start again by itself (at most twice a day)
  void autoRetry().catch(() => {});
  return { running, auto, lastSuccessAt: s.lastSuccessAt, status: s.status, now, code: s.errorCode, swapped, imported: s.imported, boards,
    note: refreshNote({ running, lastSuccessAt: s.lastSuccessAt, status: s.status, code: s.errorCode, boards }, now),
    extra: await extraView(s, { running, auto, now, swapped, aiStopped: await aiStopped().catch(() => false) }) };
}

async function check(soon = false) {
  // Claimed before any await, so two checks can never both pass the "not running" test.
  if (g.__refreshLooking) { if (soon || !g.__refreshAgain) g.__refreshAgain = soon ? "soon" : "any"; return; }
  g.__refreshLooking = true;
  let ended: string | null = null;
  try {
    const firstCheck = !g.__refreshChecked;
    g.__refreshChecked = true;
    const s = await readState();
    // may fetch: the profile is complete, or the user already agreed to fetch right away (onboarding.fetch_jobs = "now", asked first thing)
    const onboarded = !!(await one("select 1 as x from public.profiles where onboarded_at is not null or onboarding->>'fetch_jobs' = 'now' limit 1"));
    // (the big-company download is not started here any more: only a page that is open starts it, lib/extra-fill.ts)
    const d = shouldRefresh({
      now: Date.now(), onboarded, lastSuccessAt: s.lastSuccessAt, running: false, env: process.env,
      status: s.status, lastStartedAt: s.lastStartedAt, firstCheck,
    });
    if (!d.go) return;
    const r = await refreshBoards({
      now: Date.now, state: { set: writeState }, build,
      read: (onProgress) => runPipeline({ spawn, platform: process.platform, cwd: ROOT, env: process.env, args: READ_ONLY, onProgress }),
      onBoards: (b) => { g.__refreshBoards = b; },
    });
    ended = r.status;
    console.log(`[open-jobhunt] job refresh: ${r.status}${r.code ? ` (${r.code})` : ""}`);
  } catch (e) {
    console.error("[open-jobhunt] job refresh check failed", e);
  } finally {
    g.__refreshBoards = null;
    g.__refreshLooking = false;
    // a look asked for during this one runs after it: always when the profile was just made (soon), otherwise only after
    // a good refresh, never right after offline or failed (that would run the whole pipeline again at once)
    const again = g.__refreshAgain;
    g.__refreshAgain = undefined;
    if (again === "soon" || (again && ended === "ok")) setTimeout(() => void check(), 1000).unref();
  }
}

/** Look soon (a couple of seconds from now, never blocking the caller): the profile was just completed, so the first
 *  refresh should not wait for the next hourly look. */
export function checkSoon() {
  if (process.env.OJ_AUTO_REFRESH === "0") return;
  setTimeout(() => void check(true), 2_000).unref();
}

/** Start the hourly look. Called once from instrumentation.ts. */
export function startAutoRefresh() {
  if (process.env.OJ_AUTO_REFRESH === "0" || g.__refreshTimer) return;
  const first = setTimeout(() => void check(), 15_000);
  first.unref();
  g.__refreshTimer = setInterval(() => void check(), CHECK_EVERY_MS);
  g.__refreshTimer.unref();
  g.__refreshKick = checkSoon;   // the big-company jobs are in: the boards are looked at next, if they are due (lib/extra-fill.ts)
}

export type ExtraActionBody = { counts?: unknown; confirm?: unknown; seen?: unknown; visit?: unknown; shown?: unknown; skipToday?: unknown; continue?: unknown; quiet?: unknown; choice?: unknown; retry?: unknown };
export type ExtraActionAnswer = { counts?: Awaited<ReturnType<typeof liveCounts>> & { filling: boolean }; ok: boolean; removed?: number; kept?: number; extra: ExtraView; error?: string; visit?: VisitAnswer; started?: boolean; reason?: string };

/**
 * POST /api/refresh/extra (the web page only). One of:
 *   { visit: true }       the job library was opened: is there something to download? -> { visit: { show: "modal" | "bar" | "none", why, offer } }
 *   { shown: true, quiet?: boolean }  "Download" was pressed (with the box as the user left it): the download starts (only the first tab of the day) -> { started, reason? }
 *   { skipToday: true }   "not today": stop, until the end of the user's day
 *   { continue: true }    "continue" after not today -> { started }
 *   { quiet: true|false } "no pop-up each day" on / off
 *   { counts: true }      what "never again" would remove and keep, counted now (also in the middle of a download) -> { counts }
 *   { choice: "on" }      the Settings switch: starts at once, no pop-up
 *   { choice: "off", confirm: true, seen?: n }  never again (seen: how many the page said would go; much more than that: asked again): the jobs go. Without confirm, and with jobs that would go: nothing happens,
 *                         { ok: false, error: "confirm_needed", counts } (409); with nothing to remove it switches off at once
 *   { retry: true }       "try now"
 */
export async function extraAction(body: ExtraActionBody): Promise<ExtraActionAnswer> {
  const view = async () => (await refreshView()).extra;
  if (body.visit === true) {
    const v = await visit();
    return { ok: true, visit: v, extra: await view() };
  }
  if (body.shown === true) {
    // "Update automatically from now on" is kept only together with "Download": the box ticked in the question is the user's answer
    // when they press Download, not before (leaving the question any other way keeps nothing)
    if (typeof body.quiet === "boolean") await setQuiet(body.quiet);
    const r = await shown();
    return { ok: r.ok, started: r.started, ...(r.reason ? { reason: r.reason } : {}), extra: await view() };
  }
  if (body.skipToday === true) {
    await skipToday();
    return { ok: true, extra: await view() };
  }
  if (body.continue === true) {
    const r = await continueFill();
    return { ok: true, started: r.started, ...(r.reason ? { reason: r.reason } : {}), extra: await view() };
  }
  if (typeof body.quiet === "boolean") {
    await setQuiet(body.quiet);
    return { ok: true, extra: await view() };
  }
  if (body.choice === "on") {
    await turnOn();
    const r = await startNowWhy("profile");
    return { ok: true, started: r.started, ...(r.reason ? { reason: r.reason } : {}), extra: await view() };
  }
  if (body.counts === true) {
    return { ok: true, counts: { ...(await liveCounts()), filling: !!gx.__extraJob }, extra: await view() };
  }
  if (body.choice === "off") {
    // Without a yes, and with jobs that would go: ask. With a yes: ask again only if many more would go than the page showed
    // (`seen`: the number it showed): more than 50 and more than 10% over.
    const c = await liveCounts();
    const seen = typeof body.seen === "number" && isFinite(body.seen) ? body.seen : null;
    const more = seen != null && c.will_remove - seen > 50 && c.will_remove - seen > seen * 0.1;
    if ((body.confirm !== true && c.will_remove > 0) || (body.confirm === true && more)) {
      return { ok: false, error: "confirm_needed", counts: { ...c, filling: !!gx.__extraJob }, extra: await view() };
    }
    const r = await turnOff();
    return { ok: true, removed: r.removed, kept: r.kept, extra: await view() };
  }
  if (body.retry === true) {
    const ok = await retryNow();
    const r = ok ? await startNowWhy("retry") : { started: false, reason: undefined };
    return { ok, started: r.started, ...(r.reason ? { reason: r.reason } : {}), extra: await view(), ...(ok ? {} : { error: "not_on" }) };
  }
  return { ok: false, extra: await view(), error: "bad_request" };
}
