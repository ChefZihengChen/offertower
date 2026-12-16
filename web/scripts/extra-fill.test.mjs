// The big-company jobs fill themselves in (web/src/lib/extra-fill.ts): nothing is asked of the source until a page has shown
// its pop-up; the steps, the numbers, "not today" in each step, "continue", the quiet switch and the automatic retries. A fake
// server answers like storage.stapply.ai; a fake process stands in for run.py and a fake function for the import: no internet,
// nothing is written to pipeline/out or pipeline/.work. Run with `npm test`.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { files, iso, parquet, server, sourcesFile, tmp, NOW } from "./extra-fixture.mjs";
import { loadMatch } from "./match-load.mjs";
import { refreshOnce } from "../src/lib/refresh-core.mjs";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const sqlFiles = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
const pg = await PGlite.create({ extensions: { pg_trgm } });
for (const f of sqlFiles) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
await loadMatch(rows);

const work = fs.mkdtempSync(path.join(os.tmpdir(), "oj-fill-work-"));
const out = fs.mkdtempSync(path.join(os.tmpdir(), "oj-fill-out-"));
process.env.OJ_PIPELINE_WORK = work;
process.env.OJ_PIPELINE_OUT = out;
delete process.env.OJ_AUTO_REFRESH;
const f = files();
const srv = await server({ files: { workday: parquet(f.workday), amazon: parquet(f.amazon) }, generatedAt: iso(NOW - 3600e3) });
const cfg = tmp("fill-src");
process.env.OJ_EXTRA_SOURCES_FILE = sourcesFile(cfg);
process.env.OJ_EXTRA_BASE = srv.base;
process.env.OJ_EXTRA_NOW = String(NOW);
after(async () => { await srv.close(); });

const X = await import("../src/lib/extra.ts");
const S = await import("../src/lib/refresh-state.ts");
const F = await import("../src/lib/extra-fill.ts");
const g = globalThis;
const UID = "00000000-0000-4000-8000-0000000000f1";
await rows("insert into auth.users (id, email) values ($1, 'me@demo.local')", [UID]);
await rows("insert into profiles (user_id) values ($1) on conflict do nothing", [UID]);
const profile = (notice = true) => rows("update profiles set onboarded_at = now(), timezone = 'America/Los_Angeles', onboarding = $1::jsonb", [JSON.stringify(notice ? { notice_read_at: "2026-12-01T00:00:00Z" } : {})]);
await profile();
const parquetAsks = () => srv.log.filter((l) => l.path.endsWith(".parquet")).length;
const manifestAsks = () => srv.log.filter((l) => l.path.endsWith("manifest.json")).length;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const t0 = Date.now(); while (!(await fn())) { if (Date.now() - t0 > ms) throw new Error("timed out"); await sleep(20); } };
const idle = () => until(() => !g.__extraJob);
const today = () => X.dateIn(Date.now(), "America/Los_Angeles");
const reset = async (patch = {}) => {
  await rows("delete from refresh_state");
  await S.writeState({ status: "ok", lastSuccessAt: Date.now() - 3600_000, ...patch });
  g.__extraClaim = null; g.__extraPeek = null; g.__extraWatchAt = undefined;
};

// the fake pipeline process and import
let runs = 0, imports = 0, runMs = 0, importNew = 4;
const fakeSpawn = () => {
  runs++;
  const c = new EventEmitter();
  c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {};
  const lines = ['@@oj-progress {"part": "boards", "done": 0, "total": 2}', '@@oj-progress {"part": "boards", "done": 2, "total": 2}', '@@oj-progress {"part": "merge"}',
    '@@oj-progress {"part": "filter", "done": 500, "total": 1100}', '@@oj-progress {"part": "filter", "done": 1100, "total": 1100}', '@@oj-progress {"part": "write"}'];
  void (async () => {
    for (const l of lines) { await sleep(runMs / lines.length); c.stdout.emit("data", l + "\n"); }
    c.emit("close", 0);
  })();
  return c;
};
F.seams.spawn = fakeSpawn;
F.seams.importJobs = async (note) => {
  imports++;
  const st = await S.readState();
  // the real importer leaves the outside rows out when "not today" is set
  const skipped = st.extraSkipUntil != null && st.extraSkipUntil > Date.now();
  note({ part: "import", done: 10, total: 100 }); await sleep(30); note({ part: "import", done: 100, total: 100 }); note({ part: "index", done: null, total: null });
  return { imported: 7, closed: 0, extra_new: skipped ? 0 : importNew };
};

