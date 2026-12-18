// How the extra jobs fit into the refresh (web/src/lib/refresh-core.mjs, page-read.ts, same-origin.ts) with fakes: no
// network, no database, no process. A refresh without the switch never touches the extra jobs; a failing reader never
// stops the refresh that was there before.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { tFor } from "../src/lib/i18n.ts";
import { isLinkedInUrl, fetchHtml, UA } from "../src/lib/page-read.ts";
import { isOwnPage } from "../src/lib/same-origin.ts";
import { cardKey } from "../src/app/today/card-keys.ts";
import { advance, endedWhole, fillText, percentOf, position, stepPercents, generalStopNote, holdRest, isRest, okAtShown, sizeText, slowText, stepText, uncounted } from "../src/components/fill-text.ts";
import { nextOffer, pickingUp, resumeDue, stoppedNow, visitDue } from "../src/app/today/visit-due.ts";
import { extraBackoffMs, extraLine, extraOutcome, extraRetryPatch, refreshOnce, runExtraReader, shouldRefresh } from "../src/lib/refresh-core.mjs";

const NOW = Date.UTC(2026, 11, 15, 12);
const H = 3600_000;

/** A fake pipeline process that ends with `code`. */
const fakeSpawn = (code = 0, calls = []) => (cmd, args) => {
  calls.push({ cmd, args });
  const c = new EventEmitter();
  c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {};
  setImmediate(() => c.emit("close", code));
  return c;
};
function deps(over = {}) {
  const calls = [], saved = [];
  return {
    calls, saved,
    d: { now: () => NOW, spawn: fakeSpawn(0, calls), platform: "linux", cwd: "/repo", env: {}, state: { set: async (p) => void saved.push(p) }, importJobs: async () => ({ imported: 5, closed: 1 }), ...over },
  };
}
const hooks = () => {
  const log = [];
  return { log, h: {
    imported: async (n) => void log.push(`imported:${n.imported}`),
    retry: async () => void log.push("retry"),
  } };
};

test("the refresh no longer downloads: with or without hooks it runs the pipeline and the import only; the hooks hear only of the import", async () => {
  const { d, calls } = deps();
  const { h, log } = hooks();
  const r = await refreshOnce({ ...d, extra: h });
  assert.equal(r.ok, true);
  assert.deepEqual(calls.map((c) => c.args), [["pipeline/run.py"]]);
  assert.deepEqual(log, ["imported:5"]);
  assert.equal((await refreshOnce(deps().d)).ok, true);                  // no extra at all
  // the extra hooks of the program have no way to read: only retry and imported
  const { d: d2 } = deps({ extra: { read() { throw new Error("must not be called"); } } });
  assert.equal((await refreshOnce(d2)).ok, true);
});

test("a failing pipeline is the old failure: the import hook is not called, a retry is planned", async () => {
  const { d } = deps({ spawn: fakeSpawn(4) });
  const { h, log } = hooks();
  const r = await refreshOnce({ ...d, extra: h });
  assert.equal(r.ok, false);
  assert.deepEqual(log, ["retry"]);
});

test("the pipeline is asked for progress lines only with onProgress, and its lines are taken apart whole", async () => {
  const lines = [];
  let envSeen = null;
  const spawn = (cmd, args, o) => {
    envSeen = o.env;
    const c = new EventEmitter();
    c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {};
    setImmediate(() => {
      const text = 'wrote 5\n@@oj-progress {"part": "boards", "done": 1, "total": 2}\n@@oj-progress {"part": "merge"}\n@@oj-progress {"part": "filter", "done": 500, "total": 47000}\nend\n';
      for (let i = 0; i < text.length; i += 7) c.stdout.emit("data", text.slice(i, i + 7));   // cut in the middle of lines
      c.emit("close", 0);
    });
    return c;
  };
  const { d } = deps({ spawn, onProgress: (n) => lines.push(n) });
  assert.equal((await refreshOnce(d)).ok, true);
  assert.equal(envSeen.OJ_PROGRESS, "1");
  assert.deepEqual(lines, [{ part: "boards", done: 1, total: 2 }, { part: "merge" }, { part: "filter", done: 500, total: 47000 }]);
  const quiet = deps({ spawn });
  await refreshOnce(quiet.d);
  assert.equal(envSeen.OJ_PROGRESS, undefined, "no onProgress: the pipeline is run as it always was");
});

test("a due extra refresh ignores the 20 hours; without it the 20 hours count", () => {
  const base = { now: NOW, onboarded: true, lastSuccessAt: NOW - 2 * H, running: false, env: {} };
  assert.equal(shouldRefresh(base).why, "fresh");
  assert.deepEqual(shouldRefresh({ ...base, force: true }), { go: true, why: "extra_due" });
  assert.equal(shouldRefresh({ ...base, force: true, running: true }).go, false, "never two at once");
  assert.equal(shouldRefresh({ ...base, force: true, onboarded: false }).go, false);
  assert.equal(shouldRefresh({ ...base, force: true, env: { OJ_AUTO_REFRESH: "0" } }).go, false);
});

test("what a reader answer changes: ok clears the problem; trouble waits longer each time (at most 20 hours); a changed format waits for the next cycle", () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7, 20].map((n) => extraBackoffMs(n) / H), [0, 0, 1, 2, 4, 8, 16, 20, 20]);
  const ok = extraOutcome({ status: "ok", dataAt: "2026-12-15T09:00:00.000Z", sourceAt: "2026-12-15T09:00:00.000Z" }, { extraFails: 3 }, NOW);
  assert.deepEqual(ok, { extraSourceAt: Date.parse("2026-12-15T09:00:00.000Z"), extraProblem: null, extraDueAt: null }, "the data date waits until the jobs are in the library");
  const f1 = extraOutcome({ status: "offline" }, { extraFails: 0 }, NOW);
  assert.deepEqual([f1.extraProblem, f1.extraFails, f1.extraDueAt], ["failed", 1, NOW]);       // the next hourly look
  const f2 = extraOutcome({ status: "failed" }, { extraFails: 1 }, NOW);
  assert.deepEqual([f2.extraFails, f2.extraDueAt], [2, NOW + H]);
  assert.equal(extraOutcome({ status: "failed" }, { extraFails: 30 }, NOW).extraDueAt, NOW + 20 * H);
  const fmt = extraOutcome({ status: "failed", format: true, code: "columns" }, { extraFails: 0 }, NOW);
  assert.deepEqual([fmt.extraProblem, fmt.extraDueAt], ["format", null]);
  const stale = extraOutcome({ status: "stale", sourceAt: "2026-12-10T00:00:00.000Z" }, { extraFails: 0 }, NOW);
  assert.deepEqual([stale.extraProblem, stale.extraSourceAt], ["stale", Date.parse("2026-12-10T00:00:00.000Z")]);
  assert.ok(!("extraDataAt" in stale), "old data is not taken as the data in use");
  const undated = extraOutcome({ status: "stale" }, { extraFails: 0 }, NOW);
  assert.ok("extraSourceAt" in undated && undated.extraSourceAt === null, "stale with no date of its own forgets the date of an earlier read");
});

