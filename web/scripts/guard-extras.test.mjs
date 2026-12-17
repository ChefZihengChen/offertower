// Small interfaces for the page (names and step in the status, scope on stop rows, the daily number alone, billing since the last
// opening, work cut short by "stop all", skipping one mail run, the user's time zone) and what happens to background processes when
// the app is closed or killed. Real embedded Postgres; processes are `sleep`; everyone and everything is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { API_DOC_VERSION, createGuard } from "../src/lib/guard/core.ts";
import { psInfo } from "../src/lib/guard/procs.ts";
import { readStop, skipSince } from "../src/lib/guard/stopfile.mjs";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const parts = fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort();
const pg = await PGlite.create({ extensions: { pg_trgm } });
for (const f of ["local_auth.sql", "schema.sql", ...parts.map((p) => `parts/${p}`)]) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
const als = new AsyncLocalStorage();
const db = {
  q: async (sql, p = []) => (await (als.getStore() ?? pg).query(sql, p)).rows,
  tx: (fn) => (als.getStore() ? fn() : pg.transaction((t) => als.run(t, fn))),
};
const dirs = [];
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "oj-extras-")); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
async function dies(pid, ms = 4000) { for (let t = 0; t < ms; t += 100) { if (!alive(pid)) return true; await sleep(100); } return false; }
const U = "00000000-0000-4000-8000-0000000000e1";
await pg.query("insert into auth.users (id, email) values ($1, 'x@localhost')", [U]);
await pg.query("insert into profiles (user_id, school) values ($1, 'Fictional State') on conflict (user_id) do update set school = 'Fictional State'", [U]);
const newGuard = (dir) => createGuard({ db, dir, mailDirs: [], appendOnlyFlag: false });

test("status: company and title looked up now (not in the log), step from begin or progress; scope on stop and resume rows", async () => {
  const g = newGuard(mk());
  const card = (await db.q("insert into cards (user_id, custom, source, decision) values ($1, '{\"company\":\"Quillstone Software\",\"title\":\"Analyst\"}'::jsonb, 'custom', 'want') returning id::int as id", [U]))[0].id;
  const r = await g.begin({ actor: "background_ai", action: "tailor", subject: `card:${card}`, step: "reading the posting" });
  let run = (await g.status()).running[0];
  assert.deepEqual([run.company, run.title, run.step, run.kind, run.card], ["Quillstone Software", "Analyst", "reading the posting", "tailor", card]);
  g.progress(r.runId, "writing <b>the</b> letter\n");
  assert.equal((await g.status()).running[0].step, "writing b the /b letter");
  const m = await g.begin({ actor: "mail", action: "mail_read" });
  assert.deepEqual([(await g.status()).running.find((x) => x.runId === m.runId).company, (await g.status()).running.find((x) => x.runId === m.runId).step], [null, null]);
  await g.stop("user", { card });
  const si = (await g.status()).stoppedItems[0];
  assert.deepEqual([si.card, si.company, si.title], [card, "Quillstone Software", "Analyst"]);
  await g.stop("user", { kind: "fill" });
  await g.resume({ kind: "fill" });
  await g.resume({ card });
  const rows = (await g.listRuns({ days: 1 })).items.filter((i) => i.action === "stop" || i.action === "resume");
  const sc = (a, kind, c) => rows.some((i) => i.action === a && i.scope?.kind === kind && i.scope?.card === c);
  assert.ok(sc("stop", null, card) && sc("resume", null, card) && sc("stop", "fill", null) && sc("resume", "fill", null));
  await g.stop("user");
  assert.deepEqual((await g.listRuns({ days: 1 })).items.find((i) => i.action === "stop" && !i.scope?.kind && !i.scope?.card)?.scope, { kind: null, card: null });
  const logged = JSON.stringify(await db.q("select * from ai_log"));
  assert.ok(!/Quillstone|Analyst|reading the posting/.test(logged), "names and steps are not in the log");
  await g.resume();
});

test("the daily number alone; lastBilling counts only since API was last turned on", async () => {
  const g = newGuard(mk());
  assert.equal((await g.setDailyCap(0)).code, "bad_cap");
  assert.equal((await g.setDailyCap(51)).code, "bad_cap");
  assert.equal((await g.setDailyCap(1.5)).code, "bad_cap");
  assert.ok((await g.setDailyCap(7)).ok);
  const s0 = await g.status();
  assert.equal(s0.api.cap, 7);
  assert.equal(s0.api.allowed, false, "setting the number does not turn API on");
  const a = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:1" });
  await g.end(a.runId, { billing: "subscription" });
  assert.equal((await g.status()).api.lastBilling, "subscription");
  assert.ok((await g.setApi({ on: true, ackBudget: true, ackBilling: true, dailyCap: 3, docVersion: API_DOC_VERSION })).ok);
  let s = await g.status();
  assert.equal(s.api.lastBilling, null, "nothing finished since it was turned on");
  assert.equal(s.api.toolLogin, "subscription", "the tool's own login state is still the last one seen");
  assert.ok((await g.setDailyCap(9)).ok);
  assert.equal((await g.status()).api.allowed, true);
  assert.equal((await g.status()).api.cap, 9);
  const row = (await db.q("select note from ai_log where event = 'api_cap_set' order by seq desc limit 1"))[0];
  assert.equal(row.note, "cap=9");
  const b = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:2", billing: "api" });
  await g.end(b.runId, { billing: "api" });
  assert.equal((await g.status()).api.lastBilling, "api");
  await g.setApi({ on: false });
});

