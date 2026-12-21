// Background refresh of the job library (web/src/lib/refresh-core.mjs): when it starts, which Python it tries, what the
// pipeline's exit means, and how the "jobs updated" line reads. A fake process stands in for the pipeline: nothing is
// run and nothing goes on the network.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { tFor } from "../src/lib/i18n.ts";
import {
  ageOf, BUILD_ONLY, isPythonShell, NO_PYTHON_RETRY_MS, pythonCandidates, REFRESH_AFTER_MS, refreshBoards, refreshNote, refreshOnce, refreshText, runPipeline, sampleBannerText, swappedCount, swappedText, shouldRefresh, tailOf,
} from "../src/lib/refresh-core.mjs";

const H = 3600_000;
const NOW = Date.UTC(2026, 11, 14, 12);
const base = { now: NOW, onboarded: true, lastSuccessAt: null, running: false, env: {} };

test("when a refresh starts: profile made, never refreshed or older than 20 hours, none running, not switched off", () => {
  assert.equal(shouldRefresh(base).go, true);
  assert.equal(shouldRefresh({ ...base, lastSuccessAt: NOW - 21 * H }).go, true);
  assert.equal(shouldRefresh({ ...base, lastSuccessAt: NOW - 19 * H }).why, "fresh");
  assert.equal(shouldRefresh({ ...base, lastSuccessAt: NOW - REFRESH_AFTER_MS }).go, false);
  assert.equal(shouldRefresh({ ...base, lastSuccessAt: NOW - REFRESH_AFTER_MS - 1 }).go, true);
  assert.equal(shouldRefresh({ ...base, running: true }).why, "running");
  assert.equal(shouldRefresh({ ...base, onboarded: false }).why, "no_profile");
  assert.equal(shouldRefresh({ ...base, env: { OJ_AUTO_REFRESH: "0" } }).why, "switched_off");
  assert.equal(shouldRefresh({ ...base, env: { OJ_AUTO_REFRESH: "1" } }).go, true);
});

test("fetching may start before the profile is complete: the user agreed to it first (onboarding.fetch_jobs = now)", async () => {
  // `onboarded` of shouldRefresh means "may fetch": a complete profile, or the user's yes given at the very start. With the yes and no
  // refresh ever, it starts; without either it waits; the same 20-hour rule applies afterwards.
  assert.deepEqual(shouldRefresh({ ...base, onboarded: true, lastSuccessAt: null }), { go: true, why: "never" });
  assert.equal(shouldRefresh({ ...base, onboarded: false, lastSuccessAt: null }).go, false);
  assert.equal(shouldRefresh({ ...base, onboarded: true, lastSuccessAt: NOW - H }).why, "fresh");
  // the database side of that decision (lib/refresh.ts): either condition lets it fetch, and "later" does not
  const fs = await import("node:fs");
  const src = fs.readFileSync(new URL("../src/lib/refresh.ts", import.meta.url), "utf8");
  assert.match(src, /onboarded_at is not null or onboarding->>'fetch_jobs' = 'now'/);
  assert.doesNotMatch(src, /fetch_jobs. (=|in) .?later/);
});

test("which Python is tried, in order", () => {
  assert.deepEqual(pythonCandidates("win32"), ["py", "python"]);
  assert.deepEqual(pythonCandidates("darwin"), ["python3"]);
  assert.deepEqual(pythonCandidates("linux"), ["python3"]);
});

/** A fake spawn. script: command -> { code, out } or { missing: true }. Records what was started. */
function fakeSpawn(script, calls = []) {
  return (cmd, args, opts) => {
    calls.push({ cmd, args, cwd: opts.cwd });
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = () => {};
    const s = script[cmd] ?? { missing: true };
    setImmediate(() => {
      if (s.missing) return child.emit("error", Object.assign(new Error(`spawn ${cmd} ENOENT`), { code: "ENOENT" }));
      if (s.out) child.stderr.emit("data", s.out);
      child.emit("close", s.code);
    });
    return child;
  };
}
const run = (platform, script, calls) => runPipeline({ spawn: fakeSpawn(script, calls), platform, cwd: "/repo", env: {} });

