// The extra jobs against a real (embedded) Postgres, on invented jobs: the import and the switch, switching off (what goes and
// what stays, a refresh running at the time, a download under way), the numbers the pages show, and the order of jobs that
// have no posting date. Run with `npm test`.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { fixtureJobs, fixtureProfiles, insertJobs } from "./match-fixtures.mjs";
import { loadMatch } from "./match-load.mjs";
import { importJobs } from "../src/lib/jobs-import-core.mjs";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
const pg = await PGlite.create({ extensions: { pg_trgm } });
const apply = async () => { for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8")); };
const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
const db = { query: rows, exec: async (s) => void (await pg.exec(s)) };
const { M, L } = await loadMatch(rows);
process.env.OJ_PIPELINE_WORK = fs.mkdtempSync(path.join(os.tmpdir(), "oj-extra-work-"));
const X = await import("../src/lib/extra.ts");
const S = await import("../src/lib/refresh-state.ts");
const { isWorkdayKey } = await import("../src/lib/workday-pack.ts");
await apply();

const TODAY = new Date();
const UID = "00000000-0000-4000-8000-0000000000e1";
await rows("insert into auth.users (id, email) values ($1, 'me@demo.local')", [UID]);
await rows("insert into profiles (user_id) values ($1) on conflict do nothing", [UID]);
await rows("update profiles set onboarded_at = now(), timezone = 'America/Los_Angeles', onboarding = '{\"notice_read_at\": \"2026-12-01T00:00:00Z\"}' where user_id = $1", [UID]);
const choice = (c) => rows("insert into refresh_state (id, extra_choice) values (1, $1) on conflict (id) do update set extra_choice = $1", [c]);
const gz = (file, list) => fs.writeFileSync(file, zlib.gzipSync(list.map((r) => JSON.stringify(r)).join("\n") + "\n"));
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oj-extra-imp-"));
const sj = (n, o = {}) => ({
  job_key: `workday:examplerobotics/wd1/Careers:R${n}`, group_key: `example robotics|role ${n}`, company: "Example Robotics", title: `Engineer ${n}`,
  url: `https://examplerobotics.wd1.myworkdayjobs.com/en-US/Careers/job/Austin-TX/R${n}`, ats: "workday", status: "open", first_seen: "2026-12-15",
  jd_text: "Fictional posting.", board_location: "Austin, TX", source: "stapply", source_date: "2026-12-15", posted: null, ...o,
});
const own = (n) => ({ job_key: `greenhouse:northwind:${n}`, group_key: `northwind|own ${n}`, company: "Northwind Labs", title: `Analyst ${n}`, url: `https://boards.example.com/n/${n}`,
  ats: "greenhouse", status: "open", first_seen: "2026-12-10", jd_text: "Fictional.", source: null, board_location: "Austin, TX" });

test("the columns exist, hold what the import gives them, and an older database is upgraded by running the files again", async () => {
  const cols = (await rows("select column_name from information_schema.columns where table_name = 'jobs' and column_name in ('source', 'source_date')")).map((r) => r.column_name).sort();
  assert.deepEqual(cols, ["source", "source_date"]);
  // an older database: neither column, no state column; its rows survive the upgrade
  await rows("insert into jobs (job_key, group_key, company, title, url, ats, first_seen) values ('old:1', 'old|1', 'Old Co', 'Old', 'https://x.example/1', 'greenhouse', '2026-12-01')");
  await pg.exec("drop index if exists jobs_open_sorted; drop index if exists jobs_source; alter table jobs drop column source, drop column source_date; alter table refresh_state drop column if exists extra_choice, drop column if exists extra_fails");
  await apply();
  await apply();
  assert.equal((await rows("select count(*)::int as n from jobs where job_key = 'old:1' and source is null"))[0].n, 1);
  await rows("delete from jobs where job_key = 'old:1'");
  assert.equal((await rows("select extra_choice, extra_fails from refresh_state where id = 1")).length, 0);
});

test("the import skips rows from outside data only when the switch is off or the user said not today; never asked counts as on; they keep source and source_date; bad values become null", async () => {
  const list = [own(1), sj(1), sj(2, { source_date: "not a date" }), sj(3, { source: "other" })];
  gz(path.join(dir, "jobs.v1.jsonl.gz"), list);
  const skip = (v) => rows("insert into refresh_state (id, extra_skip_until) values (1, $1) on conflict (id) do update set extra_skip_until = $1", [v]);
  for (const c of ["off", "skip"]) {
    if (c === "off") await choice("off");
    else { await choice("on"); await skip(new Date(Date.now() + 3600_000).toISOString()); }
    const r = await importJobs(db, { jobs: path.join(dir, "jobs.v1.jsonl.gz"), employers: null });
    assert.equal(r.imported, 2, `choice ${c}: own job and the row with an unknown source (counts as ours: no source)`);
    assert.equal(r.extra_new, 0);
    assert.equal(r.extra_skipped, 2, "the rows left out are counted: the import is known to be incomplete");
    assert.equal((await rows("select count(*)::int as n from jobs where source = 'stapply'"))[0].n, 0);
    await rows("delete from jobs where job_key like 'workday:%' or job_key like 'greenhouse:%'");
  }
  // "not today" that has ended no longer holds anything back; never asked (null) is on
  await skip(new Date(Date.now() - 1000).toISOString());
  await rows("update refresh_state set extra_choice = null");
  const never = await importJobs(db, { jobs: path.join(dir, "jobs.v1.jsonl.gz"), employers: null });
  assert.equal(never.imported, 4, "never asked: the outside rows come in");
  assert.equal(never.extra_skipped, 0);
  assert.equal(never.extra_new, 2, "the two stapply rows are the ones this import added");
  await rows("delete from jobs where job_key like 'workday:%' or job_key like 'greenhouse:%'");
  await skip(null);
  await choice("on");
  const r = await importJobs(db, { jobs: path.join(dir, "jobs.v1.jsonl.gz"), employers: null });
  assert.equal(r.imported, 4);
  const got = await rows("select job_key, source, source_date::text as d from jobs where job_key like 'workday:%' order by job_key");
  assert.deepEqual(got.map((g) => [g.source, g.d]), [["stapply", "2026-12-15"], ["stapply", null], [null, null]]);
  assert.ok(got.every((g) => isWorkdayKey(g.job_key)), "the key is the one the extension and the pack recognise");
  // a job we read ourselves later replaces the outside one under the same key: its source goes back to null
  gz(path.join(dir, "jobs.v1.jsonl.gz"), [sj(1, { source: null, source_date: null })]);
  await importJobs(db, { jobs: path.join(dir, "jobs.v1.jsonl.gz"), employers: null });
  assert.equal((await rows("select source from jobs where job_key = 'workday:examplerobotics/wd1/Careers:R1'"))[0].source, null);
  await rows("delete from jobs where job_key like 'workday:%' or job_key like 'greenhouse:%'");
});

test("switching off while an import runs: it is looked at again for every batch, and what a batch wrote is removed after it", async () => {
  await choice("on");
  const list = Array.from({ length: 1300 }, (_, i) => sj(i + 1, { group_key: `example robotics|big ${i}` }));
  gz(path.join(dir, "jobs.v1.jsonl.gz"), list);
  let inserts = 0;
  const slow = { ...db, query: async (s, p) => {
    const out = await rows(s, p);
    if (/^\s*insert into public\.jobs/.test(s) && ++inserts === 1) await choice("off");   // the user switches off after the first batch
    return out;
  } };
  const r = await importJobs(slow, { jobs: path.join(dir, "jobs.v1.jsonl.gz"), employers: null });
  assert.equal(r.imported, 500, "only the first batch of 500 went in");
  assert.equal((await rows("select count(*)::int as n from jobs where source = 'stapply'"))[0].n, 500);
  const off = await X.turnOff();
  assert.deepEqual(off, { removed: 500, kept: 0 });
  assert.equal((await rows("select count(*)::int as n from jobs where source = 'stapply'"))[0].n, 0);
});

/** Four outside jobs with a card each (and a fifth with none) for the switch-off tests. */
async function world() {
  await pg.exec("delete from cards; delete from packs; delete from feeds; delete from jobs where source = 'stapply' or job_key like 'greenhouse:%'");
  const jobs = [own(1), ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => sj(n))];
  await insertJobs(rows, jobs);
  const card = async (job, decision, o = {}) => (await rows(
    "insert into cards (user_id, job_key, source, decision, prep, applied_at, apply_clicked, expires_on) values ($1, $2, 'feed', $3, $4, $5, $6, $7) returning id",
    [UID, `workday:examplerobotics/wd1/Careers:R${job}`, decision, o.prep ?? "none", o.applied ?? null, o.clicked ?? null, o.expires ?? null]))[0].id;
  await card(1, "pending");                                               // not answered: goes, with its job
  await card(2, "pending", { expires: "2026-12-01" });                    // not answered and already expired: goes too (not only today's)
  await card(3, "want");                                                  // want: stays
  await card(4, "skip");                                                  // skipped: stays
  const c5 = await card(5, "pending", { prep: "ready" });                 // materials made: stays
  await rows("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'no_ai', '{}')", [c5, UID]);
  await card(6, "pending", { clicked: "2026-12-14T10:00:00Z" });          // the user opened the application: stays
  await card(7, "want", { applied: "2026-12-14T10:00:00Z" });             // applied: stays
  // job 8: no card at all: goes
  return { kept: [3, 4, 5, 6, 7], gone: [1, 2, 8] };
}

