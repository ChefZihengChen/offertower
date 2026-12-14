// The fast-batch queue (docs/specs/2026-12-14-海投党提速.md): the states a job goes through, the next job to apply to, the
// day's counter and the ask at the goal, and the database's "force" (want_card). The end-to-end part (the task made by
// "want", numbering, polling signature, dev tools off) is in agent-flow.test.mjs. Everyone here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as Q from "../src/lib/queue.ts";
import { devToolsOn } from "../src/lib/dev-tools.ts";

const task = (o = {}) => ({ failed: false, fetched: false, idle: false, ...o });

test("a job's state: waiting, working, revising, ready for review, applied", () => {
  const base = { applied_at: null, pack_mode: "no_ai", task: task() };
  assert.equal(Q.aiStateOf(base).ai, "waiting", "the facts-as-written pack is not 'ready'");
  assert.equal(Q.aiStateOf({ ...base, task: task({ fetched: true }) }).ai, "working");
  assert.equal(Q.aiStateOf({ ...base, task: task({ fetched: true, failed: true }) }).ai, "revising");
  assert.equal(Q.aiStateOf({ ...base, pack_mode: "agent", task: null }).ai, "review");
  assert.equal(Q.aiStateOf({ ...base, pack_mode: "agent", task: null, applied_at: "2026-12-14" }).ai, "applied");
  const idle = Q.aiStateOf({ ...base, task: task({ fetched: true, idle: true }) });
  assert.deepEqual([idle.ai, idle.stalled], ["working", true], "15 minutes after task get with no hand-in: stopped");
  assert.equal(Q.aiStateOf(base).stalled, false);
});

test("a passed AI pack stays ready when a later hand-in is refused; the page may say so", () => {
  const refused = Q.aiStateOf({ applied_at: null, pack_mode: "agent", task: task({ fetched: true, failed: true }) });
  assert.deepEqual([refused.ai, refused.refused], ["review", true]);
  assert.equal(Q.aiStateOf({ applied_at: null, pack_mode: "agent", task: null }).refused, false);
  assert.equal(Q.aiStateOf({ applied_at: null, pack_mode: "no_ai", task: task({ fetched: true, failed: true }) }).ai, "revising", "no passed pack yet: still being revised");
  const ready = { id: 1, prep: "ready", ai: "review", applied_at: null, job: { status: "open" } };
  assert.equal(Q.isReady(ready) && !Q.waitsForAi(ready), true);
  assert.notEqual(Q.applySig([{ id: 1, prep: "ready", ai: "review" }], 0), Q.applySig([{ id: 1, prep: "ready", ai: "review", refused: true }], 0));
});

test("the next ready job skips the ones already seen and the ones that wait for the AI", () => {
  const c = (id, ai, prep = "ready") => ({ id, ai, prep, applied_at: null, job: { status: "open" } });
  const list = [c(1, "review"), c(2, "waiting"), c(3, "review"), c(4, "review", "running"), c(5, "review")];
  assert.deepEqual(list.filter(Q.isReady).map((x) => x.id), [1, 3, 5]);
  assert.deepEqual(list.filter(Q.waitsForAi).map((x) => x.id), [2]);
  assert.equal(Q.nextReady(list, 1, [1])?.id, 3);
  assert.equal(Q.nextReady(list, 3, [1, 3])?.id, 5);
  assert.equal(Q.nextReady(list, 5, [1, 3, 5]), null, "the end: all ready ones done");
  assert.equal(Q.nextReady(list, 1, [1, 3])?.id, 5, "a skipped one is not offered again in the same run");
  assert.deepEqual(Q.runPosition(list, 3, [1]), { i: 2, k: 3 });
  assert.deepEqual(Q.parseRun("1,x,3,-2"), [1, 3]);
});

