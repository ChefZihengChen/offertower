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
import { createGuard } from "../src/lib/guard/core.ts";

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
// the guard (lib/guard): a real one on this test's own database and a folder of its own, never the app's
const guardDir = fs.mkdtempSync(path.join(os.tmpdir(), "oj-fill-guard-"));
const guard = createGuard({ db: { q: rows, tx: (fn) => fn() }, dir: guardDir, mailDirs: [], appendOnlyFlag: false });
X.guardSeam.guard = guard;
after(() => fs.rmSync(guardDir, { recursive: true, force: true }));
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
let runs = 0, imports = 0, runMs = 0, importNew = 4, killed = 0, writeHold = 0;
const spawned = [];
const fakeSpawn = (cmd, args) => {
  runs++;
  spawned.push(args);
  const c = new EventEmitter();
  c.stdout = new EventEmitter(); c.stderr = new EventEmitter();
  let dead = false;
  c.kill = () => { if (!dead) { dead = true; killed++; c.emit("close", null, "SIGKILL"); } };
  const lines = ['@@oj-progress {"part": "boards", "done": 0, "total": 2}', '@@oj-progress {"part": "boards", "done": 2, "total": 2}', '@@oj-progress {"part": "merge"}',
    '@@oj-progress {"part": "filter", "done": 500, "total": 1100}', '@@oj-progress {"part": "filter", "done": 1100, "total": 1100}', '@@oj-progress {"part": "write"}'];
  void (async () => {
    for (const l of lines) { await sleep(runMs / lines.length); if (dead) return; c.stdout.emit("data", l + "\n"); }
    if (writeHold) await sleep(writeHold);   // (run.py is writing its two files)
    if (!dead) { dead = true; c.emit("close", 0); }
  })();
  return c;
};
F.seams.spawn = fakeSpawn;
let holdImport = null;                                              // a test may hold an import in the middle
F.seams.importJobs = async (note) => {
  imports++;
  note({ part: "import", done: 10, total: 100 }); await sleep(30);
  // the real importer looks at "not today" for every batch and leaves the outside rows out; here: once, in the middle
  const st = await S.readState();
  const skipped = st.extraChoice === "off" || (st.extraSkipUntil != null && st.extraSkipUntil > Date.now());
  if (holdImport) await holdImport;
  note({ part: "import", done: 100, total: 100 }); note({ part: "index", done: null, total: null });
  return { imported: 7, closed: 0, extra_new: skipped ? 0 : importNew, extra_skipped: skipped ? importNew : 0 };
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
  assert.equal(st.extraBytes ?? null, null, "the first download is not the size of an update: nothing is kept for the pop-up");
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
  assert.equal(st.extraAdded, addedBefore + 4, "this day's count: what was in before, and this import's");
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

// ---- round 2 (code review): resume after a restart, a request while winding down, imports that skipped rows, stale staging, counts, busy lock

const clean = () => { for (const d of ["extra", "extra.next"]) fs.rmSync(path.join(work, d), { recursive: true, force: true }); srv.log.length = 0; runs = 0; imports = 0; runMs = 60; srv.delayMs = 0; srv.generatedAt = iso(NOW - 3600e3); };
/** What a restart of the program leaves: no job in memory, the database as it was. */
const restart = () => { g.__extraJob = null; g.__extraProgress = null; g.__extraChild = null; g.__extraClaim = null; g.__extraPeek = null; g.__extraWatchAt = undefined; g.__extraAgain = null; g.__refreshChecking = false; g.__refreshRunning = false; };
const metaAt = (d) => { try { return JSON.parse(fs.readFileSync(path.join(work, d, "meta.json"), "utf8")).generated_at; } catch { return null; } };

test("the program was closed in the middle of today's download: opening Today again carries on with the bar (a cut download from scratch, a downloaded one is only sorted)", async () => {
  clean(); await reset();
  srv.delayMs = 300;
  await F.shown();
  await until(() => g.__extraProgress?.step === "download");
  await sleep(500);
  g.__extraJob.cancelled = true; g.__extraChild?.kill(); await idle();            // the process dies...
  restart(); srv.delayMs = 0;
  await S.writeState({ extraBusyDay: today() });                                  // ...and could not clear its mark
  assert.equal((await S.readState()).extraPromptDay, today(), "today's pop-up was shown");
  const r0 = runs;
  const v = await F.visit();
  assert.deepEqual([v.show, v.why], ["bar", "resumed"]);
  await idle();
  let st = await S.readState();
  assert.equal(runs - r0, 1);
  assert.deepEqual([st.extraBusyDay, st.extraPendingAt, X.dateIn(st.extraDataAt, "UTC")], [null, null, "2026-12-15"]);
  assert.equal((await F.visit()).why, "prompted_today", "done: not resumed again");

  // closed while sorting: the downloaded data waits in the files in use, nothing is downloaded again
  clean(); await reset(); runMs = 900;
  await F.shown(); await until(() => g.__extraProgress?.part === "boards"); await idle();
  await S.writeState({ extraPendingAt: Date.parse(metaAt("extra")), extraOkAt: null, extraDataAt: null, extraBusyDay: today() });
  restart(); const p0 = parquetAsks();
  assert.deepEqual([(await F.visit()).why], ["resumed"]);
  await idle();
  st = await S.readState();
  assert.equal(parquetAsks(), p0, "no download again");
  assert.deepEqual([st.extraPendingAt, X.dateIn(st.extraDataAt, "UTC")], [null, "2026-12-15"]);

  // the user stopped it, or turned it off: a restart does not carry on
  restart(); await S.writeState({ extraBusyDay: today(), extraSkipUntil: Date.now() + 3600_000 });
  assert.equal((await F.visit()).why, "skipped_today");
  await S.writeState({ extraSkipUntil: null, extraChoice: "off" });
  assert.equal((await F.visit()).why, "off");
});

test("turned off and straight on again while it is sorting: the request waits for the old run and starts when it ends; it is not lost", async () => {
  clean(); await reset(); runMs = 900;
  await F.shown(); await until(() => g.__extraProgress?.part === "boards");
  await X.turnOff(); await X.turnOn();
  assert.equal((await F.startNowWhy("profile")).started, true, "accepted: it will start");
  await idle();
  await until(() => g.__extraJob || manifestAsks() > 1 || true, 100);
  await sleep(200);
  await idle();
  const st = await S.readState();
  assert.equal(st.extraChoice, "on");
  assert.ok(runs >= 2 || st.extraDataAt != null, "the second run happened");
  assert.equal(JSON.parse(fs.readFileSync(path.join(work, "extra", "meta.json"), "utf8")).on, true, "the files are the new download, not the 'off' mark");
  assert.equal(st.extraBusyDay, null);
});

test("not today while importing, then continue before the import ends: the import is done again, the number added is the whole of it, nothing is called done in between", async () => {
  clean(); await reset(); runMs = 30;
  await rows("delete from cards"); await rows("delete from jobs");
  const { importJobs } = await import("../src/lib/jobs-import-core.mjs");
  const zlib = await import("node:zlib");
  const jf = path.join(out, "jobs.v1.jsonl.gz"), ef = path.join(out, "employers.v1.jsonl.gz");
  const base = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "shared", "sample", "jobs.v1.jsonl.gz"))).toString().split("\n")[0]);
  const N = 2600;
  fs.writeFileSync(jf, zlib.gzipSync(Array.from({ length: N }, (_, i) => JSON.stringify({ ...base, job_key: `workday:x/wd1/C:R${i}`, job_keys: [`workday:x/wd1/C:R${i}`], group_key: `x|${i}`, employer_id: null, ats: "workday", source: "stapply", status: "open", title: `T${i}` })).join("\n") + "\n"));
  fs.writeFileSync(ef, zlib.gzipSync(""));
  const db = { query: rows, exec: (q) => pg.exec(q) };
  const keep = F.seams.importJobs; let batches = 0, round = 0, lastSkipped = null;
  F.seams.importJobs = async (note) => {
    round++;
    const d = { query: async (q, p) => {
      if (round === 1 && /extra_skip_until > now/.test(q) && ++batches === 2) { await F.skipToday(); const r = await rows(q, p); assert.equal(r[0].skipped, true); assert.equal((await F.continueFill()).started, true, "continue is accepted while the import still runs"); return r; }
      return rows(q, p);
    }, exec: db.exec };
    const r = await importJobs(d, { jobs: jf, employers: ef }, { onProgress: note });
    lastSkipped = r.extra_skipped;
    return r;
  };
  await F.shown();
  await until(() => round >= 1);
  await until(() => !g.__extraJob && round >= 2, 30000);
  F.seams.importJobs = keep;
  const st = await S.readState();
  const inLib = (await rows("select count(*)::int n from jobs where source = 'stapply'"))[0].n;
  assert.equal(round, 2, "the import was done again");
  assert.equal(lastSkipped, 0, "the second one skipped nothing");
  assert.equal(inLib, N);
  assert.deepEqual([st.extraPendingAt, st.extraAdded, st.extraSkipUntil], [null, N, null], "the count is all of it, not the half the first import brought");
  assert.ok(st.extraOkAt != null);
  assert.equal((await F.visit()).why, "prompted_today");
});