/** A fake reader process that prints `out` and ends with `code`, after `ms`. */
function readerSpawn({ out = "", code = 0, ms = 0 }) {
  return () => {
    const c = new EventEmitter();
    c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
    let t = null, killed = false;
    c.kill = () => { killed = true; clearTimeout(t); setImmediate(() => c.emit("close", null)); };
    t = setTimeout(() => { if (killed) return; if (out) c.stdout.emit("data", out); c.emit("close", code); }, ms);
    return c;
  };
}
const run = (s, more = {}) => runExtraReader({ spawn: s, execPath: "/node", script: "/x.mjs", cwd: "/", env: {}, ...more });

test("the reader process: its answer, a crash, no answer, the time limit, and being stopped from outside", async () => {
  assert.equal((await run(readerSpawn({ out: `noise\nOJ_EXTRA_RESULT ${JSON.stringify({ status: "ok", jobs: 3 })}\n` }))).jobs, 3);
  const crash = await run(readerSpawn({ out: "Error: boom", code: 1 }));
  assert.deepEqual([crash.status, crash.code], ["failed", "exit_1"]);
  assert.equal((await run(readerSpawn({ out: "OJ_EXTRA_RESULT {not json}\n" }))).code, "exit_0");
  const slow = await run(readerSpawn({ ms: 5000 }), { timeoutMs: 30 });
  assert.deepEqual([slow.status, slow.code], ["failed", "timeout"]);
  let child = null;
  const p = run(readerSpawn({ ms: 5000 }), { onChild: (c) => { if (c) child = c; } });
  await new Promise((r) => setTimeout(r, 20));
  child.kill();
  assert.equal((await p).code, "stopped");
  assert.equal((await run(() => { throw new Error("no such file"); })).code, "no_start");
});

// ---------------------------------------------------------------- the line (docs/specs/大公司岗位_自动补设计.md 3.2)
const t = tFor("zh"), te = tFor("en");
const view = (o = {}) => ({ choice: "on", phase: null, ever_ok: false, ok_at: null, first_done_at: null, first_added: null, added: null, pending: false, skipped_today: false, retries_today: 0, problem: null, data_date: null, source_date: null, ...o });
const STOPPED = "今天先不更新大公司岗位，明天打开网页时再更新。已经在岗位库里的不动。";
const line = (o, s = {}, tt = t) => extraLine({ note: null, swapped: 0, extra: view(o), now: NOW, ...s }, tt, (d) => d.slice(5).replace("-", "/"));

test("the status line: nothing while it is off, has nothing to say, or the progress bar shows", () => {
  assert.equal(line({ choice: "off" }), null);
  assert.equal(line({}), null, "on, nothing to say");
  for (const phase of ["queued", "downloading", "merging"]) for (const problem of [null, "failed", "partial"]) assert.equal(line({ phase, problem, ever_ok: true, first_done_at: NOW }), null, "the bar says it");
  assert.equal(line({ phase: "merging", skipped_today: true }).id, "R3w", "stopped for today while the sorting goes on: no bar, the line that says it is wrapping up");
});

test("the status line: how it ended (R1, R2), for half an hour, the first time and each day", () => {
  const done = line({ ever_ok: true, first_done_at: NOW - 5 * 60_000, first_added: 8600 });
  assert.deepEqual([done.id, done.tone, done.search, done.append], ["R1", "green", true, false]);
  assert.match(done.text, /新增 8,600 个岗位/);
  assert.match(line({ ever_ok: true, first_done_at: NOW - 5 * 60_000, first_added: 1 }, {}, te).text, /1 job added/);
  const daily = { ever_ok: true, first_done_at: NOW - 48 * H, first_added: 8600, added: 126 };
  assert.match(line({ ...daily, ok_at: NOW - 60_000 }).text, /新增 126 个岗位/, "the number of today, not of the first time");
  assert.equal(line({ ...daily, ok_at: NOW - 31 * 60_000 }), null, "after half an hour only the usual line");
  assert.equal(line({ ever_ok: true, ok_at: NOW - 5 * 60_000, first_done_at: NOW - 5 * 60_000 + 20, first_added: 8600, added: 8600 }).id, "R1");
  assert.equal(line({ ever_ok: true, first_done_at: NOW - 20 * 60_000, first_added: 8600, ok_at: NOW, added: 0 }).id, "R2", "nothing came in the second time: the first number is not said again");
  assert.equal(line({ ever_ok: true, first_done_at: NOW - 60_000, first_added: 8600, ok_at: NOW - 60_020, added: 0 }).id, "R2", "a run after it imported nothing, and its time was not moved");
  const none = line({ ...daily, added: 0, ok_at: NOW });
  assert.deepEqual([none.id, none.tone, none.search], ["R2", "gray", false]);
  for (const o of [{ problem: "failed" }, { problem: "partial" }, { pending: true, retry_due: true }]) assert.ok(!["R1", "R2"].includes(line({ ...daily, ok_at: NOW, ...o }).id), "not done");
});

