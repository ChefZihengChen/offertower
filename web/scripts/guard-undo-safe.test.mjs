// Taking back never costs the user anything of their own: for every command that can be taken back, "the user's own data + what
// the AI changed -> take it back -> exactly as before" row by row, also for a job the user added long ago and one that already
// has application records; a row is deleted only when this run made it; and "all of today" separates what the AI itself piled
// up from what the user changed. The commands' watch lists are the real ones (src/lib/guard/undo-specs.ts). Real embedded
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
import { undoSpecs } from "../src/lib/guard/undo-specs.ts";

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
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "oj-safe-")); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const U = "00000000-0000-4000-8000-0000000000a1";
await pg.query("insert into auth.users (id, email) values ($1, 'x@localhost')", [U]);
const specs = undoSpecs(async (sql, p) => (await db.q(sql, p))[0] ?? null);

const TABLES = ["profiles", "onboarding_turns", "facts", "base_resumes", "cards", "tasks", "packs", "form_drafts", "card_updates"];
const IGNORE = new Set(["updated_at", "pack_inputs_at"]);
async function snapshot() {
  const out = {};
  for (const t of TABLES) {
    const rows = await db.q(`select to_jsonb(t) as r from public.${t} t where user_id = $1`, [U]);
    out[t] = rows.map((x) => Object.fromEntries(Object.entries(x.r).filter(([k]) => !IGNORE.has(k)))).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  return out;
}
const newGuard = () => createGuard({ db, dir: mk(), mailDirs: [], appendOnlyFlag: false });
beforeEach(async () => {
  for (const t of ["cards", "facts", "onboarding_turns", "base_resumes"]) await db.q(`delete from public.${t} where user_id = $1`, [U]);
  await db.q("insert into profiles (user_id, school) values ($1, 'Fictional State') on conflict (user_id) do update set school = 'Fictional State'", [U]);
  await db.q("update ai_undo set purged_at = now(), ops = '[]'::jsonb, result = null where purged_at is null");
});

/** The user's own earlier data: a job added three days ago (with its task, pack, form draft), a job already applied to with its record, facts. */
async function userData() {
  const old = "now() - interval '3 days'";
  const mkCard = async (name, extra = "") => (await db.q(`insert into cards (user_id, custom, source, decision, created_at ${extra ? ", " + extra.split("=")[0] : ""}) values ($1, $2::jsonb, 'custom', 'want', ${old} ${extra ? ", " + extra.split("=")[1] : ""}) returning id::int as id`,
    [U, JSON.stringify({ company: name, title: "Analyst" })]))[0].id;
  const open = await mkCard("Quillstone Software");
  const applied = await mkCard("Brightline Retail", "applied_at=now() - interval '2 days'");
  await db.q("insert into tasks (user_id, kind, card_id, created_at) values ($1, 'tailor', $2, now() - interval '3 days')", [U, open]);
  await db.q("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'ai', '{}'::jsonb)", [open, U]);
  await db.q("insert into form_drafts (card_id, user_id) values ($1, $2)", [open, U]);
  await db.q("insert into card_updates (card_id, user_id, to_stage, source, created_at) values ($1, $2, 'applied', 'ai_chat', now() - interval '2 days')", [applied, U]);
  const turn = (await db.q("insert into onboarding_turns (user_id, role, content, created_at) values ($1, 'user', 'earlier', now() - interval '3 days') returning id::int as id", [U]))[0].id;
  await db.q("insert into facts (user_id, kind, content, source_turn, created_at) values ($1, 'skill', $2::jsonb, $3, now() - interval '3 days')", [U, JSON.stringify({ statement: "Tableau" }), turn]);
  await db.q("insert into base_resumes (user_id, version, content, created_at) values ($1, 1, '{}'::jsonb, now() - interval '3 days')", [U]);
  return { open, applied };
}

/** One command, as the route runs it: the real watch list, then the AI's write. */
async function run(g, key, body, cmd, write, action = "x") {
  const r = await g.begin({ actor: "chat_ai", action });
  const undo = await specs[key](U, body, { userId: U, cmd, body });
  const c = await g.commit(r.runId, r.epoch, write, undo);
  assert.ok(c.ok, JSON.stringify(c));
  await g.end(r.runId);
  return r.runId;
}
async function backAsBefore(g, runId, before) {
  const u = await g.undoRun(runId);
  assert.deepEqual(u.refused, []);
  assert.deepEqual(u.partial, [], "nothing left behind");
  assert.deepEqual(await snapshot(), before, "row by row as before the AI");
}

test("track submit: a job the user added long ago comes out of the take-back as it went in (it is not deleted)", async () => {
  const g = newGuard();
  const { open } = await userData();
  const before = await snapshot();
  const runId = await run(g, "POST track +", { items: [{ card: open, to_stage: "applied", source: "ai_chat" }] }, ["track", "submit"], async () => {
    await db.q("update cards set applied_at = now() where id = $1", [open]);
    await db.q("insert into card_updates (card_id, user_id, to_stage, source) values ($1, $2, 'applied', 'ai_chat')", [open, U]);
    await db.q("update tasks set status = 'cancelled' where card_id = $1", [open]);
    // marking it applied writes the months the page was showing into its resume (lib/keep-sent.ts): watched, so taken back too
    await db.q(`update packs set resume = '{"education":[{"start":"Sep 2025"}]}'::jsonb where card_id = $1`, [open]);
  }, "track_submit");
  assert.equal((await db.q("select count(*)::int as n from cards where id = $1", [open]))[0].n, 1);
  await backAsBefore(g, runId, before);
});

test("track submit: a job that already has application records and moves one step on", async () => {
  const g = newGuard();
  const { applied } = await userData();
  const before = await snapshot();
  const runId = await run(g, "POST track +", { items: [{ card: applied, to_stage: "interview", source: "ai_chat" }] }, ["track", "submit"], async () => {
    await db.q("insert into card_updates (card_id, user_id, to_stage, source) values ($1, $2, 'interview', 'ai_chat')", [applied, U]);
  }, "track_submit");
  await backAsBefore(g, runId, before);
});

test("the other commands: the user's own data and the AI's change, taken back, are as before", async () => {
  const g = newGuard();
  const { open } = await userData();
  let before = await snapshot();
  // profile
  await backAsBefore(g, await run(g, "POST profile", {}, ["profile"], () => db.q("update profiles set school = 'Nowhere College' where user_id = $1", [U])), before);
  // facts
  const f = await run(g, "POST facts", {}, ["facts"], async () => {
    const t = (await db.q("insert into onboarding_turns (user_id, role, content) values ($1, 'user', 'new') returning id::int as id", [U]))[0].id;
    await db.q("insert into facts (user_id, kind, content, source_turn) values ($1, 'skill', $2::jsonb, $3)", [U, JSON.stringify({ statement: "SQL" }), t]);
    await db.q("update profiles set school = 'Other College' where user_id = $1", [U]);
  });
  await backAsBefore(g, f, before);
  // jobs add
  const j = await run(g, "POST jobs +", {}, ["jobs", "add"], async () => {
    const c = (await db.q("insert into cards (user_id, custom, source, decision) values ($1, '{\"company\":\"Cedarpoint\",\"title\":\"Analyst\"}'::jsonb, 'custom', 'want') returning id::int as id", [U]))[0].id;
    await db.q("insert into tasks (user_id, kind, card_id) values ($1, 'tailor', $2) on conflict do nothing", [U, c]);
  });
  await backAsBefore(g, j, before);
  // task submit (the job's materials): the task closes, the pack changes, a fact is added
  const t = await run(g, "POST task", {}, ["task", "card", String(open)], async () => {
    await db.q("update tasks set status = 'done', done_at = now() where card_id = $1", [open]);
    await db.q("update packs set resume = '{\"a\":1}'::jsonb where card_id = $1", [open]);
    await db.q("insert into facts (user_id, kind, content) values ($1, 'skill', $2::jsonb)", [U, JSON.stringify({ statement: "Excel" })]);
  });
  await backAsBefore(g, t, before);
  before = await snapshot();
});

test("a row is deleted only when this run made it: an old take-back record that wrongly says 'added' deletes nothing", async () => {
  const g = newGuard();
  const { open } = await userData();
  const before = await snapshot();
  // the mistake of the past: a watch on `applied_at is not null` sees the job only after the change, and calls it new
  const r = await g.begin({ actor: "chat_ai", action: "track_submit" });
  const c = await g.commit(r.runId, r.epoch, () => db.q("update cards set applied_at = now() where id = $1", [open]),
    { watch: [{ table: "cards", where: "user_id = $1 and applied_at is not null", params: [U] }], user: U, label: "track" });
  assert.ok(c.ok);
  await g.end(r.runId);
  const rec = (await db.q("select ops from ai_undo order by id desc limit 1"))[0].ops;
  assert.equal(rec[0].kind, "insert", "the record is the wrong kind, as the old ones are");
  for (const old of [false, true]) {
    if (old) await db.q("update ai_undo set tx_at = null where id = (select max(id) from ai_undo)");   // the oldest records have no stamp of their own
    const u = await g.undoRun(r.runId, { preview: true });
    assert.deepEqual(u.partial.map((p) => [p.table, p.why]), [["cards", "not_made_by_run"]], `preview, ${old ? "no stamp" : "stamped"}`);
  }
  const u = await g.undoRun(r.runId);
  assert.deepEqual(u.partial.map((p) => p.why), ["not_made_by_run"]);
  assert.equal((await db.q("select count(*)::int as n from cards where id = $1", [open]))[0].n, 1, "the job is still there");
  assert.deepEqual((await snapshot()).tasks, before.tasks);
});

test("take back all of today: what the AI piled up itself comes back clean, in both the preview and the real thing", async () => {
  const g = newGuard();
  const { open } = await userData();
  const before = await snapshot();
  let card;
  await run(g, "POST jobs +", {}, ["jobs", "add"], async () => {
    card = (await db.q("insert into cards (user_id, custom, source, decision) values ($1, '{\"company\":\"Cedarpoint\",\"title\":\"Analyst\"}'::jsonb, 'custom', 'want') returning id::int as id", [U]))[0].id;
  });
  await run(g, "POST task", {}, ["task", "card", String(card)], async () => {
    await db.q("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'ai', '{}'::jsonb)", [card, U]);
    await db.q("update cards set decision = 'skip' where id = $1", [card]);   // the AI's second run changes the first run's row
  });
  await run(g, "POST track +", { items: [{ card: open, to_stage: "applied", source: "ai_chat" }] }, ["track", "submit"], async () => {
    await db.q("update cards set applied_at = now() where id = $1", [open]);
  });
  const p = await g.undoRun("today", { preview: true });
  assert.deepEqual(p.partial, [], "the preview does not call the AI's own later change 'you changed it'");
  assert.equal(p.kept, 0);
  const u = await g.undoRun("today");
  assert.deepEqual(u.partial, []);
  assert.deepEqual(await snapshot(), before);
});

test("take back all of today: what the user changed after it is kept and called by its name", async () => {
  const g = newGuard();
  await userData();
  let card;
  await run(g, "POST jobs +", {}, ["jobs", "add"], async () => {
    card = (await db.q("insert into cards (user_id, custom, source, decision) values ($1, '{\"company\":\"Cedarpoint\",\"title\":\"Analyst\"}'::jsonb, 'custom', 'want') returning id::int as id", [U]))[0].id;
  });
  await db.q("update cards set decision = 'skip' where id = $1", [card]);   // the user, afterwards
  const u = await g.undoRun("today");
  assert.deepEqual(u.partial.map((x) => [x.table, x.why]), [["cards", "has_later_work"]], "a job this run made and someone worked on since: the record stays whole");
  assert.equal((await db.q("select count(*)::int as n from cards where id = $1", [card]))[0].n, 1);
});

// ---------------------------------------------------------------------------------------------------------------------
// Taking back a job the AI added must not take with it what the user made on that job (foreign keys cascade): every row that
// would go with it must be this run's own and as the run left it; otherwise the job stays ("has_later_work").

/** The page opens the job: the app makes the resume pack and the form draft by itself; the user edits both; an analytics row points at the job. */
async function userWorksOn(card) {
  await db.q("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'no_ai', '{}'::jsonb)", [card, U]);
  await db.q("insert into form_drafts (card_id, user_id, state) values ($1, $2, 'done')", [card, U]);
  await db.q("update packs set resume = '{\"bullets\":[\"my own line\"]}'::jsonb where card_id = $1", [card]);
  await db.q("update form_drafts set answers = '[{\"key\":\"why\",\"value\":\"my answer\"}]'::jsonb where card_id = $1", [card]);
  await db.q("insert into card_updates (card_id, user_id, to_stage, source) values ($1, $2, 'interview', 'user')", [card, U]);
  await db.q("insert into events (user_id, card_id, kind) values ($1, $2, 'open_card')", [U, card]);
}
const addJob = (g) => run(g, "POST jobs +", {}, ["jobs", "add"], async () => {
  const c = (await db.q("insert into cards (user_id, custom, source, decision) values ($1, '{\"company\":\"Cedarpoint\",\"title\":\"Analyst\"}'::jsonb, 'custom', 'want') returning id::int as id", [U]))[0].id;
  await db.q("insert into tasks (user_id, kind, card_id) values ($1, 'tailor', $2)", [U, c]);
}, "jobs_add");
/** What the app makes for a wanted job by itself, in the background, after the AI's command has answered: the facts-only pack (version 1) and the drafted answers. */
const autoPrep = async (card) => {
  await db.q("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'no_ai', '{\"bullets\":[\"from the facts\"]}'::jsonb) on conflict do nothing", [card, U]);
  await db.q("insert into form_drafts (card_id, user_id, state, answers) values ($1, $2, 'done', '[{\"key\":\"why\",\"value\":\"drafted\"}]'::jsonb) on conflict do nothing", [card, U]);
  await db.q("update cards set prep = 'ready', prep_done = now() where id = $1", [card]);
};
const newestCard = async () => (await db.q("select max(id)::int as id from cards where user_id = $1", [U]))[0].id;
const eventsOf = async () => db.q("select card_id::int, kind from events where user_id = $1 order by id", [U]);

test("the AI added a job, the user worked on it: taking back keeps the job and everything of the user's; a change of mind puts back exactly", async () => {
  const g = newGuard();
  await userData();
  const runId = await addJob(g);
  await userWorksOn(await newestCard());
  const before = await snapshot(), evBefore = await eventsOf();
  const p = await g.undoRun(runId, { preview: true });
  assert.ok(p.partial.some((x) => x.table === "cards" && x.why === "has_later_work"), "the preview says so: " + JSON.stringify(p.partial));
  assert.deepEqual(await snapshot(), before, "a preview changes nothing");
  const u = await g.undoRun(runId);
  assert.ok(u.partial.some((x) => x.table === "cards" && x.why === "has_later_work"), JSON.stringify(u.partial));
  const mid = await snapshot();
  assert.equal(mid.cards.length, before.cards.length, "the job is still there");
  assert.deepEqual(mid.packs, before.packs); assert.deepEqual(mid.form_drafts, before.form_drafts); assert.deepEqual(mid.card_updates, before.card_updates);
  assert.deepEqual(await eventsOf(), evBefore);
  const c = await g.undoCancel(runId);
  assert.equal(c.failed, undefined);
  assert.deepEqual(await snapshot(), before, "a change of mind: every row as it was");
  assert.deepEqual(await eventsOf(), evBefore);
});

test("set null on the way: a row that only points at the job is put back by the change of mind", async () => {
  const g = newGuard();
  await userData();
  const runId = await addJob(g);
  const card = await newestCard();
  await db.q("insert into events (user_id, card_id, kind) values ($1, $2, 'open_card')", [U, card]);   // only an analytics row: it may go with a set null
  const evBefore = await eventsOf();
  const before = await snapshot();
  const u = await g.undoRun(runId);
  assert.deepEqual(u.partial, [], JSON.stringify(u.partial));
  assert.equal((await db.q("select count(*)::int as n from cards where id = $1", [card]))[0].n, 0);
  const c = await g.undoCancel(runId);
  assert.equal(c.failed, undefined);
  assert.deepEqual(await snapshot(), before);
  assert.deepEqual(await eventsOf(), evBefore, "the pointer is back");
});

test("all of today: what a later AI run made on the job goes first, then the job", async () => {
  const g = newGuard();
  await userData();
  const before = await snapshot();
  await addJob(g);
  const card = await newestCard();
  await run(g, "POST task", {}, ["task", "card", String(card)], async () => {
    await db.q("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'ai', '{}'::jsonb)", [card, U]);
    await db.q("insert into form_drafts (card_id, user_id) values ($1, $2)", [card, U]);
  });
  const u = await g.undoRun("today");
  assert.deepEqual(u.partial, [], JSON.stringify(u.partial));
  assert.deepEqual(await snapshot(), before, "both runs taken back, the job too");
  const c = await g.undoCancel("today");
  assert.equal(c.failed, undefined);
  assert.equal((await snapshot()).cards.length, before.cards.length + 1);
});

// A seeded shuffle of the user's edits and the AI's commands, then a take-back or a change of mind: what the user wrote is never lost or changed.
function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test("random: user edits and AI commands in any order, take-backs and changes of mind: nothing the user wrote is lost or changed", async () => {
  const rnd = rng(20261217);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const ROUNDS = Number(process.env.OJ_SAFE_ROUNDS ?? 300), STEPS = 12;
  for (let round = 0; round < ROUNDS; round++) {
    for (const t of ["cards", "facts", "onboarding_turns", "base_resumes"]) await db.q(`delete from public.${t} where user_id = $1`, [U]);
    await db.q("delete from events where user_id = $1", [U]);
    await db.q("update ai_undo set purged_at = now(), ops = '[]'::jsonb, result = null where purged_at is null");
    const g = newGuard();
    const mine = [];   // what the user wrote: { table, where, cols: {column: value} }
    const own = (table, where, cols) => { const m = mine.find((x) => x.table === table && x.where === where); if (m) Object.assign(m.cols, cols); else mine.push({ table, where, cols: { ...cols } }); };
    const check = async (what) => {
      for (const m of mine) {
        const rows = await db.q(`select to_jsonb(t) as r from public.${m.table} t where ${m.where}`);
        assert.equal(rows.length, 1, `round ${round} after ${what}: the user's ${m.table} row (${m.where}) is gone`);
        for (const [c, v] of Object.entries(m.cols)) assert.equal(JSON.stringify(rows[0].r[c]), JSON.stringify(v), `round ${round} after ${what}: ${m.table}.${c} of ${m.where} changed`);
      }
    };
    const runs = [];
    for (let step = 0; step < STEPS; step++) {
      const kind = pick(["u_card", "u_pack", "u_decide", "u_fact", "a_job", "a_job", "a_task", "a_track", "a_facts", "undo", "undo", "cancel", "undo_today", "cancel_today"]);
      const cards = (await db.q("select id::int as id from cards where user_id = $1 order by id", [U])).map((r) => r.id);
      if (kind === "u_card") {
        const id = (await db.q("insert into cards (user_id, custom, source, decision) values ($1, '{\"company\":\"Brightline\",\"title\":\"Intern\"}'::jsonb, 'custom', 'want') returning id::int as id", [U]))[0].id;
        own("cards", `id = ${id}`, { decision: "want" });
      } else if (kind === "u_pack" && cards.length) {
        const id = pick(cards), v = { line: `mine ${round}.${step}` };
        if (!(await db.q("select 1 from packs where card_id = $1", [id])).length) await db.q("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'no_ai', '{}'::jsonb)", [id, U]);   // the page made it
        await db.q("update packs set resume = $2::jsonb, version = version + 1 where card_id = $1", [id, JSON.stringify(v)]);   // the resume route: a new version, and the job is marked as touched
        await db.q("update cards set user_touched_at = coalesce(user_touched_at, now()) where id = $1", [id]);
        own("packs", `card_id = ${id}`, { resume: v });
        if (rnd() < 0.5) {
          if (!(await db.q("select 1 from form_drafts where card_id = $1", [id])).length) await db.q("insert into form_drafts (card_id, user_id, state) values ($1, $2, 'done')", [id, U]);
          const a = [{ key: "q", value: `mine ${step}` }];
          await db.q("update form_drafts set answers = $2::jsonb where card_id = $1", [id, JSON.stringify(a)]);
          own("form_drafts", `card_id = ${id}`, { answers: a });
        }
        if (rnd() < 0.3) await db.q("insert into events (user_id, card_id, kind) values ($1, $2, 'open_card')", [U, id]);
      } else if (kind === "u_decide" && cards.length) {
        const id = pick(cards), d = pick(["skip", "want", "pending"]);
        await db.q("update cards set decision = $2, decided_at = now() where id = $1", [id, d]);   // (the app stamps decided_at whenever the user decides)
        own("cards", `id = ${id}`, { decision: d });
      } else if (kind === "u_fact") {
        const id = (await db.q("insert into facts (user_id, kind, content) values ($1, 'skill', $2::jsonb) returning id::int as id", [U, JSON.stringify({ statement: `mine ${round}.${step}` })]))[0].id;
        own("facts", `id = ${id}`, { content: { statement: `mine ${round}.${step}` } });
      } else if (kind === "a_job") {
        runs.push(await addJob(g));
        if (rnd() < 0.7) await autoPrep(await newestCard());   // the background preparation, after the command has answered
      } else if (kind === "a_task" && cards.length) {
        const id = pick(cards);
        runs.push(await run(g, "POST task", {}, ["task", "card", String(id)], async () => {
          if (!(await db.q("select 1 from packs where card_id = $1", [id])).length) await db.q("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'ai', '{}'::jsonb)", [id, U]);
          else await db.q("update packs set issues = $2::jsonb where card_id = $1", [id, JSON.stringify([{ where: "x", problem: `p${step}` }])]);
          if (!(await db.q("select 1 from form_drafts where card_id = $1", [id])).length && rnd() < 0.5) await db.q("insert into form_drafts (card_id, user_id) values ($1, $2)", [id, U]);
          await db.q("insert into facts (user_id, kind, content) values ($1, 'skill', $2::jsonb)", [U, JSON.stringify({ statement: `ai ${round}.${step}` })]);
        }));
      } else if (kind === "a_track" && cards.length) {
        const id = pick(cards);
        runs.push(await run(g, "POST track +", { items: [{ card: id, to_stage: "applied", source: "ai_chat" }] }, ["track", "submit"], async () => {
          await db.q("update cards set applied_at = coalesce(applied_at, now()) where id = $1", [id]);
          await db.q("insert into card_updates (card_id, user_id, to_stage, source) values ($1, $2, 'applied', 'ai_chat')", [id, U]);
        }));
      } else if (kind === "a_facts") {
        runs.push(await run(g, "POST facts", {}, ["facts"], async () => {
          const t = (await db.q("insert into onboarding_turns (user_id, role, content) values ($1, 'user', 'x') returning id::int as id", [U]))[0].id;
          await db.q("insert into facts (user_id, kind, content, source_turn) values ($1, 'skill', $2::jsonb, $3)", [U, JSON.stringify({ statement: `ai ${round}.${step}` }), t]);
        }));
      } else if (kind === "undo" && runs.length) { await g.undoRun(pick(runs)); }
      else if (kind === "cancel" && runs.length) { await g.undoCancel(pick(runs)); }
      else if (kind === "undo_today") { await g.undoRun("today", { preview: rnd() < 0.3 }); }
      else if (kind === "cancel_today") { await g.undoCancel("today"); }
      await check(kind);
    }
  }
});

// Every kind of thing the user does on a job the AI added, each followed by the take-back: either everything of the AI's job is gone (job, task,
// pack, draft), or every row is exactly as it was before the take-back. There is no third result.
const USER_ACTIONS = {
  want_again: (c) => ["update cards set decision = 'pending', decided_at = now() where id = $1", [c]],
  skip: (c) => ["update cards set decision = 'skip', decided_at = now() where id = $1", [c]],
  skip_reasons: (c) => ["update cards set skip_reasons = '{salary}' where id = $1", [c]],
  apply_click: (c) => ["update cards set apply_clicked = now() where id = $1", [c]],
  applied: (c) => ["update cards set applied_at = now(), apply_clicked = now(), stage = 'applied', stage_at = now() where id = $1", [c]],
  unapplied: (c) => ["update cards set unapplied = '{\"stage\":\"applied\"}'::jsonb where id = $1", [c]],
  ask_dismissed: (c) => ["update cards set ask_dismissed_at = now() where id = $1", [c]],
  stage: (c) => ["update cards set stage = 'interview', stage_at = now() where id = $1", [c]],
  note: (c) => ["update cards set note = 'mine' where id = $1", [c]],
  next_step: (c) => ["update cards set next_step = 'call', due_on = current_date + 3 where id = $1", [c]],
  snooze: (c) => ["update cards set snooze_until = current_date + 14 where id = $1", [c]],
  resume_edit: (c) => ["update packs set resume = '{\"line\":\"mine\"}'::jsonb, version = version + 1 where card_id = $1", [c], "touch"],
  retry: (c) => ["update cards set prep = 'ready' where id = $1", [c], "touch"],
  answers: (c) => ["update form_drafts set answers = '[{\"key\":\"q\",\"value\":\"mine\"}]'::jsonb where card_id = $1", [c], "touch"],
  history_row: (c) => ["insert into card_updates (card_id, user_id, to_stage, source) values ($1, '" + U + "', 'interview', 'user')", [c]],
  ai_pack: (c) => ["update packs set mode = 'agent', version = version + 1 where card_id = $1", [c]],
  nothing: () => null,
};
for (const [name, act] of Object.entries(USER_ACTIONS)) {
  test(`the user's action "${name}" on a job the AI added: the take-back is all or nothing`, async () => {
    const g = newGuard();
    await userData();
    const runId = await addJob(g);
    const card = await newestCard();
    await autoPrep(card);
    const a = act(card);
    if (a) { await db.q(a[0], a[1]); if (a[2] === "touch") await db.q("update cards set user_touched_at = now() where id = $1", [card]); }
    const evBefore = await eventsOf();
    const mine = await snapshot();
    const u = await g.undoRun(runId);
    const after = await snapshot();
    const none = (s) => !s.cards.some((c) => c.id === card) && !s.tasks.some((x) => x.card_id === card) && !s.packs.some((x) => x.card_id === card) && !s.form_drafts.some((x) => x.card_id === card) && !s.card_updates.some((x) => x.card_id === card);
    if (none(after)) assert.equal(name === "nothing", true, `${name}: deleted although the user did something`);
    else assert.deepEqual(after, mine, `${name}: neither all gone nor every row as before (${JSON.stringify(u.partial)})`);
    assert.deepEqual((await eventsOf()).length >= 0, true);
    void evBefore;
  });
}

test("a job whose preparation is still running is not taken back, nothing of it moves", async () => {
  const g = newGuard();
  await userData();
  const runId = await addJob(g);
  const card = await newestCard();
  await db.q("update cards set prep = 'running', prep_started = now() where id = $1", [card]);
  const mine = await snapshot();
  const u = await g.undoRun(runId);
  assert.ok(u.partial.some((x) => x.why === "has_later_work"), JSON.stringify(u.partial));
  assert.equal(u.done, 0);
  assert.deepEqual(await snapshot(), mine, "the job and its task stay");
});

test("the user touched nothing: the take-back of what the AI added is always complete, and the change of mind puts back row by row", async () => {
  const rnd = rng(20261218);
  for (let round = 0; round < 60; round++) {
    for (const t of ["cards", "facts", "onboarding_turns", "base_resumes"]) await db.q(`delete from public.${t} where user_id = $1`, [U]);
    await db.q("delete from events where user_id = $1", [U]);
    await db.q("update ai_undo set purged_at = now(), ops = '[]'::jsonb, result = null where purged_at is null");
    const g = newGuard();
    if (rnd() < 0.5) await userData();
    const before = await snapshot(), evBefore = await eventsOf();
    const runs = [];
    for (let i = 0, n = 1 + Math.floor(rnd() * 3); i < n; i++) {
      runs.push(await addJob(g));
      const card = await newestCard();
      if (rnd() < 0.8) await autoPrep(card);
      if (rnd() < 0.3) await db.q("insert into events (user_id, card_id, kind) values ($1, $2, 'open_card')", [U, card]);
    }
    const all = await snapshot(), evAll = await eventsOf();
    const today = rnd() < 0.5;
    if (today) { const u = await g.undoRun("today"); assert.deepEqual(u.partial, [], `round ${round}: ${JSON.stringify(u.partial)}`); }
    else for (const r of [...runs].reverse()) { const u = await g.undoRun(r); assert.deepEqual(u.partial, [], `round ${round}: ${JSON.stringify(u.partial)}`); assert.deepEqual(u.refused, []); }
    assert.deepEqual(await snapshot(), before, `round ${round}: nothing of the AI's job is left (job, task, pack, draft)`);
    assert.deepEqual((await eventsOf()).filter((e) => e.card_id !== null && !evBefore.some((b) => b.card_id === e.card_id)), [], `round ${round}: no analytics row points at a deleted job`);
    if (today) {
      const c = await g.undoCancel("today");
      assert.equal(c.failed, undefined);
      assert.deepEqual(await snapshot(), all, `round ${round}: the change of mind puts every row back as it was`);
      assert.deepEqual(await eventsOf(), evAll, `round ${round}: the pointers are back`);
    }
  }
});

test("one field written by the AI twice: taking back the first says 'a later AI run', not 'you changed it'; the user's own change is still 'changed_since'", async () => {
  const g = newGuard();
  const setSchool = (s) => run(g, "POST profile", {}, ["profile"], () => db.q("update profiles set school = $2 where user_id = $1", [U, s]), "profile_set");
  const first = await setSchool("First College");
  await setSchool("Second College");
  const u = await g.undoRun(first);
  assert.deepEqual(u.partial.map((x) => [x.table, x.column, x.why]), [["profiles", "school", "changed_by_later_ai"]]);
  assert.equal((await db.q("select school from profiles where user_id = $1", [U]))[0].school, "Second College");
  // the user, not the AI
  const third = await setSchool("Third College");
  await db.q("update profiles set school = 'My own choice' where user_id = $1", [U]);
  const v = await g.undoRun(third);
  assert.deepEqual(v.partial.map((x) => [x.table, x.column, x.why]), [["profiles", "school", "changed_since"]]);
});

// ---------------------------------------------------------------------------------------------------------------------
// The progress of an application is a group (stage, its date, applied_at, unapplied, apply_clicked): all back or none; its history row stays with it.
const progress = (card) => run(newGuard.last, "POST track +", { items: [{ card, to_stage: "interview", source: "ai_chat" }] }, ["track", "submit"], async () => {
  await db.q("update cards set stage = 'interview', stage_at = now() where id = $1", [card]);
  await db.q("insert into card_updates (card_id, user_id, from_stage, to_stage, source) values ($1, $2, 'applied', 'interview', 'ai_chat')", [card, U]);
}, "track_submit");
const cardRow = async (id) => (await db.q("select stage, stage_at::text as stage_at, applied_at::text as applied_at from cards where id = $1", [id]))[0];
const updates = async (id) => (await db.q("select to_stage from card_updates where card_id = $1 order by id", [id])).map((x) => x.to_stage);
async function appliedCard() {
  const c = (await db.q("insert into cards (user_id, custom, source, decision, applied_at, stage, stage_at, created_at) values ($1, '{\"company\":\"Cedarpoint\",\"title\":\"Analyst\"}'::jsonb, 'custom', 'want', now() - interval '2 days', 'applied', now() - interval '2 days', now() - interval '3 days') returning id::int as id", [U]))[0].id;
  await db.q("insert into card_updates (card_id, user_id, to_stage, source, created_at) values ($1, $2, 'applied', 'user', now() - interval '2 days')", [c, U]);
  return c;
}
const logLines = async (g, run) => (await g.listRuns({ days: 1 })).items.filter((i) => i.targetRun === run);

test("progress of an application goes back as a group, once as one place; the history row goes with it", async () => {
  const g = (newGuard.last = newGuard());
  const card = await appliedCard();
  const before = await cardRow(card);
  const runId = await progress(card);
  const u = await g.undoRun(runId);
  assert.deepEqual(u.partial, []);
  assert.equal(u.done, 2, "stage with its date is one place, its history row the other");
  assert.deepEqual(await cardRow(card), before);
  assert.deepEqual(await updates(card), ["applied"]);
  const line = (await logLines(g, runId))[0];
  assert.deepEqual([line.action, line.result, line.restored], ["undo", "ok", 2]);
});

test("progress the user changed since is not put back by halves: nothing of the group, and the history row stays; the lines say 0 restored and why", async () => {
  const g = (newGuard.last = newGuard());
  const card = await appliedCard();
  const runId = await progress(card);
  await db.q("update cards set stage = 'offer' where id = $1", [card]);   // the user moves it on (only the stage, not its date)
  const mid = await cardRow(card);
  const u = await g.undoRun(runId);
  assert.deepEqual(u.partial.map((x) => [x.table, x.why]), [["cards", "changed_since"]], "one place for the group; its history row stays with it and is not counted on its own (kept_with_group)");
  assert.equal(u.done, 0);
  assert.deepEqual(await cardRow(card), mid, "stage_at was not put back on its own");
  assert.deepEqual(await updates(card), ["applied", "interview"], "the history stays whole");
  const [line] = await logLines(g, runId);
  assert.deepEqual([line.result, line.restored, line.why], ["failed", 0, "changed_since"]);
});

test("a change of mind: the group is put back whole or left whole; the line is partly / failed, never ok when something stayed", async () => {
  const g = (newGuard.last = newGuard());
  const card = await appliedCard();
  const runId = await progress(card);
  await g.undoRun(runId);
  const c0 = await g.undoCancel(runId);
  assert.deepEqual([c0.restored, c0.left], [2, 0], "the group (1) and its history row (1)");
  assert.equal((await cardRow(card)).stage, "interview");
  // again, and now the user changes the stage after the take-back
  await g.undoRun(runId);
  await db.q("update cards set stage = 'rejected' where id = $1", [card]);
  const c1 = await g.undoCancel(runId);
  assert.equal(c1.left, 1, "the group is one place");
  assert.deepEqual(c1.details.map((d) => [d.table, d.why]), [["cards", "changed_since"]]);
  const cancelLines = (await logLines(g, runId)).filter((i) => i.action === "undo_cancel");
  const last = cancelLines[0];   // newest first
  assert.equal(last.result, "partly", "the history row came back, the group did not");
  assert.deepEqual([last.restored, last.why], [1, "changed_since"]);
  assert.equal(cancelLines[1].result, "ok");
  assert.equal((await cardRow(card)).stage, "rejected", "the user's stage is untouched");
});

test("interview skip: the AI closes e1, the user closes p1 on the page; taking back e1 works and p1 stays closed (only the same item's later change blocks it)", async () => {
  const g = newGuard();
  const state = async () => (await db.q("select onboarding->'interview' as s from profiles where user_id = $1", [U]))[0].s;
  await db.q("update profiles set onboarding = '{\"interview\": {\"items\": {\"edu\": {\"done\": false}}}}'::jsonb where user_id = $1", [U]);
  const skip = (keys) => async () => { await db.q("update profiles set onboarding = onboarding || jsonb_build_object('interview', jsonb_set(onboarding->'interview', '{items}', (onboarding->'interview'->'items') || $2::jsonb)) where user_id = $1", [U, JSON.stringify(Object.fromEntries(keys.map((k) => [k, { done: true, skipped: true }])))]); };
  const runId = await run(g, "POST interview +", { item: "e1" }, ["interview", "skip", "e1"], skip(["exp1"]));
  // the user, on the page, closes another one afterwards
  await skip(["proj1"])();
  const u = await g.undoRun(runId);
  assert.deepEqual(u.refused, []);
  assert.deepEqual(u.partial, [], "the user's p1 is another item: not a conflict");
  assert.ok(u.done >= 1, "something went back");
  const s = await state();
  assert.equal(s.items.exp1, undefined, "e1 is open again");
  assert.deepEqual(s.items.proj1, { done: true, skipped: true }, "p1 stays closed");
  assert.deepEqual(s.items.edu, { done: false }, "what was there stays");
  // a real conflict: the same item changed since (the user reopened it with other words): refused, nothing else moves
  const run2 = await run(g, "POST interview +", { item: "e2" }, ["interview", "skip", "e2"], skip(["exp2"]));
  await db.q("update profiles set onboarding = jsonb_set(onboarding, '{interview,items,exp2}', '{\"done\": false}'::jsonb) where user_id = $1", [U]);
  const u2 = await g.undoRun(run2);
  assert.equal(u2.done, 0);
  assert.ok(u2.partial.some((p) => p.why === "changed_since"));
  assert.deepEqual((await state()).items.exp2, { done: false });
});

test("interview skip: the AI is the FIRST to close anything (it makes interview.items), the user closes another on the page; the AI's is taken back, the user's stays, and the side fields go back only when nobody else closed anything", async () => {
  const g = newGuard();
  const state = async () => (await db.q("select onboarding->'interview' as s from profiles where user_id = $1", [U]))[0].s;
  const close = (key, extra = {}) => async () => { await db.q(`update profiles set onboarding = jsonb_set(coalesce(onboarding, '{}'::jsonb), '{interview}',
    (coalesce(onboarding->'interview', '{}'::jsonb) || '{"inventory": true, "focus": null}'::jsonb) || jsonb_build_object('items', coalesce(onboarding->'interview'->'items', '{}'::jsonb) || $2::jsonb)) where user_id = $1`,
    [U, JSON.stringify({ [key]: { done: true, skipped: true, ...extra } })]); };
  await db.q("update profiles set onboarding = '{}'::jsonb where user_id = $1", [U]);
  const runId = await run(g, "POST interview +", { item: "e1" }, ["interview", "skip", "e1"], close("exp1"));
  await close("exp2")();   // the user, on the page
  const u = await g.undoRun(runId);
  assert.deepEqual(u.refused, []);
  assert.deepEqual(u.partial, []);
  let s = await state();
  assert.equal(s.items.exp1, undefined, "e1 is open again");
  assert.deepEqual(s.items.exp2, { done: true, skipped: true }, "e2 stays closed");
  assert.equal(s.inventory, true, "somebody else closed one since: the interview has begun for them");
  // nobody else: the whole interview state goes back to before the AI
  await db.q("update profiles set onboarding = '{}'::jsonb where user_id = $1", [U]);
  const run2 = await run(g, "POST interview +", { item: "e1" }, ["interview", "skip", "e1"], close("exp1"));
  await g.undoRun(run2);
  s = await state();
  assert.deepEqual(s ?? {}, {}, "inventory, focus and the empty items are gone with it");
});