/** Watch the progress while a download runs: every distinct value seen. */
function watch() {
  const seen = [];
  const t = setInterval(() => { const p = g.__extraProgress; if (p && JSON.stringify(seen.at(-1)) !== JSON.stringify(p)) seen.push({ ...p }); }, 10);
  return { seen, stop: () => clearInterval(t) };
}

test("nothing is asked of the source before a page has shown the pop-up: no profile, notice unread, first batch not in, off, no Python, not today", async () => {
  await reset({ lastSuccessAt: null });
  assert.deepEqual([(await F.visit()).why], ["first_batch"], "a new user: not before the first real batch");
  await reset({ swapped: 5, swappedAt: Date.now() });
  assert.equal((await F.visit()).why, "first_batch", "the green line of the first batch has the floor");
  await reset();
  await profile(false);
  assert.equal((await F.visit()).why, "notice");
  await profile();
  await reset({ extraChoice: "off" });
  assert.deepEqual([(await F.visit()).show, (await F.visit()).why], ["none", "off"]);
  await reset({ status: "no_python" });
  assert.equal((await F.visit()).why, "no_python");
  assert.deepEqual(await F.shown(), { ok: true, started: false, reason: "no_python" });
  await reset({ extraSkipUntil: Date.now() + 3600_000 });
  assert.equal((await F.visit()).why, "skipped_today");
  process.env.OJ_AUTO_REFRESH = "0";
  await reset();
  assert.equal((await F.visit()).why, "auto_off");
  delete process.env.OJ_AUTO_REFRESH;
  await rows("update profiles set onboarded_at = null");
  assert.equal((await F.visit()).why, "no_profile");
  await profile();
  assert.equal(srv.log.length, 0, "not one request to the source in all of this");
  assert.equal(g.__extraJob ?? null, null);
});