test("a downloaded file that waits is used only if it is still the data the source offers and was made for this list of companies; the pop-up names what will really happen", async () => {
  clean(); await reset();
  // a download from five days ago waits beside the files in use
  const old = NOW - 5 * 86400e3 + 3600e3;
  srv.generatedAt = iso(old); process.env.OJ_EXTRA_NOW = String(old + 3600e3);
  g.__refreshChecking = true;
  await F.shown(); await until(() => g.__extraProgress?.part === "wait"); await F.skipToday(); g.__refreshChecking = false;
  assert.equal(metaAt("extra.next"), iso(old));
  process.env.OJ_EXTRA_NOW = String(NOW); srv.generatedAt = iso(NOW - 3600e3);
  await S.writeState({ extraPromptDay: "2020-01-01", extraSkipUntil: null }); restart();
  const v = await F.visit();
  assert.deepEqual([v.show, v.offer.approx_mb, v.offer.data_date], ["modal", 200, "2026-12-15"], "the old file is not what is offered: a download of the new data is");
  const p0 = parquetAsks();
  await F.shown(); await idle();
  assert.ok(parquetAsks() > p0, "downloaded again");
  assert.equal(metaAt("extra"), iso(NOW - 3600e3), "the data in use is the one offered");
  // a staged file that IS the offered data: nothing to download, and the pop-up says so
  clean(); await reset();
  g.__refreshChecking = true;
  await F.shown(); await until(() => g.__extraProgress?.part === "wait"); await F.skipToday(); g.__refreshChecking = false;
  await S.writeState({ extraPromptDay: "2020-01-01", extraSkipUntil: null }); restart();
  const same = await F.visit();
  assert.deepEqual([same.show, same.offer.approx_mb, same.offer.pending], ["modal", 0, true]);
  const p1 = parquetAsks();
  await F.shown(); await idle();
  assert.equal(parquetAsks(), p1, "used without a download");
  // made for another list of companies: not used
  clean(); await reset();
  g.__refreshChecking = true;
  await F.shown(); await until(() => g.__extraProgress?.part === "wait"); await F.skipToday(); g.__refreshChecking = false;
  const mf = path.join(work, "extra.next", "meta.json");
  fs.writeFileSync(mf, JSON.stringify({ ...JSON.parse(fs.readFileSync(mf, "utf8")), sources_sha: "0000000000000000" }));
  await S.writeState({ extraPromptDay: "2020-01-01", extraSkipUntil: null }); restart();
  assert.equal((await F.visit()).offer.approx_mb, 200);
  const p2 = parquetAsks();
  await F.shown(); await idle();
  assert.ok(parquetAsks() > p2, "downloaded again for the list of now");
});

test("never again: live numbers at any time, and nothing is removed without a yes when there is something to remove", async () => {
  clean(); await reset();
  const R = await import("../src/lib/refresh.ts");
  await rows("delete from cards"); await rows("delete from jobs");
  const none = await R.extraAction({ counts: true });
  assert.deepEqual([none.ok, none.counts.will_remove, none.counts.filling], [true, 0, false]);
  // nothing removable: switches off at once
  const quick = await R.extraAction({ choice: "off" });
  assert.deepEqual([quick.ok, quick.extra.choice], [true, "off"]);
  await rows("update refresh_state set extra_choice = 'on'");
  const mk = (n) => rows("insert into jobs (job_key, group_key, company, title, url, ats, first_seen, jd_text, source, status) values ($1, $1, 'Example Robotics', 'Engineer', 'https://x.example/1', 'workday', '2026-12-01', 't', 'stapply', 'open')", [`workday:x/wd1/C:K${n}`]);
  await mk(1); await mk(2);
  g.__extraJob = { id: 99, cancelled: false, day: "", why: "t" };               // in the middle of a download
  const live = await R.extraAction({ counts: true });
  assert.deepEqual([live.counts.in_library, live.counts.will_remove, live.counts.filling], [2, 2, true], "counted now, not the number kept from the last page view");
  await mk(3);
  assert.equal((await R.extraAction({ counts: true })).counts.will_remove, 3);
  g.__extraJob = null;
  const ask = await R.extraAction({ choice: "off" });
  assert.deepEqual([ask.ok, ask.error, ask.counts.will_remove], [false, "confirm_needed", 3]);
  assert.equal((await S.readState()).extraChoice, "on", "nothing happened");
  assert.equal((await rows("select count(*)::int n from jobs where source = 'stapply'"))[0].n, 3);
  const yes = await R.extraAction({ choice: "off", confirm: true });
  assert.deepEqual([yes.ok, yes.removed, yes.extra.choice], [true, 3, "off"]);
});

test("run.py busy (exit 3): the download waits for it and shows 'waiting', no retry is used up; a manual import that brought the data clears 'waiting for the library'", async () => {
  clean(); await reset();
  let tries = 0;
  const real = F.seams.spawn;
  F.seams.spawn = () => {
    tries++;
    const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {};
    setTimeout(() => c.emit("close", tries <= 2 ? 3 : 0), 20);
    return c;
  };
  F.seams.busyWaitMs = 80;
  const w = watch();
  await F.shown(); await idle(); w.stop();
  F.seams.spawn = real; F.seams.busyWaitMs = undefined;
  const st = await S.readState();
  assert.equal(tries, 3);
  assert.ok(w.seen.some((p) => p.part === "wait"), "the page was told it is waiting");
  assert.deepEqual([st.extraFails, st.extraDueAt, st.extraRetries, st.extraProblem], [0, null, 0, null], "busy is not a failure and used no retry");
  assert.equal(X.dateIn(st.extraDataAt, "UTC"), "2026-12-15");
  // never frees: gives up after a while with the usual back-off
  clean(); await reset();
  F.seams.spawn = () => { const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {}; setTimeout(() => c.emit("close", 3), 5); return c; };
  F.seams.busyWaitMs = 1;
  await F.shown(); await idle();
  F.seams.spawn = real; F.seams.busyWaitMs = undefined;
  const st2 = await S.readState();
  assert.ok(st2.extraDueAt != null && st2.extraFails >= 1 && st2.extraPendingAt != null, "planned a later retry; the data still waits");

  // a manual `jobs import` (not started by the download): the waiting data is no longer waiting once its jobs are in
  await rows("delete from jobs where source = 'stapply'");
  await S.writeState({ extraPendingAt: Date.UTC(2026, 11, 15, 9), extraAdded: 0, extraProblem: null, extraDueAt: null });
  await X.manualImported({ extra_new: 0, extra_skipped: 0, extra_date: null });
  assert.notEqual((await S.readState()).extraPendingAt, null, "the file has no outside data at all: still waiting");
  await X.manualImported({ extra_new: 0, extra_skipped: 0, extra_date: "2026-12-14" });
  assert.notEqual((await S.readState()).extraPendingAt, null, "the file's outside data is older than what waits: still waiting");
  await rows("insert into jobs (job_key, group_key, company, title, url, ats, first_seen, jd_text, source, source_date, status) values ('workday:x/wd1/C:M1', 'm|1', 'X', 'T', 'https://x.example/1', 'workday', '2026-12-15', 't', 'stapply', '2026-12-15', 'open')");
  await X.manualImported({ extra_new: 1, extra_skipped: 1, extra_date: "2026-12-15" });
  assert.notEqual((await S.readState()).extraPendingAt, null, "rows were left out: still waiting");
  await X.manualImported({ extra_new: 0, extra_skipped: 0, extra_date: null });
  assert.notEqual((await S.readState()).extraPendingAt, null, "rows of that day in the library do not count when the file brought none");
  await X.manualImported({ extra_new: 1, extra_skipped: 0, extra_date: "2026-12-15" });
  const done = await S.readState();
  assert.deepEqual([done.extraPendingAt, X.dateIn(done.extraDataAt, "UTC")], [null, "2026-12-15"]);
});

