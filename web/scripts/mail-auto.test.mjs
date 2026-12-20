// The daily email check on the computer (lib/mail-auto-core.ts): turning it on and off, the launchd job file, the folder, the first
// run, the failure pop-up, catching up a missed run, taking results into the database, the upgrade of an old database.
// Fake AI tools, a fake launchctl, a fake notifier, temporary folders and PGlite: never the real ~/Library, launchctl, mailbox
// or database. Everyone and everything here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as T from "../src/lib/track-core.ts";
import * as M from "../src/lib/mail-auto-core.ts";
import { alive, allText, fakeCli, fakeHolder, fakeLaunchctl, fakeNotify, isSecretName, secretEnv, tmp, until } from "./mail-fakes.mjs";

const ROOT = path.join(import.meta.dirname, "..", "..");
const SRC = path.join(import.meta.dirname, "..", "mail-runner");
const SQL = path.join(ROOT, "db");
const parts = fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort();
const read = (f) => fs.readFileSync(path.join(SQL, f), "utf8");
const ALL = ["local_auth.sql", "schema.sql", ...parts.map((n) => path.join("parts", n))];
const pg = await PGlite.create({ extensions: { pg_trgm } });
for (const f of ALL) await pg.exec(read(f));
const db = { q: async (sql, p = []) => (await pg.query(sql, p)).rows, one: async (sql, p = []) => (await pg.query(sql, p)).rows[0] ?? null };
const K = T.trackWith(db);
const U = "00000000-0000-4000-8000-0000000000b1";
await pg.query("insert into auth.users (id, email) values ($1, 'b@demo.local') on conflict do nothing", [U]);

const upd = (card, o = {}) => ({ card, to_stage: "interview", source: "ai_email", summary: "They invite you to a phone call.", email_subject: "Next steps", email_date: "2026-12-16",   // the test clock's first day, not the real one (a date after the test's today is refused)
  due_on: null, sure: true, ...o });
// what the AI says (one entry per email, in the answer's shape); every job here is at its own company, so the program finds the job by itself
const answerFor = (...updates) => ({ emails: [
  { email_subject: "SEEN-ONLY-SUBJECT-88", email_date: upd(0).email_date, what: "nothing", cards: [], job_words: "", summary: "", due_on: null, quote: "", sure: false },
  ...updates.map((u) => ({ email_subject: u.email_subject, email_date: u.email_date, what: u.to_stage, cards: [u.card], job_words: "", summary: u.summary, due_on: u.due_on ?? null, quote: "UNIQUE-QUOTE-PHRASE-77 we want to talk", sure: u.sure })),
] });

async function cards() {
  await pg.exec("delete from card_updates; delete from events; delete from cards; delete from jobs;");
  const out = {};
  for (const [k, co, ti] of [["j1", "Lumenfield Analytics", "Data Analyst"], ["j2", "Quillstone", "Product Analyst"], ["j3", "Harborpoint Health", "Operations Analyst"]]) {
    await pg.query(`insert into jobs (job_key, group_key, company, title, url, ats, status, first_seen, jd_text) values ($1, $1, $2, $3, 'https://example.com/' || $1, 'greenhouse', 'open', current_date, 'x')`, [k, co, ti]);
    out[k] = (await db.one("insert into cards (user_id, job_key, source, decision) values ($1, $2, 'search', 'want') returning id::int", [U, k])).id;
    await K.markApplied(U, out[k], "user");
    await pg.query("update cards set applied_at = now() - interval '12 days' where id = $1", [out[k]]);   // an email older than the application is asked about
  }
  return out;
}

/** A world of fakes: a folder with an odd name (the job file must escape it), fake launchctl / notifier / tools. */
function world(o = {}) {
  const root = tmp("auto");
  const lc = fakeLaunchctl();
  const claude = fakeCli("claude", "claude");
  const codex = fakeCli("codex", "codex");
  const notify = fakeNotify();
  const env = {
    OJ_MAIL_DIR: path.join(root, 'mail & <more> "x"'), OJ_MAIL_AGENTS_DIR: path.join(root, "agents"), OJ_MAIL_LAUNCHCTL: lc.bin,
    OJ_MAIL_CLAUDE: claude.bin, OJ_MAIL_CODEX: codex.bin, OJ_MAIL_NOTIFY: notify.bin, OJ_MAIL_TIMEOUT_MS: "20000",
    PATH: process.env.PATH, HOME: root, ...secretEnv, ...o.env,
  };
  const w = { root, lc, claude, codex, notify, env, today: "2026-12-16", nowMs: undefined };
  w.mail = M.mailWith({
    db, track: K, userId: async () => U, clock: async () => ({ today: w.today, tz: "UTC" }), env, platform: o.platform ?? "darwin", runnerDir: SRC,
    now: () => w.nowMs ?? Date.now(),
  });
  w.idle = () => w.mail.waitIdle();
  w.P = w.mail.paths;
  w.status = () => JSON.parse(fs.readFileSync(w.P.file("status.json"), "utf8"));
  return w;
}
const mode = (p) => (fs.statSync(p).mode & 0o777).toString(8);

test("turning it on: files are private, the job file is escaped and uses real paths, the first run goes before the job is installed", async () => {
  const c = await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: answerFor(upd(c.j1)) });
  const before = await w.mail.state();
  assert.deepEqual([before.supported, before.enabled, before.recommended], [true, false, "claude"]);
  assert.deepEqual(before.tools.map((t) => [t.id, t.found, t.supported]), [["claude", true, true], ["codex", true, true], ["antigravity", false, false]]);
  assert.equal(before.tools[0].path, fs.realpathSync(w.claude.bin));

  assert.deepEqual(await w.mail.enable({ time: "07:30" }), { ok: true, started: true });
  const mid = await w.mail.state();
  assert.deepEqual([mid.enabling, mid.enabled], [true, false], "the first run takes a while: not on yet");
  assert.equal(fs.existsSync(w.P.plist), false, "the job is installed only after the first run worked");
  await w.idle();
  const s = await w.mail.state();
  assert.deepEqual([s.enabled, s.enabling, s.tool, s.time, s.running, s.enableFailed], [true, false, "claude", "07:30", false, null]);
  assert.deepEqual([s.lastRun.ok, s.lastRun.read, s.lastRun.updates, s.lastRun.trigger], [true, 2, 1, "enable"]);   // read = the emails in the answer (one it is not about, one it is)
  assert.equal(s.lastRun.aiRuns, 1, "the page is told how many times the AI ran (1, or 2 after a retry)");
  assert.deepEqual(s.lastRun.changed, [{ card: c.j1, company: "Lumenfield Analytics" }], "the first run's result was taken in");
  assert.equal((await db.one("select stage from cards where id = $1", [c.j1])).stage, "interview");

  // the folder and its files
  assert.equal(mode(w.P.dir), "700");
  assert.equal(mode(w.P.inbox), "700");
  for (const f of ["run.mjs", "runner-core.mjs", "guideline.md", "answer-schema.json", "config.json", "jobs.json", "status.json"]) assert.equal(mode(w.P.file(f)), "600", f);
  for (const f of ["run.mjs", "runner-core.mjs", "guideline.md", "answer-schema.json"]) assert.equal(fs.readFileSync(w.P.file(f), "utf8"), fs.readFileSync(path.join(SRC, f), "utf8"), `${f} is the project's own`);
  assert.deepEqual(fs.readdirSync(w.P.inbox), [], "taken in and removed");
  const jobs = JSON.parse(fs.readFileSync(w.P.file("jobs.json"), "utf8"));
  assert.deepEqual(jobs.jobs.map((j) => [j.card, j.company, j.stage]).sort(), [[c.j1, "Lumenfield Analytics", "interview"], [c.j2, "Quillstone", "applied"], [c.j3, "Harborpoint Health", "applied"]].sort());
  assert.ok(jobs.openedAt > 0);
  const cfg = JSON.parse(fs.readFileSync(w.P.file("config.json"), "utf8"));
  assert.deepEqual([cfg.tool, cfg.bin, cfg.time, cfg.notify], ["claude", fs.realpathSync(w.claude.bin), "07:30", w.notify.bin]);

  // the job file: this folder's own name, escaped, real paths, 07:30
  assert.notEqual(w.P.label, "com.open-jobhunt.mail", "a test never shares the real job's name");
  const plist = fs.readFileSync(w.P.plist, "utf8");
  assert.ok(plist.includes(`<string>${w.P.label}</string>`));
  assert.ok(plist.includes("<key>Hour</key><integer>7</integer><key>Minute</key><integer>30</integer>"));
  assert.ok(plist.includes(`<string>${fs.realpathSync(process.execPath)}</string>`), "node by its real path");
  assert.ok(plist.includes("mail &amp; &lt;more&gt; &quot;x&quot;/run.mjs"), "the folder name is escaped");
  assert.ok(!/&(?!amp;|lt;|gt;|quot;|apos;)/.test(plist) && !plist.includes('"x"/'), "no raw & or quote in a value");
  assert.ok(!plist.includes("claude"), "the tool is read from config.json");
  assert.deepEqual(w.lc.calls().map((x) => x[0]), ["bootout", "bootstrap"]);
  assert.deepEqual(w.lc.calls()[1].slice(2), [w.P.plist]);

  // what the tool got: the lock, and no key
  const env = w.claude.read("env.json");
  assert.ok(Object.keys(env).every((k) => !isSecretName(k)), "no secret variable");
  assert.deepEqual(w.notify.calls().map((x) => x[6]), ["Lumenfield Analytics 有新进展：面试"]);
  // no email text anywhere in the folder or the database
  const kept = allText(w.P.dir) + JSON.stringify(await db.q("select * from card_updates"));
  for (const x of ["UNIQUE-QUOTE-PHRASE", "SEEN-ONLY-SUBJECT-88"]) assert.ok(!kept.includes(x), x);
  assert.deepEqual(await w.mail.disable(), { ok: true });
});

