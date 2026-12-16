// How the extra jobs fit into the refresh (web/src/lib/refresh-core.mjs, page-read.ts, same-origin.ts) with fakes: no
// network, no database, no process. A refresh without the switch never touches the extra jobs; a failing reader never
// stops the refresh that was there before.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { tFor } from "../src/lib/i18n.ts";
import { isLinkedInUrl, fetchHtml, UA } from "../src/lib/page-read.ts";
import { isOwnPage } from "../src/lib/same-origin.ts";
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
const hooks = (o = {}) => {
  const log = [];
  return { log, h: {
    enabled: async () => o.on !== false,
    read: async () => { log.push("read"); if (o.throws) throw new Error("boom"); return o.answer ?? { status: "ok", dataAt: "2026-12-15T09:00:00.000Z", sourceAt: "2026-12-15T09:00:00.000Z" }; },
    phase: async (p) => void log.push(`phase:${p}`),
    noted: async (a) => void log.push(`noted:${a.status}`),
    imported: async (a, n) => void log.push(`imported:${a.status}:${n.imported}`),
  } };
};

test("never asked (or off): the reader is not started, the refresh is what it always was", async () => {
  const { d, calls } = deps();
  const { h, log } = hooks({ on: false });
  const r = await refreshOnce({ ...d, extra: h });
  assert.ok(!log.includes("read"), "the reader was never started");
  assert.equal(r.ok, true);
  assert.deepEqual(calls[0], { cmd: "python3", args: ["pipeline/run.py"] });
  const none = await refreshOnce(deps().d);                               // no extra at all
  assert.equal(none.ok, true);
});

test("switched on: the reader goes first, then the pipeline, then the import, then the note", async () => {
  const { d, calls } = deps();
  const { h, log } = hooks();
  const r = await refreshOnce({ ...d, extra: h });
  assert.equal(r.ok, true);
  assert.deepEqual(log, ["phase:downloading", "read", "noted:ok", "phase:merging", "imported:ok:5", "phase:null"]);
  assert.equal(calls.length, 1);
});

test("the reader failing, crashing or being offline never stops the refresh", async () => {
  for (const o of [{ throws: true }, { answer: { status: "failed", code: "timeout" } }, { answer: { status: "offline", code: "network" } }, { answer: { status: "stale" } }]) {
    const { d, calls } = deps();
    const { h, log } = hooks(o);
    const r = await refreshOnce({ ...d, extra: h });
    assert.equal(r.ok, true, JSON.stringify(o));
    assert.equal(calls.length, 1, "the pipeline ran");
    assert.ok(log.at(-1) === "phase:null");
  }
  // a hook that itself breaks is no reason to skip the pipeline either
  const { d, calls } = deps();
  const bad = { ...hooks().h, phase: async () => { throw new Error("db down"); } };
  const r = await refreshOnce({ ...d, extra: bad });
  assert.equal(calls.length, 1);
  assert.equal(r.ok, true);
});

test("a failing pipeline is the old failure: the extra jobs are not counted as in", async () => {
  const { d } = deps({ spawn: fakeSpawn(4) });
  const { h, log } = hooks();
  const r = await refreshOnce({ ...d, extra: h });
  assert.equal(r.ok, false);
  assert.ok(!log.some((l) => l.startsWith("imported")));
  assert.equal(log.at(-1), "phase:null");
});