test("from a button, before anything ever ran: Python is looked for for real; none, no download", async () => {
  clean(); await reset({ lastSuccessAt: null, status: null });
  F.seams.python = async () => false;
  assert.equal((await F.startNowWhy("profile")).started, false);
  assert.equal(srv.log.length, 0);
  F.seams.python = async () => true;
  assert.equal((await F.startNowWhy("profile")).started, true);
  await idle();
  F.seams.python = undefined;
});

test("data left from an earlier day is never carried on without a pop-up: only today's own unfinished run is", async () => {
  clean(); await reset(); runMs = 400;
  await F.shown(); await until(() => g.__extraProgress?.part === "boards"); await F.skipToday(); await idle();
  srv.generatedAt = iso(NOW - 120e3);
  await S.writeState({ extraPromptDay: "2020-01-01", extraSkipUntil: null, extraBusyDay: null }); restart();
  const p0 = parquetAsks();
  assert.equal((await S.readState()).extraPendingAt != null, true);
  const v = await F.visit();
  assert.deepEqual([v.show, v.why], ["modal", "need"], "yesterday's leftover: a new day, a new pop-up");
  assert.equal(g.__extraJob ?? null, null);
  assert.equal(parquetAsks(), p0, "nothing downloaded without the pop-up");
  // a busy mark of an earlier day is no reason either
  await S.writeState({ extraBusyDay: "2020-01-01" }); restart();
  assert.equal((await F.visit()).show, "modal");
  // "no pop-up each day" ticked: it starts, with the bar only
  await S.writeState({ extraQuiet: true }); restart();
  assert.deepEqual([(await F.visit()).why], ["quiet"]);
  await idle();
  await S.writeState({ extraQuiet: false });
});

test("the user's last word wins: stopped while a lock is awaited, nothing runs for nothing; off or not today clears what waited to start", async () => {
  clean(); await reset();
  F.seams.busyWaitMs = 600; let tries = 0, hold = true;
  const real = F.seams.spawn;
  F.seams.spawn = (...a) => { tries++; if (!hold) return real(...a); const c = new EventEmitter(); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.kill = () => {}; setTimeout(() => c.emit("close", 3), 10); return c; };
  await F.shown(); await until(() => tries >= 1 && g.__extraProgress?.part === "wait");
  hold = false; const t = tries;
  await F.skipToday();                                           // during the wait
  await idle(); await sleep(200);
  assert.equal(tries - t, 0, "run.py was not started after the wait");
  assert.equal(imports, 0);
  // continue, then not today, then off while a run is under way: nothing starts afterwards
  clean(); await reset(); runMs = 600; hold = false;
  await F.shown(); await until(() => g.__extraProgress?.part === "boards");
  await F.skipToday(); assert.equal((await F.continueFill()).started, true); await F.skipToday();
  assert.equal(g.__extraAgain ?? null, null, "'not today' took back the 'continue'");
  await idle(); await sleep(300);
  assert.deepEqual([runs, g.__extraJob ?? null], [1, null]);
  clean(); await reset(); runMs = 600;
  await F.shown(); await until(() => g.__extraProgress?.part === "boards");
  await X.turnOff(); await X.turnOn(); assert.equal((await F.startNowWhy("profile")).started, true); await X.turnOff();
  assert.equal(g.__extraAgain ?? null, null);
  await idle(); await sleep(300);
  assert.deepEqual([runs, g.__extraJob ?? null, (await S.readState()).extraChoice], [1, null, "off"]);
  F.seams.spawn = real; F.seams.busyWaitMs = undefined;
});

test("in any order, with several seeds: nothing downloads without the pop-up; a last 'stop' or 'off' leaves no new work; a last 'on' ends complete with the right number; the two awkward paths are always walked", async () => {
  const ops = ["visit", "shown", "skip", "continue", "off", "on", "restart", "nextday", "wait", "visit", "shown", "wait"];
  const real = F.seams.spawn;
  const seen = { skipThenNextDay: 0, pressedWhileRunning: 0, queuedRun: 0 };
  for (const seedStart of [20261216, 7, 424242, 99991]) {
    let seed = seedStart;
    const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let round = 0; round < 3; round++) {
      clean(); await reset(); runMs = 40 + rnd(120); srv.delayMs = rnd(2) ? 60 : 0; holdImport = null;
      let epoch = 0, authEpoch = -1;
      const trail = [];
      const asked = async (name) => {
        const p0 = parquetAsks();
        if (name === "visit") await F.visit();
        else if (name === "shown") { const r = await F.shown(); if (r.started) authEpoch = epoch; }
        else if (name === "skip") await F.skipToday();
        else if (name === "continue") { if (g.__extraJob) seen.pressedWhileRunning++; const r = await F.continueFill(); if (r.started) authEpoch = epoch; }
        else if (name === "off") await X.turnOff();
        else if (name === "on") { if (g.__extraJob) seen.pressedWhileRunning++; await X.turnOn(); if ((await F.startNowWhy("profile")).started) authEpoch = epoch; }
        else if (name === "restart") { const j = g.__extraJob; if (j) { j.cancelled = true; g.__extraChild?.kill(); await idle(); } restart(); }
        else if (name === "nextday") { await idle(); epoch++; await S.writeState({ extraPromptDay: "2020-01-01", extraSkipUntil: null, extraBusyDay: null }); restart(); }
        else if (name === "wait") await sleep(rnd(150));
        trail.push(name);
        if (parquetAsks() > p0 || g.__extraJob) assert.ok(authEpoch === epoch, `a download or run with no pop-up shown or button pressed today: ${trail.join(",")}`);
      };
      if (round === 1) {
        // "not today" while sorting, the next day, open Today: a new pop-up, never a silent run; then the whole thing
        await asked("shown"); await until(() => g.__extraProgress?.step === "sort" && g.__extraProgress.part !== "wait", 20000);
        await asked("skip"); await idle(); await asked("nextday");
        const v = await F.visit(); trail.push("visit");
        assert.deepEqual([v.show, g.__extraJob ?? null], ["modal", null], `the next day asks again: ${trail.join(",")}`);
        seen.skipThenNextDay++;
        await asked("shown");
      } else if (round === 2) {
        // "not today" in the middle of the import, then "continue" or "on" while it is still running: it is remembered
        let release; holdImport = new Promise((r) => (release = r));
        await asked("shown"); await until(() => g.__extraProgress?.step === "import", 20000);
        await asked("skip"); await sleep(80);
        const r0 = runs;
        await asked(rnd(2) ? "continue" : "on");
        assert.ok(g.__extraAgain, `remembered for after this run: ${trail.join(",")}`);
        release(); holdImport = null;
        await idle(); await until(() => !g.__extraJob && !g.__extraAgain, 20000);
        seen.queuedRun += runs - r0 > 0 || imports >= 2 ? 1 : 0;
        const done = await S.readState();
        assert.equal(done.extraPendingAt, null, `what the first import left out was done again: ${trail.join(",")}`);
        assert.equal(done.extraAdded, 4, `and counted once: ${trail.join(",")}`);
      }
      const n = 3 + rnd(6);
      for (let i = 0; i < n; i++) await asked(ops[rnd(ops.length)]);
      const last = ["skip", "off", "on", "continue"][rnd(4)];
      await asked(last);
      await until(() => !g.__extraJob && !g.__extraAgain, 40000);
      await sleep(250);
      await until(() => !g.__extraJob && !g.__extraAgain, 40000);
      const st = await S.readState();
      const [r0, i0, p0] = [runs, imports, parquetAsks()];
      await sleep(400);
      assert.deepEqual([runs, imports, parquetAsks(), g.__extraJob ?? null], [r0, i0, p0, null], `nothing new starts by itself at the end: ${trail.join(",")}`);
      if (last === "skip" || last === "off") {
        assert.ok(st.extraChoice === "off" || st.extraSkipUntil > Date.now(), `stopped: ${trail.join(",")}`);
      } else if (last === "on" || (last === "continue" && st.extraChoice !== "off")) {
        assert.equal(st.extraChoice === "off", false, trail.join(","));
        assert.equal(st.extraPendingAt, null, `complete (nothing waits): ${trail.join(",")}`);
        assert.equal(X.dateIn(st.extraDataAt, "UTC"), "2026-12-15", `the data in use is the source's: ${trail.join(",")}`);
        assert.ok(st.extraAdded === 4 || st.extraAdded === 0, `the number is the whole of it, or 0 for a run that imported nothing: ${trail.join(",")} (${st.extraAdded})`);
        assert.equal(JSON.parse(fs.readFileSync(path.join(work, "extra", "meta.json"), "utf8")).on, true);
      }
    }
  }
  assert.ok(seen.skipThenNextDay >= 4 && seen.pressedWhileRunning >= 4 && seen.queuedRun >= 1, JSON.stringify(seen));
  F.seams.spawn = real;
});