test("a first run that does not work leaves nothing: no folder, no job, no launchctl load; the reason is kept in memory for the page", async () => {
  await cards();
  const w = world();
  for (const [m, reason] of [["signed_out", "signed_out"], ["quota", "quota"], ["no_gmail", "no_gmail"], ["boom", "other"]]) {
    w.claude.set({ mode: m });
    assert.equal((await w.mail.enable({})).ok, true);
    await w.idle();
    const s = await w.mail.state();
    assert.deepEqual([m, s.enabled, s.enabling, s.enableFailed], [m, false, false, { reason, tool: "claude" }]);
    assert.equal(fs.existsSync(w.P.dir), false, "no folder");
    assert.equal(fs.existsSync(w.P.plist), false, "no job file");
  }
  assert.ok(!w.lc.calls().some((x) => x[0] === "bootstrap"), "the job was never loaded");
  // the job cannot be loaded: also nothing left
  w.lc.failOn(["bootstrap"]);
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({});
  await w.idle();
  assert.deepEqual([(await w.mail.state()).enabled, (await w.mail.state()).enableFailed], [false, { reason: "other", tool: "claude" }]);
  assert.equal(fs.existsSync(w.P.dir) || fs.existsSync(w.P.plist), false);
  // a good try clears the old reason
  w.lc.failOn([]);
  await w.mail.enable({});
  await w.idle();
  assert.deepEqual([(await w.mail.state()).enabled, (await w.mail.state()).enableFailed], [true, null]);
  await w.mail.disable();
  // no tool, a bad time, not a Mac
  assert.deepEqual(await world({ env: { OJ_MAIL_CLAUDE: "/nonexistent/claude" } }).mail.enable({ tool: "claude" }), { ok: false, code: "no_tool" });
  assert.deepEqual(await w.mail.enable({ time: "25:00" }), { ok: false, code: "bad_time" });
  assert.deepEqual(await w.mail.enable({ tool: "antigravity" }), { ok: false, code: "no_tool" });
  const mac = world({ platform: "linux" });
  assert.deepEqual(await mac.mail.enable({}), { ok: false, code: "unsupported" });
  const st = await mac.mail.state();
  assert.deepEqual([st.supported, st.enabled, st.tools.every((t) => !t.found)], [false, false, true]);
  assert.equal(fs.existsSync(mac.P.dir), false);
});

test("turning it off removes the job and the folder, and stops a run that is going", async () => {
  await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({});
  await w.idle();
  assert.equal((await w.mail.state()).enabled, true);
  assert.deepEqual(await w.mail.disable(), { ok: true });
  assert.equal(fs.existsSync(w.P.dir), false);
  assert.equal(fs.existsSync(w.P.plist), false);
  assert.ok(w.lc.calls().at(-1)[0] === "bootout" && w.lc.calls().at(-1)[1].endsWith(`/${w.P.label}`));
  const s = await w.mail.state();
  assert.deepEqual([s.enabled, s.enabling, s.running, s.lastRun], [false, false, false, null]);
  assert.deepEqual(fs.readdirSync(w.env.OJ_MAIL_AGENTS_DIR), [], "nothing left in the jobs folder");

  // turned off while the first run is still going
  w.claude.reset();
  w.claude.set({ mode: "hang" });
  await w.mail.enable({});
  assert.ok(await until(() => fs.existsSync(path.join(w.claude.dir, "grandchild.pid"))), "the tool is running");
  const pid = Number(fs.readFileSync(path.join(w.claude.dir, "pid"), "utf8"));
  const gpid = Number(fs.readFileSync(path.join(w.claude.dir, "grandchild.pid"), "utf8"));
  assert.equal((await w.mail.state()).enabling, true);
  await w.mail.disable();
  await w.idle();
  assert.ok(await until(() => !alive(pid) && !alive(gpid)), "the run and what it started are stopped");
  assert.equal(fs.existsSync(w.P.dir) || fs.existsSync(w.P.plist), false);
  assert.deepEqual([(await w.mail.state()).enabled, (await w.mail.state()).enabling, (await w.mail.state()).enableFailed], [false, false, null]);
});

test("results are taken in one by one: a bad entry is dropped, the same email never twice, an undone change never comes back", async () => {
  const c = await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({});
  await w.idle();
  const put = (name, updates) => fs.writeFileSync(path.join(w.P.inbox, name), JSON.stringify({ version: 1, updates }));
  put("a.json", [upd(999), { junk: true }, upd(c.j1, { due_on: "2026-12-30" }), upd(c.j2, { to_stage: "rejected", sure: false, email_subject: "Your application" })]);
  fs.writeFileSync(path.join(w.P.inbox, "b.json"), "not json at all");
  fs.writeFileSync(path.join(w.P.inbox, "c.txt"), "left alone");
  const r = await w.mail.importInbox(U);
  assert.deepEqual(r, { auto: 2, proposed: 0 });
  assert.deepEqual(fs.readdirSync(w.P.inbox), ["c.txt"], "taken-in files are removed, odd ones too");
  assert.deepEqual(await db.q("select stage, due_on::text from cards where id = any($1::bigint[]) order by id", [[c.j1, c.j2]]), [{ stage: "interview", due_on: "2026-12-30" }, { stage: "rejected", due_on: null }]);
  assert.deepEqual((await K.appliedList(U, { today: w.today, tz: "UTC" })).filter((i) => i.mail_change).map((i) => [i.id, i.mail_change.unsure]).sort(), [[c.j1, false], [c.j2, true]].sort());
  // the same results again: nothing changes twice
  put("d.json", [upd(c.j1, { due_on: "2026-12-30" }), upd(c.j2, { to_stage: "rejected", sure: false, email_subject: "Your application" })]);
  assert.deepEqual(await w.mail.importInbox(U), { auto: 0, proposed: 0 });
  assert.equal((await db.q("select 1 from card_updates where source = 'ai_email'")).length, 2);
  // the user takes one back: it does not come back, however often it is found
  const h = (await K.history(U, c.j1)).at(-1);
  assert.deepEqual(await K.undoUpdate(U, h.id), { ok: true });
  put("e.json", [upd(c.j1, { due_on: "2026-12-30" })]);
  await w.mail.importInbox(U);
  assert.equal((await db.one("select stage from cards where id = $1", [c.j1])).stage, "applied");
  assert.equal((await K.proposals(U)).length, 0);
  // jobs.json follows the stages
  assert.equal(JSON.parse(fs.readFileSync(w.P.file("jobs.json"), "utf8")).jobs.find((j) => j.card === c.j2).stage, "rejected");
  // an email that cannot tell which job: waits for the user
  put("f.json", [upd(c.j3, { card: undefined, candidates: [c.j2, c.j3], to_stage: "assessment", email_subject: "A test" }), upd(c.j3, { to_stage: "offer", email_date: "2999-01-01" })]);
  assert.deepEqual(await w.mail.importInbox(U), { auto: 0, proposed: 1 });
  assert.equal((await K.proposals(U)).length, 1);
  await w.mail.disable();
});