test("the status line: not today, failed, given up for today, downloaded but not in, only some companies; each with its button", () => {
  const of = (l) => [l.id, l.tone, l.action];
  assert.deepEqual(of(line({ skipped_today: true })), ["R3", "gray", "continue"]);
  assert.deepEqual(of(line({ skipped_today: true, problem: "failed" })), ["R3", "gray", "continue"], "the user's own choice comes first");
  assert.deepEqual(of(line({ problem: "failed" })), ["R6", "blue", "retry"]);
  assert.deepEqual(of(line({ problem: "failed", retries_today: 2 })), ["R7", "gray", "retry"]);
  assert.deepEqual(of(line({ pending: true, retry_due: true })), ["R8", "blue", "retry"]);
  assert.equal(line({ pending: true }), null, "data the user stopped yesterday waits: no failure line (a try that failed has planned another)");
  assert.deepEqual(of(line({ pending: true, retry_due: true, problem: "partial" })), ["R8", "blue", "retry"], "nothing of it is in yet: not 'some are in'");
  assert.deepEqual(of(line({ ever_ok: true, problem: "partial" })), ["R9", "blue", "retry"]);
  assert.equal(line({ ever_ok: true, problem: "partial" }).text, "大公司岗位先更新了一部分，现在就能搜到。有些公司这次没下载到，剩下的会再试。");
  assert.equal(line({ ever_ok: true, problem: "partial" }, {}, te).text, "Some big-company jobs are in, and you can search them now. Some companies did not download this time; we'll try the rest again.");
  assert.equal(line({ ever_ok: true, problem: "partial" }).search, true, "with the way to the search");
  assert.equal(line({ problem: "partial" }), null, "nothing is in yet: nothing to say");
  // two automatic tries used: nothing more happens today, so no line promises it
  for (const o of [{ pending: true, retry_due: true }, { ever_ok: true, problem: "partial" }, { problem: "failed" }]) {
    const zh = line({ ...o, retries_today: 2 }), en = line({ ...o, retries_today: 2 }, {}, te);
    assert.equal(zh.tone, "gray");
    assert.match(zh.text, /明天再试/); assert.doesNotMatch(zh.text, /会再试/);
    assert.match(en.text, /tomorrow/);
    assert.equal(zh.action, "retry");
  }
});

test("a try that cannot reach the source after part went in today stays 'partial'; without that it is 'failed'", () => {
  const miss = { status: "offline" };
  assert.equal(extraOutcome(miss, { extraFails: 1, extraProblem: "partial" }, NOW, true).extraProblem, "partial");
  assert.equal(extraOutcome(miss, { extraFails: 1, extraProblem: "partial" }, NOW, false).extraProblem, "failed", "nothing of this day is in");
  assert.equal(extraOutcome(miss, { extraFails: 1, extraProblem: null }, NOW, true).extraProblem, "failed", "it was not a partial one");
  assert.ok(extraOutcome(miss, { extraFails: 1, extraProblem: "partial" }, NOW, true).extraDueAt > NOW, "and the rest is tried again later");
  assert.equal(extraOutcome({ status: "stale" }, { extraFails: 1, extraProblem: "partial" }, NOW, true).extraProblem, "stale");
  // the page says it fills in the rest while that try runs, in both languages, with the number already in
  assert.equal(isRest({ rest: true, added: 9490 }), true);
  assert.equal(isRest({ rest: true, added: 0 }), false, "the first read of a partial one: nothing is in yet");
  assert.equal(isRest({ rest: false, added: 9490 }), false, "an earlier day's part: the program says rest false");
  assert.equal(fillText.titleRest(t), "正在更新岗位库");
  assert.equal(fillText.titleRest(te), "Updating your job library");
  assert.equal(fillText.rest(t, 9490), "先放进去的 9,490 个已经能搜到了，这次只更新剩下的公司。");
  assert.equal(fillText.rest(te, 9490), "The 9,490 added first can be searched already; this time only the rest is updated.");
});

test("'not today': wrapping up while sorting or importing goes on, then the stopped wording; part went in is said", () => {
  const w = line({ skipped_today: true, phase: "merging", progress: { step: "sort" } });
  assert.deepEqual([w.id, w.tone, w.action], ["R3w", "blue", "continue"]);
  assert.equal(w.text, "今天先不更新了。正在把手上的收尾，大约还要几分钟。请先别关运行网页的那个窗口，收尾完就停。");
  assert.equal(line({ skipped_today: true, phase: "merging", progress: { step: "sort" } }, {}, te).text, "Not updating any more today. Wrapping up what is under way, which takes a few more minutes. Please leave the window that runs the web app open. It stops by itself when that is done.");
  const q = line({ skipped_today: true, phase: "merging", progress: { step: "import" } });
  assert.equal(q.text, "今天先不更新了。正在把手上的收尾，很快就好。请先别关运行网页的那个窗口，收尾完就停。");
  assert.match(line({ skipped_today: true, phase: "merging", progress: { step: "import" } }, {}, te).text, /will be done very soon/);
  assert.match(line({ skipped_today: true, phase: "merging" }).text, /几分钟/, "no progress known: the longer one");
  assert.doesNotMatch(w.text + q.text, /\d/, "no fixed number of minutes");
  assert.equal(line({ skipped_today: true }).text, STOPPED, "ended: the stopped wording");
  const part = line({ skipped_today: true, pending: true, added: 3 });
  assert.equal(part.text, "今天先不更新了。已经放进岗位库 3 个，现在能搜到，其余的等你点「继续更新」。");
  assert.equal(part.search, true);
  assert.equal(line({ skipped_today: true, pending: true, added: 3 }, {}, te).text, "Not updating any more today. 3 jobs are in your library and can be searched now; the rest waits until you press Continue updating.");
  assert.equal(line({ skipped_today: true, pending: true, added: 1 }, {}, te).text.includes("1 job is in"), true);
  assert.equal(line({ skipped_today: true, pending: true, added: 0 }).text, STOPPED);
});