test("the pipeline is started in the repository root; exit 0 is ok, 1 is offline, others fail with the code", async () => {
  const calls = [];
  assert.equal((await run("linux", { python3: { code: 0 } }, calls)).kind, "ok");
  assert.deepEqual(calls[0], { cmd: "python3", args: ["pipeline/run.py"], cwd: "/repo" });
  assert.equal((await run("linux", { python3: { code: 1 } })).kind, "offline");
  const f = await run("linux", { python3: { code: 4, out: "boom" } });
  assert.deepEqual([f.kind, f.code, f.tail], ["failed", "exit_4", "boom"]);
});

test("exit codes: 2 fails, 3 means another refresh is running (busy), the macOS python3 shell is no_python", async () => {
  const two = await run("linux", { python3: { code: 2, out: "bad args" } });
  assert.deepEqual([two.kind, two.code], ["failed", "exit_2"]);
  assert.equal((await run("linux", { python3: { code: 3, out: "already running" } })).kind, "busy");
  const shell = "xcode-select: note: No developer tools were found, requesting install.";
  assert.equal(isPythonShell(shell), true);
  assert.equal(isPythonShell("The Command Line Developer Tools are required"), true);
  assert.equal(isPythonShell("Traceback: boom"), false);
  for (const code of [1, 2, 0]) {
    const r = await run("darwin", { python3: { code, out: shell } });
    assert.equal(r.kind === "ok" ? "ok" : r.kind, code === 0 ? "ok" : "no_python");
  }
});

test("busy writes no error and no status; no_python waits 24 hours unless the app was just restarted", async () => {
  const st = {};
  const deps = { now: () => NOW, spawn: fakeSpawn({ python3: { code: 3 } }), platform: "linux", cwd: "/repo", env: {},
    state: { set: async (p) => void Object.assign(st, p) }, importJobs: async () => { throw new Error("must not import"); } };
  const r = await refreshOnce(deps);
  assert.deepEqual([r.ok, r.status], [false, "busy"]);
  assert.deepEqual(Object.keys(st), ["lastStartedAt"]);
  const np = { ...base, status: "no_python", lastStartedAt: NOW - 2 * H };
  assert.equal(shouldRefresh(np).why, "no_python_wait");
  assert.equal(shouldRefresh({ ...np, firstCheck: true }).go, true);
  assert.equal(shouldRefresh({ ...np, lastStartedAt: NOW - NO_PYTHON_RETRY_MS - 1 }).go, true);
  assert.equal(shouldRefresh({ ...np, status: "offline" }).go, true);
});

test("Windows tries py, then python; with neither it is no_python and nothing crashes", async () => {
  const calls = [];
  assert.equal((await run("win32", { python: { code: 0 } }, calls)).kind, "ok");
  assert.deepEqual(calls.map((c) => c.cmd), ["py", "python"]);
  const none = await run("win32", {});
  assert.deepEqual([none.kind, none.code], ["no_python", "no_python"]);
  assert.equal((await run("linux", {})).kind, "no_python");
  // a spawn that throws instead of emitting an error is the same
  const thrower = () => { throw Object.assign(new Error("nope"), { code: "ENOENT" }); };
  assert.equal((await runPipeline({ spawn: thrower, platform: "linux", cwd: "/repo" })).kind, "no_python");
});

test("only the last lines of the output are kept", () => {
  const long = Array.from({ length: 100 }, (_, i) => `line ${i}`).join("\n");
  const t = tailOf(long);
  assert.equal(t.split("\n").length, 8);
  assert.ok(t.endsWith("line 99"));
  assert.ok(tailOf("x".repeat(5000)).length <= 1200);
});