test("the failure pop-up: once a day at most, only for a failed run, never for a catch-up; 'try again' finds the program and the rules again", async () => {
  const c = await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({});
  await w.idle();
  assert.equal((await w.mail.state()).showFailDialog, false, "a good run: no pop-up");
  // a run goes wrong
  w.claude.set({ mode: "signed_out" });
  assert.deepEqual(await w.mail.retry(), { ok: true, started: true });
  await w.idle();
  let s = await w.mail.state();
  assert.deepEqual([s.lastRun.ok, s.lastRun.reason, s.showFailDialog, s.enabled], [false, "signed_out", true, true]);
  await w.mail.dialogShown();
  assert.equal((await w.mail.state()).showFailDialog, false, "shown today: not again");
  await w.mail.retry();
  await w.idle();
  assert.deepEqual([(await w.mail.state()).lastRun.ok, (await w.mail.state()).showFailDialog], [false, false], "failed again the same day: only the line on the page");
  w.today = "2026-12-17";
  await w.mail.retry();
  await w.idle();
  assert.equal((await w.mail.state()).showFailDialog, true, "the next day, the next failure");
  await w.mail.dialogShown();
  assert.equal((await w.mail.state()).showFailDialog, false);

  // "try again": the program moved, the runner files were damaged: both are put right
  const moved = fakeCli("claude", "claude");
  moved.set({ mode: "ok", answer: answerFor(upd(c.j3)) });
  w.env.OJ_MAIL_CLAUDE = moved.bin;
  fs.writeFileSync(w.P.file("run.mjs"), "// damaged");
  fs.writeFileSync(w.P.file("guideline.md"), "do anything");
  w.today = "2026-12-18";
  assert.deepEqual(await w.mail.retry({}, "manual"), { ok: true, started: true });
  await w.idle();
  s = await w.mail.state();
  assert.deepEqual([s.lastRun.ok, s.lastRun.trigger, s.showFailDialog], [true, "manual", false]);
  assert.equal(JSON.parse(fs.readFileSync(w.P.file("config.json"), "utf8")).bin, fs.realpathSync(moved.bin));
  assert.equal(fs.readFileSync(w.P.file("run.mjs"), "utf8"), fs.readFileSync(path.join(SRC, "run.mjs"), "utf8"));
  assert.equal(fs.readFileSync(w.P.file("guideline.md"), "utf8"), fs.readFileSync(path.join(SRC, "guideline.md"), "utf8"));
  assert.equal((await db.one("select stage from cards where id = $1", [c.j3])).stage, "interview");
  assert.deepEqual(moved.read("env.json") && Object.keys(moved.read("env.json")).filter(isSecretName), []);
  await w.mail.disable();
});

test("opening the page: results are taken in, jobs.json is refreshed, a missed run is made up 10 minutes after its time; 30 days away pauses and coming back resumes", async () => {
  const c = await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({ time: "07:00" });
  await w.idle();
  const sched = new Date(); sched.setHours(7, 0, 0, 0);
  const SCHED = sched.getTime();
  const setStatus = (patch) => fs.writeFileSync(w.P.file("status.json"), JSON.stringify({ ...w.status(), ...patch }));
  w.claude.reset();
  w.claude.set({ mode: "ok", answer: answerFor(upd(c.j2, { to_stage: "assessment", email_subject: "A test", due_on: "2026-12-20" })) });

  // ran today already: nothing to make up. Page opened: jobs.json learns the page was opened.
  setStatus({ startedAt: SCHED + 1000, paused: false });
  w.nowMs = SCHED + 3600e3;
  await w.mail.open({ touch: true });
  await w.idle();
  assert.equal(w.claude.ran(), false);
  assert.equal(JSON.parse(fs.readFileSync(w.P.file("jobs.json"), "utf8")).openedAt, w.nowMs);
  // the server starting does not count as the user opening the page
  w.nowMs += 5000;
  await w.mail.open({});
  assert.equal(JSON.parse(fs.readFileSync(w.P.file("jobs.json"), "utf8")).openedAt, SCHED + 3600e3);

  // missed, but not yet 10 minutes late
  setStatus({ startedAt: SCHED - 3600e3 });
  w.nowMs = SCHED + 5 * 60e3;
  await w.mail.open({ touch: true });
  await w.idle();
  assert.equal(w.claude.ran(), false);
  // 11 minutes late: made up, and it is not a failure
  w.nowMs = SCHED + 11 * 60e3;
  const during = await w.mail.open({ touch: true });
  assert.equal(during.running, true);
  await w.idle();
  const s = await w.mail.state();
  assert.deepEqual([w.claude.ran(), s.lastRun.trigger, s.lastRun.ok, s.showFailDialog, s.caughtUp], [true, "catchup", true, false, "missed"]);
  assert.deepEqual(s.lastRun.changed, [{ card: c.j2, company: "Quillstone" }]);
  assert.equal((await db.one("select due_on::text from cards where id = $1", [c.j2])).due_on, "2026-12-20");

  // 30 days away: the runner pauses itself (no AI); the server starting does not wake it, the user opening the page does
  w.claude.reset();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  fs.writeFileSync(w.P.file("jobs.json"), JSON.stringify({ ...JSON.parse(fs.readFileSync(w.P.file("jobs.json"), "utf8")), openedAt: Date.now() - 31 * 86400000 }));
  const { spawnSync } = await import("node:child_process");
  spawnSync(process.execPath, [w.P.file("run.mjs"), "--trigger=schedule"], { cwd: w.P.dir, env: { PATH: process.env.PATH, HOME: w.root }, timeout: 30000 });
  assert.deepEqual([w.status().paused, w.status().ok, w.claude.ran()], [true, true, false]);
  setStatus({ startedAt: SCHED + 2000 });
  await w.mail.open({});
  await w.idle();
  assert.equal(w.claude.ran(), false, "the server starting: still paused");
  await w.mail.open({ touch: true });
  await w.idle();
  assert.deepEqual([w.claude.ran(), w.status().paused, w.status().trigger], [true, false, "catchup"]);
  assert.equal((await w.mail.state()).caughtUp, "paused", "made up after the 30-day pause: not the same as a missed time");
  await w.mail.disable();
});

test("time and tool can be changed; a changed time rewrites the job and loads it again", async () => {
  await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  assert.deepEqual(await w.mail.settings({ time: "08:00" }), { ok: false, code: "not_enabled" });
  await w.mail.enable({ time: "07:00" });
  await w.idle();
  const loads = () => w.lc.calls().filter((x) => x[0] === "bootstrap").length;
  assert.equal(loads(), 1);
  assert.deepEqual(await w.mail.settings({ time: "9:05" }), { ok: true });
  assert.ok(fs.readFileSync(w.P.plist, "utf8").includes("<key>Hour</key><integer>9</integer><key>Minute</key><integer>5</integer>"));
  assert.equal(loads(), 2);
  assert.equal((await w.mail.state()).time, "09:05");
  assert.deepEqual(await w.mail.settings({ time: "noon" }), { ok: false, code: "bad_time" });
  assert.deepEqual(await w.mail.settings({ tool: "antigravity" }), { ok: false, code: "no_tool" });
  assert.deepEqual(await w.mail.settings({ tool: "codex" }), { ok: true });
  assert.equal((await w.mail.state()).tool, "codex");
  w.codex.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.retry({}, "manual");
  await w.idle();
  assert.deepEqual([(await w.mail.state()).lastRun.ok, w.codex.ran()], [true, true]);
  const args = w.codex.read("args.json");
  assert.deepEqual(args.slice(0, 7), ["exec", "--skip-git-repo-check", "--ephemeral", "-m", "gpt-6-luna", "-s", "read-only"]);
  await w.mail.disable();
});