test("the size in the pop-up: the first time about 200 MB; later the last whole update's number, else a range, never a promise", () => {
  assert.equal(sizeText(t, true), "约 200 MB");
  assert.equal(sizeText(t, false, 117), "上次更新下载了约 117 MB，这次看更新了多少");
  assert.equal(sizeText(te, false, 117), "The last update downloaded about 117 MB; this one depends on what changed");
  assert.equal(sizeText(t, false), "通常约 100–200 MB，看更新了多少");
  assert.equal(sizeText(te, false, null), "Usually about 100–200 MB, depending on what changed");
});

test("a page that stays open over midnight asks again by the program's clock", () => {
  const v = { day: "2026-12-16", at: 0, why: "skipped_today", again: 1000 };
  assert.equal(visitDue(v, 999, "2026-12-16", false), false);
  assert.equal(visitDue(v, 1000, "2026-12-16", false), true, "the program's own moment, though the browser's day has not turned (another time zone)");
  assert.equal(visitDue({ ...v, again: null }, 5, "2026-12-17", false), true, "the browser's day turned");
  assert.equal(visitDue({ ...v, again: null, why: "notice" }, 5, "2026-12-16", true), false);
  assert.equal(visitDue({ ...v, again: null, why: "notice" }, 5, "2026-12-16", false), true);
});

test("a fill that ended before midnight keeps its real number in the line (the first time, and an ordinary day); only a real 0 says 'none added'", () => {
  const first = { ever_ok: true, first_done_at: NOW - 15 * 60_000, first_added: 9371, ok_at: NOW - 15 * 60_000, added: 0, last_added: 9371 };   // 23:50, looked at 00:05: today's count is 0
  assert.match(line(first).text, /新增 9,371 个岗位/);
  assert.match(line(first, {}, te).text, /9,371 jobs added/);
  assert.equal(line(first).id, "R1");
  const daily = { ever_ok: true, first_done_at: NOW - 48 * H, first_added: 8600, ok_at: NOW - 15 * 60_000, added: 0, last_added: 126 };
  assert.match(line(daily).text, /新增 126 个岗位/);
  assert.equal(line({ ...daily, last_added: 0 }).id, "R2", "that run really added none");
  // yesterday's part is still not today's: the rest line and R3 count follow `added` (today), not `last_added`
  assert.equal(isRest({ rest: false, added: 0, last_added: 9371 }), false);
  assert.equal(line({ ever_ok: true, skipped_today: true, pending: true, added: 0, last_added: 5 }).text, STOPPED);
});

test("'not today' pressed when everything was in already shows as done; a company missing says what is in without 'the rest waits'", () => {
  const done = { ever_ok: true, ok_at: NOW - 60_000, first_done_at: NOW - 60_000, first_added: 40, added: 40, last_added: 40, skipped_today: true };
  assert.equal(line(done).id, "R1", "done, not stopped");
  const miss = line({ ...done, problem: "partial" });
  assert.equal(miss.id, "R3");
  assert.equal(miss.text, "今天先不更新了。已经放进岗位库 40 个，现在能搜到。");
  assert.equal(line({ ...done, problem: "partial" }, {}, te).text, "Not updating any more today. 40 jobs are in your library and can be searched now.");
  assert.match(line({ ...done, pending: true }).text, /其余的等你点「继续更新」/);
  assert.equal(line({ ever_ok: false, skipped_today: true }).id, "R3", "stopped before anything went in: the plain stopped line");
});

test("another page pressed 'not today' while this one watched a download: the old number is not told as new", () => {
  const WIN = 30 * 60_000;
  const yesterday = NOW - 20 * H;
  const x = { ever_ok: true, ok_at: yesterday, first_done_at: NOW - 3 * 24 * H, first_added: 8600, added: 0, last_added: 1904, skipped_today: true, pending: false };
  const shown = okAtShown(x, NOW, NOW - 1000, WIN);       // the page saw the run end a second ago
  assert.equal(shown, yesterday, "the program's own time, not the moment the page saw the run end");
  const l = line({ ...x, ok_at: shown });
  assert.equal(l.id, "R3");
  assert.doesNotMatch(l.text, /补好了|更新好了|1,904/);
  // the same with a run that waited for another update: not "up to date, none added"
  assert.equal(line({ ...x, ok_at: okAtShown({ ...x, last_added: 0 }, NOW, NOW, WIN) }).id, "R3");
  // not stopped: a run that ended with nothing to put in is still said as up to date, from the moment the page saw it end
  const ok = okAtShown({ ...x, skipped_today: false, last_added: 0 }, NOW, NOW - 1000, WIN);
  assert.equal(ok, NOW - 1000);
  assert.equal(line({ ...x, skipped_today: false, added: 0, last_added: 0, ok_at: ok }).id, "R2");
  assert.equal(okAtShown({ ...x, ok_at: NOW - 60_000 }, NOW, null, WIN), NOW - 60_000, "the program's own recent time first");
});

test("the rest words stay while the run is drawn, also when the program says it ended; a page that saw a download starts looks again when it ends", () => {
  assert.equal(holdRest(0, { rest: true, added: 9490 }, false), 9490);
  assert.equal(holdRest(9490, { rest: false, added: 9490 }, true), 9490, "the last moment: the run is over for the program");
  assert.equal(holdRest(5, { rest: false, added: 0 }, false), 0, "the next run is not the rest: the 5 of the run before are not carried over");
  assert.equal(holdRest(5, { rest: false, added: 9490 }, false), 0, "a fresh run is not the rest");
  assert.equal(holdRest(5, { rest: true, added: 7 }, false), 7, "the program decides while a run goes on");
  const v = { day: "d", at: 0, why: "running", again: null };
  assert.equal(visitDue(v, 5, "d", false, true), false, "still running: no request");
  assert.equal(visitDue(v, 5, "d", false, false), true, "ended: look once more");
  assert.equal(visitDue({ ...v, why: "need" }, 5, "d", false, false), false, "and only once");
});

test("'not today' is one sentence everywhere (Today after the button, Today after a reload, the profile page)", async () => {
  const { fillText } = await import("../src/components/fill-text.ts");
  assert.equal(fillText.skipped(t), STOPPED);
  assert.equal(line({ skipped_today: true }).text, STOPPED);
  assert.equal(fillText.skipped(te), "Not updating big-company jobs today; it starts again when you open the app tomorrow. Jobs already in your library stay.");
  assert.equal(line({ skipped_today: true }, {}, te).text, fillText.skipped(te));
});