test("switching off removes the outside jobs and the unanswered cards of every day; what the user decided on or has materials for stays", async () => {
  const w = await world();
  await choice("on");
  const c = await X.extraCounts();
  assert.deepEqual(c, { in_library: 8, will_remove: 3, will_remove_undecided: 1, will_keep: 5 }, "2 pending cards, one of them expired: only a live one is counted");
  assert.equal(c.will_remove + c.will_keep, c.in_library, "removed and kept never overlap");
  const r = await X.turnOff();
  assert.deepEqual(r, { removed: 3, kept: 5 });
  const left = (await rows("select job_key from jobs where source = 'stapply' order by job_key")).map((j) => Number(j.job_key.split(":R")[1]));
  assert.deepEqual(left, w.kept);
  assert.equal((await rows("select count(*)::int as n from jobs where job_key = 'greenhouse:northwind:1'"))[0].n, 1, "our own jobs are never touched");
  assert.equal((await rows("select count(*)::int as n from cards"))[0].n, 5);
  assert.equal((await rows("select count(*)::int as n from cards where job_key is null"))[0].n, 0, "no card is left pointing at nothing");
  assert.equal((await rows("select count(*)::int as n from packs"))[0].n, 1);
  const st = (await rows("select extra_choice, extra_due_at, extra_data_at from refresh_state where id = 1"))[0];
  assert.deepEqual([st.extra_choice, st.extra_due_at, st.extra_data_at], ["off", null, null]);
  // the same again changes nothing, and the switch file says off with no jobs file
  assert.deepEqual(await X.turnOff(), { removed: 0, kept: 5 });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(X.extraDir(), "meta.json"), "utf8")), { on: false });
  assert.equal(fs.existsSync(path.join(X.extraDir(), "jobs.jsonl.gz")), false);
});