test("the pop-up flow: opening Today only reads the list file; the download starts when the page says 'shown', in the first tab only; the steps and numbers are real and never go back", async () => {
  await reset();                                                    // never asked: counts as on
  runMs = 300;
  const v = await F.visit();
  assert.deepEqual([v.show, v.why, v.offer.need, v.offer.first, v.offer.approx_mb, v.offer.offline], ["modal", "need", true, true, 200, false]);
  assert.deepEqual(srv.log.map((l) => l.path), ["/jobs/v1/manifest.json"], "before the pop-up: only the list file");
  assert.equal(g.__extraJob ?? null, null, "the pop-up is not on the screen yet: nothing downloads");
  await F.visit();
  assert.equal(manifestAsks(), 1, "a second look within minutes does not ask again");
  const w = watch();
  const [a, b] = await Promise.all([F.shown(), F.shown()]);
  assert.deepEqual([a.started, b.started].sort(), [false, true], "two tabs: one starts it");
  assert.equal((await F.visit()).show, "bar", "the other tab shows the small bar");
  await idle();
  w.stop();
  const steps = w.seen.map((p) => `${p.step}:${p.part}`);
  for (const must of ["download:look", "download:jobs", "sort:boards", "sort:merge", "sort:filter", "import:bytes"]) assert.ok(steps.includes(must), `${must} was seen: ${steps.join(" ")}`);
  const order = ["download:look", "download:jobs", "sort:wait", "sort:boards", "sort:merge", "sort:filter", "sort:write", "import:bytes", "import:index"];
  const idx = steps.map((s) => order.indexOf(s));
  assert.deepEqual(idx, [...idx].sort((x, y) => x - y), "the parts come in this order, never back");
  for (const part of ["download:jobs", "sort:boards", "sort:filter", "import:bytes"]) {
    const d = w.seen.filter((p) => `${p.step}:${p.part}` === part && p.done != null).map((p) => p.done);
    assert.deepEqual(d, [...d].sort((x, y) => x - y), `${part} never goes back`);
  }
  const jobsNotes = w.seen.filter((p) => p.part === "jobs");
  assert.ok(jobsNotes.every((p) => p.total === jobsNotes[0].total && p.unit === "jobs"), "the number of texts is known and stays");
  assert.ok(w.seen.find((p) => p.part === "filter").total === 1100 && w.seen.find((p) => p.part === "bytes").unit === "bytes");
  const st = await S.readState();
  assert.equal(runs, 1);
  assert.equal(imports, 1);
  assert.deepEqual([st.extraPendingAt, st.extraAdded, st.extraPromptDay, st.extraProblem], [null, 4, today(), null]);
  assert.equal(X.dateIn(st.extraDataAt, "UTC"), "2026-12-15", "the data date is set once the jobs are in the library");
  assert.ok(st.extraBytes > 1000, "the bytes really fetched are kept");
  assert.ok(fs.existsSync(path.join(work, "extra", "jobs.jsonl.gz")) && !fs.existsSync(path.join(work, "extra.next")), "moved in, nothing left beside");
  assert.equal((await F.visit()).why, "prompted_today", "once a day");
  const view = (await X.extraView(st, { running: false, auto: true, now: Date.now(), swapped: 0 }));
  assert.deepEqual([view.phase, view.progress, view.added, view.pending], [null, null, 4, false]);
});

test("another day, the source has not changed: nothing is shown, nothing downloaded, no pipeline run, no import (even if a page insists)", async () => {
  await S.writeState({ extraPromptDay: "2020-01-01" });
  g.__extraClaim = null;
  const [r0, i0, p0] = [runs, imports, parquetAsks()];
  const v = await F.visit();
  assert.deepEqual([v.show, v.why, v.offer.need], ["none", "up_to_date", false]);
  assert.equal((await F.shown()).started, true, "(a page that insists)");
  await idle();
  assert.deepEqual([runs, imports, parquetAsks()], [r0, i0, p0], "it ended at once: no run.py, no re-import, no download");
  assert.ok((await S.readState()).extraSourceAt != null);
});

test("another day, the source published again: the pop-up says about 100 MB; 'no pop-up each day' starts at once with the bar only", async () => {
  srv.generatedAt = iso(NOW - 1800e3);
  await S.writeState({ extraPromptDay: "2020-01-01" });
  g.__extraClaim = null; g.__extraPeek = null;
  const v = await F.visit();
  assert.deepEqual([v.show, v.offer.first, v.offer.approx_mb], ["modal", false, 100]);
  await F.setQuiet(true);
  g.__extraPeek = null;
  const [r0, i0] = [runs, imports];
  runMs = 60;
  const q = await F.visit();
  assert.deepEqual([q.show, q.why], ["bar", "quiet"]);
  assert.ok(g.__extraJob, "started without a pop-up");
  await idle();
  assert.deepEqual([runs - r0, imports - i0], [1, 1]);
  assert.equal(X.dateIn((await S.readState()).extraDataAt, "UTC"), "2026-12-15");
  await F.setQuiet(false);
  assert.equal((await S.readState()).extraQuiet, false);
});