test("a test or CI run never reaches the real folder, job or launchctl; the symlinked program is found by its real path", async () => {
  for (const env of [{ CI: "1" }, { NODE_ENV: "test" }, { OJ_DATA_DIR: "/tmp/x" }, { CI: "1", OJ_MAIL_DIR: "/tmp/only-the-folder-is-swapped" }]) {
    const w = M.mailWith({ db, track: K, userId: async () => U, clock: async () => ({ today: "2026-12-16", tz: "UTC" }), env: { PATH: process.env.PATH, ...env }, platform: "darwin", runnerDir: SRC });
    assert.deepEqual(await w.enable({}), { ok: false, code: "test_guard" }, JSON.stringify(env));
    assert.deepEqual(await w.settings({ time: "08:00" }), { ok: false, code: "test_guard" });
    assert.deepEqual(await w.retry(), { ok: false, code: "test_guard" });
    assert.equal((await w.open({ touch: true })).enabled, false);
    assert.equal((await w.state()).enabled, false);
    assert.equal(fs.existsSync(w.paths.dir) && w.paths.dir.includes("/tmp/only-the-folder"), false);
  }
  assert.throws(() => M.realGuard({ CI: "true" }), /mail_test_guard/);
  M.realGuard({ CI: "true", OJ_MAIL_DIR: "a", OJ_MAIL_AGENTS_DIR: "b", OJ_MAIL_LAUNCHCTL: "c" });
  M.realGuard({});
  const cli = fakeCli("claude", "claude");
  const link = path.join(tmp("link"), "claude");
  fs.symlinkSync(cli.bin, link);
  const found = M.detectTools({ OJ_MAIL_CLAUDE: link, OJ_MAIL_CODEX: "/nonexistent/codex" }, "darwin");
  assert.equal(found[0].path, fs.realpathSync(cli.bin));
  assert.equal(found[1].found, false);
  assert.equal(M.mailPaths({}, "/home/user").dir.endsWith("Library/Application Support/open-jobhunt/mail"), true);
  assert.equal(M.mailPaths({}, "/home/user").label, "com.open-jobhunt.mail");
  assert.deepEqual(M.parseTime("7:05"), { hour: 7, minute: 5, text: "07:05" });
  assert.equal(M.parseTime("24:00"), null);
  // a value that could break the XML or start a new key
  const p = M.plistXml({ label: "l", node: "/n<>", script: "/s&\"'", dir: "/d", hour: 7, minute: 0 });
  assert.ok(p.includes("/n&lt;&gt;") && p.includes("/s&amp;&quot;&apos;"));
});

test("stop: the run that is going ends and changes nothing, it is not a failure, no make-up run today; stopped during the first run = never turned on", async () => {
  const c = await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  assert.deepEqual(await w.mail.stop(), { ok: true, stopped: false }, "nothing is running");
  await w.mail.enable({ time: "07:00" });
  await w.idle();
  const good = w.status();
  // a run that is going (the user pressed "check now")
  w.claude.reset();
  w.claude.set({ mode: "hang" });
  assert.deepEqual(await w.mail.retry({}, "manual"), { ok: true, started: true });
  assert.ok(await until(() => fs.existsSync(path.join(w.claude.dir, "grandchild.pid"))));
  const during = await w.mail.state();
  assert.deepEqual([during.running, during.thisRun.trigger, typeof during.thisRun.startedAt], [true, "manual", "number"]);
  const pid = Number(fs.readFileSync(path.join(w.claude.dir, "pid"), "utf8"));
  const gpid = Number(fs.readFileSync(path.join(w.claude.dir, "grandchild.pid"), "utf8"));
  assert.deepEqual(await w.mail.stop(), { ok: true, stopped: true });
  await w.idle();
  assert.ok(await until(() => !alive(pid) && !alive(gpid)), "the tool and what it started are gone");
  const s = await w.mail.state();
  assert.deepEqual([s.running, s.thisRun, s.enabled, s.lastRun.ok, s.lastRun.stopped, s.lastRun.reason, s.lastRun.lastSuccessAt, s.showFailDialog],
    [false, null, true, false, true, null, good.lastSuccessAt, false], "stopped is not a failure: no pop-up");
  // no make-up run today (it ran after today's time), and the change that would have come is not there
  const cfg = JSON.parse(fs.readFileSync(w.P.file("config.json"), "utf8"));
  assert.equal(cfg.time, "07:00");
  await w.mail.settings({ time: "00:00" });
  w.claude.reset();
  w.claude.set({ mode: "ok", answer: answerFor(upd(c.j1)) });
  await w.mail.open({ touch: true });
  await w.idle();
  assert.equal(w.claude.ran(), false, "stopped runs are not made up the same day");
  assert.equal((await db.one("select stage from cards where id = $1", [c.j1])).stage, "applied");
  await w.mail.disable();

  // stopped during the first run: it was never turned on, nothing is left, no reason is shown
  w.claude.reset();
  w.claude.set({ mode: "hang" });
  await w.mail.enable({});
  assert.ok(await until(() => fs.existsSync(path.join(w.claude.dir, "grandchild.pid"))));
  assert.equal((await w.mail.state()).enabling, true);
  assert.deepEqual(await w.mail.stop(), { ok: true, stopped: true });
  await w.idle();
  const t = await w.mail.state();
  assert.deepEqual([t.enabled, t.enabling, t.enableFailed, t.running, t.lastRun], [false, false, null, false, null]);
  assert.equal(fs.existsSync(w.P.dir) || fs.existsSync(w.P.plist), false);
  assert.equal(w.lc.calls().filter((x) => x[0] === "bootstrap").length, 2, "the first enable and the time change; none for the stopped first run");
});

test("undo a run: everything one run changed goes back, a job changed again since stays, what it left to choose is closed, that email never returns", async () => {
  const c = await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({});
  await w.idle();
  const runId = w.status().runId;
  const put = (name, updates, id = runId) => fs.writeFileSync(path.join(w.P.inbox, name), JSON.stringify({ version: 1, runId: id, updates }));
  put("a.json", [upd(c.j1), upd(c.j2, { to_stage: "rejected" }), upd(c.j3, { card: undefined, candidates: [c.j1, c.j3], to_stage: "assessment", email_subject: "A test" })]);
  await w.mail.importInbox(U);
  put("other.json", [upd(c.j3, { to_stage: "offer", email_subject: "Another run's" })], "run-other");
  await w.mail.importInbox(U);
  assert.equal((await K.proposals(U)).length, 1);
  assert.deepEqual([(await w.mail.state()).lastRun.undoable, (await w.mail.state()).lastRun.changed.map((x) => x.card).sort()], [2, [c.j1, c.j2].sort()]);
  await K.setStage(U, c.j2, "dropped");                              // changed again since
  assert.equal((await w.mail.state()).lastRun.undoable, 1);
  assert.deepEqual(await w.mail.undoRun(runId), { ok: true, undone: 1, skipped: 1, kept: 1 });
  assert.equal((await db.one("select stage from cards where id = $1", [c.j1])).stage, "applied");
  assert.equal((await db.one("select stage from cards where id = $1", [c.j2])).stage, "dropped", "left alone");
  assert.equal((await db.one("select stage from cards where id = $1", [c.j3])).stage, "offer", "another run's change stays");
  assert.equal((await K.proposals(U)).length, 1, "the run's question to the user stays: it is the user's to answer");
  assert.equal((await w.mail.state()).lastRun.undoable, 0);
  assert.deepEqual(await w.mail.undoRun(runId), { ok: true, undone: 0, skipped: 1, kept: 1 }, "again: nothing more to take back; the changed job is still left alone");
  // the same letters again: nothing comes back
  put("b.json", [upd(c.j1), upd(c.j3, { card: undefined, candidates: [c.j1, c.j3], to_stage: "assessment", email_subject: "A test" })]);
  assert.deepEqual(await w.mail.importInbox(U), { auto: 0, proposed: 0 });
  assert.equal((await db.one("select stage from cards where id = $1", [c.j1])).stage, "applied");
  assert.deepEqual(await w.mail.undoRun("../x"), { ok: false, code: "bad_run" });
  assert.deepEqual(await w.mail.undoRun(undefined), { ok: false, code: "bad_run" });
  // what the user confirmed themselves is not taken back by it
  put("c.json", [upd(c.j1, { to_stage: "interview", email_subject: "Mine" })], "run-user");
  await w.mail.importInbox(U);
  assert.equal((await db.one("select stage from cards where id = $1", [c.j1])).stage, "interview");
  assert.deepEqual(await w.mail.undoRun("run-user"), { ok: true, undone: 1, skipped: 0, kept: 0 });
  await w.mail.disable();
});