test("switching off while a refresh is importing waits for it, and while the reader downloads stops that process first", async () => {
  await world();
  await choice("on");
  const g = globalThis;
  const order = [];
  // an import under way writes one more outside job after the switch was saved; the removal comes after it
  g.__jobsImport = true;
  setTimeout(async () => { await insertJobs(rows, [sj(99)]); order.push("import wrote"); g.__jobsImport = false; }, 300);
  // a reader under way: stopped, and gone before anything else is done
  g.__extraChild = { kill: () => { order.push("kill"); setTimeout(() => { g.__extraChild = null; order.push("gone"); }, 150); } };
  const r = await X.turnOff();
  order.push("removed");
  assert.deepEqual(order, ["kill", "gone", "import wrote", "removed"]);
  assert.equal(r.removed, 4, "the three of the first test and the one written by the import");
  assert.equal((await rows("select count(*)::int as n from jobs where job_key like '%:R99'"))[0].n, 0);
  assert.deepEqual((await rows("select extra_choice from refresh_state"))[0], { extra_choice: "off" });
});

test("what the pages are told: choice (never asked is on), phase only while a download really runs, problems, dates in the user's time zone, the companies, today's flags", async () => {
  await world();
  const view = async (o = {}) => X.extraView(await S.readState(), { running: false, auto: true, now: Date.now(), swapped: 0, ...o });
  await rows("delete from refresh_state");
  let v = await view();
  assert.deepEqual([v.choice, v.asked, v.phase, v.ever_ok, v.problem, v.data_date, v.progress], ["on", false, null, false, null, null, null]);
  // a due time on its own says nothing about a download any more
  const ev = Date.UTC(2026, 11, 15, 3, 0);                          // 03:00 UTC is the evening of the 14th in Los Angeles
  await S.writeState({ extraChoice: "on", extraDueAt: Date.now() - 1000, extraDataAt: ev, extraSourceAt: ev + 3600_000 });
  v = await view();
  assert.deepEqual([v.choice, v.asked, v.phase, v.data_date, v.source_date], ["on", true, null, "2026-12-14", "2026-12-14"]);
  assert.equal((await view({ running: true })).phase, null, "another update running says nothing of a big-company download");
  assert.ok(v.companies.length > 10 && v.companies.every((c) => typeof c === "string"));
  assert.equal(new Set(v.companies).size, v.companies.length);
  assert.equal(v.counts.in_library, 8);
  // a download that really runs, step by step
  globalThis.__extraJob = { id: 1, cancelled: false, day: "", why: "t" };
  globalThis.__extraProgress = { step: "download", part: "jobs", done: 5, total: 10, unit: "jobs", bytes: 1234, movedAt: 7 };
  v = await view();
  assert.deepEqual([v.phase, v.progress.step, v.progress.done, v.progress.total, v.progress.bytes], ["downloading", "download", 5, 10, 1234]);
  globalThis.__extraProgress = { step: "sort", part: "filter", done: 500, total: 47000, unit: "jobs", bytes: 0, movedAt: 8 };
  assert.equal((await view()).phase, "merging");
  globalThis.__extraJob = null; globalThis.__extraProgress = null;
  assert.equal((await view()).progress, null);
  // problems, today's flags, what is waiting
  await S.writeState({ extraProblem: "failed", extraOkAt: Date.now() });
  v = await view();
  assert.deepEqual([v.problem, v.phase, v.ever_ok], ["failed", null, true]);
  await S.writeState({ extraQuiet: true, extraSkipUntil: Date.now() + 3600_000, extraPendingAt: ev, extraAdded: 12, extraBytes: 99e6, extraInDay: X.dateIn(Date.now(), "America/Los_Angeles"), extraPromptDay: X.dateIn(Date.now(), "America/Los_Angeles"), extraRetryDay: X.dateIn(Date.now(), "America/Los_Angeles"), extraRetries: 2 });
  v = await view();
  assert.deepEqual([v.quiet, v.skipped_today, v.prompted_today, v.retries_today, v.pending, v.added, v.last_bytes], [true, true, true, 2, true, 12, 99e6]);
  await S.writeState({ extraRetryDay: "2020-01-01" });
  assert.equal((await view()).retries_today, 0, "retries are counted per day");
  globalThis.__extraPhase = "downloading";
  globalThis.__extraPhase = null;
  assert.equal(X.dateIn(Date.UTC(2026, 11, 15, 3), "Not/AZone"), "2026-12-15", "an unknown time zone falls back to UTC");
  // end of the user's day: a moment on the next local day
  const t = Date.UTC(2026, 11, 15, 3, 30);                           // 19:30 on the 14th in Los Angeles
  const end = X.endOfDay(t, "America/Los_Angeles");
  assert.equal(X.dateIn(end, "America/Los_Angeles"), "2026-12-15");
  assert.equal(X.dateIn(end - 60_000, "America/Los_Angeles"), "2026-12-14");
  await S.writeState({ extraChoice: "off" });
  assert.equal((await view()).problem, null);
  assert.equal((await view()).choice, "off");
});