test("not today while downloading: the download stops at once, the half file goes, nothing is sorted; tomorrow it starts from scratch; 'continue' needs no new pop-up", async () => {
  srv.generatedAt = iso(NOW - 900e3);
  srv.delayMs = 300;
  await S.writeState({ extraPromptDay: "2020-01-01", extraSkipUntil: null });
  g.__extraClaim = null; g.__extraPeek = null;
  const [r0, i0] = [runs, imports];
  assert.equal((await F.shown()).started, true);
  await until(() => g.__extraProgress?.step === "download");
  await sleep(500);
  await F.skipToday();
  assert.equal(g.__extraJob ?? null, null, "stopped");
  assert.equal(fs.existsSync(path.join(work, "extra.next")) && fs.readdirSync(path.join(work, "extra.next")).length, false, "no half file");
  const st = await S.readState();
  assert.ok(st.extraSkipUntil > Date.now() && st.extraPromptDay === today());
  assert.deepEqual([runs - r0, imports - i0], [0, 0], "nothing was sorted or imported");
  assert.equal((await F.visit()).why, "skipped_today");
  assert.equal(st.extraProblem, null, "a stop is not a failure");
  // continue: the download starts from scratch
  srv.delayMs = 0;
  const p0 = parquetAsks();
  assert.equal((await F.continueFill()).started, true);
  await idle();
  assert.ok(parquetAsks() > p0, "the download had to start again");
  assert.deepEqual([runs - r0, imports - i0], [1, 1]);
  assert.equal((await S.readState()).extraSkipUntil, null);
});

test("not today while sorting: sorting is not interrupted, the outside jobs are not put in, the downloaded file waits; 'continue' sorts and adds without downloading again", async () => {
  srv.generatedAt = iso(NOW - 600e3);
  await S.writeState({ extraPromptDay: "2020-01-01", extraSkipUntil: null });
  g.__extraClaim = null; g.__extraPeek = null;
  runMs = 900;
  const [r0, p0] = [runs, parquetAsks()];
  assert.equal((await F.shown()).started, true);
  await until(() => g.__extraProgress?.step === "sort" && g.__extraProgress.part !== "wait");
  await F.skipToday();
  assert.ok(g.__extraJob, "the run goes on");
  const before = (await S.readState()).extraDataAt, addedBefore = (await S.readState()).extraAdded;
  await idle();
  let st = await S.readState();
  assert.equal(runs - r0, 1, "the pipeline ran to its end");
  assert.ok(st.extraPendingAt != null && st.extraDataAt === before, "the data waits, the date in use did not move");
  assert.equal(st.extraAdded, addedBefore, "no new count from a skipped import");
  const parquetBefore = parquetAsks();
  assert.ok(parquetBefore > p0);
  const c = await F.continueFill();
  assert.equal(c.started, true);
  await idle();
  st = await S.readState();
  assert.equal(parquetAsks(), parquetBefore, "no new download");
  assert.deepEqual([st.extraPendingAt, st.extraSkipUntil], [null, null]);
  assert.equal(X.dateIn(st.extraDataAt, "UTC"), "2026-12-15");
  assert.equal(st.extraAdded, 4);
});

test("not today while waiting for another update: the download is kept, not swapped in; later it is used without downloading again", async () => {
  srv.generatedAt = iso(NOW - 300e3);
  await S.writeState({ extraPromptDay: "2020-01-01", extraSkipUntil: null });
  g.__extraClaim = null; g.__extraPeek = null;
  g.__refreshChecking = true;                                       // an update is running
  runMs = 30;
  const live = fs.readFileSync(path.join(work, "extra", "meta.json"), "utf8");
  assert.equal((await F.shown()).started, true);
  await until(() => g.__extraProgress?.part === "wait");
  assert.deepEqual([g.__refreshRunning ?? false], [false]);
  assert.equal(fs.readFileSync(path.join(work, "extra", "meta.json"), "utf8"), live, "the files run.py reads are not touched while it may be reading");
  await F.skipToday();
  assert.equal(g.__extraJob ?? null, null);
  assert.ok(fs.existsSync(path.join(work, "extra.next", "meta.json")), "the finished download is kept");
  g.__refreshChecking = false;
  const [p0, r0] = [parquetAsks(), runs];
  assert.equal((await F.continueFill()).started, true);
  await idle();
  assert.equal(parquetAsks(), p0, "used without downloading again");
  assert.equal(runs - r0, 1);
  assert.equal(X.dateIn((await S.readState()).extraDataAt, "UTC"), "2026-12-15");
});

