// The guard (src/lib/guard/core.ts) on a real embedded Postgres with the real SQL files, in a folder of its own.
// Everyone and everything here is invented. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { createGuard } from "../src/lib/guard/core.ts";
import { firstBreak } from "../src/lib/guard/chain.ts";
import { readStop, writeStop } from "../src/lib/guard/stopfile.mjs";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const parts = fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort();
const apply = async (pg) => { for (const f of ["local_auth.sql", "schema.sql", ...parts.map((p) => `parts/${p}`)]) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8")); };

const pg = await PGlite.create({ extensions: { pg_trgm } });
await apply(pg);
await apply(pg);   // every start runs it again

const als = new AsyncLocalStorage();
const db = {
  q: async (sql, p = []) => (await (als.getStore() ?? pg).query(sql, p)).rows,
  tx: (fn) => (als.getStore() ? fn() : pg.transaction((t) => als.run(t, fn))),
};
const rows = (sql, p) => db.q(sql, p);

const dirs = [];
const mk = (p = "oj-guard-") => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
process.on("exit", () => {
  for (const d of dirs) {
    for (const f of fs.existsSync(d) ? fs.readdirSync(d) : []) { try { execFileSync("chflags", ["nouappnd", path.join(d, f)], { stdio: "ignore" }); } catch { /* not set */ } }
    fs.rmSync(d, { recursive: true, force: true });
  }
});
const DIR = mk();
const g = createGuard({ db, dir: DIR, mailDirs: [], appendOnlyFlag: false });

const U = "00000000-0000-4000-8000-0000000000b1";
await pg.query("insert into auth.users (id, email) values ($1, 'x@localhost')", [U]);
await pg.query("insert into profiles (user_id, display_name, school) values ($1, 'Mira Quill', 'Fictional State') on conflict (user_id) do update set display_name = 'Mira Quill', school = 'Fictional State'", [U]);
const profile = async () => (await rows("select display_name, school, major from profiles where user_id = $1", [U]))[0];

test("the SQL applies twice; the log refuses UPDATE, DELETE and TRUNCATE, a row out of line, and any text that is not a code", async () => {
  const r = await g.begin({ actor: "chat_ai", action: "profile_get", subject: "profile" });
  assert.ok(r.ok);
  await assert.rejects(() => pg.query("update ai_log set actor = 'x'"), /append-only/);
  await assert.rejects(() => pg.query("delete from ai_log"), /append-only/);
  await assert.rejects(() => pg.query("truncate ai_log"), /append-only|foreign key/);
  await assert.rejects(() => pg.query("truncate ai_log cascade"), /append-only/);
  await assert.rejects(() => pg.query("insert into ai_log (seq, at, event, actor, action, prev_hash, hash) values (99, 'x', 'begin', 'a', 'b', repeat('0',64), repeat('1',64))"), /does not follow/);
  const last = (await rows("select seq::int, hash from ai_log order by seq desc limit 1"))[0];
  await assert.rejects(() => pg.query("insert into ai_log (seq, at, event, actor, action, prev_hash, hash, note) values ($1, 'x', 'begin', 'a', 'b', $2, repeat('1',64), 'mira@example.com')", [last.seq + 1, last.hash]), /check/i);
  assert.ok(await g.end(r.runId));
});

test("deleting the user does not touch the log (no cascade), and takes the old values with it", async () => {
  const U2 = "00000000-0000-4000-8000-0000000000b2";
  await pg.query("insert into auth.users (id, email) values ($1, 'y@localhost')", [U2]);
  const before = (await rows("select count(*)::int as n from ai_log"))[0].n;
  await pg.query("insert into ai_undo (log_seq, user_id, day, ops) values (1, $1, 'x', '[]')", [U2]);
  await pg.query("delete from auth.users where id = $1", [U2]);
  assert.equal((await rows("select count(*)::int as n from ai_log"))[0].n, before);
  assert.equal((await rows("select count(*)::int as n from ai_undo where user_id = $1", [U2]))[0].n, 0);
});

test("a write and its log row are one transaction; old values go to ai_undo; the log holds no content", async () => {
  const b = await g.begin({ actor: "chat_ai", action: "profile_set", subject: "profile" });
  const c = await g.commit(b.runId, b.epoch, async () => {
    await db.q("update profiles set major = 'Fictional Studies', display_name = 'Mira Quill-Hale' where user_id = $1", [U]);
    return "done";
  }, { watch: [{ table: "profiles", where: "user_id = $1", params: [U] }], user: U, content: { display_name: "Mira Quill-Hale" } });
  assert.ok(c.ok, JSON.stringify(c));
  await g.end(b.runId, { status: "ok" });
  const all = JSON.stringify(await rows("select * from ai_log"));
  for (const word of ["Mira", "Quill", "Fictional", "Studies"]) assert.ok(!all.includes(word), `the log holds ${word}`);
  const u = (await rows("select ops from ai_undo order by id desc limit 1"))[0];
  assert.deepEqual(u.ops.map((o) => [o.table, o.kind, Object.keys(o.old).sort()]), [["profiles", "update", ["display_name", "major"]]]);

  // a write that throws leaves nothing: no row of the change, no log row
  const n0 = (await rows("select count(*)::int as n from ai_log"))[0].n;
  const b2 = await g.begin({ actor: "chat_ai", action: "profile_set", subject: "profile" });
  await assert.rejects(() => g.commit(b2.runId, b2.epoch, async () => { await db.q("update profiles set major = 'Never' where user_id = $1", [U]); throw new Error("boom"); }, { watch: [] }), /boom/);
  assert.equal((await profile()).major, "Fictional Studies");
  assert.equal((await rows("select count(*)::int as n from ai_log"))[0].n, n0 + 1, "only the begin row");
  await g.end(b2.runId, { status: "error" });
});

test("undo: puts back what the AI wrote, leaves what the user changed since, says so, can be taken back within twelve seconds", async () => {
  const b = await g.begin({ actor: "chat_ai", action: "profile_set", subject: "profile" });
  const c = await g.commit(b.runId, b.epoch, () => db.q("update profiles set major = 'Invented Arts', school = 'Elsewhere U' where user_id = $1", [U]),
    { watch: [{ table: "profiles", where: "user_id = $1", params: [U] }], user: U });
  assert.ok(c.ok);
  await g.end(b.runId);
  await db.q("update profiles set school = 'Chosen By The User' where user_id = $1", [U]);   // the user's own change, later
  const pre = await g.undoRun(b.runId, { preview: true });
  assert.equal(pre.preview, true);
  assert.equal((await profile()).major, "Invented Arts", "a preview changes nothing");
  const r = await g.undoRun(b.runId);
  assert.equal(r.done, 1);
  assert.equal(r.kept, 1);
  assert.deepEqual(r.partial.map((p) => [p.why, p.column]), [["changed_since", "school"]]);
  const p = await profile();
  assert.equal(p.major, "Fictional Studies");
  assert.equal(p.school, "Chosen By The User");
  // changed their mind
  const back = await g.undoCancel(b.runId);
  assert.equal(back.restored, 1);
  assert.equal((await profile()).major, "Invented Arts");
  // the log only grew
  const ev = (await rows("select event from ai_log order by seq")).map((x) => x.event);
  assert.ok(ev.includes("undo") && ev.includes("undo_cancel"));
  assert.equal((await g.verify()).ok, true);
  // undo again, and the twelve seconds pass: too late to change the mind
  await g.undoRun(b.runId);
  await pg.query("update ai_undo set undone_at = now() - interval '13 seconds' where undone_at is not null");
  assert.equal((await g.undoCancel(b.runId)).restored, 0);
});

test("undo of an inserted row removes it, unless the user edited it; a job already applied to is never touched", async () => {
  const b = await g.begin({ actor: "chat_ai", action: "facts_add", subject: "facts" });
  const c = await g.commit(b.runId, b.epoch, () => db.q(`insert into facts (user_id, kind, content) values ($1, 'skill', '{"statement":"Knows spreadsheets"}'), ($1, 'skill', '{"statement":"Knows slides"}')`, [U]),
    { watch: [{ table: "facts", where: "user_id = $1", params: [U] }], user: U });
  assert.ok(c.ok);
  await db.q("update facts set content = '{\"statement\":\"Edited by the user\"}' where content->>'statement' = 'Knows slides'");
  const r = await g.undoRun(b.runId);
  assert.equal(r.done, 1);
  assert.deepEqual(r.partial.map((p) => p.why), ["changed_since"]);
  assert.equal((await rows("select count(*)::int as n from facts where user_id = $1", [U]))[0].n, 1);
  await g.end(b.runId);

  // a card applied to: refused
  await pg.query("insert into cards (id, user_id, source, decision, applied_at, custom) values (501, $1, 'paste', 'want', now(), '{}')", [U]);
  const b2 = await g.begin({ actor: "chat_ai", action: "task_submit", subject: "card:501" });
  await g.commit(b2.runId, b2.epoch, () => db.q("update cards set note = 'AI note' where id = 501"), { watch: [{ table: "cards", where: "id = 501" }], user: U, card: 501 });
  const r2 = await g.undoRun(b2.runId);
  assert.deepEqual(r2.refused.map((x) => x.code), ["already_applied"]);
  assert.equal((await rows("select note from cards where id = 501"))[0].note, "AI note");
  await g.end(b2.runId);
});

test("stop: the marker is written before the answer, new work is refused, late results are not stored, a resume does not revive them", async () => {
  const b = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:7" });
  assert.ok(b.ok);
  const t0 = Date.now();
  const st = await g.stop("user");
  assert.ok(Date.now() - t0 < 3000);
  assert.equal(readStop(DIR).stopped, true, "on disk");
  assert.equal(g.stopState().stopped, true);
  assert.equal((await g.begin({ actor: "chat_ai", action: "doctor" })).code, "stopped");
  const late = await g.commit(b.runId, b.epoch, () => db.q("update profiles set major = 'Late' where user_id = $1", [U]), { watch: [] });
  assert.deepEqual([late.ok, late.code], [false, "stopped"]);
  assert.notEqual((await profile()).major, "Late");
  // the marker, hand-edited to "not stopped", does not let anything through
  fs.writeFileSync(path.join(DIR, "ai-stop.json"), JSON.stringify({ v: 1, stopped: false, epoch: st.epoch, at: "x" }));
  assert.equal(g.stopState().stopped, true);
  fs.rmSync(path.join(DIR, "ai-stop.json"));
  assert.equal(g.stopState().stopped, true, "deleted: still stopped");
  // a new process (a restart) with the marker deleted: the log says stopped, the marker comes back
  const g2 = createGuard({ db, dir: DIR, mailDirs: [], appendOnlyFlag: false });
  assert.equal((await g2.begin({ actor: "chat_ai", action: "doctor" })).code, "stopped");
  assert.equal(readStop(DIR).stopped, true);
  // unreadable marker: stopped
  fs.writeFileSync(path.join(DIR, "ai-stop.json"), "{{{");
  const g3 = createGuard({ db, dir: DIR, mailDirs: [], appendOnlyFlag: false });
  assert.equal(g3.stopState().stopped, true);
  assert.equal((await g3.status()).stoppedBy, "unreadable");
  // only a resume lets work start, and the run from before the stop stays dead
  const res = await g3.resume();
  assert.ok(res && res.stopped === false);
  const fresh = await g3.begin({ actor: "chat_ai", action: "doctor" });
  assert.ok(fresh.ok);
  assert.ok(fresh.epoch > b.epoch);
  const still = await g3.commit(b.runId, b.epoch, () => db.q("select 1"), { watch: [] });
  assert.equal(still.ok, false);
  await g3.end(fresh.runId);
  await g3.end(b.runId, { status: "stopped" });
});

test("a stop that comes while the write is running undoes the write", async () => {
  await g.resume();
  const b = await g.begin({ actor: "background_ai", action: "tailor" });
  assert.ok(b.ok, JSON.stringify(b));
  const c = await g.commit(b.runId, b.epoch, async () => {
    await db.q("update profiles set major = 'Half Done' where user_id = $1", [U]);
    writeStop(DIR, true);   // what `node oj.mjs stop` does, in the middle
  }, { watch: [] });
  assert.equal(c.code, "stopped");
  assert.notEqual((await profile()).major, "Half Done");
  await g.resume();
});

test("stop kills the process group, within three seconds; so does a marker written by another program", async () => {
  const b = await g.begin({ actor: "background_ai", action: "tailor" });
  const p = spawn("sh", ["-c", "sleep 60 & sleep 60; wait"], { detached: true, stdio: "ignore" });
  g.child(b.runId, p);
  const exited = new Promise((ok) => p.once("exit", ok));
  await g.stop("user");
  await Promise.race([exited, new Promise((_, no) => setTimeout(() => no(new Error("still alive")), 3000))]);
  await g.resume();
  const b2 = await g.begin({ actor: "background_ai", action: "tailor" });
  const p2 = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
  g.child(b2.runId, p2);
  const exited2 = new Promise((ok) => p2.once("exit", ok));
  writeStop(DIR, true, { by: "ai" });   // oj.mjs stop, the app not asked
  await Promise.race([exited2, new Promise((_, no) => setTimeout(() => no(new Error("still alive")), 3000))]);
  assert.equal((await g.status()).stoppedBy, "ai");
  await g.resume();
});

test("the marker is also written to the mail folder when it exists, and not made when it does not", async () => {
  const mail = mk("oj-mail-"), none = path.join(mk(), "nope");
  const gm = createGuard({ db, dir: mk(), mailDirs: [mail, none], appendOnlyFlag: false });
  await gm.stop("user");
  assert.equal(readStop(mail).stopped, true);
  assert.equal(fs.existsSync(none), false);
  await gm.resume();
  assert.equal(readStop(mail).stopped, false);
});

test("the stop check is a few milliseconds, also with the file read from disk each time it changes", () => {
  const t = process.hrtime.bigint();
  for (let i = 0; i < 1000; i++) g.stopState();
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.ok(ms < 200, `1000 checks took ${ms} ms`);
});

test("the chain, the file and the database are compared; the first wrong row is named; a file only behind is not tampering", async () => {
  const dir = mk();
  const gv = createGuard({ db, dir, appendOnlyFlag: false });
  // a guard's start gives the runs an earlier one left without an end their end row (as after kill -9; the tests above share this
  // database and left some): counted from after that
  await gv.ready();
  const before = (await rows("select count(*)::int as n from ai_log"))[0].n;
  for (let i = 0; i < 3; i++) { const b = await gv.begin({ actor: "chat_ai", action: "doctor" }); await gv.end(b.runId); }
  await gv.syncFile();
  // the file starts at row 1: it holds the whole log, so it is built from the database
  let v = await gv.verify();
  assert.equal(v.ok, true, JSON.stringify(v));
  assert.equal(v.checked, before + 6);
  // file behind (a crash between the database and the file): no problem, and it catches up
  const f = path.join(dir, "ai-log.jsonl");
  const lines = fs.readFileSync(f, "utf8").split("\n").filter(Boolean);
  fs.writeFileSync(f, lines.slice(0, -2).join("\n") + "\n");
  const gv2 = createGuard({ db, dir, appendOnlyFlag: false });
  v = await gv2.verify();
  assert.equal(v.ok, true, JSON.stringify(v));
  assert.equal(fs.readFileSync(f, "utf8").split("\n").filter(Boolean).length, lines.length);
  // a changed line in the file: named
  const seqOfLine = (i) => JSON.parse(lines[i])[0];
  const edited = lines.slice();
  const row = JSON.parse(edited[4]); row[5] = "something_else"; edited[4] = JSON.stringify(row);
  fs.writeFileSync(f, edited.join("\n") + "\n");
  v = await gv2.verify();
  assert.equal(v.ok, false);
  assert.equal(v.firstBad.id, seqOfLine(4));
  fs.writeFileSync(f, lines.join("\n") + "\n");
  assert.equal((await gv2.verify()).ok, true);
  // a row changed behind the trigger's back (the trigger switched off): named
  await pg.exec("alter table ai_log disable trigger ai_log_no_change");
  const target = seqOfLine(2);
  const original = (await rows("select action from ai_log where seq = $1", [target]))[0].action;
  await pg.query("update ai_log set action = 'changed' where seq = $1", [target]);
  await pg.exec("alter table ai_log enable trigger ai_log_no_change");
  v = await gv2.verify();
  assert.equal(v.ok, false);
  assert.equal(v.firstBad.id, target);
  assert.equal(v.firstBad.label, "changed_row");
  // put it back so the other tests go on
  await pg.exec("alter table ai_log disable trigger ai_log_no_change");
  await pg.query("update ai_log set action = $2 where seq = $1", [target, original]);
  await pg.exec("alter table ai_log enable trigger ai_log_no_change");
  assert.equal(firstBreak(await rows("select seq::int, at, event, run_id, actor, action, subject, tool, status, tokens, billing, host, digest, note, epoch, prev_hash, hash from ai_log order by seq")), null);
  // the file deleted: reported as a missing backup
  fs.rmSync(f);
  const gv3 = createGuard({ db, dir, appendOnlyFlag: false });
  v = await gv3.verify();
  assert.equal(v.ok, false, "a file that is gone is reported, not made again by itself");
  assert.equal(v.backupMissing, true);
  assert.equal(fs.existsSync(f), false);
});

test("on macOS the log file gets the append-only flag: overwrite and delete are refused by the system, appending still works", { skip: process.platform !== "darwin" }, async () => {
  const dir = mk();
  const gf = createGuard({ db, dir });
  const b = await gf.begin({ actor: "chat_ai", action: "doctor" });
  await gf.end(b.runId);
  await gf.syncFile();
  const f = path.join(dir, "ai-log.jsonl");
  const v = await gf.verify();
  assert.equal(v.append_flag, true, JSON.stringify(v));
  assert.throws(() => fs.writeFileSync(f, "x"));
  assert.throws(() => fs.rmSync(f));
  assert.throws(() => fs.renameSync(f, f + ".moved"));
  const size = fs.statSync(f).size;
  const b2 = await gf.begin({ actor: "chat_ai", action: "doctor" });
  await gf.end(b2.runId);
  await gf.syncFile();
  assert.ok(fs.statSync(f).size > size);
});

test("a log that cannot be written means the action is not done", async () => {
  const broken = { q: (sql, p) => (/insert into ai_log/.test(sql) ? Promise.reject(new Error("disk full")) : db.q(sql, p)), tx: db.tx };
  const gb = createGuard({ db: broken, dir: mk(), appendOnlyFlag: false });
  assert.equal((await gb.begin({ actor: "chat_ai", action: "profile_set" })).code, "log_failed");
  // and a commit whose log row fails undoes the write
  const ok = await g.begin({ actor: "chat_ai", action: "profile_set" });
  let flip = false;
  const flaky = { q: (sql, p) => (flip && /insert into ai_log/.test(sql) ? Promise.reject(new Error("disk full")) : db.q(sql, p)), tx: db.tx };
  const gf = createGuard({ db: flaky, dir: mk(), appendOnlyFlag: false });
  const b = await gf.begin({ actor: "chat_ai", action: "profile_set" });
  flip = true;
  const c = await gf.commit(b.runId, b.epoch, () => db.q("update profiles set major = 'Unlogged' where user_id = $1", [U]), { watch: [] });
  assert.equal(c.code, "log_failed");
  assert.notEqual((await profile()).major, "Unlogged");
  await g.end(ok.runId);
});

test("many at once: the chain does not fork", async () => {
  await Promise.all(Array.from({ length: 25 }, async () => { const b = await g.begin({ actor: "chat_ai", action: "doctor" }); await g.end(b.runId); }));
  const v = await g.verify();
  assert.equal(v.ok, true, JSON.stringify(v));
});

test("API billing: two acknowledgements and a number to turn on; a new notice needs a new yes; the cap; off kills the run on the API", async () => {
  let doc = "2026-12-16";
  const ga = createGuard({ db, dir: mk(), appendOnlyFlag: false, docVersion: () => doc });
  assert.equal((await ga.begin({ actor: "background_ai", action: "tailor", billing: "api" })).code, "not_subscription");
  for (const bad of [{ on: true }, { on: true, ackBudget: true }, { on: true, ackBilling: true }]) assert.equal((await ga.setApi({ ...bad, docVersion: doc })).code, "need_ack");
  assert.equal((await ga.setApi({ on: true, ackBudget: true, ackBilling: true, dailyCap: 0, docVersion: doc })).code, "bad_cap");
  assert.equal((await ga.setApi({ on: true, ackBudget: true, ackBilling: true, dailyCap: 2, docVersion: "old" })).code, "bad_doc_version");
  assert.equal((await ga.status()).api.allowed, false);
  assert.ok((await ga.setApi({ on: true, ackBudget: true, ackBilling: true, dailyCap: 2, docVersion: doc })).ok);
  assert.equal((await ga.status()).api.allowed, true);
  // twice a day, the third is refused
  for (let i = 0; i < 2; i++) { const b = await ga.begin({ actor: "background_ai", action: "tailor", billing: "api" }); assert.ok(b.ok); await ga.end(b.runId, { billing: "api", tokens: 10 }); }
  assert.equal((await ga.begin({ actor: "background_ai", action: "tailor", billing: "api" })).code, "api_cap");
  // the notice changed
  doc = "2026-12-20";
  assert.equal((await ga.begin({ actor: "background_ai", action: "tailor", billing: "api" })).code, "api_consent_old");
  assert.equal((await ga.status()).api.consentOld, true);
  doc = "2026-12-16";
  // switching off kills what runs on the API, not what runs on the subscription
  await pg.query("delete from ai_log where false");   // (no-op: the log cannot be cleared; the cap above counts the whole day)
  await ga.setApi({ on: true, ackBudget: true, ackBilling: true, dailyCap: 50, docVersion: doc });
  const api = await ga.begin({ actor: "background_ai", action: "tailor", billing: "api" });
  const sub = await ga.begin({ actor: "background_ai", action: "tailor", billing: "subscription" });
  const pa = spawn("sleep", ["60"], { detached: true, stdio: "ignore" }), ps = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
  ga.child(api.runId, pa); ga.child(sub.runId, ps);
  assert.ok((await ga.billingSeen(api.runId, "api")).ok);
  await ga.setApi({ on: false });
  await new Promise((ok) => pa.once("exit", ok));
  assert.equal(ps.exitCode, null, "the subscription run goes on");
  ps.kill("SIGKILL");
  // a run seen on the API while it is off: killed and logged
  const b = await ga.begin({ actor: "background_ai", action: "tailor", billing: "subscription" });
  const pk = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
  ga.child(b.runId, pk);
  const seen = await ga.billingSeen(b.runId, "api");
  assert.equal(seen.code, "not_subscription");
  await new Promise((ok) => pk.once("exit", ok));
  const mail = await ga.begin({ actor: "mail", action: "mail_check", billing: "subscription" });
  assert.equal((await ga.billingSeen(mail.runId, "api")).code, "mail_api_login");
  assert.ok((await rows("select 1 from ai_log where event = 'denied' and note like 'not_subscription%'")).length);
});

test("the list: one line per run; who, job and undoable filters; blocked refusals carry only a kind", async () => {
  const dirL = mk();
  const gl = createGuard({ db, dir: dirL, appendOnlyFlag: false });
  const b = await gl.begin({ actor: "background_ai", action: "tailor", subject: "card:31" });
  await gl.commit(b.runId, b.epoch, () => db.q("update profiles set major = 'Listed' where user_id = $1", [U]), { watch: [{ table: "profiles", where: "user_id = $1", params: [U] }], user: U });
  await gl.end(b.runId, { tokens: 120, billing: "subscription" });
  const all = await gl.listRuns({ who: "background_ai", job: 31 });
  assert.equal(all.items.length, 1);
  assert.deepEqual([all.items[0].jobId, all.items[0].tokens, all.items[0].billing, all.items[0].undo, all.items[0].result], [31, 120, "subscription", "can", "ok"]);
  assert.ok((await gl.listRuns({ undoable: true })).items.some((i) => i.id === b.runId));
  await gl.undoRun(b.runId);
  assert.equal((await gl.listRuns({ job: 31 })).items[0].undo, "done");
  fs.writeFileSync(path.join(dirL, "ai-denied.queue"), JSON.stringify({ tool: "Bash", why: "personal_info", kinds: ["email"] }) + "\n");
  await gl.drainQueue();
  const blocked = (await gl.listRuns({})).items.find((i) => i.result === "blocked");
  assert.equal(blocked.blockedKind, "email");
});