test("work cut short by 'stop all AI' is listed over a resume until started again or dismissed; a single stop does not count", async () => {
  const dir = mk();
  await db.q("update ai_settings set interrupted = '[]'::jsonb");   // (the database is shared with the tests above)
  const g = newGuard(dir);
  const a = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:41" });
  const b = await g.begin({ actor: "extension", action: "fill", subject: "card:42" });
  const c = await g.begin({ actor: "chat_ai", action: "read" });
  const p = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
  g.child(a.runId, p);
  await g.stop("user", { card: 99 });
  assert.deepEqual((await g.status()).interrupted, []);
  await g.stop("user");
  assert.ok(await dies(p.pid));
  let list = (await g.status()).interrupted;
  assert.deepEqual(list.map((x) => [x.kind, x.card]).sort(), [["fill", 42], ["tailor", 41]], "chat commands are not listed");
  await g.resume();
  assert.equal((await g.status()).interrupted.length, 2, "kept over the resume");
  // a restart of the app still has it
  const g2 = newGuard(dir);
  await g2.ready();
  assert.equal((await g2.status()).interrupted.length, 2);
  const again = await g2.begin({ actor: "background_ai", action: "tailor", subject: "card:41" });
  assert.ok(again.ok);
  assert.deepEqual((await g2.status()).interrupted.map((x) => [x.kind, x.card]), [["fill", 42]], "started again: gone");
  await g2.dismissInterrupted({ kind: "fill", card: 42 });
  assert.deepEqual((await g2.status()).interrupted, []);
  void b; void c;
  await g2.resume({ card: 99 });
});

test("mail: skip this run ends only the run now going; no pause is left", async () => {
  const dir = mk(), mail = mk();
  const g = createGuard({ db, dir, mailDirs: [mail], appendOnlyFlag: false });
  const started = Date.now() - 1000;
  const m = await g.begin({ actor: "mail", action: "mail_read" });
  const other = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:3" });
  const pm = spawn("sleep", ["60"], { detached: true, stdio: "ignore" }), po = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
  g.child(m.runId, pm); g.child(other.runId, po);
  const r = await g.skipMail();
  assert.equal(r.killed, 1);
  assert.ok(await dies(pm.pid));
  assert.equal(alive(po.pid), true, "the other work goes on");
  assert.equal(readStop(dir).stopped, false);
  assert.deepEqual(readStop(dir).items.filter((i) => i.stopped), []);
  assert.ok((await g.begin({ actor: "mail", action: "mail_read" })).ok, "the next run is allowed");
  assert.ok(skipSince(dir, started) && skipSince(mail, started), "a run that began before the press sees it (data folder and mail folder)");
  assert.equal(skipSince(mail, Date.now() + 1000), false, "a run that begins later does not");
  assert.equal(skipSince(mk(), 0), false);
  assert.ok((await db.q("select 1 from ai_log where event = 'mail_skip'")).length >= 1);
  process.kill(po.pid, "SIGKILL");
});

test("'today' is the user's own zone: the undo list of today and the day's API count follow the profile's time zone", async () => {
  const g = newGuard(mk());
  const day = (zone) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  // two zones 26 hours apart: their "today" differs, and the undo list of today holds only what was written in the user's
  const writeOne = async (zone, to) => {
    await db.q("update profiles set timezone = $2 where user_id = $1", [U, zone]);
    const r = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:1" });
    await g.commit(r.runId, r.epoch, () => db.q("update profiles set school = $2 where user_id = $1", [U, to]), { watch: [{ table: "profiles", where: "user_id = $1", params: [U] }], user: U });
    await g.end(r.runId);
    return r.runId;
  };
  const east = await writeOne("Pacific/Kiritimati", "East School");
  const west = await writeOne("Etc/GMT+12", "West School");
  const days = (await db.q("select l.run_id, u.day from ai_undo u join ai_log l on l.seq = u.log_seq where l.run_id = any($1)", [[east, west]]));
  assert.equal(days.find((d) => d.run_id === east).day, day("Pacific/Kiritimati"));
  assert.equal(days.find((d) => d.run_id === west).day, day("Etc/GMT+12"));
  if (day("Pacific/Kiritimati") === day("Etc/GMT+12")) return;   // (never: 26 hours apart)
  await db.q("update profiles set timezone = 'Etc/GMT+12' where user_id = $1", [U]);
  assert.equal((await g.undoRun("today", { preview: true })).records, 1, "only what was written on the user's today");
  // the day's API count starts at the zone's midnight
  await db.q("update profiles set timezone = 'Not/AZone' where user_id = $1", [U]);
  assert.equal(typeof (await g.status()).api.usedToday, "number", "an unknown zone name falls back to this computer's, no error");
});

// ---------------------------------------------------------------------------------------------------- processes