test("a refresh: the file is imported only after a clean exit, and the state says how it ended", async () => {
  const mk = (script, imp) => {
    const st = {};
    let imports = 0;
    return { st, get imports() { return imports; }, deps: {
      now: () => NOW, spawn: fakeSpawn(script), platform: "linux", cwd: "/repo", env: {},
      state: { set: async (p) => void Object.assign(st, p) },
      importJobs: async () => { imports++; return imp ? imp() : { imported: 5, closed: 2 }; },
    } };
  };
  const ok = mk({ python3: { code: 0 } });
  assert.equal((await refreshOnce(ok.deps)).ok, true);
  assert.deepEqual([ok.st.status, ok.st.lastSuccessAt, ok.st.imported, ok.st.closed, ok.st.lastStartedAt], ["ok", NOW, 5, 2, NOW]);
  const off = mk({ python3: { code: 1 } });
  await refreshOnce(off.deps);
  assert.deepEqual([off.st.status, off.st.errorCode, off.imports, off.st.lastSuccessAt], ["offline", "offline", 0, undefined]);
  const bad = mk({ python3: { code: 0 } }, () => { throw Object.assign(new Error("An import is already running."), { code: "busy" }); });
  await refreshOnce(bad.deps);
  assert.deepEqual([bad.st.status, bad.st.errorCode, bad.st.lastSuccessAt], ["failed", "import_busy", undefined]);
  const none = mk({});
  await refreshOnce(none.deps);
  assert.equal(none.st.status, "no_python");
});

test("how old the jobs are: just now, hours, then days from 48 hours", () => {
  assert.deepEqual(ageOf(NOW - 59 * 60_000, NOW), { unit: "now", n: 0 });
  assert.deepEqual(ageOf(NOW - 1 * H, NOW), { unit: "hours", n: 1 });
  assert.deepEqual(ageOf(NOW - 3 * H - 1000, NOW), { unit: "hours", n: 3 });
  assert.deepEqual(ageOf(NOW - 47 * H, NOW), { unit: "hours", n: 47 });
  assert.deepEqual(ageOf(NOW - 48 * H, NOW), { unit: "days", n: 2 });
  assert.deepEqual(ageOf(NOW - 80 * H, NOW), { unit: "days", n: 3 });
  assert.deepEqual(ageOf(NOW + H, NOW), { unit: "now", n: 0 });
});

test("the line: the age, an update in progress, and each failure in plain words", () => {
  const zh = tFor("zh");
  const en = tFor("en");
  const line = (s, t = zh) => refreshText(refreshNote({ running: false, lastSuccessAt: null, status: null, ...s }, NOW), t);
  assert.equal(line({ lastSuccessAt: NOW - 3 * H, status: "ok" }), "岗位库更新于 3 小时前");
  assert.equal(line({ lastSuccessAt: NOW - 3 * H, status: "ok" }, en), "Jobs updated 3 hours ago");
  assert.equal(line({ lastSuccessAt: NOW - 1 * H }, en), "Jobs updated 1 hour ago");
  assert.equal(line({ lastSuccessAt: NOW - 10 * 60_000 }), "岗位库更新于刚刚");
  assert.equal(line({ lastSuccessAt: NOW - 50 * H }), "岗位库更新于 2 天前");
  assert.equal(line({ lastSuccessAt: NOW - 3 * H, running: true }), "岗位库更新于 3 小时前 · 正在后台更新…");
  assert.equal(line({ running: true }), "正在后台准备岗位…");
  assert.match(line({ lastSuccessAt: NOW - 3 * H, status: "no_python" }), /没找到 Python.*刷新岗位/);
  assert.match(line({ lastSuccessAt: NOW - 3 * H, status: "offline" }), /没连上网，会再试/);
  assert.match(line({ lastSuccessAt: NOW - 3 * H, status: "failed" }), /没成功，会再试/);
  assert.match(line({ status: "offline" }), /^上次自动更新没连上网/);
  assert.match(line({ status: "failed" }, en), /did not work/);
  // nothing to say: never refreshed, nothing running, no failure (for example the switch is off)
  assert.equal(line({}), "");
  // while it runs again, the old failure is not repeated
  assert.ok(!line({ lastSuccessAt: NOW - 3 * H, status: "offline", running: true }).includes("没连上网"));
});