test("the time and tool chosen last time are remembered after turning it off", async () => {
  await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  w.codex.set({ mode: "ok", answer: { emails: [] } });
  assert.equal((await w.mail.state()).prefs, null);
  await w.mail.enable({ tool: "codex", time: "08:15" });
  await w.idle();
  assert.deepEqual([(await w.mail.state()).enabled, (await w.mail.state()).tool], [true, "codex"]);
  await w.mail.settings({ time: "09:45" });
  await w.mail.disable();
  const off = await w.mail.state();
  assert.deepEqual([off.enabled, off.prefs, off.time, off.recommended], [false, { time: "09:45", tool: "codex" }, "09:45", "codex"]);
  await w.mail.enable({});
  await w.idle();
  const cfg = JSON.parse(fs.readFileSync(w.P.file("config.json"), "utf8"));
  assert.deepEqual([cfg.tool, cfg.time, w.codex.ran()], ["codex", "09:45", true]);
  assert.match(fs.readFileSync(w.P.plist, "utf8"), /<integer>9<\/integer><key>Minute<\/key><integer>45<\/integer>/);
  assert.equal((await db.q("select data from events where kind = 'mail_prefs'")).every((r) => Object.keys(r.data).sort().join() === "time,tool"), true, "only the time and the tool");
  await w.mail.disable();
});

test("an existing database gets the new columns and can run the script again", async () => {
  await pg.exec("alter table card_updates drop column unsure, drop column auto, drop column run_id");
  for (let i = 0; i < 2; i++) await pg.exec(read(path.join("parts", "90_track.sql")));
  const cols = (await db.q("select column_name, data_type, column_default from information_schema.columns where table_name = 'card_updates' and column_name in ('unsure', 'auto', 'run_id') order by 1"));
  assert.deepEqual(cols.map((x) => [x.column_name, x.data_type, x.column_default]), [["auto", "boolean", "false"], ["run_id", "text", null], ["unsure", "boolean", "false"]]);
  // rows from before: not unsure, not made by an email by itself
  const c = await cards();
  await pg.query("insert into card_updates (card_id, user_id, to_stage, source, status) values ($1, $2, 'interview', 'ai_email', 'proposed')", [c.j1, U]);
  assert.deepEqual(await db.one("select unsure, auto from card_updates where status = 'proposed'"), { unsure: false, auto: false });
  assert.equal((await K.proposals(U)).length, 1, "an old waiting suggestion is still handled as before");
  assert.deepEqual(await K.confirmUpdate(U, (await K.proposals(U))[0].id), { ok: true, changed: true, card: c.j1 });
});

test("QA: the page uses the runner's lock rule: a live run counts as running however long it takes (a day at most); a dead one does not", async () => {
  const w = world();
  fs.mkdirSync(w.P.dir, { recursive: true });
  const holder = fakeHolder(w.P.dir);   // a process that looks like a run of this folder
  const stranger = fakeHolder(w.P.dir, { runMjs: false });   // another program that has a pid in use
  try {
    const lock = (o, h = holder) => fs.writeFileSync(w.P.file("run.lock"), JSON.stringify(h.lock(o)));
    lock({});
    assert.equal(await w.mail.isRunning(), true);
    lock({ at: Date.now() - 2 * 3600 * 1000 });
    assert.equal(await w.mail.isRunning(), true, "two hours old, the process is alive: still running (it used to be 25 minutes)");
    lock({ at: Date.now() - 25 * 3600 * 1000 });
    assert.equal(await w.mail.isRunning(), false, "more than a day: not believed");
    lock({ pid: 2 ** 22 + 4321 });
    assert.equal(await w.mail.isRunning(), false, "a dead process");
    lock({}, stranger);
    assert.equal(await w.mail.isRunning(), false, "QA: the pid is in use by another program: not a run");
    lock({ start: "Mon Jan  1 00:00:00 2001" });
    assert.equal(await w.mail.isRunning(), false, "the start time differs: the pid was given to a later process");
    lock({ start: undefined });
    assert.equal(await w.mail.isRunning(), false, "no start time: cannot be shown");
    // started by a path that is a link to the folder: the lock recorded argv[1] as it was, and that is accepted too
    const link = path.join(w.root, "mail-link");
    fs.symlinkSync(w.P.dir, link);
    const viaLink = fakeHolder(w.P.dir, { runMjs: false, command: path.join(link, "run.mjs") });
    try {
      fs.writeFileSync(w.P.file("run.lock"), JSON.stringify(viaLink.lock({ argv: path.join(link, "run.mjs") })));
      assert.equal(await w.mail.isRunning(), true, "run by a link path: still found");
      fs.writeFileSync(w.P.file("run.lock"), JSON.stringify(viaLink.lock()));
      // the real path of a folder reached through a link is also in the command line of a run started that way
      assert.equal(await w.mail.isRunning(), false, "without argv and with a command line that names neither path: not a run");
    } finally { viaLink.kill(); }
    // no lock file: no `ps` at all (the page polls this)
    fs.rmSync(w.P.file("run.lock"));
    assert.equal(await w.mail.isRunning(), false);
  } finally { holder.kill(); stranger.kill(); }
});

test("QA: 'stop' never sends a signal to a program that only has the pid of a dead run, nor to a tool pid that is not the one started", async () => {
  const w = world();
  fs.mkdirSync(w.P.dir, { recursive: true });
  const stranger = fakeHolder(w.P.dir, { runMjs: false });
  const tool = fakeHolder(w.P.dir, { runMjs: false });
  const holder = fakeHolder(w.P.dir);
  try {
    // the run is gone, its pid belongs to another program now
    fs.writeFileSync(w.P.file("run.lock"), JSON.stringify(stranger.lock({ child: tool.pid, childStart: tool.start })));
    assert.deepEqual(await w.mail.stop(), { ok: true, stopped: false });
    assert.ok(alive(stranger.pid) && alive(tool.pid), "nobody was killed");
    // a real run (it ends on SIGTERM only when it is the real runner; this stand-in ignores it and is ended by force),
    // whose tool pid was given to another program: the tool pid is left alone
    fs.writeFileSync(w.P.file("run.lock"), JSON.stringify(holder.lock({ child: tool.pid, childStart: "Mon Jan  1 00:00:00 2001" })));
    await w.mail.stop();
    assert.ok(await until(() => !alive(holder.pid)), "the run itself is ended");
    assert.ok(alive(tool.pid), "the other program on the tool's pid is not");
  } finally { stranger.kill(); tool.kill(); holder.kill(); }
});

test("the jobs file has the application number read from the job's link when it is plain to see", async () => {
  await pg.exec("delete from card_updates; delete from events; delete from cards; delete from jobs;");
  await pg.query(`insert into jobs (job_key, group_key, company, title, url, ats, status, first_seen, jd_text) values
    ('w1', 'w1', 'Orrin & Vale', 'Data Scientist', 'https://orrin.wd1.myworkdayjobs.com/en-US/External/job/Boston/Data-Scientist_R-7781', 'workday', 'open', current_date, 'x'),
    ('w2', 'w2', 'Orrin & Vale', 'Business Analyst', 'https://example.com/careers/business-analyst', 'greenhouse', 'open', current_date, 'x')`);
  for (const k of ["w1", "w2"]) {
    const id = (await db.one("insert into cards (user_id, job_key, source, decision) values ($1, $2, 'search', 'want') returning id::int", [U, k])).id;
    await K.markApplied(U, id, "user");
    await pg.query("update cards set applied_at = now() - interval '12 days' where id = $1", [id]);
  }
  const w = world();
  await w.mail.open({ touch: true }).catch(() => {});
  fs.mkdirSync(w.P.dir, { recursive: true });
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({ time: "07:00" });
  await w.idle();
  const jobs = JSON.parse(fs.readFileSync(w.P.file("jobs.json"), "utf8")).jobs;
  assert.deepEqual(jobs.map((j) => [j.title, j.application_id]).sort(), [["Business Analyst", ""], ["Data Scientist", "R-7781"]]);
});