test("the sequence 'shown, [import runs], on': the second run that finds nothing new does not wipe the number the first one brought", async () => {
  clean(); await reset(); runMs = 60;
  let release; holdImport = new Promise((r) => (release = r));
  await F.shown(); await until(() => g.__extraProgress?.step === "import", 20000);
  await sleep(80);                                              // the import has looked at "not today" (not set) and waits
  await X.turnOn();
  assert.equal((await F.startNowWhy("profile")).started, true);              // asked for while it runs: remembered
  assert.ok(g.__extraAgain);
  release(); holdImport = null;
  await idle(); await until(() => !g.__extraJob && !g.__extraAgain, 20000); await sleep(200); await idle();
  const st = await S.readState();
  assert.deepEqual([imports, st.extraAdded, st.extraPendingAt], [1, 4, null], "one import, 4 added, and the run behind it left that alone");
  assert.ok(st.extraOkAt != null);
  // and the same with 'not today' landing after the import looked: the order of the requests does not change the number
  clean(); await reset(); runMs = 60; imports = 0;
  holdImport = new Promise((r) => (release = r));
  await F.shown(); await until(() => g.__extraProgress?.step === "import", 20000); await sleep(80);
  await F.skipToday();
  assert.equal((await F.continueFill()).started, true);
  release(); holdImport = null;
  await idle(); await until(() => !g.__extraJob && !g.__extraAgain, 20000); await sleep(200); await idle();
  const st2 = await S.readState();
  assert.deepEqual([st2.extraAdded, st2.extraPendingAt], [4, null]);
});

test("a run that imports nothing (the source has not changed) leaves 0 added, not the number of the last import; the time of the last good fill is in the state; no Python is said so", async () => {
  clean(); await reset(); holdImport = null;
  await F.shown(); await idle();
  let st = await S.readState();
  assert.equal(st.extraAdded, 4);
  const okAt = st.extraOkAt;
  assert.ok(okAt != null);
  assert.equal((await X.extraView(st, { running: false, auto: true, now: Date.now(), swapped: 0 })).ok_at, okAt);
  // the same day: a second run that finds nothing new keeps today's number
  await S.writeState({ extraPromptDay: "2020-01-01" }); g.__extraClaim = null;
  const [r0, i0] = [runs, imports];
  await F.startNowWhy("retry"); await idle();
  assert.deepEqual([runs - r0, imports - i0, (await S.readState()).extraAdded], [0, 0, 4]);
  // the next day: nothing was imported by this run, so 0, and the last good time is still the last one
  const twoDays = okAt - 2 * 86400e3;
  await S.writeState({ extraOkAt: twoDays, extraPromptDay: "2020-01-01" }); g.__extraClaim = null;
  await F.startNowWhy("retry"); await idle();
  st = await S.readState();
  assert.deepEqual([runs - r0, imports - i0, st.extraAdded, st.extraOkAt], [0, 0, 0, twoDays], "no import: 0 added, and the last good time is still the last one");
  // a failed read with nothing waiting: also 0
  await S.writeState({ extraAdded: 4, extraPromptDay: "2020-01-01" });
  srv.generatedAt = iso(NOW - 600e3); const files = srv.files; srv.files = { workday: files.workday };
  await F.startNowWhy("retry"); await idle();
  srv.files = files;
  assert.equal((await S.readState()).extraAdded, 0);
  // no Python: the answers of the buttons say why
  const R = await import("../src/lib/refresh.ts");
  await S.writeState({ status: "no_python", extraChoice: "on" });
  const a = await R.extraAction({ choice: "on" }), b = await R.extraAction({ continue: true }), c = await R.extraAction({ retry: true });
  assert.deepEqual([a, b, c].map((x) => [x.ok, x.started, x.reason]), [[true, false, "no_python"], [true, false, "no_python"], [true, false, "no_python"]]);
  await S.writeState({ status: "ok" });
});

test("never again with the number the page saw: much more to remove than that asks once more", async () => {
  clean(); await reset();
  const R = await import("../src/lib/refresh.ts");
  await rows("delete from cards"); await rows("delete from jobs");
  await rows("update refresh_state set extra_choice = 'on'");
  await rows("insert into jobs (job_key, group_key, company, title, url, ats, first_seen, jd_text, source, status) select 'workday:x/wd1/C:S' || i, 's|' || i, 'X', 'T', 'https://x.example/1', 'workday', '2026-12-01', 't', 'stapply', 'open' from generate_series(1, 300) i");
  const more = await R.extraAction({ choice: "off", confirm: true, seen: 100 });
  assert.deepEqual([more.ok, more.error, more.counts.will_remove], [false, "confirm_needed", 300], "300 would go, the page said 100");
  assert.equal((await S.readState()).extraChoice, "on");
  const close = await R.extraAction({ choice: "off", confirm: true, seen: 280 });
  assert.deepEqual([close.ok, close.removed], [true, 300], "a few more than shown is fine");
});

// ---- round 10 (real run): a partial fill that a failed try must not take back; "not today" while importing and wrapping up; a night
//      over midnight; the size of an update

const viewNow = async () => X.extraView(await S.readState(), { running: false, auto: true, now: Date.now(), swapped: 0 });
const lineOf = async (over = {}) => { const { extraLine } = await import("../src/lib/refresh-core.mjs"); const v = await viewNow(); return extraLine({ note: null, swapped: 0, now: Date.now(), extra: { ...v, ...over } }, (zh) => zh); };

test("part of the jobs went in, then the next try cannot reach the source: it is still 'some are in' (not 'did not download'); a day old part is not", async () => {
  await reset({ extraPromptDay: today(), extraRetryDay: today(), extraRetries: 0, extraProblem: "partial", extraFails: 1, extraOkAt: Date.now() - 600_000, extraAdded: 9490, extraInDay: today(), extraDueAt: Date.now() - 1000, extraFirstDoneAt: null });
  const was = process.env.OJ_EXTRA_BASE;
  process.env.OJ_EXTRA_BASE = "http://127.0.0.1:9";                 // nobody answers
  try {
    g.__extraWatchAt = Date.now(); g.__extraClaim = today();
    assert.equal(await F.autoRetry(), true);
    // while the retry runs the page says it fills in the rest: the problem is still "partial" and the count is there
    const during = await viewNow();
    assert.deepEqual([during.problem, during.added], ["partial", 9490]);
    await idle();
    let st = await S.readState();
    assert.deepEqual([st.extraProblem, st.extraAdded, st.extraFails], ["partial", 9490, 2], "the fact that jobs went in survives the failed try");
    const l = await lineOf();
    assert.deepEqual([l.id, l.action, l.search], ["R9", "retry", true]);
    assert.match(l.text, /现在就能搜到/);
    // the part went in yesterday: today nothing went in, so a failed try is a failed try
    await S.writeState({ extraOkAt: Date.now() - 2 * 86400_000, extraInDay: "2020-01-01", extraProblem: "partial", extraAdded: 9490, extraDueAt: Date.now() - 1000, extraRetries: 0 });
    g.__extraWatchAt = Date.now();
    assert.equal(await F.autoRetry(), true); await idle();
    st = await S.readState();
    assert.deepEqual([st.extraProblem, st.extraAdded], ["failed", 0]);
    assert.equal((await lineOf()).id, "R6");
  } finally { process.env.OJ_EXTRA_BASE = was; }
});