test("the general 'stopped' sentence is said only when nothing went in today", () => {
  assert.equal(generalStopNote({ skipped_today: true, phase: null, added: 0 }), true);
  assert.equal(generalStopNote({ skipped_today: true, phase: null, added: null }), true);
  assert.equal(generalStopNote({ skipped_today: true, phase: null, added: 1904 }), false, "the line with the number says it");
  assert.equal(generalStopNote({ skipped_today: true, phase: "merging", added: 0 }), false, "still wrapping up");
  assert.equal(generalStopNote({ skipped_today: false, phase: null, added: 0 }), false);
});

test("a pop-up left open over midnight: today's replaces it, the same day's is never doubled, a question being answered is not taken away", () => {
  const day1 = 1_000, day2 = 2_000;
  const first = nextOffer(null, "A", 10, day1, false);
  assert.deepEqual([first.slot.offer, first.slot.open, first.slot.until, first.reset], ["A", false, day1, false]);
  const on = { ...first.slot, open: true };
  const same = nextOffer(on, "B", 500, day1, false);
  assert.equal(same.slot, on, "the same day: what is there stays");
  const next = nextOffer(on, "B", 1_500, day2, false);
  assert.deepEqual([next.slot.offer, next.slot.open, next.slot.until, next.reset], ["B", false, day2, true], "a new day: new content, waiting for its moment (shown is told then)");
  // the day named in the answer decides: an answer 0..500 ms after midnight (before the old pop-up's own until) is the new day
  const M = 1_000_000;
  let missed = 0, total = 0;
  for (let t = M - 1_300; t <= M + 1_300; t += 37) {
    const dayAt = t >= M ? "d2" : "d1";
    const cur = nextOffer(null, "A", M - 2_000, M + 500, false, "d1").slot;
    const r = nextOffer({ ...cur, open: true }, "B", t, t >= M ? M + 86_400_000 + 500 : M + 500, false, dayAt);
    total++;
    if ((dayAt === "d2") !== r.reset) missed++;
    if (dayAt === "d1") assert.equal(r.slot.offer, "A", "the same day: never doubled");
  }
  assert.ok(total > 60);
  assert.equal(missed, 0, "no start time around midnight misses the change");
  const busy = nextOffer(on, "B", 1_500, day2, true);
  assert.deepEqual([busy.slot, busy.retrySoon], [on, true], "the question is not taken away; look again soon");
});

test("the status line: data too old or in a changed format keeps its words", () => {
  assert.equal(line({ problem: "stale", source_date: "2026-12-10" }).id, "S10");
  assert.equal(line({ ever_ok: true, problem: "stale", source_date: "2026-12-10" }).id, "S9");
  assert.deepEqual([false, true].map((ever_ok) => line({ ever_ok, problem: "format" }).id), ["S11", "S11"]);
  assert.match(line({ problem: "format" }, {}, te).text, /changed its format/);
  // old data with no date of its own says so without one
  const noDate = line({ ever_ok: false, problem: "stale" });
  assert.ok(noDate.id === "S10" && !/今天|undefined|null/.test(noDate.text), noDate.text);
  assert.ok(!/stopped at/.test(line({ ever_ok: true, problem: "stale" }, {}, te).text));
});

test("the status line: what has the floor first: the samples swap, a problem with the whole library, an update running", () => {
  assert.equal(line({ problem: "failed" }, { swapped: 5 }), null);
  assert.equal(line({ problem: "failed" }, { note: { problem: "offline", running: false } }), null, "the same cause is not said twice");
  assert.equal(line({ ever_ok: true, problem: "failed" }, { note: { problem: null, running: true } }), null, "the usual 'updating' line comes before an old problem");
});

test("the swipe deck's keys do nothing while any dialog is open, whatever has the focus", () => {
  const page = (dialog) => ({ querySelector: (q) => (dialog && q === '[role="dialog"]' ? {} : null) });
  const el = (field) => ({ closest: () => (field ? {} : null) });
  const key = (k, o = {}) => cardKey({ key: k, target: "target" in o ? o.target : el(o.field) }, o.undo ?? true, page(o.dialog));
  assert.deepEqual(["ArrowRight", "ArrowLeft", "z", "Backspace", "x"].map((k) => key(k)), ["want", "skip", "undo", "undo", null]);
  for (const k of ["ArrowRight", "ArrowLeft", "z", "Backspace"]) {
    assert.equal(key(k, { dialog: true }), null, `${k} with a dialog open`);
    assert.equal(key(k, { dialog: true, target: null }), null, `${k} with a dialog open and the focus nowhere`);
    assert.equal(key(k, { field: true }), null, `${k} while typing`);
  }
  assert.equal(key("z", { undo: false }), null);
  // t starts "Tailor materials" for the card on top, under the same rules; with Ctrl, Cmd or Alt held a key is the browser's own
  assert.deepEqual(["t", "T", "Z"].map((k) => key(k)), ["tailor", "tailor", "undo"]);
  assert.deepEqual([key("t", { dialog: true }), key("t", { field: true })], [null, null]);
  for (const held of ["ctrlKey", "metaKey", "altKey"]) for (const k of ["ArrowRight", "ArrowLeft", "t", "z", "Backspace"])
    assert.equal(cardKey({ key: k, target: el(false), [held]: true }, true, page(false)), null, `${k} with ${held}`);
  // the deck has no other way in, and every dialog of the app carries the role the check looks for
  const src = path.join(import.meta.dirname, "..", "src");
  const deck = fs.readFileSync(path.join(src, "app", "today", "TodayView.tsx"), "utf8");
  assert.match(deck, /cardKey\(e, canUndo\)/);
  assert.doesNotMatch(deck, /e\.key ===/);
  for (const f of ["FillDialog", "FirstUseNotice", "AddGuard"]) assert.match(fs.readFileSync(path.join(src, "components", `${f}.tsx`), "utf8"), /role="dialog"/, f);
});