test("the goal: applied plus in line decides when 'want' asks first; the polling signature follows the states", () => {
  assert.equal(Q.overGoal({ applied: 3, queued: 6, limit: 10 }), false);
  assert.equal(Q.overGoal({ applied: 3, queued: 7, limit: 10 }), true);
  const a = Q.applySig([{ id: 1, prep: "ready", ai: "waiting" }], 0), b = Q.applySig([{ id: 1, prep: "ready", ai: "working" }], 0);
  assert.notEqual(a, b);
  assert.notEqual(Q.applySig([{ id: 1, prep: "ready", ai: "working", stalled: true }], 0), b);
});

test("the test tools are off unless OJ_DEV_TOOLS=1", () => {
  assert.equal(devToolsOn({}), false);
  assert.equal(devToolsOn({ OJ_DEV_TOOLS: "0" }), false);
  assert.equal(devToolsOn({ OJ_DEV_TOOLS: "1" }), true);
});

test("want_card: past the day's count it says full, unless the user was asked and said yes (force)", async () => {
  const SQL = path.join(import.meta.dirname, "..", "..", "db");
  const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
  const U = "00000000-0000-4000-8000-0000000000aa";
  await pg.query("insert into auth.users (id, email) values ($1, 'a@demo.local')", [U]);
  await pg.query("insert into profiles (user_id, daily_limit) values ($1, 1) on conflict (user_id) do update set daily_limit = 1", [U]);
  for (const k of ["j1", "j2"]) await pg.query(`insert into jobs (job_key, group_key, company, title, url, ats, status, first_seen, jd_text)
    values ($1, $1, 'Acme', 'Analyst', 'https://example.com/' || $1, 'greenhouse', 'open', current_date, 'We need an analyst.')`, [k]);
  const want = async (job, force) => (await pg.query("select want_card($1::uuid, null, $2, null, null, 'search', $3) as r", [U, job, force])).rows[0].r;
  assert.equal((await want("j1", false)).outcome, "ok");
  assert.equal((await want("j2", false)).outcome, "full");
  assert.equal((await want("j2", true)).outcome, "ok", "force: the user said 'add it'");
  const cols = (await pg.query("select column_name from information_schema.columns where table_name = 'tasks' and column_name = 'fetched_at'")).rows;
  assert.equal(cols.length, 1);
});

test("the ask at the goal: decided from the real count; 'don't ask again today' is kept per user and per day", () => {
  const q = (o) => ({ applied: 2, queued: 9, limit: 3, scope: "user-a", day: "2026-12-14", ...o });
  assert.equal(Q.wantAction(q({ applied: 0, queued: 2 }), false), "go");
  assert.equal(Q.wantAction(q({ applied: 1, queued: 2 }), false), "ask", "at the goal: ask");
  assert.equal(Q.wantAction(q(), false), "ask", "far past the goal (11 of 3): still asks, never silently adds");
  assert.equal(Q.wantAction(q(), true), "go_forced", "ticked 'not today': goes ahead, with force");
  // another data folder (another user id) or another day never shares the flag
  const keys = new Set([Q.silenceKey(q()), Q.silenceKey(q({ scope: "user-b" })), Q.silenceKey(q({ day: "2026-12-15" }))]);
  assert.equal(keys.size, 3);
  assert.ok(Q.silenceKey(q()).includes("user-a") && Q.silenceKey(q()).includes("2026-12-14"));
});

test("one waiting count everywhere: all wanted, not applied, no passed AI pack (pasted jobs too)", () => {
  const c = (id, ai, o = {}) => ({ id, ai, prep: "ready", applied_at: null, job: { status: "open" }, ...o });
  const list = [c(1, "waiting"), c(2, "working"), c(3, "revising"), c(4, "review"), c(5, "waiting", { job: null }), c(6, "waiting", { prep: "failed" })];
  assert.equal(Q.waitingCount(list), 4);
});

test("a retry never replaces an AI pack that passed (the upsert in makePack and the retry route)", async () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "lib", "tailor.ts"), "utf8");
  assert.match(src, /do update set[\s\S]*?where packs\.mode <> 'agent'/);
  const route = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "app", "api", "cards", "[id]", "route.ts"), "utf8");
  assert.match(route, /mode = 'agent'[\s\S]*?if \(!kept\)/);
});
