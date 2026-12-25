// A database made by the version before the big-company feature (the SQL of commit 9eebc7c, kept in scripts/fixtures/db-9eebc7c/ so
// this test needs no git history) is upgraded by today's SQL, twice: no error, not one row of what was there changes, the
// big-company switch is "never asked", and the daily picks and the search still work. All data below is invented.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { fixtureJobs, fixtureProfiles, insertJobs } from "./match-fixtures.mjs";
import { loadMatch } from "./match-load.mjs";

const OLD = path.join(import.meta.dirname, "fixtures", "db-9eebc7c");
const NEW = path.join(import.meta.dirname, "..", "..", "db");
const filesOf = (dir) => ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(dir, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
const pg = await PGlite.create({ extensions: { pg_trgm } });
const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
const apply = async (dir) => { for (const f of filesOf(dir)) await pg.exec(fs.readFileSync(path.join(dir, f), "utf8")); };
const { M } = await loadMatch(rows);
process.env.OJ_PIPELINE_WORK = fs.mkdtempSync(path.join(os.tmpdir(), "oj-upg-work-"));
const S = await import("../src/lib/refresh-state.ts");
const X = await import("../src/lib/extra.ts");

const TODAY = new Date();
const day = (n) => new Date(TODAY.getTime() - n * 86400000).toISOString().slice(0, 10);
const [A] = fixtureProfiles(TODAY);
const UID = A.profile.user_id;

/** Every public table as JSON text per row, only the columns given (so columns added later do not count). */
async function snapshot(cols) {
  const out = {};
  for (const [t, cs] of Object.entries(cols)) out[t] = (await rows(`select to_jsonb(x)::text as j from (select ${cs.map((c) => `"${c}"`).join(", ")} from public."${t}") x order by 1`)).map((r) => r.j);
  return out;
}

test("the database of the version before the feature is upgraded twice without losing or changing anything", async () => {
  await apply(OLD);
  // ---- invented data in every table the user's work lives in
  await rows("insert into auth.users (id, email) values ($1, 'tester@demo.local')", [UID]);
  await rows("insert into profiles (user_id) values ($1) on conflict do nothing", [UID]);
  const p = A.profile;
  await rows(`update profiles set onboarded_at = now(), timezone = 'America/Chicago', needs_sponsor = $2, degree = $3, major = $4, grad_date = $5, seeking = $6, target_roles = $7, target_places = $8,
              onboarding = '{"notice_read_at": "2026-12-01T00:00:00Z"}' where user_id = $1`, [UID, p.needs_sponsor, p.degree, p.major, p.grad_date, p.seeking, p.target_roles, p.target_places]);
  for (const f of A.facts) await rows("insert into facts (user_id, kind, content, confirmed) values ($1, $2, $3, true)", [UID, f.kind, f.content]);
  const jobs = fixtureJobs(TODAY).map((j) => Object.fromEntries(Object.entries(j).filter(([k]) => k !== "source" && k !== "source_date")));
  await insertJobs(rows, jobs);
  const keys = (await rows("select job_key from jobs where status = 'open' order by job_key limit 6")).map((r) => r.job_key);
  const [{ id: feed }] = await rows("insert into feeds (user_id, day, n) values ($1, $2, 4) returning id", [UID, day(0)]);
  const card = async (key, o = {}) => (await rows(`insert into cards (user_id, job_key, feed_id, source, rank, score, decision, applied_at, apply_clicked, prep, expires_on)
    values ($1, $2, $3, 'feed', $4, 70, $5, $6, $7, $8, $9) returning id`, [UID, key, feed, o.rank ?? 1, o.decision ?? "pending", o.applied ?? null, o.clicked ?? null, o.prep ?? "none", day(-3)]))[0].id;
  await card(keys[0], { rank: 1 });
  const c2 = await card(keys[1], { rank: 2, decision: "want", prep: "ready", clicked: new Date().toISOString() });
  await card(keys[2], { rank: 3, decision: "skip" });
  const c4 = await card(keys[3], { rank: 4, decision: "want", applied: new Date().toISOString(), prep: "ready" });
  // the old version's own start-up had already set the stage of an applied card (90_track.sql does it on every start)
  await rows("update cards set stage = 'applied', stage_at = applied_at where applied_at is not null");
  // the wanted job has a resume the user's AI made (mode 'agent'). One change to old rows is meant, once: a wanted job nobody
  // tailored goes to the saved list (db/parts/80_tasks.sql, "untailored_want_to_saved"); tailor-run.test.mjs holds that one.
  // Everything else, this job included, must come through as it was.
  await rows(`insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'agent', '{"sections": []}')`, [c2, UID]);
  await rows(`insert into events (user_id, card_id, kind, data) values ($1, $2, 'applied', '{"x": 1}')`, [UID, c4]);
  await rows(`insert into tasks (user_id, kind, card_id) values ($1, 'tailor', $2)`, [UID, c2]);
  await rows(`insert into card_updates (card_id, user_id, to_stage, source, status) values ($1, $2, 'applied', 'user', 'confirmed')`, [c4, UID]);
  await rows(`insert into refresh_state (id, last_started_at, last_success_at, status, imported, closed) values (1, now() - interval '3 hours', now() - interval '3 hours', 'ok', 40, 2)`);

  // ---- what was there, table by table, in the columns the old version had
  const cols = {};
  for (const r of await rows(`select table_name, column_name from information_schema.columns where table_schema = 'public' order by table_name, ordinal_position`)) (cols[r.table_name] ??= []).push(r.column_name);
  assert.ok(Object.keys(cols).length > 12 && cols.cards && cols.refresh_state && cols.packs);
  const before = await snapshot(cols);
  assert.ok(before.cards.length === 4 && before.jobs.length > 50 && before.facts.length >= 2);

  // ---- upgrade, twice
  await apply(NEW);
  const once = await snapshot(cols);
  await apply(NEW);

  const after = await snapshot(cols);
  for (const t of Object.keys(cols)) assert.deepEqual(after[t], once[t], `table ${t}: the second upgrade changes nothing`);
  // the one other change meant: a saved match score is put on the shown scale (db/parts/98_score_curve.sql), the raw one kept
  const noScore = (xs) => xs.map((j) => { const o = JSON.parse(j); delete o.score; delete o.score_parts; return JSON.stringify(o); });
  for (const t of Object.keys(cols)) assert.deepEqual(t === "cards" ? noScore(after[t]) : after[t], t === "cards" ? noScore(before[t]) : before[t], `table ${t} is unchanged`);
  const scores = await rows("select score, score_parts from cards");
  assert.ok(scores.length === 4 && scores.every((c) => c.score === 84 && c.score_parts.raw === 70), "raw 70 is shown as 84, the raw score kept");
  const added = (await rows(`select column_name from information_schema.columns where table_name = 'jobs' and column_name in ('source', 'source_date')`)).map((r) => r.column_name).sort();
  assert.deepEqual(added, ["source", "source_date"]);
  const st = await S.readState();
  assert.equal(st.extraChoice, null, "the switch has never been asked");
  assert.deepEqual([st.extraProblem, st.extraOkAt, st.extraDueAt, st.extraFails, st.imported, st.status], [null, null, null, 0, 40, "ok"]);
  assert.equal((await rows("select count(*)::int as n from jobs where source is not null"))[0].n, 0);

  // ---- today's picks and the search work on the upgraded database
  const me = M.meOf({ ...A.profile, user_id: UID }, A.facts, TODAY);
  const picks = await M.candidates({ ...A.profile, user_id: UID }, me, TODAY);
  assert.ok(picks.length > 3, "candidates for the daily picks");
  assert.ok(picks.every((j) => j.source == null));
  for (const kw of ["", "analyst", "data analyst"]) {
    const q = M.searchQuery({ userId: UID, kw, place: "", sponsor: "", fn: "", level: "all", page: 0, size: 30 });
    const got = await rows(q.sql, q.params);
    assert.ok(got.length > 0, `search "${kw}"`);
  }
  const view = await X.extraView(st, { running: false, auto: true, now: Date.now(), swapped: 0 });
  // never asked counts as on; nothing is running, nothing waits, nothing is skipped
  assert.deepEqual([view.choice, view.asked, view.phase, view.problem, view.ever_ok, view.progress], ["on", false, null, null, false, null]);
  // the columns of "fills in by itself" are there, with their quiet defaults, after two upgrades
  assert.deepEqual([st.extraPromptDay, st.extraSkipUntil, st.extraQuiet, st.extraRetryDay, st.extraRetries, st.extraPendingAt, st.extraAdded, st.extraBytes, st.extraBusyDay], [null, null, false, null, 0, null, null, null, null]);
  assert.deepEqual([view.quiet, view.skipped_today, view.prompted_today, view.retries_today, view.pending], [false, false, false, 0, false]);
  const newCols = (await rows(`select column_name from information_schema.columns where table_name = 'refresh_state' and column_name like 'extra\\_%' order by 1`)).map((r) => r.column_name);
  for (const c of ["extra_prompt_day", "extra_skip_until", "extra_quiet", "extra_retry_day", "extra_retries", "extra_pending_at", "extra_added", "extra_bytes", "extra_busy_day", "extra_in_day"]) assert.ok(newCols.includes(c), c);
  assert.equal(st.extraInDay, null, "an old database: no day known, so nothing went in today");
});