test("turning on, retrying and the hooks: nothing starts a download from the refresh; turning on again changes nothing", async () => {
  await rows("delete from refresh_state");
  await X.turnOn();
  let s = await S.readState();
  assert.equal(s.extraChoice, "on");
  assert.equal(s.extraDueAt, null, "a due time is no longer what starts a download");
  assert.equal(s.extraOkAt, null);
  await S.writeState({ extraDueAt: null, extraOkAt: 5, extraFails: 4, extraProblem: "failed", extraSkipUntil: Date.now() + 1000 });
  await X.turnOn();
  s = await S.readState();
  assert.deepEqual([s.extraOkAt, s.extraSkipUntil], [5, null], "already on: left alone, but a 'not today' is lifted");
  assert.equal(await X.retryNow(), true);
  s = await S.readState();
  assert.deepEqual([s.extraFails, s.extraDueAt], [0, null]);
  await S.writeState({ extraChoice: "off" });
  assert.equal(await X.retryNow(), false);
  const hooks = X.extraHooks();
  assert.deepEqual(Object.keys(hooks).sort(), ["imported", "retry"], "no read hook: the refresh cannot download");
});

test("jobs without a posting date do not look new: they sort after every dated job, in search and in the daily picks", async () => {
  await pg.exec("delete from cards; delete from jobs");
  await choice("on");
  const JOBS = fixtureJobs(TODAY);
  await insertJobs(rows, JOBS);
  const [A] = fixtureProfiles(TODAY);
  await rows("insert into profiles (user_id) values ($1) on conflict do nothing", [A.profile.user_id]).catch(() => {});
  await rows("insert into auth.users (id, email) values ($1, 'a@demo.local') on conflict do nothing", [A.profile.user_id]);
  const me = M.meOf(A.profile, A.facts, TODAY);
  const before = (await M.candidates(A.profile, me, TODAY)).map((j) => j.job_key);
  assert.ok(before.length > 5);
  const before30 = (await M.candidates(A.profile, me, TODAY, 30, 0)).map((j) => j.job_key);   // a small table read, as 4,000 is a small part of a big one
  assert.ok(before30.length > 3);

  // outside jobs "seen today", dated and not, in the same function as one of ours
  const probe = JOBS.find((j) => j.job_key === before[0]);
  const make = (name, o) => ({ ...probe, job_key: `workday:examplerobotics/wd1/Careers:${name}`, group_key: `x|${name}`, job_keys: [`workday:examplerobotics/wd1/Careers:${name}`], ats: "workday",
    company: `Example ${name}`, first_seen: TODAY.toISOString().slice(0, 10), source: "stapply", source_date: TODAY.toISOString().slice(0, 10), ...o });
  const day = (n) => new Date(TODAY.getTime() - n * 86400000).toISOString().slice(0, 10);
  await insertJobs(rows, [make("UNDATED", { posted: null }), make("RECENT", { posted: day(2) }), make("OLDER", { posted: day(60) })]);

  // 1. candidates: the jobs we read ourselves come out exactly as before, whatever comes in beside them
  const small = await M.candidates(A.profile, me, TODAY, 4000, 2000);
  assert.deepEqual(small.filter((j) => !j.source).map((j) => j.job_key), before, "ours: the same, in the same order");
  const tight = await M.candidates(A.profile, me, TODAY, 30, 2);
  assert.deepEqual(tight.filter((j) => !j.source).map((j) => j.job_key), before30, "the same ones as without any outside job, though the outside ones were seen today and ours were not");
  assert.equal(tight.filter((j) => j.source).length, 2, "outside jobs have their own places, up to the limit");
  assert.deepEqual(tight.filter((j) => j.source).map((j) => j.job_key.split(":").pop()), ["RECENT", "OLDER"], "dated first, newest first; the undated one is last and does not fit");
  // switched off and removed: the same as before
  await X.turnOff();
  assert.deepEqual((await M.candidates(A.profile, me, TODAY)).map((j) => j.job_key), before);

  // 2. search: undated outside jobs after every dated job, the order of ours unchanged
  await choice("on");
  await insertJobs(rows, [make("UNDATED", { posted: null }), make("RECENT", { posted: day(2) })]);
  const q = M.searchQuery({ userId: A.profile.user_id, kw: "", place: "", sponsor: "", fn: "", level: "all", page: 0, size: 1000 });
  const hits = (await rows(q.sql, q.params)).map((r) => r.job_key);
  const baseOrder = (await rows(`select j.job_key from jobs j where j.status = 'open' and j.source is null and ${M.IN_US_SQL} order by coalesce(j.posted, j.first_seen) desc, j.job_key limit 1000`)).map((r) => r.job_key);
  assert.deepEqual(hits.filter((k) => !k.startsWith("workday:")), baseOrder.slice(0, hits.filter((k) => !k.startsWith("workday:")).length), "ours keep their order");
  assert.equal(hits.at(-1), "workday:examplerobotics/wd1/Careers:UNDATED", "undated is after every dated job, ours included, though first seen today");
  assert.ok(hits.indexOf("workday:examplerobotics/wd1/Careers:RECENT") < hits.indexOf("workday:examplerobotics/wd1/Careers:UNDATED"));

  // 3. age: undated outside data is neither new nor stale
  assert.equal(L.ageDays({ source: "stapply", posted: null, first_seen: day(0) }, TODAY), L.STALE_DAYS);
  assert.equal(L.isStale({ source: "stapply", posted: null, first_seen: day(0) }, TODAY), false);
  assert.equal(L.ageDays({ source: "stapply", posted: day(3), first_seen: day(0) }, TODAY), 3);
  assert.equal(L.ageDays({ source: null, posted: null, first_seen: day(5) }, TODAY), 5, "our own jobs: first_seen stands in as before");
  assert.ok(L.agePenalty(L.ageDays({ source: "stapply", posted: null, first_seen: day(0) }, TODAY)) > L.agePenalty(2));
});

