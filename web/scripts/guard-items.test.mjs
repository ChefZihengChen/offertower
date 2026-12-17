// Stopping one part only (docs/specs/AI底线.md 4.1 "分项停"): a kind of action, one job, one kind for one job. Real embedded
// Postgres, real SQL, a folder of its own; processes are plain `sleep`. Everyone and everything here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { createGuard } from "../src/lib/guard/core.ts";
import { parseStop, readStop, scopeCheck, writeItem, writeStop } from "../src/lib/guard/stopfile.mjs";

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
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "oj-items-")); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("the marker: single stops sit beside the whole stop; an unreadable list counts as stopped; scopes match as the spec says", () => {
  const d = mk();
  assert.deepEqual(readStop(d).items, []);
  writeItem(d, { card: 12 }, true, { now: new Date("2026-12-16T10:00:00Z") });
  writeItem(d, { kind: "fill" }, true);
  writeItem(d, { kind: "tailor", card: 7 }, true);
  let st = readStop(d);
  assert.equal(st.stopped, false);
  assert.equal(st.items.length, 3);
  // job 12: every kind of action; kind fill: everything of that kind; tailor on job 7 only
  const c = (kind, card, at) => scopeCheck(st, kind, card, at);
  assert.deepEqual([c("tailor", 12).stopped, c("tailor", 12).code], [true, "card_stopped"]);
  assert.deepEqual([c("fill", 99).stopped, c("fill", 99).code], [true, "ai_stopped"], "a kind-wide stop is the plug-in's ai_stopped");
  assert.equal(c("fill", 12).code, "ai_stopped", "both at once: ai_stopped");
  assert.equal(c("tailor", 7).code, "card_stopped");
  assert.equal(c("fill", 7).code, "ai_stopped");
  assert.equal(c("mail", 5).stopped, false);
  assert.equal(c("tailor", 8).stopped, false);
  assert.equal(c("tailor", null).stopped, false);
  // the whole stop: all of it
  writeStop(d, true);
  st = readStop(d);
  assert.equal(scopeCheck(st, "mail", 5).code, "ai_stopped");
  // resuming the whole stop leaves the single ones
  writeStop(d, false);
  st = readStop(d);
  assert.equal(st.stopped, false);
  assert.equal(st.items.filter((i) => i.stopped).length, 3);
  // epoch of one item counts up on each stop and stays on resume
  const e1 = st.items.find((i) => i.card === 12).epoch;
  writeItem(d, { card: 12 }, false);
  assert.equal(readStop(d).items.find((i) => i.card === 12).epoch, e1);
  writeItem(d, { card: 12 }, true);
  assert.equal(readStop(d).items.find((i) => i.card === 12).epoch, e1 + 1);
  // not readable: stopped
  for (const bad of ['{"v":1,"stopped":false,"epoch":1,"items":"x"}', '{"v":1,"stopped":false,"epoch":1,"items":[{"kind":"zzz","card":null,"stopped":true,"epoch":1}]}',
    '{"v":1,"stopped":false,"epoch":1,"items":[{"kind":null,"card":null,"stopped":true,"epoch":1}]}']) assert.equal(parseStop(bad).stopped, true, bad);
  assert.throws(() => writeItem(d, {}, true), /bad_scope/);
  assert.throws(() => writeItem(d, { kind: "x" }, true), /bad_scope/);
});

test("a token issued before a job's resume is still refused for that job; one issued after is good", () => {
  const d = mk();
  writeItem(d, { card: 12 }, true, { now: new Date("2026-12-16T10:00:00Z") });
  writeItem(d, { card: 12 }, false, { now: new Date("2026-12-16T10:05:00Z") });
  const st = readStop(d);
  const t = (iso) => Date.parse(iso);
  assert.equal(scopeCheck(st, "fill", 12).stopped, false, "no token given: the stop is over");
  assert.deepEqual([scopeCheck(st, "fill", 12, t("2026-12-16T09:59:00Z")).stopped, scopeCheck(st, "fill", 12, t("2026-12-16T09:59:00Z")).code], [true, "card_stopped"]);
  assert.equal(scopeCheck(st, "fill", 12, t("2026-12-16T10:05:00.400Z")).stopped, false, "issued in the second of the resume");
  assert.equal(scopeCheck(st, "fill", 12, t("2026-12-16T10:06:00Z")).stopped, false);
  assert.equal(scopeCheck(st, "fill", 13, t("2026-12-16T09:59:00Z")).stopped, false, "other jobs are not touched");
});