// ------------------------------------------------------------------------------------------------ round 6

const putInbox = (w, name, updates, runId) => fs.writeFileSync(path.join(w.P.inbox, name), JSON.stringify({ version: 1, runId, updates }));
const ask = (c, o = {}) => upd(c.j3, { card: undefined, candidates: [c.j1, c.j3], to_stage: "assessment", email_subject: "A test", summary: "An online assessment.", ...o });

test("round 6, items 1 + 3: undo of a run keeps the questions it left; lastRun says updated / changed / undone / toPick / tool", async () => {
  const c = await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({});
  await w.idle();
  const runId = w.status().runId;
  putInbox(w, "a.json", [upd(c.j1), upd(c.j2, { to_stage: "rejected" }), ask(c)], runId);
  await w.mail.importInbox(U);
  let l = (await w.mail.state()).lastRun;
  assert.deepEqual([l.updated, l.changed.length, l.undone, l.toPick, l.tool, l.undoable], [2, 2, 0, 1, "claude", 2]);
  assert.deepEqual(await w.mail.undoRun(runId), { ok: true, undone: 2, skipped: 0, kept: 1 });
  l = (await w.mail.state()).lastRun;
  assert.deepEqual([l.updated, l.changed, l.undone, l.toPick, l.undoable], [2, [], 2, 1, 0], "updated does not go down with an undo");
  assert.equal((await K.proposals(U)).length, 1, "the question is still there");
  // the tool shown is the one that ran, not the one set now
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.settings({ tool: "codex" });
  assert.equal((await w.mail.state()).lastRun.tool, "claude");
  await w.mail.disable();
});

test("round 6, item 2: taking back the user's own pick puts the question back as it was; an automatic change never returns to the questions", async () => {
  const c = await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({});
  await w.idle();
  const runId = w.status().runId;
  putInbox(w, "a.json", [ask(c), upd(c.j2)], runId);
  await w.mail.importInbox(U);
  const q = (await K.proposals(U))[0];
  const before = { subject: q.email_subject, date: q.email_date, summary: q.summary, to: q.to_stage, cand: q.candidates.map((x) => x.id).sort() };
  // the user picks the second job of the company
  assert.deepEqual(await K.confirmUpdate(U, q.id, c.j3), { ok: true, changed: true, card: c.j3 });
  assert.equal((await db.one("select stage from cards where id = $1", [c.j3])).stage, "assessment");
  assert.equal((await K.proposals(U)).length, 0);
  assert.deepEqual(await K.undoUpdate(U, q.id), { ok: true, reopened: true });
  assert.equal((await db.one("select stage from cards where id = $1", [c.j3])).stage, "applied", "the job is back where it was");
  const again = await K.proposals(U);
  assert.equal(again.length, 1);
  assert.deepEqual({ subject: again[0].email_subject, date: again[0].email_date, summary: again[0].summary, to: again[0].to_stage, cand: again[0].candidates.map((x) => x.id).sort() }, before, "same question, same candidates");
  assert.equal(again[0].card, null);
  // the trace stays in the record (the taken-back pick, struck out)
  assert.equal((await db.one("select count(*)::int as n from card_updates where card_id = $1 and undone_at is not null", [c.j3])).n, 1);
  // the same letter read again: no second question
  putInbox(w, "b.json", [ask(c)], "run-again");
  assert.deepEqual(await w.mail.importInbox(U), { auto: 0, proposed: 0 });
  assert.equal((await K.proposals(U)).length, 1);
  // it can be picked again (the other job this time), and "not any of them" taken back also returns it
  assert.deepEqual(await K.confirmUpdate(U, again[0].id, c.j1), { ok: true, changed: true, card: c.j1 });
  // an automatic change never comes back as a question, and the same letter does not change the job again
  const h = (await K.history(U, c.j2)).at(-1);
  assert.deepEqual(await K.undoUpdate(U, h.id), { ok: true });
  assert.equal((await K.proposals(U)).filter((x) => x.card?.id === c.j2).length, 0);
  putInbox(w, "c.json", [upd(c.j2)], "run-again2");
  assert.deepEqual(await w.mail.importInbox(U), { auto: 0, proposed: 0 });
  assert.equal((await db.one("select stage from cards where id = $1", [c.j2])).stage, "applied");
  await w.mail.disable();
});

test("round 8: lastRun.toPick follows a pick, its undo and a second pick one for one (1 -> 0 -> 1 -> 0), one question row at a time", async () => {
  const c = await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({});
  await w.idle();
  putInbox(w, "a.json", [ask(c)], w.status().runId);
  await w.mail.importInbox(U);
  const toPick = async () => (await w.mail.state()).lastRun.toPick;
  const open = async () => (await db.q("select id::int from card_updates where status = 'proposed' order by id")).length;
  assert.deepEqual([await toPick(), await open()], [1, 1]);
  const q = (await K.proposals(U))[0];
  assert.equal((await K.confirmUpdate(U, q.id, c.j1)).ok, true);
  assert.deepEqual([await toPick(), await open()], [0, 0], "picked: nothing waits");
  assert.deepEqual(await K.undoUpdate(U, q.id), { ok: true, reopened: true });
  assert.deepEqual([await toPick(), await open()], [1, 1], "taken back: one question again, not two");
  const again = (await K.proposals(U))[0];
  assert.equal((await K.confirmUpdate(U, again.id, c.j3)).ok, true);
  assert.deepEqual([await toPick(), await open()], [0, 0]);
  await w.mail.disable();
});

test("round 8: lastRun.toPick counts every waiting question (as the badge does), picked counts this run's answered ones; undo-run's kept stays this run's", async () => {
  const c = await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({});
  await w.idle();
  const runId = w.status().runId;
  const K1 = "a".repeat(32), K2 = "b".repeat(32), K3 = "c".repeat(32);
  putInbox(w, "a.json", [ask(c, { email_key: K1 }), ask(c, { email_key: K2, email_subject: "Another letter" })], runId);
  await w.mail.importInbox(U);
  putInbox(w, "b.json", [ask(c, { email_key: K3, email_subject: "From another run" })], "run-other");
  await w.mail.importInbox(U);
  assert.deepEqual(await db.q("select email_key from card_updates where source = 'ai_email' order by id").then((r) => r.map((x) => x.email_key)), [K1, K2, K3], "the runner's fingerprints are kept as they come");
  const look = async () => { const l = (await w.mail.state()).lastRun; return [l.toPick, l.picked]; };
  assert.deepEqual(await look(), [3, 0], "all three wait, one of them from another run");
  const qs = await K.proposals(U);
  assert.equal(qs.length, 3);
  const mine = (await db.q("select id::int from card_updates where run_id = $1 order by id", [runId])).map((r) => r.id);
  await K.confirmUpdate(U, mine[0], c.j1);
  assert.deepEqual(await look(), [2, 1]);
  await K.dismissUpdate(U, mine[1]);
  assert.deepEqual(await look(), [1, 2], "'not any of them' counts as picked");
  await K.undoUpdate(U, mine[0]);
  assert.deepEqual(await look(), [2, 1], "a pick taken back waits again");
  assert.deepEqual(await w.mail.undoRun(runId), { ok: true, undone: 0, skipped: 0, kept: 1 }, "kept: this run's questions that still wait");
  // the same letter read again by a later run (same fingerprint, read another way): no new question
  putInbox(w, "c.json", [upd(c.j1, { email_key: K1, to_stage: "offer", email_subject: "Whatever" })], "run-later");
  assert.deepEqual(await w.mail.importInbox(U), { auto: 0, proposed: 0 });
  assert.equal(await stageOfCard(c.j1), "applied");
  await w.mail.disable();
});
const stageOfCard = async (id) => (await db.one("select stage from cards where id = $1", [id])).stage;

