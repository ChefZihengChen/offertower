// Taking back what the AI wrote, then changing one's mind ("Undo" of the take-back): rows that point at each other (a job and its
// task, pack, form draft and updates; a fact and the turn it came from) must come back parent first, and everything must be
// exactly as it was. Also for "take back all of today", where the change of mind covers many records at once. Real embedded
// Postgres; invented data.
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
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "oj-undo-")); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const U = "00000000-0000-4000-8000-0000000000f1";
await pg.query("insert into auth.users (id, email) values ($1, 'x@localhost')", [U]);
await pg.query("insert into profiles (user_id, school) values ($1, 'Fictional State') on conflict (user_id) do update set school = 'Fictional State'", [U]);

const TABLES = ["profiles", "onboarding_turns", "facts", "base_resumes", "cards", "tasks", "packs", "form_drafts", "card_updates"];
const watchAll = TABLES.map((table) => ({ table, where: table === "profiles" ? "user_id = $1" : "user_id = $1", params: [U] }));
const IGNORE = new Set(["updated_at", "pack_inputs_at"]);
async function snapshot() {
  const out = {};
  for (const t of TABLES) {
    const rows = await db.q(`select to_jsonb(t) as r from public.${t} t where user_id = $1 order by 1`, [U]);
    out[t] = rows.map((x) => Object.fromEntries(Object.entries(x.r).filter(([k]) => !IGNORE.has(k)))).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  return out;
}
/** A clean start for each test: the rows of the one user gone, old take-back records closed. */
const newGuard = () => createGuard({ db, dir: mk(), mailDirs: [], appendOnlyFlag: false });
beforeEach(() => reset());
async function reset() {
  for (const t of ["cards", "facts", "onboarding_turns", "base_resumes"]) await db.q(`delete from public.${t} where user_id = $1`, [U]);
  await db.q("update ai_undo set purged_at = now(), ops = '[]'::jsonb, result = null where purged_at is null");
}

/** One run that writes into every watched table, parents before children. */
async function writeEverything(g, tag) {
  const r = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:1" });
  const c = await g.commit(r.runId, r.epoch, async () => {
    const turn = (await db.q("insert into onboarding_turns (user_id, role, content) values ($1, 'user', $2) returning id::int as id", [U, `turn ${tag}`]))[0].id;
    await db.q("insert into facts (user_id, kind, content, source_turn) values ($1, 'skill', $2::jsonb, $3)", [U, JSON.stringify({ statement: `SQL ${tag}` }), turn]);
    await db.q("insert into base_resumes (user_id, version, content) values ($1, (select coalesce(max(version), 0) + 1 from base_resumes where user_id = $1), '{}'::jsonb)", [U]);
    const card = (await db.q("insert into cards (user_id, custom, source, decision) values ($1, $2::jsonb, 'custom', 'want') returning id::int as id", [U, JSON.stringify({ company: `Quillstone ${tag}`, title: "Analyst" })]))[0].id;
    await db.q("insert into tasks (user_id, kind, card_id) values ($1, 'tailor', $2)", [U, card]);
    await db.q("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'ai', '{}'::jsonb)", [card, U]);
    await db.q("insert into form_drafts (card_id, user_id) values ($1, $2)", [card, U]);
    await db.q("insert into card_updates (card_id, user_id, to_stage, source) values ($1, $2, 'applied', 'ai_chat')", [card, U]);
    await db.q("update profiles set school = $2 where user_id = $1", [U, `School ${tag}`]);
  }, { watch: watchAll, user: U, label: "all_tables" });
  assert.ok(c.ok, JSON.stringify(c));
  await g.end(r.runId);
  return r.runId;
}

test("take back, then change your mind: every table comes back as it was, parents first", async () => {
  const g = newGuard();
  const before = await snapshot();
  const run = await writeEverything(g, "a");
  const written = await snapshot();
  assert.notDeepEqual(written, before);
  const u = await g.undoRun(run);
  assert.deepEqual(u.refused, []);
  assert.deepEqual(await snapshot(), before, "taken back completely");
  const c = await g.undoCancel(run);
  assert.equal(c.failed, undefined);
  assert.deepEqual(await snapshot(), written, "and put back exactly");
  assert.equal(c.left, 0);
});

test("take back everything of today (several records), then change your mind: the whole batch comes back", async () => {
  const g = newGuard();
  const before = await snapshot();
  await writeEverything(g, "b");
  await writeEverything(g, "c");
  const written = await snapshot();
  const u = await g.undoRun("today");
  assert.deepEqual(u.refused, []);
  assert.deepEqual(await snapshot(), before);
  const c = await g.undoCancel("today");
  assert.equal(c.failed, undefined, JSON.stringify(c));
  assert.equal(c.left, 0, JSON.stringify(c));
  assert.equal(c.expired, false, JSON.stringify([c, u]));
  assert.ok(c.restored > 0, JSON.stringify([c, u]));
  assert.deepEqual(await snapshot(), written);
});

test("rows the AI deleted come back in order and go again on a change of mind", async () => {
  const g = newGuard();
  const run = await writeEverything(g, "d");
  const before = await snapshot();
  const r = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:1" });
  const watch = watchAll.filter((w) => ["cards", "tasks", "packs", "form_drafts", "card_updates"].includes(w.table));
  await g.commit(r.runId, r.epoch, async () => {
    await db.q("delete from card_updates where user_id = $1", [U]);
    await db.q("delete from form_drafts where user_id = $1", [U]);
    await db.q("delete from packs where user_id = $1", [U]);
    await db.q("delete from tasks where user_id = $1", [U]);
    await db.q("delete from cards where user_id = $1", [U]);
  }, { watch, user: U });
  await g.end(r.runId);
  const gone = await snapshot();
  assert.equal(gone.cards.length, 0);
  assert.deepEqual((await g.undoRun(r.runId)).refused, []);
  assert.deepEqual(await snapshot(), before);
  const c = await g.undoCancel(r.runId);
  assert.equal(c.failed, undefined);
  assert.deepEqual(await snapshot(), gone);
  void run;
});

test("a change of mind that cannot be done says so in the answer (no exception) and changes nothing", async () => {
  const g = newGuard();
  const run = await writeEverything(g, "e");
  await g.undoRun(run);
  const afterUndo = await snapshot();
  // something else now holds the place a row must come back to
  await db.q("alter table tasks add constraint tmp_block check (kind <> 'tailor')");
  try {
    const c = await g.undoCancel(run);
    assert.equal(c.failed, true);
    assert.equal(c.restored, 0);
    assert.deepEqual(await snapshot(), afterUndo, "nothing half-done");
  } finally { await db.q("alter table tasks drop constraint tmp_block"); }
});