test("two runs at once: stopping one job's tailoring kills only its process and voids only its late result; the other finishes", async () => {
  const dir = mk();
  const g = createGuard({ db, dir, mailDirs: [], appendOnlyFlag: false });
  const U = "00000000-0000-4000-8000-0000000000c1";
  await pg.query("insert into auth.users (id, email) values ($1, 'x@localhost')", [U]);
  await pg.query("insert into profiles (user_id, school) values ($1, 'Fictional State') on conflict (user_id) do update set school = 'Fictional State'", [U]);
  const school = async () => (await pg.query("select school from profiles where user_id = $1", [U])).rows[0].school;
  const a = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:12", kind: "tailor" });
  const b = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:13", kind: "tailor" });
  const m = await g.begin({ actor: "mail", action: "mail_read" });
  assert.ok(a.ok && b.ok && m.ok);
  const pa = spawn("sleep", ["60"], { detached: true, stdio: "ignore" }), pb = spawn("sleep", ["60"], { detached: true, stdio: "ignore" }), pm = spawn("sleep", ["60"], { detached: true, stdio: "ignore" });
  g.child(a.runId, pa); g.child(b.runId, pb); g.child(m.runId, pm);
  const t0 = Date.now();
  const st = await g.stop("user", { card: 12 });
  assert.ok(Date.now() - t0 < 3000);
  assert.equal(st.stopped, false, "the whole stop is not on");
  assert.deepEqual(readStop(dir).items.map((i) => [i.kind, i.card, i.stopped]), [[null, 12, true]]);
  await sleep(300);
  assert.equal(alive(pa.pid), false, "job 12's process is dead");
  assert.equal(alive(pb.pid), true, "job 13's goes on");
  assert.equal(alive(pm.pid), true, "so does the mail run");
  // late results: job 12's is thrown away; job 13's lands
  const w = (to) => () => db.q("update profiles set school = $2 where user_id = $1", [U, to]);
  assert.equal((await g.commit(a.runId, a.epoch, w("Late Result University"))).code, "stopped");
  assert.equal(await school(), "Fictional State");
  assert.ok((await g.commit(b.runId, b.epoch, w("Job Thirteen College"))).ok);
  assert.equal(await school(), "Job Thirteen College");
  assert.ok((await g.commit(m.runId, m.epoch, w("Mail Run Institute"))).ok);
  // new work: job 12 refused with its scope named, job 13 fine
  const n12 = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:12", kind: "tailor" });
  assert.deepEqual([n12.ok, n12.code, n12.scope], [false, "stopped", "card_stopped"]);
  const n13 = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:13", kind: "tailor" });
  assert.ok(n13.ok);
  await g.end(n13.runId);
  // state: running items carry kind and card; stoppedItems lists the single stop
  const s = await g.status();
  assert.equal(s.stopped, false);
  assert.deepEqual(s.stoppedItems.map((i) => [i.kind, i.card]), [[null, 12]]);
  assert.ok(s.running.every((r) => "kind" in r && "card" in r));
  assert.ok(s.running.some((r) => r.kind === "tailor" && r.card === 13) && s.running.some((r) => r.kind === "mail" && r.card === null));
  // resume of the whole stop does not lift it; resuming that one does, and a run begun before still stays dead
  await g.stop("user");
  await g.resume();
  assert.equal(g.check("tailor", 12).stopped, true);
  assert.equal((await g.begin({ actor: "background_ai", action: "tailor", subject: "card:12", kind: "tailor" })).ok, false);
  await g.resume({ card: 12 });
  assert.equal(g.check("tailor", 12).stopped, false);
  const again = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:12", kind: "tailor" });
  assert.ok(again.ok, "after the user resumes it, new work goes");
  await g.end(again.runId);
  assert.equal((await g.commit(a.runId, a.epoch, w("Still Dead"))).ok, false, "the run from before the stop stays dead");
  // log rows: the stop and the resume of the item, with the job, and no text
  const rows = await db.q("select event, subject, note from ai_log where note like 'kind=%' order by seq");
  assert.deepEqual(rows.map((r) => [r.event, r.subject, r.note]), [["stop", "card:12", "kind=all"], ["resume", "card:12", "kind=all"]]);
  for (const p of [pa, pb, pm]) { try { process.kill(-p.pid, "SIGKILL"); } catch { /* gone */ } }
});

test("a kind-wide stop (fill) stops that kind everywhere; the others keep going; a single stop is kept when the file is rewritten", async () => {
  const dir = mk();
  const g = createGuard({ db, dir, mailDirs: [], appendOnlyFlag: false });
  await g.stop("user", { kind: "fill" });
  assert.equal((await g.begin({ actor: "extension", action: "fill", subject: "card:5" })).scope, "ai_stopped");
  assert.ok((await g.begin({ actor: "mail", action: "mail_read" })).ok);
  // a program rewrites the file without the stop: the app still treats it as stopped until the page resumes it
  fs.writeFileSync(path.join(dir, "ai-stop.json"), JSON.stringify({ v: 1, stopped: false, epoch: 0, at: "", items: [] }) + "\n");
  assert.equal(g.check("fill", 5).stopped, true);
  await g.resume({ kind: "fill" });
  assert.equal(g.check("fill", 5).stopped, false);
});

test("a stop from `oj stop card:N` written while the app was closed gets its log row when the app starts", async () => {
  const dir = mk();
  writeItem(dir, { kind: "fill", card: 9 }, true, { by: "ai" });
  const g = createGuard({ db, dir, mailDirs: [], appendOnlyFlag: false });
  await g.ready();
  const rows = await db.q("select event, subject, note from ai_log where subject = 'card:9' and note = 'kind=fill'");
  assert.equal(rows.length, 1);
  assert.equal(g.check("fill", 9).stopped, true);
  assert.equal(g.check("fill", 10).stopped, false);
});