test("the three-part bar: real counts only, never back within a fill, a new run starts over", () => {
  const p = (step, part, done = null, total = null, o = {}) => ({ step, part, done, total, unit: null, bytes: 0, movedAt: NOW, ...o });
  // the order the program really goes through, with another update in the way twice
  const run = [p("download", "look", 3, 7), p("download", "jobs", 0, 8600), p("download", "jobs", 4300, 8600), p("sort", "wait"), p("sort", "boards", 0, 6814), p("sort", "boards", 3407, 6814),
    p("sort", "wait"), p("sort", "boards", 100, 6814), p("sort", "boards", 6814, 6814), p("sort", "merge"), p("sort", "filter", 500, 1000), p("sort", "wait"), p("sort", "boards", 5, 6814), p("sort", "filter", 1000, 1000), p("sort", "write"),
    p("import", "bytes", 0, null), p("import", "bytes", 62, 100), p("import", "index")];
  let held = null;
  const at = run.map((x) => (held = advance(held, x)).at);
  assert.deepEqual(at, [...at].sort((a, b) => a - b), at.join(" "));
  assert.deepEqual([at[0], at[2], at[5], at[10], at[14], at[16], at[17]].map((v) => Math.round(v * 1e6) / 1e6), [0.1 * 3 / 7, 0.545, 1.25, 1.745, 1.99, 2 + 0.99 * 0.62, 2.99].map((v) => Math.round(v * 1e6) / 1e6));
  // words: what was already shown is not followed by a smaller number, but waiting is said
  held = advance(advance(null, p("sort", "boards", 3407, 6814)), p("sort", "wait"));
  assert.match(stepText(t, held.p), /等另一次更新做完/);
  assert.equal(held.at, 1.25);
  held = advance(advance(null, p("sort", "boards", 3407, 6814)), p("sort", "boards", 100, 6814));
  assert.match(stepText(t, held.p), /3,407 \/ 6,814/);
  assert.equal(advance(advance(null, p("import", "index")), p("sort", "boards", 0, 10)).at, 1, "an earlier step is another run");
  assert.equal(advance(held, null), null);
  // a part without a count says what it does, never a number
  for (const x of [p("sort", "merge"), p("sort", "write"), p("sort", "wait"), p("import", "index")]) {
    assert.ok(uncounted(x));
    for (const tt of [t, te]) assert.doesNotMatch(stepText(tt, x).replace(/第 \d 步，共 3 步|Step \d of 3/, ""), /\d/);
  }
  assert.equal(stepText(t, p("download", "jobs", 3120, 8600, { bytes: 86.2e6 })), "第 1 步，共 3 步：下载。岗位 3,120 / 8,600，已下载 86 MB");
  assert.equal(stepText(te, p("import", "bytes", 62, 100)), "Step 3 of 3: Add to your library, 61%");
  // a minute without movement is said, with the real number left
  assert.equal(slowText(t, p("sort", "boards", 6800, 6814), NOW + 59_000), "");
  assert.match(slowText(t, p("sort", "boards", 6800, 6814), NOW + 61_000), /还剩 14 家/);
  assert.match(slowText(t, p("download", "jobs", 1, 9), NOW + 61_000), /比平时慢/);
  assert.equal(slowText(t, p("sort", "wait"), NOW + 999_000), "", "waiting says so already");
});

test("each of the three steps has its own percent from real counts: only up, never 100 before it is over, and the bar is as long as the number", () => {
  const p = (step, part, done = null, total = null, o = {}) => ({ step, part, done, total, unit: null, bytes: 0, movedAt: NOW, ...o });
  const run = [p("download", "look", 0, 3), p("download", "look", 0, 3, { frac: 0.5 }), p("download", "look", 1, 3, { frac: 0.2 }), p("download", "look", 3, 3, { frac: 1 }), p("download", "jobs", 0, 4000), p("download", "jobs", 2000, 4000), p("download", "jobs", 4000, 4000),
    p("sort", "boards", 0, 100), p("sort", "boards", 40, 100), p("sort", "merge"), p("sort", "filter", 1000, 40000), p("sort", "filter", 40000, 40000), p("sort", "write"),
    p("import", "bytes", 0, 900), p("import", "bytes", 450, 900), p("import", "bytes", 900, 900), p("import", "index")];
  let held = null;
  const seen = [[], [], []];
  for (const x of run) {
    held = advance(held, x);
    for (let i = 0; i < 3; i++) seen[i].push(percentOf(i, held.at));
    const cur = { download: 0, sort: 1, import: 2 }[x.step];
    for (let i = 0; i < 3; i++) {
      const v = percentOf(i, held.at);
      if (i < cur) assert.equal(v, 100); else if (i > cur) assert.equal(v, 0); else assert.ok(v <= 99, `step ${i} shows ${v} before it is over`);
    }
  }
  for (let i = 0; i < 3; i++) {
    assert.deepEqual(seen[i], [...seen[i]].sort((a, b) => a - b), `step ${i} never goes back: ${seen[i].join(" ")}`);
    assert.ok(seen[i].some((v) => v > 0 && v < 100), `step ${i} has a number of its own, not only 0 and 100`);
  }
  // the list-reading part moves inside one source (row groups read), so it is not stuck at 0 while a big file is read
  assert.ok(position(p("download", "look", 0, 3, { frac: 0.5 })) > position(p("download", "look", 0, 3)));
  assert.equal(percentOf(0, position(p("download", "jobs", 4000, 4000))), 99, "all texts fetched but the step not over: 99, not 100");
  assert.equal(percentOf(2, position(p("import", "index"))), 99);
  assert.deepEqual([percentOf(0, 1), percentOf(1, 1), percentOf(1, 2), percentOf(2, 2.5)], [100, 0, 100, 50]);
});

