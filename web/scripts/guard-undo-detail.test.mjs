// What the take-back and the change of mind say: counted by "thing" (one logged write), an expired one apart from one the user changed,
// "all of today" changing its mind only about its own batch, and what the log page can show per run (which job, how many facts, which
// profile fields: codes only, no content). Real embedded Postgres; invented data.
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { createGuard } from "../src/lib/guard/core.ts";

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
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "oj-detail-")); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const U = "00000000-0000-4000-8000-0000000000f2";
await pg.query("insert into auth.users (id, email) values ($1, 'x@localhost')", [U]);
await pg.query("insert into profiles (user_id, school) values ($1, 'Fictional State') on conflict (user_id) do update set school = 'Fictional State'", [U]);
beforeEach(async () => {
  for (const t of ["cards", "facts", "onboarding_turns", "base_resumes"]) await db.q(`delete from public.${t} where user_id = $1`, [U]);
  await db.q("update profiles set school = 'Fictional State', target_roles = '{}' where user_id = $1", [U]);
  await db.q("update ai_undo set purged_at = now(), ops = '[]'::jsonb, result = null where purged_at is null");
});
const g = () => createGuard({ db, dir: mk(), mailDirs: [], appendOnlyFlag: false });
const watch = (table) => ({ table, where: "user_id = $1", params: [U] });

async function setSchool(gd, to, subject = "profile") {
  const r = await gd.begin({ actor: "chat_ai", action: "profile_set", subject });
  const c = await gd.commit(r.runId, r.epoch, () => db.q("update profiles set school = $2 where user_id = $1", [U, to]), { watch: [watch("profiles")], user: U, label: "profile" });
  assert.ok(c.ok);
  await gd.end(r.runId);
  return r.runId;
}
async function addFacts(gd, n) {
  const r = await gd.begin({ actor: "chat_ai", action: "facts_add", subject: "facts" });
  await gd.commit(r.runId, r.epoch, async () => { for (let i = 0; i < n; i++) await db.q("insert into facts (user_id, kind, content) values ($1, 'skill', $2::jsonb)", [U, JSON.stringify({ statement: `Skill ${i}` })]); }, { watch: [watch("facts")], user: U, label: "facts" });
  await gd.end(r.runId);
  return r.runId;
}
async function addJob(gd) {
  const r = await gd.begin({ actor: "chat_ai", action: "jobs_add", subject: "jobs" });
  await gd.commit(r.runId, r.epoch, async () => {
    const id = (await db.q("insert into cards (user_id, custom, source, decision) values ($1, '{\"company\":\"Quillstone Software\",\"title\":\"Analyst\"}'::jsonb, 'custom', 'want') returning id::int as id", [U]))[0].id;
    await db.q("insert into tasks (user_id, kind, card_id) values ($1, 'tailor', $2)", [U, id]);
  }, { watch: [watch("cards"), watch("tasks")], user: U, label: "job_added" });
  await gd.end(r.runId);
  return r.runId;
}
const oldUndo = (runId) => db.q("update ai_undo set undone_at = now() - interval '60 seconds' where log_seq in (select seq from ai_log where run_id = $1)", [runId]);

test("a change of mind after the twelve seconds says 'expired', not 'you changed it'", async () => {
  const gd = g();
  const run = await setSchool(gd, "Late School");
  assert.equal((await gd.undoRun(run)).records, 1);
  await oldUndo(run);
  const c = await gd.undoCancel(run);
  assert.equal(c.expired, true);
  assert.equal(c.expiredRecords, 1);
  assert.equal(c.left, 0, "nothing is 'changed since' just because time ran out");
  assert.equal(c.records, 0);
  assert.deepEqual(c.details, []);
});

test("the change of mind about 'all of today' covers only that take-back, not an older single one", async () => {
  const gd = g();
  const first = await setSchool(gd, "First School");
  await gd.undoRun(first);
  await oldUndo(first);                                    // taken back a minute ago, on its own
  const second = await setSchool(gd, "Second School");
  const third = await addFacts(gd, 2);
  const u = await gd.undoRun("today");
  assert.equal(u.records, 2, "the two records of this take-back");
  const c = await gd.undoCancel("today");
  assert.equal(c.records, 2);
  assert.equal(c.left, 0, JSON.stringify(c));
  assert.equal(c.expiredRecords, 0, "the older single take-back is not part of it");
  assert.equal(c.expired, false);
  assert.equal((await db.q("select school from profiles where user_id = $1", [U]))[0].school, "Second School");
  assert.equal((await db.q("select count(*)::int as n from facts where user_id = $1", [U]))[0].n, 2);
  void second; void third;
});

test("'left' is only what the user changed since, with the table and column (codes), counted per thing", async () => {
  const gd = g();
  const a = await setSchool(gd, "Changed By AI");
  const b = await addFacts(gd, 3);
  const u = await gd.undoRun("today");
  assert.equal(u.records, 2);
  assert.equal(typeof u.done, "number");
  await db.q("update profiles set school = 'Typed By The User' where user_id = $1", [U]);
  const c = await gd.undoCancel("today");
  assert.equal(c.records, 2, "two things were looked at");
  assert.equal(c.leftRecords, 1, "one of them has a place the user changed");
  assert.equal(c.left, 1);
  assert.deepEqual(c.details, [{ table: "profiles", column: "school", why: "changed_since" }]);
  assert.equal(c.restored, 3, "the three facts came back");
  assert.ok(!JSON.stringify(c).includes("Typed By The User"), "no content in the answer");
  void a; void b;
});

test("the log page can show, per run, which job, how many facts, which profile fields (codes only); take-backs say which run", async () => {
  const gd = g();
  const job = await addJob(gd);
  const facts = await addFacts(gd, 3);
  const prof = await setSchool(gd, "Detail School");
  const card = (await db.q("select id::int as id from cards where user_id = $1", [U]))[0].id;
  const items = (await gd.listRuns({ days: 1 })).items;
  const of = (id) => items.find((i) => i.id === id);
  assert.deepEqual(of(job).detail.jobIds, [card]);
  assert.equal(of(job).jobId, card, "the job the new card is");
  assert.deepEqual(of(job).detail.tables.find((t) => t.table === "cards"), { table: "cards", added: 1, changed: 0, removed: 0 });
  assert.equal(of(facts).detail.tables.find((t) => t.table === "facts").added, 3);
  assert.deepEqual(of(prof).detail.tables.find((t) => t.table === "profiles").columns, ["school"]);
  assert.ok(!JSON.stringify(items).includes("Detail School") && !JSON.stringify(items).includes("Quillstone"), "no content");
  // the preview of "all of today" says the same, per thing
  const p = await gd.undoRun("today", { preview: true });
  assert.equal(p.preview, true);
  assert.equal(p.items.length, 3);
  assert.deepEqual(p.items.map((x) => x.runId).sort(), [job, facts, prof].sort());
  assert.equal(p.items.find((x) => x.runId === facts).tables.find((t) => t.table === "facts").added, 3);
  assert.deepEqual(p.items.find((x) => x.runId === job).jobIds, [card]);
  // the take-back and the change of mind are rows of their own that name the run
  await gd.undoRun(facts);
  await gd.undoCancel(facts);
  const rows = (await gd.listRuns({ days: 1 })).items.filter((i) => (i.action === "undo" || i.action === "undo_cancel") && [job, facts, prof].includes(i.targetRun));
  assert.deepEqual(rows.map((r) => [r.action, r.targetRun]).sort(), [["undo", facts], ["undo_cancel", facts]].sort());
  assert.equal(of(facts).result, "ok", "and they do not change the run's own line");
});