test("'not today' pressed while importing: every job went in anyway, so it is done (date and number); only part went in, so it is said so", async () => {
  clean(); await reset({ extraPromptDay: "2020-01-01" }); g.__extraClaim = null; runMs = 30;
  const keep = F.seams.importJobs;
  let release; const held = new Promise((r) => { release = r; });
  // the pressed button comes after the importer looked at "not today" for the last time: all rows are in
  F.seams.importJobs = async (note) => { note({ part: "import", done: 50, total: 100 }); await held; note({ part: "import", done: 100, total: 100 }); return { imported: 7, closed: 0, extra_new: 4, extra_skipped: 0 }; };
  await F.shown();
  await until(() => g.__extraProgress?.step === "import");
  await F.skipToday();
  assert.match((await lineOf()).text, /很快就好/, "importing: soon");
  release();
  await idle();
  let st = await S.readState();
  assert.deepEqual([st.extraPendingAt, st.extraAdded, st.extraSkipUntil], [null, 4, null], "done: nothing waits, nothing left to continue");
  assert.ok(st.extraOkAt != null && st.extraDataAt != null, "the date of the data in use moved");
  const l = await lineOf();
  assert.ok(["R1", "R2"].includes(l.id), `said as done, not as stopped (${l.id}; R1 says how many, but this test's import wrote no rows to the library)`);
  // the importer did leave rows out: part went in, and the line says how many
  clean(); await reset({ extraPromptDay: "2020-01-01" }); g.__extraClaim = null; runMs = 30;
  let release2; const held2 = new Promise((r) => { release2 = r; });
  F.seams.importJobs = async (note) => { note({ part: "import", done: 50, total: 100 }); await held2; return { imported: 7, closed: 0, extra_new: 3, extra_skipped: 2 }; };
  await F.shown();
  await until(() => g.__extraProgress?.step === "import");
  await F.skipToday();
  release2();
  await idle();
  F.seams.importJobs = keep;
  st = await S.readState();
  assert.deepEqual([st.extraAdded, st.extraPendingAt != null, st.extraDataAt], [3, true, null]);
  const p = await lineOf();
  assert.equal(p.id, "R3");
  assert.match(p.text, /已经放进岗位库 3 个/);
  const { generalStopNote } = await import("../src/components/fill-text.ts");
  assert.equal(generalStopNote(await viewNow()), false, "the page says the line with the number, not the general sentence, as soon as it ends");
  assert.equal(p.search, true);
  assert.match((await lineOf({ choice: "on" })).text, /3/);
});

test("'not today' while sorting: the page says it is wrapping up (leave the window open) and, once it ends, the stopped wording; the data the user stopped is no failure the next day", async () => {
  clean(); await reset({ extraPromptDay: "2020-01-01" }); g.__extraClaim = null; runMs = 600;
  await F.shown();
  await until(() => g.__extraProgress?.step === "sort" && g.__extraProgress.part !== "wait");
  await F.skipToday();
  assert.ok(g.__extraJob, "the sorting is not cut off");
  const during = await viewNow();
  assert.deepEqual([during.skipped_today, during.phase != null], [true, true]);
  const w = await lineOf();
  assert.equal(w.id, "R3w");
  assert.match(w.text, /别关运行网页的那个窗口/);
  assert.match(w.text, /大约还要几分钟/, "sorting: a few minutes");
  assert.match((await lineOf()).text, /收尾/, "the line of this moment, not a stale one");
  await idle();
  const after = await lineOf();
  assert.equal(after.id, "R3", "ended: the stopped wording");
  // tomorrow: the stop has run out, the data of yesterday waits, nothing went wrong: no 'could not be added' line
  const st = await S.readState();
  assert.ok(st.extraPendingAt != null && st.extraDueAt == null && st.extraProblem == null);
  await S.writeState({ extraSkipUntil: Date.now() - 1000 });
  const v = await viewNow();
  assert.deepEqual([v.pending, v.retry_due, v.skipped_today], [true, false, false]);
  assert.equal(await lineOf(), null, "no flash of 'downloaded but could not be put in'");
  // a try that did fail does say so
  await S.writeState({ extraDueAt: Date.now() + 3600_000 });
  assert.equal((await lineOf()).id, "R8");
  await S.writeState({ extraDueAt: null });
  await F.continueFill(); await idle();
});

test("the end of the user's day is on a whole minute, in any time zone", () => {
  for (const [iso, tz, end] of [["2025-12-10T07:59:37.250Z", "America/Los_Angeles", "2025-12-10T08:00:00.000Z"], ["2025-12-10T12:10:11.900Z", "Asia/Kolkata", "2025-12-10T18:30:00.000Z"], ["2025-12-10T12:10:11.900Z", "UTC", "2025-12-11T00:00:00.000Z"]])
    assert.equal(new Date(X.endOfDay(Date.parse(iso), tz)).toISOString(), end, `${tz}: ${iso}`);
});

test("the page open over midnight: 'not today' ends exactly at the user's midnight, the program names that moment, and the next look asks once more", async () => {
  clean(); await reset({ extraPromptDay: "2020-01-01" }); g.__extraClaim = null;
  const realNow = Date.now;
  const at = (iso) => Date.parse(iso);
  try {
    // 23:59:37.250 in Los Angeles on 9 December 2025 (a clock in the past: a clock set ahead keeps the test database from ever being idle)
    Date.now = () => at("2025-12-10T07:59:37.250Z");
    await F.skipToday();
    const st = await S.readState();
    assert.equal(st.extraSkipUntil, at("2025-12-10T08:00:00.000Z"), "the end of the day, to the minute (not 37 seconds after it)");
    const v0 = await F.visit();
    assert.deepEqual([v0.show, v0.why], ["none", "skipped_today"]);
    assert.ok(v0.again_at > at("2025-12-10T08:00:00.000Z") && v0.again_at < at("2025-12-10T08:00:05.000Z"), "the page is told when to ask again");
    // three seconds past midnight: asked again, the stop is over, no longer 'skipped_today'
    Date.now = () => at("2025-12-10T08:00:03.000Z");
    // (the answer of the list file is given, so nothing goes on the network while the clock is faked)
    g.__extraPeek = { at: Date.now(), answer: { status: "ok", need: true, first: false, dataAt: iso(NOW - 600e3), reason: "new" } };
    const v1 = await F.visit();
    assert.deepEqual([v1.show, v1.why], ["modal", "need"], "asked once more: the pop-up");
    assert.equal(g.__extraJob ?? null, null, "a look downloads nothing");
    g.__extraPeek = null;
  } finally { Date.now = realNow; }
});

test("the size of an update is told only from one that was whole and not the first time; a cut or partial one does not change it", async () => {
  clean(); await reset(); holdImport = null; g.__extraPeek = null;
  await F.shown(); await idle();
  let st = await S.readState();
  assert.equal(st.extraBytes ?? null, null, "the first download is the big one: it says nothing about an update");
  // an update (new data date), whole
  srv.generatedAt = iso(NOW - 1800e3);
  await S.writeState({ extraPromptDay: "2020-01-01" }); g.__extraClaim = null; g.__extraPeek = null;
  let v = await F.visit();
  assert.deepEqual([v.offer.first, v.offer.last_mb], [false, null], "nothing measured yet: no number");
  await F.shown(); await idle();
  st = await S.readState();
  assert.ok(st.extraBytes > 0);
  const kept = st.extraBytes;
  srv.generatedAt = iso(NOW - 900e3);
  await S.writeState({ extraPromptDay: "2020-01-01" }); g.__extraClaim = null; g.__extraPeek = null;
  v = await F.visit();
  assert.equal(v.offer.last_mb, Math.max(1, Math.round(kept / 1e6)));
  // a read with a company missing: it fetched only part, so it says nothing
  const files = srv.files; srv.files = { workday: files.workday };
  await F.shown(); await idle();
  srv.files = files;
  assert.equal((await S.readState()).extraBytes, kept, "a partial read leaves the number alone");
});