test("the sentence and the number under the bar are the same number; at the end all three say 100 for a moment, only after a good end", () => {
  const p = (step, part, done = null, total = null, o = {}) => ({ step, part, done, total, unit: null, bytes: 0, movedAt: NOW, ...o });
  // every point of the last step: the percent in the sentence is the percent under the bar (one source, one rounding)
  let bad = 0;
  for (let d = 0; d <= 1000; d++) {
    const x = p("import", "bytes", d, 1000), held = advance(null, x);
    const pcts = stepPercents(2, held.at, false);
    for (const [tt, re] of [[t, / (\d+)%$/], [te, /, (\d+)%$/]]) {
      const m = re.exec(stepText(tt, held.p, pcts[2]));
      if (!m || Number(m[1]) !== pcts[2]) bad++;
    }
    // asked without the number, it works it out the same way
    if (stepText(t, x) !== stepText(t, x, percentOf(2, position(x)))) bad++;
  }
  assert.equal(bad, 0, "no sampled point shows two different numbers");
  assert.deepEqual(stepPercents(2, 2.94, false), [100, 100, 94]);
  // the end: 100, 100, 100 (not 94 or 95 jumping to the done line)
  assert.deepEqual(stepPercents(2, 2.94, true), [100, 100, 100]);
  const ok = { choice: "on", skipped_today: false, problem: null, pending: false };
  assert.equal(endedWhole(ok), true);
  assert.equal(endedWhole({ ...ok, skipped_today: true }), false, "stopped by the user: no 100 frame");
  assert.equal(endedWhole({ ...ok, problem: "failed" }), false, "failed");
  assert.equal(endedWhole({ ...ok, problem: "partial" }), false, "only part came in");
  assert.equal(endedWhole({ ...ok, pending: true }), false, "downloaded but not in the library");
  assert.equal(endedWhole({ ...ok, choice: "off" }), false);
});

// ---------------------------------------------------------------- LinkedIn, honest agent, own page
test("LinkedIn links are recognised in every form, and the program says what it is", () => {
  for (const u of ["https://www.linkedin.com/jobs/view/1", "https://linkedin.com/jobs/view/1", "https://uk.linkedin.com/x", "http://LinkedIn.com/x", "linkedin.com/jobs/view/1", "www.linkedin.com/jobs", "https://lnkd.in/abc", "https://www.lnkd.in/abc"])
    assert.equal(isLinkedInUrl(u), true, u);
  for (const u of ["https://notlinkedin.com/x", "https://linkedin.com.evil.example/x", "https://boards.example.com/linkedin.com", "https://example.com/?u=linkedin.com", ""])
    assert.equal(isLinkedInUrl(u), false, u);
  assert.match(UA, /^open-jobhunt\//);
  assert.doesNotMatch(UA, /Mozilla|Chrome|Safari/);
});

test("fetchHtml sends no request to LinkedIn, also when another page leads there; others still get the honest name", async () => {
  const real = globalThis.fetch;
  const asked = [];
  const pub = async () => [{ address: "93.184.216.34" }];
  globalThis.fetch = async (u, o) => {
    asked.push({ url: String(u), ua: o?.headers?.["User-Agent"] });
    if (String(u).includes("go.example.com")) return new Response(null, { status: 302, headers: { location: "https://www.linkedin.com/jobs/view/9" } });
    return new Response("<html><body>Hello</body></html>", { status: 200, headers: { "content-type": "text/html" } });
  };
  try {
    for (const u of ["https://www.linkedin.com/jobs/view/1", "https://lnkd.in/x", "https://de.linkedin.com/jobs/view/2"]) {
      assert.deepEqual(await fetchHtml(u, pub), { linkedin: true });
    }
    assert.equal(asked.length, 0, "nothing was requested");
    assert.deepEqual(await fetchHtml("https://go.example.com/job", pub), { linkedin: true });
    assert.equal(asked.length, 1, "the first page was asked, LinkedIn never");
    assert.ok(asked.every((a) => !/linkedin|lnkd/.test(a.url)));
    const page = await fetchHtml("https://careers.example.com/job/1", pub);
    assert.match(page.html, /Hello/);
    assert.equal(asked.at(-1).ua, UA);
  } finally {
    globalThis.fetch = real;
  }
});

test("the switch takes only this program's own page: an Origin that is this host; nothing else", () => {
  const req = (h) => ({ headers: { get: (n) => h[n.toLowerCase()] ?? null } });
  const host = "127.0.0.1:3401";
  assert.equal(isOwnPage(req({ host, origin: `http://${host}` })), true);
  assert.equal(isOwnPage(req({ host, origin: "http://127.0.0.1:3402" })), false, "another local port is another site");
  assert.equal(isOwnPage(req({ host, origin: "https://evil.example.com" })), false);
  assert.equal(isOwnPage(req({ host })), false, "no Origin (a command-line call)");
  assert.equal(isOwnPage(req({ host, origin: "null" })), false);
  assert.equal(isOwnPage(req({ host, origin: `http://${host}`, "sec-fetch-site": "cross-site" })), false);
  assert.equal(isOwnPage(req({ origin: `http://${host}` })), false);
});

test("the AI's door cannot reach the switch: nothing under /api/agent, lib/agent.ts or oj.mjs names it, and a request without an Origin is refused", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const root = path.join(import.meta.dirname, "..", "..");
  const files = [path.join(root, "oj.mjs"), path.join(root, "web", "src", "lib", "agent.ts")];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
  files.push(...walk(path.join(root, "web", "src", "app", "api", "agent")));
  assert.ok(files.length >= 2);
  for (const f of files) assert.doesNotMatch(fs.readFileSync(f, "utf8"), /refresh\/extra|extra_choice|extraChoice|extraAction|turnOn|turnOff|extra-read/, f);
  // what oj.mjs sends carries no Origin (lib/agent-token.ts), which the switch refuses
  assert.equal(isOwnPage({ headers: { get: (n) => ({ host: "127.0.0.1:3000", "x-oj-token": "x" })[n.toLowerCase()] ?? null } }), false);
});