test("with no outside job in the table, candidates() reads exactly what the query before this feature read", async () => {
  await pg.exec("delete from cards; delete from jobs");
  await insertJobs(rows, fixtureJobs(TODAY));
  assert.equal((await rows("select count(*)::int as n from jobs where source is not null"))[0].n, 0);
  // the query as it was before the big-company feature (commit 9eebc7c, web/src/lib/match.ts), word for word
  const OLD_COLS = M.JOB_COLS.replace(", source, source_date::text", "");
  const old = async (p, me, limit) => {
    const places = p.target_places ?? [];
    const anywhere = !places.length || places.includes("anywhere");
    const remote = places.includes("remote");
    const states = places.filter((s) => s.length === 2);
    return rows(
      `select ${OLD_COLS} from jobs j
      where j.status = 'open'
        and j.jd_text is not null and btrim(j.jd_text) <> ''
        and ${M.IN_US_SQL}
        and ($8::text = 'both' or ($8::text = 'internship') = (coalesce(j.employment_type, '') = 'internship'))
        and not ${M.TITLE_OVER_SQL}
        and ($7::boolean or coalesce(${M.PAY_OVER_SQL}, false) = false)
        and (j.seniority is null or j.seniority not in ('mid', 'senior'))
        and (j.exp_min is null or j.exp_min <= 2)
        and not exists (select 1 from cards c where c.user_id = $1 and c.job_key = j.job_key)
        and ($2::boolean is not true or (not ${M.CITIZENS_SQL} and ($9::boolean or coalesce(j.sponsor_status, '') <> 'jd_no')))
        and (cardinality($3::text[]) = 0 or j.function = any($3::text[]) or j.function_also && $3::text[])
        and ($4::boolean or j.states && $5::text[] or ($6::boolean and j.workplace = 'remote'))
      order by j.first_seen desc
      limit ${Number(limit)}`,
      [p.user_id, p.needs_sponsor === true, p.target_roles ?? [], anywhere, states, remote, p.degree === "phd", me.seeker.seeking, p.show_no_sponsor === true]);
  };
  let compared = 0;
  for (const A of fixtureProfiles(TODAY)) {
    await rows("insert into auth.users (id, email) values ($1, $2) on conflict do nothing", [A.profile.user_id, `u${compared}@demo.local`]);
    const me = M.meOf(A.profile, A.facts, TODAY);
    for (const limit of [4000, 12]) {
      const was = (await old(A.profile, me, limit)).filter((j) => !L.whyNot(j, me.seeker, TODAY)).map((j) => j.job_key);
      const now = (await M.candidates(A.profile, me, TODAY, limit)).map((j) => j.job_key);
      assert.deepEqual(now, was, `limit ${limit}: the same jobs in the same order`);
      compared += now.length;
    }
  }
  assert.ok(compared > 10, "the comparison saw jobs");
});