test("the sample banner: with automatic refresh on it does not send the user to their AI; only off or a failed try does", () => {
  const zh = tFor("zh");
  const en = tFor("en");
  const on = { auto: true, status: null, onboarded: true };
  assert.doesNotMatch(sampleBannerText(on, zh), /刷新岗位/);
  assert.match(sampleBannerText(on, zh), /约 15 分钟|大约需要 15 分钟/);
  assert.doesNotMatch(sampleBannerText(on, en), /refresh jobs/);
  assert.match(sampleBannerText(on, en), /about 15 minutes/);
  assert.doesNotMatch(sampleBannerText({ ...on, status: "ok" }, zh), /刷新岗位/);
  assert.match(sampleBannerText({ ...on, onboarded: false }, zh), /建好档案/);
  assert.doesNotMatch(sampleBannerText({ ...on, onboarded: false }, zh), /刷新岗位/);
  for (const status of ["no_python", "offline", "failed"]) {
    assert.match(sampleBannerText({ ...on, status }, zh), /刷新岗位/);
    assert.match(sampleBannerText({ ...on, status }, en), /refresh jobs/);
  }
  assert.match(sampleBannerText({ ...on, auto: false }, zh), /刷新岗位/);
  assert.match(sampleBannerText({ ...on, auto: false }, en), /refresh jobs/);
});

test("exit 1 with 'every board refused' is failed (boards_refused), not offline; plain exit 1 stays offline", async () => {
  for (const out of ["every board refused the automatic read", "全部招聘页都拒绝了自动读取"]) {
    const r = await run("linux", { python3: { code: 1, out } });
    assert.deepEqual([r.kind, r.code], ["failed", "boards_refused"]);
  }
  assert.equal((await run("linux", { python3: { code: 1, out: "no network" } })).kind, "offline");
  const note = refreshNote({ running: false, lastSuccessAt: null, status: "failed", code: "boards_refused" }, NOW);
  assert.match(refreshText(note, tFor("zh")), /拒绝了自动读取/);
  assert.match(refreshText(note, tFor("en")), /refused/);
  assert.doesNotMatch(refreshText(refreshNote({ running: false, lastSuccessAt: null, status: "failed", code: "exit_4" }, NOW), tFor("zh")), /拒绝/);
  assert.match(sampleBannerText({ auto: true, status: "failed", code: "boards_refused", onboarded: true }, tFor("zh")), /拒绝了自动读取/);
});

/** refreshBoards with stand-ins: notes = what run.py says while it reads, then its answer. */
function halves({ notes = [], answer = { kind: "ok", tail: "" }, earlyMs = 5, buildMs = 0, built = { ok: true, status: "ok", imported: 3, closed: 0 }, hold = 0 }) {
  const st = {}, builds = [], shown = [];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const p = refreshBoards({
    now: () => NOW, state: { set: async (x) => void Object.assign(st, x) }, earlyMs, onBoards: (b) => shown.push(b && { ...b }),
    read: async (note) => { for (const n of notes) note(n); await wait(hold); return answer; },
    build: async (o) => { builds.push(o); await wait(buildMs); return built; },
  });
  return { p, st, builds, shown };
}

test("reading the boards and putting jobs in are two halves: when only slow boards are left, what is there goes in first, and once more at the end", async () => {
  const waiting = { part: "waiting", done: 6760, total: 6770, names: ["Slowpoke Labs", 7, "Quillstone", "Harbor", "Fernwick"] };
  const slow = halves({ notes: [{ part: "boards", done: 6700, total: 6770 }, waiting, { ...waiting, done: 6765 }], hold: 60 });
  const r = await slow.p;
  assert.deepEqual(slow.builds, [{ boardsRead: false }, { boardsRead: true, before: { imported: 3 } }], "one early build, then the whole one, which counts both");
  assert.equal(r.ok, true);
  const w = slow.shown.find((b) => b?.waiting === 10);
  assert.deepEqual([w.names, w.early, w.reading], [["Slowpoke Labs", "Quillstone", "Harbor"], false, true]);
  assert.ok(slow.shown.some((b) => b?.early && b.waiting === 5), "the page is told that jobs are in already");
  assert.equal(slow.shown.at(-1), null);
  // quick enough: one build only
  const quick = halves({ notes: [waiting], earlyMs: 500 });
  await quick.p;
  assert.deepEqual(quick.builds, [{ boardsRead: true, before: undefined }]);
  // the early build is still running when the reading ends: the last one waits for it
  const over = halves({ notes: [waiting], hold: 20, buildMs: 60 });
  await over.p;
  assert.equal(over.builds.length, 2);
});