test("trouble while downloading: it starts again by itself at most twice that day, only while a page is open, with the waits growing; a failed read says so", async () => {
  await reset({ extraPromptDay: today(), extraRetryDay: today(), extraRetries: 0 });
  await srv.close();                                                // the source is gone
  g.__extraWatchAt = Date.now();
  g.__extraClaim = today();
  assert.equal(await F.startNow("test"), true);
  await idle();
  let st = await S.readState();
  assert.deepEqual([st.extraProblem, st.extraFails], ["failed", 1]);
  assert.ok(st.extraDueAt <= Date.now(), "the first retry is due at once");
  g.__extraWatchAt = Date.now() - 3600_000;
  assert.equal(await F.autoRetry(), false, "no page is open: it does not start");
  g.__extraWatchAt = Date.now();
  const got = [];
  for (let i = 0; i < 4; i++) {
    await S.writeState({ extraDueAt: Date.now() - 1000 });
    const r = await F.autoRetry();
    got.push(r);
    await idle();
  }
  assert.deepEqual(got, [true, true, false, false], "two retries, then no more that day");
  assert.equal((await S.readState()).extraRetries, 2);
  assert.equal(await F.autoRetry(), false);
  assert.equal((await S.readState()).extraPromptDay, today());
  assert.deepEqual([(await X.extraView(await S.readState(), { running: false, auto: true, now: Date.now(), swapped: 0 })).problem], ["failed"]);
});

test("the hourly refresh and the first update after the profile never download: days of them leave the source alone and the jobs we hold stay", async () => {
  const before = srv.log.length;
  await reset({ extraPromptDay: "2020-01-01" });
  await rows("delete from jobs where source = 'stapply'");
  await rows("insert into jobs (job_key, group_key, company, title, url, ats, first_seen, jd_text, source, status) values ('workday:x/wd1/C:R1', 'x|1', 'Example Robotics', 'Engineer', 'https://x.example/1', 'workday', '2026-12-01', 't', 'stapply', 'open')");
  for (let day = 0; day < 5; day++) {
    for (let hour = 0; hour < 24; hour += 6) {
      const t = NOW + day * 86400_000 + hour * 3600_000;
      const r = await refreshOnce({ now: () => t, spawn: fakeSpawn, platform: "linux", cwd: "/repo", env: {}, state: { set: S.writeState }, extra: X.extraHooks(), importJobs: async () => ({ imported: 0, closed: 0 }) });
      assert.equal(r.ok, true);
      assert.equal(await F.autoRetry(), false, "nothing is due and nobody looks");
    }
  }
  assert.equal(srv.log.length, before, "no request to the source");
  assert.equal((await rows("select status from jobs where job_key = 'workday:x/wd1/C:R1'"))[0].status, "open", "a job we hold is not closed by days of refreshes");
  assert.equal(g.__extraJob ?? null, null);
});

test("the profile page switch starts at once with no pop-up; 'never again' stops a download, removes the files and the jobs", async () => {
  await srv.close().catch(() => {});
  const s2 = await server({ files: { workday: parquet(f.workday), amazon: parquet(f.amazon) }, generatedAt: iso(NOW - 3600e3), delayMs: 200 });
  process.env.OJ_EXTRA_BASE = s2.base;
  await reset({ extraChoice: "off" });
  assert.equal((await F.startNow("profile")).valueOf(), false, "off: nothing starts");
  await X.turnOn();
  assert.equal(await F.startNow("profile"), true, "the user is looking: no pop-up");
  await until(() => g.__extraProgress?.step === "download");
  await X.turnOff();
  await idle();
  assert.equal(g.__extraJob ?? null, null);
  assert.ok(!fs.existsSync(path.join(work, "extra.next")) || fs.readdirSync(path.join(work, "extra.next")).length === 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(work, "extra", "meta.json"), "utf8")).on, false);
  assert.equal((await S.readState()).extraChoice, "off");
  await s2.close();
});