test("switched off while the reader was working: what it brought is thrown away", async () => {
  const { d } = deps();
  let calls = 0, discarded = false;
  const { h, log } = hooks();
  const extra = { ...h, enabled: async () => ++calls === 1, discard: async () => { discarded = true; } };
  const r = await refreshOnce({ ...d, extra });
  assert.equal(r.ok, true);
  assert.equal(discarded, true);
  assert.ok(!log.some((l) => l.startsWith("noted") || l.startsWith("imported")));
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
  assert.deepEqual(ok, { extraSourceAt: Date.parse("2026-12-15T09:00:00.000Z"), extraProblem: null, extraDueAt: null, extraDataAt: Date.parse("2026-12-15T09:00:00.000Z") });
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

// ---------------------------------------------------------------- the line (design section 4)
const t = tFor("zh"), te = tFor("en");
const view = (o = {}) => ({ choice: "on", phase: null, ever_ok: false, first_done_at: null, first_added: null, problem: null, data_date: null, source_date: null, ...o });
const line = (o, s = {}, tt = t) => extraLine({ note: null, swapped: 0, extra: view(o), now: NOW, ...s }, tt, (d) => d.slice(5).replace("-", "/"));

test("the status line: the first time goes queued, downloading, merging, done; problems read as the design says", () => {
  assert.equal(line({ choice: null }), null);
  assert.equal(line({ choice: "off" }), null);
  assert.equal(line({}), null, "on, nothing to say");
  assert.deepEqual(["queued", "downloading", "merging"].map((p) => line({ phase: p }).id), ["S1", "S2", "S3"]);
  assert.ok(["queued", "downloading", "merging"].every((p) => line({ phase: p }).tone === "blue"));
  const done = line({ ever_ok: true, first_done_at: NOW - 5 * 60_000, first_added: 8600 });
  assert.deepEqual([done.id, done.tone, done.search], ["S4", "green", true]);
  assert.match(done.text, /多了 8600 个/);
  assert.match(line({ ever_ok: true, first_done_at: NOW - 5 * 60_000, first_added: 1 }, {}, te).text, /1 job added/);
  const none = line({ ever_ok: true, first_done_at: NOW - 5 * 60_000, first_added: 0 });
  assert.deepEqual([none.id, none.tone, none.append], ["S5", "gray", true]);
  assert.equal(line({ ever_ok: true, first_done_at: NOW - 31 * 60_000, first_added: 9 }), null, "after half an hour only the usual line");
  assert.equal(line({ problem: "failed" }).id, "S7");
  assert.equal(line({ ever_ok: true, problem: "failed", data_date: "2026-12-14" }).id, "S8");
  assert.match(line({ ever_ok: true, problem: "failed", data_date: "2026-12-14" }).text, /12\/14/);
  assert.equal(line({ problem: "stale", source_date: "2026-12-10" }).id, "S10");
  assert.equal(line({ ever_ok: true, problem: "stale", source_date: "2026-12-10" }).id, "S9");
  assert.deepEqual(["", "ever"].map((x) => line({ ever_ok: !!x, problem: "format" }).id), ["S11", "S11"]);
  assert.match(line({ problem: "format" }, {}, te).text, /changed its format/);
});

test("a read that did not work never shows 'being added'; a retry under way shows 'downloading' over an old problem", async () => {
  for (const p of ["failed", "stale", "format"]) {
    assert.notEqual(line({ phase: "merging", problem: p, source_date: "2026-12-10" })?.id, "S3", p);
    assert.equal(line({ phase: "merging", problem: p, source_date: "2026-12-10" })?.id, { failed: "S7", stale: "S10", format: "S11" }[p]);
    assert.equal(line({ phase: "queued", problem: p, source_date: "2026-12-10" })?.id === "S1", false);
    assert.equal(line({ phase: "downloading", problem: p })?.id, "S2", "a retry is under way");
  }
  assert.equal(line({ phase: "merging" }).id, "S3");
  // the refresh itself: after a failed or stale read the phase goes to null, not merging
  for (const answer of [{ status: "failed", code: "timeout" }, { status: "offline" }, { status: "stale" }, { status: "failed", format: true }]) {
    const { d } = deps();
    const { h, log } = hooks({ answer });
    await refreshOnce({ ...d, extra: h });
    assert.ok(!log.includes("phase:merging"), JSON.stringify(answer));
  }
  const { d } = deps();
  const { h, log } = hooks();
  await refreshOnce({ ...d, extra: h });
  assert.ok(log.includes("phase:merging"), "a read that worked does");
});

test("the status line: what has the floor first: the samples swap, a problem with the whole library, an update running", () => {
  assert.equal(line({ phase: "downloading" }, { swapped: 5 }), null);
  assert.equal(line({ phase: "downloading" }, { note: { problem: "offline", running: false } }), null, "the same cause is not said twice");
  assert.equal(line({ ever_ok: true, problem: "failed" }, { note: { problem: null, running: true } }), null, "the usual 'updating' line comes before an old problem");
  assert.equal(line({ phase: "downloading" }, { note: { problem: null, running: true } }).id, "S2", "the first time's progress comes before it");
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

test("a read that worked but a refresh that did not (busy, failed, import broke) plans the next hourly look; a read that did not work leaves its own plan", async () => {
  const withRetry = (o = {}) => { const x = hooks(o); x.h.retry = async () => void x.log.push("retry"); return x; };
  for (const [name, over] of [["busy", { spawn: fakeSpawn(3) }], ["failed", { spawn: fakeSpawn(4) }], ["import broke", { importJobs: async () => { throw new Error("db"); } }]]) {
    const { d } = deps(over);
    const { h, log } = withRetry();
    const r = await refreshOnce({ ...d, extra: h });
    assert.equal(r.ok, false, name);
    assert.ok(log.includes("retry"), `${name}: retried at the next look, not in 20 hours`);
  }
  const good = withRetry();
  await refreshOnce({ ...deps().d, extra: good.h });
  assert.ok(!good.log.includes("retry"), "all went well: nothing to retry");
  const bad = withRetry({ answer: { status: "failed", code: "timeout" } });
  await refreshOnce({ ...deps({ spawn: fakeSpawn(4) }).d, extra: bad.h });
  assert.ok(!bad.log.includes("retry"), "the read itself failed: its own back-off decides");
});

test("a read where some source failed is not a full success: the problem shows, the data date moves, and the next look is the next hour", () => {
  const part = extraOutcome({ status: "ok", failed: ["workday"], dataAt: "2026-12-15T09:00:00.000Z", sourceAt: "2026-12-15T09:00:00.000Z" }, { extraFails: 0 }, NOW);
  assert.deepEqual([part.extraProblem, part.extraFails, part.extraDueAt], ["partial", 1, NOW]);
  assert.equal(part.extraDataAt, Date.parse("2026-12-15T09:00:00.000Z"));
  const again = extraOutcome({ status: "ok", failed: ["workday"], dataAt: "2026-12-15T09:00:00.000Z" }, { extraFails: 1 }, NOW);
  assert.equal(again.extraDueAt, NOW + H, "then the usual waits");
  assert.deepEqual(extraOutcome({ status: "ok", failed: [], dataAt: "2026-12-15T09:00:00.000Z" }, { extraFails: 3 }, NOW).extraProblem, null);
});

test("the status line for a partial read: first time S12 (never 'done'), later S13 after the usual line, a problem hides 'done' within the half hour", () => {
  const en = tFor("en"), zh = (a) => a;
  const x = (o) => ({ choice: "on", phase: null, ever_ok: true, first_done_at: null, first_added: null, problem: "partial", data_date: "2026-12-15", source_date: "2026-12-15", ...o });
  const L = (o, t = zh) => extraLine({ note: null, now: NOW, swapped: 0, extra: x(o) }, t);
  // the first time only some companies came: S12, though ever_ok is true and 900 jobs are in
  const s12 = L({});
  assert.deepEqual([s12.id, s12.tone, s12.append], ["S12", "blue", false]);
  assert.equal(s12.text, "大公司岗位先补上了一部分，还有些公司这次没下载到，会再试。");
  assert.equal(L({}, en).text, "Some big-company jobs are in. Some companies did not download this time; we'll try again.");
  assert.equal(L({ phase: "downloading" }).id, "S2", "a retry under way says downloading");
  // done once before (a real timestamp, within the half hour): the problem is shown, not 'done'
  const later = L({ first_done_at: NOW - 60_000, first_added: 900 });
  assert.deepEqual([later.id, later.append], ["S13", true]);
  assert.equal(later.text, "部分大公司这次没更新到，会再试");
  assert.equal(L({ first_done_at: NOW - 60_000, first_added: 900 }, en).text, "some big companies did not update this time; we'll try again");
  for (const problem of ["failed", "partial"]) assert.ok(!["S4", "S5"].includes(L({ first_done_at: NOW - 60_000, first_added: 900, problem }).id), problem);
  assert.equal(L({ first_done_at: NOW - 60_000, first_added: 900, problem: null }).id, "S4", "no problem: done, as before");
  // a full failure keeps S7 / S8
  assert.equal(L({ ever_ok: false, problem: "failed" }).id, "S7");
  // the minutes the jobs of a partial first read are put into the library: S3, with or without "ever ok"
  assert.equal(L({ ever_ok: false, phase: "merging" }).id, "S3");
  assert.equal(L({ ever_ok: false, phase: "merging", problem: "partial" }).id, "S3");
  assert.equal(L({ phase: "merging" }).id, "S3");
  assert.equal(L({ ever_ok: false, problem: "partial" }), null, "nothing is in yet: nothing to say");
  // the retry after a partial first read worked: the problem is cleared at once and the jobs are being put in: S3, not nothing
  assert.equal(L({ problem: null, phase: "merging" }).id, "S3");
  assert.equal(L({ problem: null, phase: "downloading" }).id, "S2");
  assert.equal(L({ problem: "failed" }).id, "S8", "a later full failure, not done once yet: the update line");
  // old data with no date of its own says so without one
  const noDate = L({ ever_ok: false, problem: "stale", source_date: null });
  assert.ok(noDate.id === "S10" && !/今天|undefined|null/.test(noDate.text), noDate.text);
  assert.ok(!/stopped at/.test(L({ ever_ok: true, problem: "stale", source_date: null }, en).text));
  assert.equal(L({ problem: "failed" }).id, "S8");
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