test("'done' and 'N added' come only from a full read; jobs kept from an earlier time on do not count; a failed refresh after a good read waits longer each time", async () => {
  await pg.exec("delete from cards; delete from jobs");
  await rows("delete from refresh_state");
  // three outside jobs the user kept from an earlier time on are still in the library when the switch goes on again
  await choice("on");
  gz(path.join(dir, "jobs.v1.jsonl.gz"), [sj(1), sj(2), sj(3)]);
  await importJobs(db, { jobs: path.join(dir, "jobs.v1.jsonl.gz"), employers: null });
  await rows("delete from refresh_state");
  await X.turnOn();
  assert.equal((await S.readState()).extraBase, 3);
  gz(path.join(dir, "jobs.v1.jsonl.gz"), [1, 2, 3, 4, 5, 6, 7, 8].map((n) => sj(n)));
  await importJobs(db, { jobs: path.join(dir, "jobs.v1.jsonl.gz"), employers: null });
  const h = X.extraHooks();
  const D = Date.UTC(2026, 11, 15, 9);
  // an import with nothing waiting for the library changes nothing
  await h.imported({ extra_new: 5 });
  assert.equal((await S.readState()).extraOkAt, null);
  // "not today" while the import ran: the outside rows were left out, the data keeps waiting
  await S.writeState({ extraPendingAt: D, extraSkipUntil: Date.now() + 3600_000 });
  await h.imported({ extra_new: 0, extra_skipped: 2 });
  assert.deepEqual([(await S.readState()).extraOkAt, (await S.readState()).extraPendingAt], [null, D]);
  // "not today" came when every row was in already (nothing was left out): that is done, and the stop has nothing left to hold back
  await h.imported({ extra_new: 0, extra_skipped: 0 });
  let done = await S.readState();
  assert.deepEqual([done.extraOkAt != null, done.extraPendingAt, done.extraDataAt, done.extraSkipUntil], [true, null, D, null]);
  await S.writeState({ extraOkAt: null, extraDataAt: null, extraPendingAt: D, extraSkipUntil: null, extraFirstDoneAt: null, extraFirstAdded: null, extraAdded: null });
  // a read where a source failed: the jobs are in (ever ok), the date is the data's, but this is not "done"
  await S.writeState({ extraProblem: "partial" });
  await h.imported({ extra_new: 5 });
  let s = await S.readState();
  assert.ok(s.extraOkAt != null);
  assert.deepEqual([s.extraFirstDoneAt, s.extraFirstAdded, s.extraDataAt, s.extraPendingAt, s.extraAdded], [null, null, D, null, 5]);
  // the next read took everything: done, and 5 added (8 in the library, 3 of them were there before)
  await S.writeState({ extraProblem: null, extraPendingAt: D + 86400_000 });
  await h.imported({ extra_new: 5 });
  s = await S.readState();
  assert.equal(s.extraDataAt, D + 86400_000, "the data date moves only when the jobs are in the library");
  assert.ok(s.extraFirstDoneAt != null);
  assert.equal(s.extraFirstAdded, 5);
  // the page line: first time partial -> S12, later S13
  const ev = await X.extraView({ ...s, extraFirstDoneAt: null, extraFirstAdded: null, extraProblem: "partial" }, { running: false, auto: true, now: Date.now(), swapped: 0 });
  assert.deepEqual([ev.problem, ev.ever_ok, ev.first_done_at], ["partial", true, null]);
  // a good read followed by refreshes that fail: the wait grows (next look, 1 h, 2 h ...) and a good import clears it
  await S.writeState({ extraDueAt: null, extraFails: 0, extraProblem: null, extraPendingAt: D });
  await S.writeState({ extraPendingAt: null });
  await h.retry();
  assert.equal((await S.readState()).extraDueAt, null, "nothing waits for the library: no retry is planned");
  await S.writeState({ extraPendingAt: D });
  const waits = [];
  for (let i = 0; i < 4; i++) {
    await h.retry();
    s = await S.readState();
    waits.push(Math.round((s.extraDueAt - Date.now()) / 3600e3) + 0);
    await S.writeState({ extraDueAt: null });                // the read of the next look worked again
  }
  assert.deepEqual(waits.map((w) => w + 0), [0, 1, 2, 4]);
  await S.writeState({ extraDueAt: Date.now() + 5 * 3600e3 });
  await h.retry();
  assert.equal(Math.round(((await S.readState()).extraDueAt - Date.now()) / 3600e3), 5, "a partial failure's wait is not overwritten");
  await S.writeState({ extraPendingAt: D });
  await h.imported({ extra_new: 0 });
  assert.equal((await S.readState()).extraFails, 0);
});