test("a refresh that did not work (busy, failed, import broke) plans the next look; one that worked does not", async () => {
  for (const [name, over] of [["busy", { spawn: fakeSpawn(3) }], ["failed", { spawn: fakeSpawn(4) }], ["import broke", { importJobs: async () => { throw new Error("db"); } }]]) {
    const { d } = deps(over);
    const { h, log } = hooks();
    const r = await refreshOnce({ ...d, extra: h });
    assert.equal(r.ok, false, name);
    assert.ok(log.includes("retry"), `${name}: retried at the next look, not in 20 hours`);
  }
  const good = hooks();
  await refreshOnce({ ...deps().d, extra: good.h });
  assert.ok(!good.log.includes("retry"), "all went well: nothing to retry");
});

test("a read where some source failed is not a full success: the problem shows, the data date moves, and the next look is the next hour", () => {
  const part = extraOutcome({ status: "ok", failed: ["workday"], dataAt: "2026-12-15T09:00:00.000Z", sourceAt: "2026-12-15T09:00:00.000Z" }, { extraFails: 0 }, NOW);
  assert.deepEqual([part.extraProblem, part.extraFails, part.extraDueAt], ["partial", 1, NOW]);
  assert.ok(!("extraDataAt" in part), "the data date waits until the jobs are in the library");
  const again = extraOutcome({ status: "ok", failed: ["workday"], dataAt: "2026-12-15T09:00:00.000Z" }, { extraFails: 1 }, NOW);
  assert.equal(again.extraDueAt, NOW + H, "then the usual waits");
  assert.deepEqual(extraOutcome({ status: "ok", failed: [], dataAt: "2026-12-15T09:00:00.000Z" }, { extraFails: 3 }, NOW).extraProblem, null);
});

test("a read that worked but the refresh did not: the wait grows each time, and a partial failure's own wait is not overwritten", () => {
  let st = { extraChoice: "on", extraDueAt: null, extraFails: 0 };
  const waits = [];
  for (let i = 0; i < 8; i++) {
    const p = extraRetryPatch(st, NOW);
    waits.push((p.extraDueAt - NOW) / H);
    st = { ...st, ...p, extraDueAt: null };               // the next read worked again: the plan is used up, the count stays
  }
  assert.deepEqual(waits, [0, 1, 2, 4, 8, 16, 20, 20]);
  assert.equal(extraRetryPatch({ extraChoice: "on", extraDueAt: NOW + 4 * H, extraFails: 3 }, NOW), null, "a wait planned already stays");
  assert.equal(extraRetryPatch({ extraChoice: "off", extraDueAt: null, extraFails: 0 }, NOW), null);
});

test("same page, all AI let go again: the page asks once more (visitDue) and says nothing of 'updated' until the update begins", async () => {
  const { extraLine } = await import("../src/lib/refresh-core.mjs");
  const v = { day: "d", at: 1, why: "ai_stopped", again: null };
  assert.equal(visitDue(v, 5, "d", false, false, true), false, "still stopped: no request");
  assert.equal(visitDue(v, 5, "d", false, false, false), true, "let go: ask again");
  assert.equal(visitDue({ ...v, why: "need" }, 5, "d", false, false, false), false);
  const t = (zh, en) => en;
  const x = { choice: "on", asked: true, phase: null, ever_ok: true, first_done_at: 1, first_added: 3, added: 0, last_added: 0, pending: false, retry_due: false, skipped_today: false,
    retries_today: 0, progress: null, problem: null, source_date: null, ok_at: 1000, ai_stopped: false, cut_short: true };
  assert.equal(extraLine({ note: null, swapped: 0, now: 2000, extra: x }, t), null, "cut short and not stopped: not 'updated'");
  assert.match(extraLine({ note: null, swapped: 0, now: 2000, extra: { ...x, cut_short: false } }, t).text, /up to date|updated/, "a proper end still says so");
});

test("an update stopped while it RAN, all AI let go on the same page: the page notices within the guard's three seconds, asks at once, and never says 'updated' in between", () => {
  // what the page knows, moment by moment: the update's own poll (slow) and the guard's state (every three seconds)
  const x0 = { choice: "on", skipped_today: false, phase: null, cut_short: true, pending: true };
  // the stop: the guard's state says so before the slow poll does
  assert.equal(stoppedNow(false, true), true, "the red bar's state decides, so the R10 line comes at once");
  assert.equal(stoppedNow(true, null), true, "before the guard has answered: the update's own state");
  // the resume: the guard says "not stopped", the slow poll still says stopped (the old view)
  assert.equal(stoppedNow(true, false), false);
  assert.equal(resumeDue(true, stoppedNow(true, false), x0), true, "cut short while it ran: ask again at once (the last look's why was not ai_stopped)");
  assert.equal(resumeDue(true, false, { cut_short: false, pending: true }), true, "stopped while sorting: data waits for the library");
  assert.equal(resumeDue(true, false, { cut_short: false, pending: false }), false, "nothing was cut: nothing to ask");
  assert.equal(resumeDue(false, false, x0), false, "not a resume");
  assert.equal(resumeDue(true, true, x0), false, "still stopped");
  // in between the page says 'picking up', not the generic 'updated just now'
  assert.equal(pickingUp(x0, false, "resumed"), true);
  assert.equal(pickingUp(x0, false, null), true, "before the first answer (a reload): the same");
  assert.equal(pickingUp(x0, true, null), false, "stopped: the stop line says it");
  assert.equal(pickingUp({ ...x0, cut_short: false }, false, "need"), false, "nothing cut: the usual line");
  assert.equal(pickingUp(x0, false, "no_python"), false, "a reason it will not go on: no promise");
  assert.equal(pickingUp({ ...x0, phase: "downloading" }, false, "running"), false, "the bar is shown then");
  // the page uses them
  const src = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "app", "today", "RefreshNote.tsx"), "utf8");
  assert.match(src, /stoppedNow\(!!s\.extra\.ai_stopped, guardS\?\.stopped\)/);
  assert.match(src, /resumeDue\(wasStopped\.current, stoppedEff,[^)]*\)\) \{ void look\(\); void visit\(true\); \}/);
  assert.ok(src.indexOf("pickingUp(x, stoppedEff, lastWhy)") > 0 && src.indexOf("pickingUp(x, stoppedEff, lastWhy)") < src.indexOf("refreshText(note, t), big?.text"), "the 'picking up' line comes before the generic 'updated' line");
});