const CORE = pathToFileURL(path.join(import.meta.dirname, "..", "src", "lib", "guard", "core.ts")).href;
function helper(dir) {
  const f = path.join(mk(), "helper.mjs");
  fs.writeFileSync(f, `import { createGuard } from ${JSON.stringify(CORE)};
import { spawn } from "node:child_process";
const g = createGuard({ db: { q: async () => [], tx: async (f) => f() }, dir: process.argv[2], mailDirs: [], appendOnlyFlag: false });
const p = spawn("sleep", ["300"], { detached: true, stdio: "ignore" });
const b = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:1" });
if (!b.ok) { console.error("begin refused", b.code); process.exit(3); }
g.child(b.runId, p);
console.log("PID " + p.pid);
setInterval(() => {}, 1000);
`);
  const h = spawn(process.execPath, ["--disable-warning=MODULE_TYPELESS_PACKAGE_JSON", f, dir], { stdio: ["ignore", "pipe", "inherit"] });
  return new Promise((ok, no) => {
    let out = "";
    h.stdout.on("data", (d) => { out += d; const m = /PID (\d+)/.exec(out); if (m) ok({ h, pid: Number(m[1]) }); });
    h.once("exit", () => no(new Error("helper ended early")));
  });
}

for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
  test(`closing the app with ${sig} ends the registered background process`, async () => {
    const dir = mk();
    const { h, pid } = await helper(dir);
    assert.ok(alive(pid));
    assert.ok(fs.existsSync(path.join(dir, "ai-procs.json")), "written down at start");
    h.kill(sig);
    await new Promise((ok) => h.once("exit", ok));
    assert.ok(await dies(pid), "the background process is gone");
    assert.equal(fs.existsSync(path.join(dir, "ai-procs.json")), false, "and so is its entry");
  });
}

test("kill -9 cannot be caught: the process lives on, the next start ends it; a stranger with the same number is left alone", async () => {
  const dir = mk();
  const { h, pid } = await helper(dir);
  h.kill("SIGKILL");
  await new Promise((ok) => h.once("exit", ok));
  assert.ok(alive(pid), "nothing could run to end it");
  assert.ok(psInfo(pid), "ps can tell about it");
  // a second entry whose number now belongs to someone else: same number, a different start time
  const stranger = spawn("sleep", ["300"], { stdio: "ignore" });
  const f = path.join(dir, "ai-procs.json");
  const list = JSON.parse(fs.readFileSync(f, "utf8"));
  list.push({ ...list[0], pid: stranger.pid, start: "Mon Jan  1 00:00:00 2001", group: false });
  fs.writeFileSync(f, JSON.stringify(list));
  const g = newGuard(dir);
  await g.ready();
  assert.ok(await dies(pid), "the left-over process is ended at the next start");
  assert.equal(alive(stranger.pid), true, "a process that only has the same number is not touched");
  assert.equal(fs.existsSync(f), false, "the list is cleaned");
  assert.ok((await db.q("select 1 from ai_log where event = 'orphan_cleanup' and note = 'killed=1'")).length === 1);
  stranger.kill("SIGKILL");
});

test("an entry whose app is still running is left alone", async () => {
  const dir = mk();
  const { h, pid } = await helper(dir);   // the helper is alive: it owns the entry
  const g = newGuard(dir);
  await g.ready();
  assert.equal(alive(pid), true);
  h.kill("SIGTERM");
  await new Promise((ok) => h.once("exit", ok));
  assert.ok(await dies(pid));
  void spawnSync;
});

test("a run with kind null (the big-company update) is stopped only by 'stop all', never by the stop of one kind, and is not listed as cut-short AI work", async () => {
  await db.q("update ai_settings set interrupted = '[]'::jsonb");
  const g = newGuard(mk());
  await g.stop("user", { kind: "chat" });                      // the default kind of a "system" run is chat: that stop must not reach it
  const a = await g.begin({ actor: "system", action: "extra_update", kind: null });
  assert.equal(a.ok, true, "a stop of the chat kind does not turn it away");
  const p = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
  g.child(a.runId, p);
  const c = await g.begin({ actor: "chat_ai", action: "read", kind: undefined });
  assert.deepEqual((await g.status()).running.map((r) => r.runId), [c.runId].filter(() => c.ok), "a kind-less run is not AI work: not in the 'AI is doing' list, not counted");
  await sleep(600);
  assert.ok(alive(p.pid), "and does not end its process");
  await g.stop("user", { kind: "fill" });
  await sleep(600);
  assert.ok(alive(p.pid), "nor does the stop of another kind");
  assert.equal((await g.begin({ actor: "system", action: "x" })).ok, false, "(a system run without the option still follows the chat kind)");
  await g.stop("user");
  assert.ok(await dies(p.pid), "'stop all' ends it");
  assert.equal((await g.begin({ actor: "system", action: "extra_update", kind: null })).ok, false, "and nothing starts while it is on");
  assert.deepEqual((await g.status()).interrupted, [], "it is not AI work that was cut short");
  await g.resume(); await g.resume({ kind: "chat" }); await g.resume({ kind: "fill" });
});