// ---- round 11 (QA): one count for the whole day, kept by its own day mark

const partialDay = async () => { await fresh0(); importNew = 5; srv.stale = { amazon: "old" }; await F.shown(); await idle(); };
const fresh0 = async () => { clean(); await reset(); holdImport = null; g.__extraAgain = null; srv.stale = undefined; };
// (a company the source lists as stale is not read: the read is whole but for it, which is 'some are in')
const goAgain = async (why = "retry") => { g.__extraClaim = null; await F.startNowWhy(why); await idle(); };

test("the day's count: part in (5), the retry is partial again and adds none, the source cannot be reached: still 'some are in 5'; then 2 more make 7", async () => {
  await partialDay();
  let st = await S.readState();
  assert.deepEqual([st.extraProblem, st.extraAdded, st.extraInDay], ["partial", 5, today()]);
  importNew = 0; const i0 = imports;
  srv.generatedAt = iso(NOW - 1500e3);                              // new data: it is swapped in again
  await goAgain();
  assert.ok(imports > i0, "the data was put in again");
  st = await S.readState();
  assert.deepEqual([st.extraProblem, st.extraAdded], ["partial", 5], "a try that adds none keeps the day's 5");
  const was = process.env.OJ_EXTRA_BASE;
  process.env.OJ_EXTRA_BASE = "http://127.0.0.1:9";
  try { await goAgain(); } finally { process.env.OJ_EXTRA_BASE = was; }
  st = await S.readState();
  assert.equal(st.extraProblem, "partial", "the unreachable source does not take 'some are in' back");
  const l = await lineOf();
  assert.deepEqual([l.id, (await viewNow()).added], ["R9", 5]);
  // the rest comes in: 2 more, 7 for the day (not 2)
  srv.stale = undefined; srv.generatedAt = iso(NOW - 1200e3); importNew = 2;
  await goAgain();
  st = await S.readState();
  assert.deepEqual([st.extraProblem, st.extraAdded, (await viewNow()).added], [null, 7, 7]);
});

test("part came in yesterday: today's download does not say 'only the rest' and the count of today is 0", async () => {
  await partialDay();
  await S.writeState({ extraInDay: "2020-01-01", extraOkAt: Date.now() - 30 * 3600_000 });   // that was yesterday's
  const v = await viewNow();
  assert.deepEqual([v.problem, v.added], ["partial", 0], "a count of an earlier day is not today's");
  const { isRest } = await import("../src/components/fill-text.ts");
  assert.equal(isRest(v), false);
  // a download of today brings its own number, not yesterday's on top
  importNew = 3; srv.stale = undefined; srv.generatedAt = iso(NOW - 900e3);
  await goAgain();
  assert.deepEqual([(await S.readState()).extraAdded, (await viewNow()).added], [3, 3]);
});

test("'not today' while importing, then the data comes in whole except one company: the line still says what is in", async () => {
  await fresh0(); importNew = 5; srv.stale = { amazon: "old" }; runMs = 30;
  let release; const held = new Promise((r) => { release = r; });
  const keep = F.seams.importJobs;
  F.seams.importJobs = async (note) => { note({ part: "import", done: 50, total: 100 }); await held; return { imported: 7, closed: 0, extra_new: 5, extra_skipped: 0 }; };
  await F.shown();
  await until(() => g.__extraProgress?.step === "import");
  await F.skipToday();
  release(); await idle();
  F.seams.importJobs = keep;
  const st = await S.readState();
  assert.deepEqual([st.extraProblem, st.extraPendingAt, st.extraAdded], ["partial", null, 5]);
  assert.ok(st.extraSkipUntil > Date.now(), "the stop is kept: a company is missing");
  const l = await lineOf();
  assert.equal(l.id, "R3");
  assert.match(l.text, /已经放进岗位库 5 个/);
  const { generalStopNote } = await import("../src/components/fill-text.ts");
  assert.equal(generalStopNote(await viewNow()), false);
});

test("part in, the retry downloads but cannot be put in: the line says what is already in can be searched", async () => {
  await partialDay();
  const keep = F.seams.importJobs;
  F.seams.importJobs = async () => { throw Object.assign(new Error("broke"), { code: "failed" }); };
  srv.stale = undefined; srv.generatedAt = iso(NOW - 1100e3);
  await goAgain();
  F.seams.importJobs = keep;
  const st = await S.readState();
  assert.ok(st.extraPendingAt != null && st.extraDueAt != null, "downloaded, not in, a retry is planned");
  const l = await lineOf();
  assert.equal(l.id, "R8");
  assert.match(l.text, /先放进去的 5 个现在就能搜到/);
  assert.equal(l.search, true);
  assert.match((await lineOf({ pending: true })).text, /先放进去的 5 个/);
  const en = (await import("../src/lib/refresh-core.mjs")).extraLine({ note: null, swapped: 0, now: Date.now(), extra: await viewNow() }, (zh, e) => e);
  assert.match(en.text, /The 5 added earlier can be searched now/);
  await S.writeState({ extraPendingAt: null, extraDueAt: null });
});

// ---- round 12: around midnight, and the words for the rest

test("filled at 23:50, looked at 00:05: the line still says the real number (the first time, and an ordinary day)", async () => {
  await fresh0(); importNew = 9; runMs = 30;
  await F.shown(); await idle();
  // the clock past midnight: today's count is 0 for the program, the line is still the one of that fill
  await S.writeState({ extraInDay: "2020-01-01", extraOkAt: Date.now() - 15 * 60_000, extraFirstDoneAt: Date.now() - 15 * 60_000, extraFirstAdded: 9 });
  let v = await viewNow();
  assert.deepEqual([v.added, v.last_added], [0, 9]);
  let l = await lineOf();
  assert.equal(l.id, "R1");
  assert.match(l.text, /新增 9 个岗位/);
  // an ordinary day (not the first time)
  await S.writeState({ extraFirstDoneAt: Date.now() - 3 * 86400_000 });
  l = await lineOf();
  assert.match(l.text, /新增 9 个岗位/);
  // that fill really added none: it says so
  await S.writeState({ extraAdded: 0 });
  assert.equal((await lineOf()).id, "R2");
});

test("a look while a download runs names no moment: the page looks again when the run has ended (it may end after midnight)", async () => {
  await fresh0(); runMs = 600;
  await F.shown();
  await until(() => g.__extraJob);
  const v = await F.visit();
  assert.equal(v.why, "running");
  assert.equal(v.again_at ?? null, null, "not the next midnight: that would leave a run that ends after midnight unasked");
  await idle();
});

test("filling in the rest keeps the 'rest' words for the whole run, also after the download is whole and its problem cleared", async () => {
  await partialDay();
  srv.stale = undefined; srv.generatedAt = iso(NOW - 700e3); importNew = 2; runMs = 600;
  const { isRest } = await import("../src/components/fill-text.ts");
  g.__extraClaim = null;
  await F.startNowWhy("retry");
  await until(() => g.__extraProgress?.step === "sort" && g.__extraProgress.part !== "wait");
  const mid = await viewNow();
  assert.equal(mid.problem, null, "the download is whole: the problem is cleared");
  assert.deepEqual([mid.rest, isRest(mid), mid.added], [true, true, 5], "but it is still the rest");
  await idle();
  const end = await viewNow();
  assert.equal(end.rest, false);
  assert.equal(end.added, 7);
  // a fresh run (nothing in yet) is not the rest
  await fresh0(); runMs = 300;
  await F.shown(); await until(() => g.__extraJob);
  assert.equal((await viewNow()).rest, false);
  await idle();
});