test("a reading that failed builds nothing, says why, and does not count as a refresh; busy says nothing", async () => {
  const off = halves({ answer: { kind: "offline", code: "offline", tail: "x" } });
  assert.equal((await off.p).status, "offline");
  assert.deepEqual([off.builds, off.st.status, off.st.errorCode, off.st.lastSuccessAt], [[], "offline", "offline", undefined]);
  const busy = halves({ answer: { kind: "busy", code: "busy", tail: "" } });
  assert.equal((await busy.p).status, "busy");
  assert.deepEqual([busy.builds, busy.st.status], [[], undefined]);
  // a build before the boards were read: the jobs count, the time of the last refresh does not move
  const st = {}, calls = [];
  const r = await refreshOnce({ now: () => NOW, spawn: fakeSpawn({ python3: { code: 0 } }, calls), platform: "linux", cwd: "/repo", env: {}, args: BUILD_ONLY, boardsRead: false,
    state: { set: async (p) => void Object.assign(st, p) }, importJobs: async () => ({ imported: 5, closed: 0 }) });
  assert.deepEqual([r.ok, st.status, st.imported, "lastSuccessAt" in st], [true, "ok", 5, false]);
  assert.deepEqual(calls[0].args, ["pipeline/run.py", "--build-only"]);
});

test("the line says how far the reading is and which companies it waits for", () => {
  const zh = tFor("zh"), en = tFor("en");
  const b = { done: 1200, total: 6770, waiting: 0, names: [], early: false, reading: true };
  const line = (boards, t = zh, last = NOW - 21 * H) => refreshText(refreshNote({ running: true, lastSuccessAt: last, status: "ok", boards }, NOW), t);
  assert.equal(line(b), "岗位库更新于 21 小时前 · 正在后台更新：已读 1,200 / 6,770 家公司的招聘页");
  const w = { ...b, done: 6758, waiting: 12, names: ["Slowpoke Labs", "Quillstone"] };
  assert.match(line(w), /还在等 12 家回得慢的招聘页（Slowpoke Labs、Quillstone 等），等不到就先跳过，下次再读$/);
  assert.match(line({ ...w, early: true }), /其他公司的岗位已经放进来了$/);
  assert.match(line({ ...w, waiting: 1, names: ["Slowpoke Labs"] }, en), /waiting for 1 slow career page \(Slowpoke Labs\)/);
  assert.match(line({ ...b, done: 6770, reading: false }), /招聘页读完了，正在整理/);
  assert.match(line(b, zh, null), /^正在后台准备岗位：已读 1,200/);
  assert.equal(line({ ...b, done: null, total: null }), "岗位库更新于 21 小时前 · 正在后台更新…", "no number, no guess");
});

test("the 'real jobs are ready' line shows for half an hour after the swap, with the count", () => {
  assert.equal(swappedCount({ swapped: 6, swappedAt: NOW - 10 * 60_000 }, NOW), 6);
  assert.equal(swappedCount({ swapped: 6, swappedAt: NOW - 31 * 60_000 }, NOW), 0);
  assert.equal(swappedCount({ swapped: 0, swappedAt: NOW }, NOW), 0);
  assert.equal(swappedCount({}, NOW), 0);
  assert.match(swappedText(6, tFor("zh")), /6 个真实岗位/);
  assert.match(swappedText(1, tFor("en")), /1 real job\b(?!s)/);
});