test("search company box: the company whose name IS what was typed (legal ending and .com do not count; a few short names are known), then names that contain it as whole words, then, only if none, names that begin with it; none is no job", async () => {
  await pg.exec("delete from cards; delete from jobs");
  const probe = fixtureJobs(TODAY)[0];
  const day = (n) => new Date(TODAY.getTime() - n * 86400000).toISOString().slice(0, 10);
  const names = [["Metal Works", 1], ["Metallurgy Inc", 2], ["Googleplex Tools", 3], ["Acme", 4], ["Data Systems Corp", 5], ["Health Data Inc", 6], ["Applied Materials", 7],
    ["Apple Inc.", 8], ["Amazon.com", 9], ["Bank of America Corporation", 10], ["Cisco Systems", 11], ["Meta Platforms", 20], ["Google LLC", 30], ["Citi", 31],
    ["Amazon Robotics", 0], ["Metabase", 0]];
  await insertJobs(rows, names.map(([c, n], i) => ({ ...probe, job_key: `greenhouse:x${i}:${i}`, group_key: `${c.toLowerCase()}|r${i}`, job_keys: [`greenhouse:x${i}:${i}`], company: c,
    title: "Data Analyst", posted: day(n), first_seen: day(n), source: null, source_date: null })));
  const [A] = fixtureProfiles(TODAY);
  M.forgetCompanies();
  const plainQ = async (company, kw = "") => M.searchQuery({ userId: A.profile.user_id, kw, company, place: "", sponsor: "", fn: "", level: "all", page: 0, size: 30 }, await M.companyMatch(company));
  const page = async (company, kw = "") => { const q = await plainQ(company, kw); return (await rows(q.sql, q.params)).map((r) => r.company); };
  // a. the name itself (or what it is short for), whatever the capitals, spaces, ".com" and "Inc"; nothing else when there is such a company
  for (const [typed, want] of [["meta", ["Meta Platforms"]], ["google", ["Google LLC"]], ["Apple", ["Apple Inc."]], ["cisco", ["Cisco Systems"]],
    ["bank of america", ["Bank of America Corporation"]], ["  GOOGLE  ", ["Google LLC"]], ["Google Inc", ["Google LLC"]], ["amazon.com", ["Amazon.com", "Amazon Robotics"]], ["facebook", ["Meta Platforms"]]])
    assert.deepEqual(await page(typed), want, typed);
  // b. whole words in a row come after the exact name, though they are newer; "meta" is not "Metabase"
  assert.deepEqual(await page("amazon"), ["Amazon.com", "Amazon Robotics"], "the exact name first, the newer company that only contains it after");
  assert.deepEqual(await page("data"), ["Data Systems Corp", "Health Data Inc"], "whole words anywhere in the name, newest first");
  assert.ok(!(await page("meta")).includes("Metabase"));
  // c. the beginning of a name only when a and b found nothing
  assert.deepEqual(await page("goog"), ["Googleplex Tools", "Google LLC"], "a beginning, newest first");
  assert.deepEqual(await page("met"), ["Metabase", "Metal Works", "Metallurgy Inc", "Meta Platforms"], "met: nothing is named so; the names that begin with it, newest first");
  // d. no company at all is no job, not every job
  assert.deepEqual(await page("nonesuch"), []);
  assert.ok(/ and false\b/.test((await plainQ("nonesuch")).sql));
  // not filled: only punctuation or spaces is the plain query (every job)
  assert.ok((await page("  -- ")).length > 10);
  assert.ok(!/ and false\b/.test((await plainQ("  -- ")).sql));
  // the title box does not look at the company at all, and both boxes together must both hold
  assert.deepEqual(await page("", "google"), [], "a company name is not a word of a title");
  assert.deepEqual(await page("google", "analyst"), ["Google LLC"]);
  assert.deepEqual(await page("google", "nonesuch"), []);
  // every company found is a first one (or there is no company box): no ranking in the query
  assert.ok(!/as first\b/.test((await plainQ("google")).sql));
  assert.ok(!/as first\b/.test((await plainQ("", "data")).sql));
  assert.ok(/as first\b/.test((await plainQ("amazon")).sql));
  // a short name finds its company though the short name is not a word of the company's name
  await insertJobs(rows, [{ ...probe, job_key: "greenhouse:hpe:1", group_key: "hpe|r", job_keys: ["greenhouse:hpe:1"], company: "Hewlett Packard Enterprise", title: "Cloud Engineer", posted: day(1), first_seen: day(1), source: null, source_date: null },
    { ...probe, job_key: "greenhouse:fb:1", group_key: "fb|r", job_keys: ["greenhouse:fb:1"], company: "Meta Platforms", title: "Cloud Engineer", posted: day(1), first_seen: day(1), source: null, source_date: null }]);
  M.forgetCompanies();
  assert.equal((await page("hpe"))[0], "Hewlett Packard Enterprise");
  assert.equal((await page("facebook"))[0], "Meta Platforms");
  assert.deepEqual(await page("a'b%c_d"), [], "odd characters are values, not SQL");
  const CN = await import("../src/lib/company-names.ts");
  for (const [c, k] of [["Amazon.com", "amazon"], ["Google LLC", "google"], ["Apple Inc.", "apple"], ["Bank of America Corporation", "bank of america"], ["Dana-Farber Cancer Institute", "dana farber cancer institute"],
    ["Texas A&M University", "texas a m university"], ["Ford Motor Company", "ford motor"], ["Co", "co"], ["Snap, Inc.", "snap"], ["Nestlé S.A.", "nestlé s a"]])
    assert.equal(CN.companyKey(c), k, c);
  assert.deepEqual((await M.companyMatch("Google")).all, ["Google LLC"], "the names are the ones the jobs have");
  assert.deepEqual(CN.typedCompanyKeys("Meta").slice(0, 2), ["meta", "meta platforms"], "the word itself, then what it is short for");
  // every name of a company finds all its other names, from either side
  const same = (...names) => { for (const a of names) { const got = CN.typedCompanyKeys(a); for (const b of names) assert.ok(got.includes(CN.companyKey(b)), `${a} finds ${b}`); } };
  same("tiktok", "TikTok", "ByteDance");
  for (const zh of ["字节跳动", "字节", "抖音"]) same(zh, "TikTok", "ByteDance");
  same("aws", "Amazon Web Services");
  assert.ok(CN.typedCompanyKeys("Amazon Web Services").includes("amazon"));
  same("citi", "Citigroup");
  same("hpe", "Hewlett Packard Enterprise");
  same("bofa", "Bank of America");
  same("pwc", "PricewaterhouseCoopers");
  for (const [zh, en] of [["谷歌", "Google"], ["亚马逊", "Amazon.com"], ["脸书", "Meta Platforms"], ["微软", "Microsoft"], ["苹果", "Apple"], ["英伟达", "NVIDIA"], ["特斯拉", "Tesla"],
    ["奈飞", "Netflix"], ["美国银行", "Bank of America"], ["摩根大通", "JPMorgan Chase"], ["摩根士丹利", "Morgan Stanley"], ["高盛", "Goldman Sachs"], ["花旗", "Citigroup"],
    ["德勤", "Deloitte"], ["普华永道", "PwC"], ["安永", "EY"], ["毕马威", "KPMG"], ["麦肯锡", "McKinsey & Company"]]) same(zh, en);
  assert.deepEqual(CN.typedCompanyKeys("  !! "), []);
});