test("trouble while downloading: it starts again by itself at most twice that day, only while a page is open, with the waits growing; a failed read says so", async () => {
  await reset({ extraPromptDay: today(), extraRetryDay: today(), extraRetries: 0 });
  await srv.close();                                                // the source is gone
  g.__extraWatchAt = Date.now();
  g.__extraClaim = today();
  assert.equal((await F.startNowWhy("test")).started, true);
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
  assert.equal(((await F.startNowWhy("profile")).started).valueOf(), false, "off: nothing starts");
  await X.turnOn();
  assert.equal((await F.startNowWhy("profile")).started, true, "the user is looking: no pop-up");
  await until(() => g.__extraProgress?.step === "download");
  await X.turnOff();
  await idle();
  assert.equal(g.__extraJob ?? null, null);
  assert.ok(!fs.existsSync(path.join(work, "extra.next")) || fs.readdirSync(path.join(work, "extra.next")).length === 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(work, "extra", "meta.json"), "utf8")).on, false);
  assert.equal((await S.readState()).extraChoice, "off");
  await s2.close();
});

test("the guard: every update leaves a log row at the start and the end (no personal information); 'stop all AI' stops a download that runs, and none starts while it is on", async () => {
  const logRows = () => rows("select event, actor, action, subject, status, host, note from ai_log where action = 'extra_update' order by seq");
  const before = (await logRows()).length;
  const s3 = await server({ files: { workday: parquet(f.workday), amazon: parquet(f.amazon) }, generatedAt: iso(NOW - 600e3), delayMs: 300 });
  process.env.OJ_EXTRA_BASE = s3.base;
  await reset();
  await S.writeState({ extraPromptDay: "2020-01-01" });
  g.__extraClaim = null; g.__extraPeek = null;
  const [r0, i0] = [runs, imports];
  assert.equal((await F.shown()).started, true);
  await until(() => g.__extraProgress?.step === "download");
  await sleep(600);
  await guard.stop("user");
  await idle();
  const mid = (await logRows()).slice(before);
  assert.deepEqual(mid.map((r) => [r.event, r.status]), [["begin", "started"], ["end", "stopped"]], "begin and end rows, the end says stopped");
  assert.ok(mid.every((r) => r.actor === "system" && r.subject == null), "no job, no person");
  const st = await S.readState();
  assert.equal(st.extraProblem, null, "a stop is not a failure");
  assert.equal(st.extraFails ?? 0, 0);
  assert.deepEqual([runs - r0, imports - i0], [0, 0], "nothing was sorted or imported");
  assert.ok(!fs.existsSync(path.join(work, "extra.next")) || fs.readdirSync(path.join(work, "extra.next")).length === 0, "no half file");
  // while stopped: nothing starts, nothing is asked of the source
  const asks = s3.log.length;
  g.__extraClaim = null; g.__extraPeek = null;
  assert.deepEqual(await F.shown(), { ok: true, started: false, reason: "ai_stopped" });
  assert.deepEqual(await F.startNowWhy("profile"), { started: false, reason: "ai_stopped" });
  assert.equal(await F.autoRetry(), false);
  assert.equal(s3.log.length, asks, "not one request while stopped");
  assert.equal(g.__extraJob ?? null, null);
  // only the user lets it go on
  await guard.resume();
  s3.delayMs = 0;
  g.__extraClaim = null; g.__extraPeek = null;
  await S.writeState({ extraPromptDay: "2020-01-01" });
  assert.equal((await F.shown()).started, true);
  await idle();
  const all = (await logRows()).slice(before);
  assert.deepEqual(all.map((r) => [r.event, r.status]), [["begin", "started"], ["end", "stopped"], ["begin", "started"], ["end", "ok"]]);
  assert.equal(all.at(-1).host, null, "(a test's own server on this computer is not named)");
  assert.ok(!JSON.stringify(all).match(/@|\/Users\//), "nothing personal in the rows");
  await s3.close();
});

test("the list file of the source is asked for through the door too: refused, nothing is asked and the page is told", async () => {
  const keep = process.env.OJ_EXTRA_BASE;
  delete process.env.OJ_EXTRA_BASE;                                  // (the real address: a refusing door means no request is ever made)
  const calls = [];
  F.seams.preflight = async (...a) => { calls.push([a[0], String(a[1])]); throw new Error("refused"); };
  try {
    await reset();
    await S.writeState({ extraPromptDay: "2020-01-01" });
    g.__extraPeek = null; g.__extraClaim = null;
    const v = await F.visit();
    assert.deepEqual([v.show, v.why, v.offer], ["none", "blocked", null]);
    assert.deepEqual(calls, [["public-data", "https://storage.stapply.ai/"]], "the door was asked, for this host and purpose");
    assert.equal(g.__extraJob ?? null, null);
  } finally { F.seams.preflight = undefined; process.env.OJ_EXTRA_BASE = keep; }
});

test("'stop all AI' is told to the page: the update is paused, no 'updated' of an earlier run, no 100 percent frame, and the new kind-less run starts only without the whole stop", async () => {
  const { aiStoppedText, extraLine } = await import("../src/lib/refresh-core.mjs");
  const { endedWhole } = await import("../src/components/fill-text.ts");
  const t = (zh, en) => en;
  await reset({ extraOkAt: Date.now() - 60_000, extraDataAt: Date.now() - 3600_000, extraAdded: 0, extraInDay: today(), extraFirstDoneAt: Date.now() - 86400_000 * 3 });
  const view = async (aiStopped) => X.extraView(await S.readState(), { running: false, auto: true, now: Date.now(), swapped: 0, aiStopped });
  const line = async (aiStopped) => extraLine({ note: null, swapped: 0, now: Date.now(), extra: await view(aiStopped) }, t);
  const before = await view(false);
  assert.equal(before.ai_stopped, false);
  assert.match((await line(false)).text, /up to date|updated/, "a run that ended well says so");
  assert.equal(endedWhole(before), true);
  await S.writeState({ extraBusyDay: today() });   // (a run of today began and did not end well)
  await guard.stop("user");
  try {
    const stopped = await view(await X.aiStopped());
    assert.equal(stopped.ai_stopped, true);
    const l = await line(await X.aiStopped());
    assert.deepEqual([l.id, l.text, l.action], ["R10", "Update paused: you stopped all AI. It picks up again once you resume.", null]);
    assert.equal(aiStoppedText((zh) => zh), "更新停下了：你停下了所有 AI。恢复以后会接着更新。");
    assert.equal(endedWhole(stopped), false, "the 100, 100, 100 frame and 'all done' belong to a run that really ended well");
  } finally { await guard.resume(); }
  // a stop of one kind (chat) does not stop the update
  await guard.stop("user", { kind: "chat" });
  try { assert.equal(await X.aiStopped(), false); assert.equal((await F.visit()).why !== "ai_stopped", true); } finally { await guard.resume({ kind: "chat" }); }
});

test("'stop all AI' while sorting: run.py is ended, nothing is imported, nothing is written as a failure, the page says paused and not 'updated'; after the resume it goes on and says updated", async () => {
  const { extraLine } = await import("../src/lib/refresh-core.mjs");
  const t = (zh, en) => en;
  await idle();
  const s4 = await server({ files: { workday: parquet(f.workday), amazon: parquet(f.amazon) }, generatedAt: iso(NOW - 600e3) });
  process.env.OJ_EXTRA_BASE = s4.base;
  const seenBegin = [];
  const begin0 = guard.begin;
  guard.begin = async (p) => { seenBegin.push(p); return begin0.call(guard, p); };
  try {
    await reset({ extraPendingAt: Date.now() - 1000, extraPromptDay: today(), extraBusyDay: today() });
    runMs = 3000; runs = 0; imports = 0; killed = 0;
    g.__extraClaim = null; g.__extraPeek = null;
    fs.rmSync(path.join(work, "extra.next"), { recursive: true, force: true });
    const asks = (await rows("select count(*)::int as n from ai_log where action = 'extra_update'"))[0].n;
    assert.equal((await F.visit()).why, "resumed", "data waits for the library: the update goes on with the sorting");
    await until(() => g.__extraProgress?.step === "sort" && g.__extraProgress.part !== "wait");
    await guard.stop("user");
    await idle();
    assert.equal(killed, 1, "run.py was ended");
    assert.equal(imports, 0, "nothing was put into the library");
    const st = await S.readState();
    assert.deepEqual([st.extraProblem, st.extraDueAt, st.status, st.errorCode ?? null, st.extraBusyDay], [null, null, "ok", null, today()], "not a failure, no retry planned, still 'not done'");
    const rowsNow = await rows("select event, status, note from ai_log where action = 'extra_update' order by seq");
    assert.equal(rowsNow.at(-1).status, "stopped");
    assert.equal(rowsNow.length - asks, 2);
    const stoppedView = await X.extraView(st, { running: false, auto: true, now: Date.now(), swapped: 0, aiStopped: true });
    assert.deepEqual([stoppedView.ai_stopped, stoppedView.cut_short], [true, true]);
    assert.equal(extraLine({ note: null, swapped: 0, now: Date.now(), extra: stoppedView }, t).id, "R10");
    // resumed: it goes on, imports once, and now says what is true
    await guard.resume();
    runMs = 60;
    g.__extraClaim = null; g.__extraPeek = null;
    assert.equal((await F.visit()).why, "resumed");
    await idle();
    assert.equal(imports, 1);
    const st2 = await S.readState();
    assert.equal(st2.extraBusyDay ?? null, null, "a proper end");
    const v2 = await X.extraView(st2, { running: false, auto: true, now: Date.now(), swapped: 0, aiStopped: false });
    assert.equal(extraLine({ note: null, swapped: 0, now: Date.now(), extra: v2 }, t).id.startsWith("R10"), false);
    // the begin of the run says: no kind of AI work (only the whole stop covers it)
    assert.ok(seenBegin.length >= 2 && seenBegin.every((p) => p.kind === null && p.action === "extra_update"), "begin got kind null");
  } finally { guard.begin = begin0; await guard.resume().catch(() => {}); runMs = 60; await s4.close(); }
});

test("'stop all AI' at the last step: what has begun to be put in is finished and the page says so; the pop-up never opens for a stop (source check)", async () => {
  const { extraLine } = await import("../src/lib/refresh-core.mjs");
  const t = (zh, en) => en;
  const base = await X.extraView(await S.readState(), { running: false, auto: true, now: Date.now(), swapped: 0, aiStopped: true });
  const closing = extraLine({ note: null, swapped: 0, now: Date.now(), extra: { ...base, phase: "merging", progress: { step: "import", part: "bytes", done: 1, total: 2, unit: "bytes" } } }, t);
  assert.deepEqual([closing.id, /will finish/.test(closing.text), closing.action], ["R10w", true, null]);
  const sorting = extraLine({ note: null, swapped: 0, now: Date.now(), extra: { ...base, phase: "merging", progress: { step: "sort", part: "filter", done: 1, total: 2, unit: "jobs" } } }, t);
  assert.equal(sorting.id, "R10");
  const src = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "app", "library", "RefreshNote.tsx"), "utf8");
  assert.match(src, /if \(x\.ai_stopped && \(offer \|\| began\)\) \{ setOffer\(null\); setBegan\(false\); \}/, "the pop-up is closed while all AI is stopped");
  assert.match(src, /const bar = filling && !x\.skipped_today && !x\.ai_stopped/, "no progress bar for a stop");
});