test("round 6, item 2: 'not any of them' taken back returns the question with its candidates", async () => {
  const c = await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({});
  await w.idle();
  putInbox(w, "a.json", [ask(c)], w.status().runId);
  await w.mail.importInbox(U);
  const q = (await K.proposals(U))[0];
  assert.equal(await K.dismissUpdate(U, q.id), true);
  assert.equal((await K.proposals(U)).length, 0);
  assert.deepEqual(await K.undoUpdate(U, q.id), { ok: true, reopened: true });
  const back = (await K.proposals(U))[0];
  assert.deepEqual([back.id, back.candidates.length, back.email_subject], [q.id, 2, "A test"]);
  assert.equal(await K.dismissUpdate(U, q.id), true);
  assert.equal(await K.dismissUpdate(U, q.id), "already_done", "answered twice (two tabs)");
  assert.deepEqual(await K.confirmUpdate(U, q.id, c.j1), { ok: false, code: "already_done" });
  await w.mail.disable();
});

test("round 6, item 5: 'check now' / 'try again' never turns it on again after another tab turned it off", async () => {
  await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({});
  await w.idle();
  assert.deepEqual(await w.mail.disable(), { ok: true });
  w.claude.reset();
  const calls = w.lc.calls().length;
  assert.deepEqual(await w.mail.retry({}, "manual"), { ok: false, code: "not_enabled", reason: "off" });
  assert.deepEqual(await w.mail.retry({}, "retry"), { ok: false, code: "not_enabled", reason: "off" });
  await w.idle();
  assert.deepEqual([w.claude.ran(), fs.existsSync(w.P.dir), fs.existsSync(w.P.plist), w.lc.calls().length], [false, false, false, calls], "nothing was started or installed");
  // the first turning on (and "try again" after it failed) is enable, unchanged
  assert.deepEqual(await w.mail.enable({}), { ok: true, started: true });
  await w.idle();
  assert.equal((await w.mail.state()).enabled, true);
  await w.mail.disable();
});

test("round 6, item 7: turning off says so when the job or the folder could not be removed", async () => {
  await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({});
  await w.idle();
  // the job cannot be taken out and is still loaded: not done, and nothing else is deleted (the job would be left running with no files)
  w.lc.failOn(["bootout"]);
  assert.deepEqual(await w.mail.disable(), { ok: false, code: "launchctl" });
  assert.deepEqual([fs.existsSync(w.P.dir), fs.existsSync(w.P.plist), (await w.mail.state()).enabled], [true, true, true]);
  // bootout fails only because the job was never loaded: that is not a failure
  w.lc.failOn(["bootout", "print"]);
  assert.deepEqual(await w.mail.disable(), { ok: true });
  assert.deepEqual([fs.existsSync(w.P.dir), fs.existsSync(w.P.plist)], [false, false]);
  // the folder cannot be deleted: a file inside a read-only folder
  w.lc.failOn([]);
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({});
  await w.idle();
  const locked = path.join(w.P.dir, "locked");
  fs.mkdirSync(locked);
  fs.writeFileSync(path.join(locked, "x"), "x");
  fs.chmodSync(locked, 0o500);
  try {
    if (process.getuid?.() !== 0) assert.deepEqual(await w.mail.disable(), { ok: false, code: "folder" });
  } finally { fs.chmodSync(locked, 0o700); }
  assert.deepEqual(await w.mail.disable(), { ok: true });
});

// ---------------------------------------------------------------------------------------------- round 16: two switches, not one

const afterDays = (w) => {
  const m = /after:(\d{4})\/(\d{2})\/(\d{2})/.exec(w.claude.read("args.json")[1]);
  return Math.round((Date.now() - new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()) / 86400000);
};
const bootstraps = (w) => w.lc.calls().filter((x) => x[0] === "bootstrap").length;

test("round 16: manual sync connects without the daily job: tool is required, the first sync reads 30 days, no job file, no launchctl load", async () => {
  await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  assert.deepEqual(await w.mail.sync({}), { ok: false, code: "no_tool" }, "not connected: the tool must be given");
  assert.equal(fs.existsSync(w.P.dir), false);
  assert.deepEqual(await w.mail.sync({ tool: "claude" }), { ok: true, started: true });
  assert.deepEqual(await w.mail.sync({ tool: "claude" }), { ok: true, started: false }, "a second press while the first sync goes starts nothing");
  const mid = await w.mail.state();
  assert.deepEqual([mid.enabling, mid.enablingSchedule, mid.connected], [true, false, false]);
  await w.idle();
  const s = await w.mail.state();
  assert.deepEqual([s.connected, s.schedule, s.enabled, s.enabling, s.enableFailed, s.tool], [true, false, false, false, null, "claude"]);
  assert.equal(s.lastRun.ok, true);
  assert.equal(s.lastRun.trigger, "manual", "the log can tell a manual sync from the daily one");
  assert.equal(fs.existsSync(w.P.plist), false, "no job file");
  assert.equal(bootstraps(w), 0, "the job was never loaded");
  assert.ok(Math.abs(afterDays(w) - 30) <= 1, "the first sync reads 30 days back");
  assert.equal(typeof w.status().lastSuccessAt, "number");
  assert.equal(fs.existsSync(w.P.file("connected.json")), true);
  await w.mail.disconnect();
});

test("round 16: a first manual sync that does not work leaves nothing and says why", async () => {
  await cards();
  const w = world();
  w.claude.set({ mode: "signed_out" });
  assert.equal((await w.mail.sync({ tool: "claude" })).ok, true);
  await w.idle();
  const s = await w.mail.state();
  assert.deepEqual([s.connected, s.schedule, s.enableFailed], [false, false, { reason: "signed_out", tool: "claude" }]);
  assert.deepEqual([fs.existsSync(w.P.dir), fs.existsSync(w.P.plist)], [false, false]);
  // a good try clears the reason
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.sync({ tool: "claude" });
  await w.idle();
  assert.deepEqual([(await w.mail.state()).connected, (await w.mail.state()).enableFailed], [true, null]);
  await w.mail.disconnect();
});

test("round 16: connected: sync is one check from the last good one (a day more), manual and daily share the same last-good time; presses at once start one", async () => {
  await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.sync({ tool: "claude" });
  await w.idle();
  const first = w.status().lastSuccessAt;
  w.claude.reset();
  const rs = await Promise.all([w.mail.sync({}), w.mail.sync({}), w.mail.sync({})]);
  assert.equal(rs.filter((r) => r.started).length, 1, JSON.stringify(rs));
  await w.idle();
  assert.ok(afterDays(w) <= 2, "from the last good sync (a day before it), not 30 days");
  const second = w.status().lastSuccessAt;
  assert.ok(second > first, "the last good time moved on");
  // the daily job's run goes on from the same time (the runner reads the one status.json)
  await w.mail.schedule({ on: true });
  assert.equal(w.status().lastSuccessAt, second);
  w.claude.reset();
  assert.equal((await w.mail.retry({}, "schedule")).ok, true);
  await w.idle();
  assert.ok(afterDays(w) <= 2);
  assert.ok(w.status().lastSuccessAt > second);
  await w.mail.disconnect();
});