test("the list of company names behind search is renewed by an import and by switching off, and is one list for the whole program", async () => {
  await pg.exec("delete from cards; delete from jobs");
  await rows("delete from refresh_state");
  await choice("on");
  globalThis.__matchExec = async (s) => void (await pg.exec(s));
  M.forgetCompanies();
  assert.deepEqual((await M.companyMatch("google")).all, [], "nothing yet; this look is kept");
  assert.ok(globalThis.__companyCache, "kept on globalThis, where every route of the web app sees it");
  // an import through the program's own door (the one the background update and `oj.mjs jobs import` use)
  const root = path.resolve(import.meta.dirname, "..", "..");
  const tmpDir = fs.mkdtempSync(path.join(root, "web", "scripts", ".tmp-import-"));
  try {
    gz(path.join(tmpDir, "jobs.v1.jsonl.gz"), [sj(1, { company: "Google LLC", group_key: "google|one" })]);
    const { jobsImport } = await import("../src/lib/jobs-import.ts");
    const r = await jobsImport({ file: path.relative(root, path.join(tmpDir, "jobs.v1.jsonl.gz")) });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
  } finally { fs.rmSync(tmpDir, { recursive: true, force: true }); }
  assert.deepEqual((await M.companyMatch("google")).all, ["Google LLC"], "searched once before the import, found at once after it");
  const q = M.searchQuery({ userId: UID, kw: "", company: "google", place: "", sponsor: "", fn: "", level: "all", page: 0, size: 30 }, await M.companyMatch("google"));
  assert.equal((await rows(q.sql, q.params))[0]?.company, "Google LLC");
  // switching off removes them, and the search forgets them at once
  await X.turnOff();
  assert.deepEqual((await M.companyMatch("google")).all, []);
  assert.deepEqual((await M.companyMatch("aws")).all, []);
  assert.deepEqual(M.typedCompanyKeys?.("aws") ?? (await import("../src/lib/company-names.ts")).typedCompanyKeys("aws"), ["aws", "amazon web services", "amazon"]);
});