test("'stop all AI' while run.py writes its files: it is not killed (a cut between its two files), and nothing is imported after it", async () => {
  await idle();
  const s5 = await server({ files: { workday: parquet(f.workday), amazon: parquet(f.amazon) }, generatedAt: iso(NOW - 600e3) });
  process.env.OJ_EXTRA_BASE = s5.base;
  try {
    await reset({ extraPendingAt: Date.now() - 1000, extraPromptDay: today(), extraBusyDay: today() });
    runMs = 300; writeHold = 1500; runs = 0; imports = 0; killed = 0;
    g.__extraClaim = null; g.__extraPeek = null;
    assert.equal((await F.visit()).why, "resumed");
    await until(() => g.__extraProgress?.part === "write");
    await guard.stop("user");
    await sleep(800);                                               // (the watcher looks every 200 ms: it had its chances)
    assert.equal(killed, 0, "not ended while it writes");
    await idle();
    assert.equal(imports, 0, "the check right before the import: stopped, nothing is put in");
    const st = await S.readState();
    assert.deepEqual([st.extraProblem, st.extraDueAt, st.status, st.errorCode ?? null, st.extraBusyDay], [null, null, "ok", null, today()]);
    assert.equal(st.extraPendingAt != null, true, "the data still waits for the library");
  } finally { writeHold = 0; runMs = 60; await guard.resume().catch(() => {}); await s5.close(); }
});

/** The shared fake server was closed on purpose by a test above: the last tests have one of their own. */
let own = null;
after(() => own?.close());
async function ownServer() {
  own ??= await server({ files: { workday: parquet(f.workday), amazon: parquet(f.amazon) }, generatedAt: iso(NOW - 3600e3) });
  process.env.OJ_EXTRA_BASE = own.base;
}

test("'update automatically from now on' is kept only when Download is pressed, never while the question is still open", async () => {
  await idle();
  await ownServer();
  clean();
  await reset({ extraPromptDay: "2020-01-01" });
  const parquetAsks = () => own.log.filter((l) => l.path.endsWith(".parquet")).length;
  const R = await import("../src/lib/refresh.ts");
  assert.equal((await F.visit()).show, "modal");
  // the question is open and the box is ticked: the page keeps that to itself; leaving by "not today" (or Esc) saves nothing
  await R.extraAction({ skipToday: true });
  assert.equal((await S.readState()).extraQuiet, false);
  assert.equal(g.__extraJob ?? null, null, "no download without Download");
  await S.writeState({ extraSkipUntil: null, extraPromptDay: "2020-01-01" }); g.__extraClaim = null; g.__extraPeek = null;
  const [asks0, runs0] = [parquetAsks(), runs];
  assert.equal((await F.visit()).show, "modal", "the next look asks again; it does not start by itself");
  assert.equal(parquetAsks(), asks0);
  assert.equal(runs, runs0);
  // Download pressed with the box ticked: both are kept together
  runMs = 60;
  const a = await R.extraAction({ shown: true, quiet: true });
  assert.equal(a.started, true);
  assert.equal(a.extra.quiet, true);
  assert.equal((await S.readState()).extraQuiet, true);
  await idle();
  await S.writeState({ extraQuiet: false });
  // the page side: while the question is open the box is only a wish; the switch (saved at once) exists after the download began
  const dlg = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "components", "FillDialog.tsx"), "utf8");
  assert.match(dlg, /checked=\{asking \? want : quiet\} onChange=\{\(e\) => \(asking \? setWant\(e\.target\.checked\) : onQuiet\(e\.target\.checked\)\)\}/);
  assert.match(dlg, /onClick=\{when\(\(\) => onStart\(want\)\)\}/);
});

test("what is downloaded goes in without reading the career pages: run.py only builds, today's refresh of the boards stays due and is asked for afterwards", async () => {
  await idle(); await ownServer(); clean();
  const stale = Date.now() - 30 * 3600_000;
  await reset({ lastSuccessAt: stale });
  spawned.length = 0;
  let kicks = 0;
  g.__refreshKick = () => { kicks++; };
  // the boards are being read meanwhile, for as long as it takes: that is not the slot, nothing waits for it
  g.__refreshLooking = true;
  g.__refreshBoards = { done: 6700, total: 6770, waiting: 70, names: ["Fictional Slow Co"], early: false, reading: true };
  try {
    const w = watch();
    assert.equal((await F.shown()).started, true);
    await idle();
    w.stop();
    assert.deepEqual(spawned, [["pipeline/run.py", "--build-only"]]);
    assert.equal(imports, 1, "in the library while the boards are still being read");
    const st = await S.readState();
    assert.equal(st.extraPendingAt, null);
    assert.equal(st.lastSuccessAt, stale, "the boards were not read: they are still due");
    assert.equal(kicks, 1, "and are looked at next");
    assert.ok(!w.seen.some((p) => p.part === "wait" && p.movedAt < Date.now() - 5_000), "it did not sit waiting");
    const R = await import("../src/lib/refresh.ts");
    const v = await R.refreshView();
    assert.deepEqual([v.running, v.boards.waiting, v.note.boards.names[0]], [true, 70, "Fictional Slow Co"], "the page can say what the update waits for");
  } finally { delete g.__refreshKick; g.__refreshLooking = false; g.__refreshBoards = null; }
});