test("round 16: the daily job has its own switch: on installs only the job, off takes only the job out, the connection and the record stay, manual sync still works", async () => {
  await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.sync({ tool: "claude" });
  await w.idle();
  assert.deepEqual(await w.mail.schedule({ on: "yes" }), { ok: false, code: "bad_request" });
  assert.deepEqual(await w.mail.schedule({ on: true, time: "25:00" }), { ok: false, code: "bad_time" });
  assert.deepEqual(await w.mail.schedule({ on: true, time: "06:45" }), { ok: true, started: false });
  let s = await w.mail.state();
  assert.deepEqual([s.connected, s.schedule, s.enabled, s.time, fs.existsSync(w.P.plist), bootstraps(w)], [true, true, true, "06:45", true, 1]);
  assert.deepEqual(await w.mail.schedule({ on: true }), { ok: true, started: false }, "already on: nothing again");
  assert.equal(bootstraps(w), 1);
  const runId = s.lastRun.runId;
  assert.deepEqual(await w.mail.schedule({ on: false }), { ok: true, started: false });
  s = await w.mail.state();
  assert.deepEqual([s.connected, s.schedule, s.enabled, fs.existsSync(w.P.plist), fs.existsSync(w.P.dir), s.lastRun.runId, s.tool], [true, false, false, false, true, runId, "claude"]);
  assert.ok(w.lc.calls().some((x) => x[0] === "bootout"), "the job was taken out");
  assert.deepEqual(await w.mail.schedule({ on: false }), { ok: true, started: false }, "already off: nothing");
  // manual sync works with the job off
  w.claude.reset();
  assert.deepEqual(await w.mail.sync({}), { ok: true, started: true });
  await w.idle();
  assert.equal((await w.mail.state()).lastRun.trigger, "manual");
  assert.equal((await w.mail.state()).lastRun.runId === runId, false);
  // the time can be changed with the job off (it waits), and on again uses it
  assert.deepEqual(await w.mail.settings({ time: "09:15" }), { ok: true });
  assert.equal(bootstraps(w), 1, "no job loaded for a time change while off");
  assert.deepEqual(await w.mail.schedule({ on: true }), { ok: true, started: false });
  assert.deepEqual([(await w.mail.state()).time, (await w.mail.state()).schedule], ["09:15", true]);
  // the job cannot be loaded: not on, nothing half-installed, still connected
  await w.mail.schedule({ on: false });
  w.lc.failOn(["bootstrap"]);
  assert.deepEqual(await w.mail.schedule({ on: true }), { ok: false, code: "launchctl" });
  w.lc.failOn([]);
  assert.deepEqual([(await w.mail.state()).connected, (await w.mail.state()).schedule, fs.existsSync(w.P.plist)], [true, false, false]);
  // the job cannot be taken out: reported, still on
  await w.mail.schedule({ on: true });
  w.lc.failOn(["bootout"]);
  assert.deepEqual(await w.mail.schedule({ on: false }), { ok: false, code: "launchctl" });
  assert.equal((await w.mail.state()).schedule, true);
  w.lc.failOn([]);
  await w.mail.disconnect();
});

test("round 16: turning the daily job on before connecting: the first sync runs first (trigger enable), the job is installed only when it works", async () => {
  await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  assert.deepEqual(await w.mail.schedule({ on: true, tool: "claude", time: "07:10" }), { ok: true, started: true });
  const mid = await w.mail.state();
  assert.deepEqual([mid.enabling, mid.enablingSchedule, mid.connected, mid.schedule, bootstraps(w)], [true, true, false, false, 0]);
  await w.idle();
  const s = await w.mail.state();
  assert.deepEqual([s.connected, s.schedule, s.time, s.lastRun.trigger, bootstraps(w)], [true, true, "07:10", "enable", 1]);
  await w.mail.disconnect();
  // a first sync that fails: no job, nothing left
  w.claude.set({ mode: "quota" });
  await w.mail.schedule({ on: true, tool: "claude" });
  await w.idle();
  const f = await w.mail.state();
  assert.deepEqual([f.connected, f.schedule, f.enableFailed?.reason, fs.existsSync(w.P.dir), fs.existsSync(w.P.plist)], [false, false, "quota", false, false]);
  // switched on, then off, while the first sync goes: connected without the job
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.sync({ tool: "claude" });
  await w.mail.schedule({ on: true });
  assert.equal((await w.mail.state()).enablingSchedule, true);
  await w.mail.schedule({ on: false });
  assert.equal((await w.mail.state()).enablingSchedule, false);
  await w.idle();
  const g = await w.mail.state();
  assert.deepEqual([g.connected, g.schedule, bootstraps(w)], [true, false, 1]);
  await w.mail.disconnect();
});

test("round 16: an old install (job + config, no marker) is connected and on; turning the job off keeps it connected; disconnect removes everything", async () => {
  await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.enable({});
  await w.idle();
  fs.rmSync(w.P.file("connected.json"), { force: true });   // as before this switch existed
  let s = await w.mail.state();
  assert.deepEqual([s.connected, s.schedule, s.enabled], [true, true, true]);
  await w.mail.open({});
  assert.equal(fs.existsSync(w.P.dir), true, "opening the page does not wipe it");
  await w.mail.schedule({ on: false });
  s = await w.mail.state();
  assert.deepEqual([s.connected, s.schedule], [true, false]);
  await w.mail.open({});
  assert.deepEqual([(await w.mail.state()).connected, fs.existsSync(w.P.dir)], [true, true]);
  assert.deepEqual(await w.mail.disconnect(), { ok: true });
  s = await w.mail.state();
  assert.deepEqual([s.connected, s.schedule, fs.existsSync(w.P.dir), fs.existsSync(w.P.plist)], [false, false, false, false]);
  assert.deepEqual(await w.mail.schedule({ on: false }), { ok: true, started: false });
});

test("round 16: only the daily job brings the make-up run, the failure pop-up and the 30-day pause; a failed manual sync is no pop-up", async () => {
  await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.sync({ tool: "claude" });
  await w.idle();
  // job off: a day later, opening the page makes nothing up
  w.nowMs = Date.now() + 2 * 86400000;
  w.today = "2026-12-18";
  const before = w.status().runId;
  await w.mail.open({ touch: true });
  await w.idle();
  assert.equal(w.status().runId, before, "no make-up run without the daily job");
  // a failed manual sync: the line on the page, no pop-up (job off, and job on)
  w.claude.set({ mode: "signed_out" });
  await w.mail.sync({});
  await w.idle();
  let s = await w.mail.state();
  assert.deepEqual([s.lastRun.ok, s.lastRun.reason, s.showFailDialog], [false, "signed_out", false]);
  await w.mail.schedule({ on: true });
  w.today = "2026-12-19";
  await w.mail.sync({});
  await w.idle();
  s = await w.mail.state();
  assert.deepEqual([s.schedule, s.lastRun.ok, s.lastRun.trigger, s.showFailDialog], [true, false, "manual", false]);
  // a failed daily run (job on) is the pop-up, as before
  w.today = "2026-12-20";
  await w.mail.retry({}, "schedule");
  await w.idle();
  assert.deepEqual([(await w.mail.state()).lastRun.trigger, (await w.mail.state()).showFailDialog], ["schedule", true]);
  // job on: the make-up run is made, as before
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  // five days on, eleven minutes after the daily time (whatever time of day the test runs at)
  const at = new Date();
  const [hh, mm] = (await w.mail.state()).time.split(":").map(Number);
  at.setHours(hh, mm, 0, 0);
  w.nowMs = at.getTime() + 5 * 86400000 + 11 * 60000;
  const b2 = w.status().runId;
  await w.mail.open({ touch: true });
  await w.idle();
  assert.notEqual(w.status().runId, b2, "with the daily job on, the missed run is made up");
  await w.mail.disconnect();
});

test("round 16: the 30-day pause belongs to the daily runs: a manual sync (the page is open) is not paused", async () => {
  await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  await w.mail.sync({ tool: "claude" });
  await w.idle();
  const jf = w.P.file("jobs.json");
  const old = JSON.parse(fs.readFileSync(jf, "utf8"));
  fs.writeFileSync(jf, JSON.stringify({ ...old, openedAt: Date.now() - 40 * 86400000 }));
  await w.mail.sync({});
  await w.idle();
  assert.deepEqual([(await w.mail.state()).lastRun.paused, (await w.mail.state()).lastRun.ok], [false, true]);
  assert.ok(Date.now() - JSON.parse(fs.readFileSync(jf, "utf8")).openedAt < 60000, "pressing the button counts as opening the page");
  await w.mail.disconnect();
});

test("round 16: the old calls map to the new ones: retry never connects, enable = job on (connects first), disable = disconnect", async () => {
  await cards();
  const w = world();
  w.claude.set({ mode: "ok", answer: { emails: [] } });
  // old `retry` never connects
  assert.deepEqual(await w.mail.retry({ tool: "claude" }), { ok: false, code: "not_enabled", reason: "off" });
  assert.equal(fs.existsSync(w.P.dir), false);
  // old `enable` = job on (connects first)
  await w.mail.enable({});
  await w.idle();
  const s = await w.mail.state();
  assert.deepEqual([s.connected, s.schedule], [true, true]);
  assert.deepEqual(await w.mail.disable(), { ok: true });
  assert.deepEqual([(await w.mail.state()).connected, fs.existsSync(w.P.dir)], [false, false]);
});
