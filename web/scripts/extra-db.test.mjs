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

test("the import skips rows from outside data unless the switch is on; with it on they keep source and source_date; bad values become null", async () => {
  const list = [own(1), sj(1), sj(2, { source_date: "not a date" }), sj(3, { source: "other" })];
  gz(path.join(dir, "jobs.v1.jsonl.gz"), list);
  for (const c of [null, "off"]) {
    if (c) await choice(c);
    const r = await importJobs(db, { jobs: path.join(dir, "jobs.v1.jsonl.gz"), employers: null });
    assert.equal(r.imported, 2, `choice ${c}: own job and the row with an unknown source (counts as ours: no source)`);
    assert.equal((await rows("select count(*)::int as n from jobs where source = 'stapply'"))[0].n, 0);
    await rows("delete from jobs where job_key like 'workday:%' or job_key like 'greenhouse:%'");
  }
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

test("what the pages are told: choice, phase, problems, dates in the user's time zone, the companies, and when to ask", async () => {
  await world();
  const view = async (o = {}) => X.extraView(await S.readState(), { running: false, auto: true, now: Date.now(), swapped: 0, ...o });
  await rows("update cards set decision = 'want' where decision = 'pending'");     // no unanswered sample card is around
  // never asked
  await rows("delete from refresh_state");
  let v = await view();
  assert.deepEqual([v.choice, v.phase, v.ever_ok, v.problem, v.data_date], [null, null, false, null, null]);
  assert.equal(v.can_ask, false, "no good refresh yet: nothing to ask about");
  await S.writeState({ status: "ok", lastSuccessAt: Date.now() });
  assert.equal((await view()).can_ask, true);
  assert.equal((await view({ running: true })).can_ask, false);
  assert.equal((await view({ auto: false })).can_ask, false);
  assert.equal((await view({ swapped: 3 })).can_ask, false, "the green 'real jobs are ready' line has the floor for 30 minutes");
  await rows("insert into jobs (job_key, group_key, company, title, url, ats, first_seen, jd_text) values ('sample:1', 'sample|1', 'Fiction', 'T', 'https://x.example/s', 'sample', '2026-12-15', 'x')");
  await rows("insert into cards (user_id, job_key, source, decision) values ($1, 'sample:1', 'feed', 'pending')", [UID]);
  assert.equal((await view()).can_ask, false, "a sample card is still among today's");
  await pg.exec("delete from cards where job_key = 'sample:1'; delete from jobs where job_key = 'sample:1'");
  await rows("update profiles set onboarding = '{}'");
  assert.equal((await view()).can_ask, false, "the first-use notice has not been read");
  await rows("update profiles set onboarding = '{\"notice_read_at\": \"2026-12-01T00:00:00Z\"}'");
  // switched on: due now and no problem: queued; dates are the user's
  const ev = Date.UTC(2026, 11, 15, 3, 0);                          // 03:00 UTC is the evening of the 14th in Los Angeles
  await S.writeState({ extraChoice: "on", extraDueAt: Date.now() - 1000, extraDataAt: ev, extraSourceAt: ev + 3600_000 });
  v = await view();
  assert.deepEqual([v.choice, v.phase, v.data_date, v.source_date, v.can_ask], ["on", "downloading", "2026-12-14", "2026-12-14", false], "due and nothing else running: the download is what happens");
  assert.equal((await view({ running: true })).phase, "queued", "an update is running: the download waits for it");
  await S.writeState({ extraDueAt: Date.now() - 10 * 60_000 });
  assert.equal((await view()).phase, null, "due for ten minutes and nothing started: it waits for the next hourly look, no word of a download");
  assert.equal((await view({ running: true })).phase, "queued", "another update running: it waits for it however long that takes");
  await S.writeState({ extraDueAt: Date.now() - 1000 });
  assert.ok(v.companies.length > 10 && v.companies.every((c) => typeof c === "string"));
  assert.equal(new Set(v.companies).size, v.companies.length);
  assert.equal(v.counts.in_library, 8);
  await S.writeState({ extraProblem: "failed", extraOkAt: Date.now() });
  v = await view();
  assert.deepEqual([v.problem, v.phase, v.ever_ok], ["failed", null, true], "a failed read is not 'queued' again until the hourly look picks it up");
  globalThis.__extraPhase = "downloading";
  assert.equal((await view()).phase, "downloading");
  globalThis.__extraPhase = null;
  assert.equal(X.dateIn(Date.UTC(2026, 11, 15, 3), "Not/AZone"), "2026-12-15", "an unknown time zone falls back to UTC");
  await S.writeState({ extraChoice: "off" });
  assert.equal((await view()).problem, null);
});

test("turning on and retrying set what the refresh looks at; turning on again changes nothing", async () => {
  await rows("delete from refresh_state");
  await X.turnOn();
  let s = await S.readState();
  assert.equal(s.extraChoice, "on");
  assert.ok(s.extraDueAt != null && s.extraDueAt <= Date.now(), "a refresh is due at once, whatever the 20 hours");
  assert.equal(s.extraOkAt, null);
  await S.writeState({ extraDueAt: null, extraOkAt: 5, extraFails: 4, extraProblem: "failed" });
  await X.turnOn();
  s = await S.readState();
  assert.deepEqual([s.extraDueAt, s.extraOkAt], [null, 5], "already on: left alone");
  assert.equal(await X.retryNow(), true);
  s = await S.readState();
  assert.deepEqual([s.extraFails, s.extraDueAt != null], [0, true]);
  await S.writeState({ extraChoice: "off" });
  assert.equal(await X.retryNow(), false);
  const hooks = X.extraHooks();
  assert.equal(await hooks.enabled(), false, "off: the reader is not started");
  await rows("delete from refresh_state");
  assert.equal(await hooks.enabled(), false, "never asked: the reader is not started");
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
  // a read where a source failed: the jobs are in (ever ok), but this is not "done"
  await h.imported({ status: "ok", failed: ["workday"] }, {});
  let s = await S.readState();
  assert.ok(s.extraOkAt != null);
  assert.deepEqual([s.extraFirstDoneAt, s.extraFirstAdded], [null, null]);
  // the next read took everything: done, and 5 added (8 in the library, 3 of them were there before)
  await h.imported({ status: "ok", failed: [] }, {});
  s = await S.readState();
  assert.ok(s.extraFirstDoneAt != null);
  assert.equal(s.extraFirstAdded, 5);
  // the page line: first time partial -> S12, later S13
  const ev = await X.extraView({ ...s, extraFirstDoneAt: null, extraFirstAdded: null, extraProblem: "partial" }, { running: false, auto: true, now: Date.now(), swapped: 0 });
  assert.deepEqual([ev.problem, ev.ever_ok, ev.first_done_at], ["partial", true, null]);
  // a good read followed by refreshes that fail: the wait grows (next look, 1 h, 2 h ...) and a good import clears it
  await S.writeState({ extraDueAt: null, extraFails: 0, extraProblem: null });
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
  await h.imported({ status: "ok", failed: [] }, {});
  assert.equal((await S.readState()).extraFails, 0);
});

test("search: a company comes first only when what was typed IS its name (legal ending and .com do not count; a few short names are known); a common word changes nothing", async () => {
  await pg.exec("delete from cards; delete from jobs");
  const probe = fixtureJobs(TODAY)[0];
  const day = (n) => new Date(TODAY.getTime() - n * 86400000).toISOString().slice(0, 10);
  const names = [["Metal Works", 1], ["Metallurgy Inc", 2], ["Googleplex Tools", 3], ["Acme", 4], ["Data Systems Corp", 5], ["Health Data Inc", 6], ["Applied Materials", 7],
    ["Apple Inc.", 8], ["Amazon.com", 9], ["Bank of America Corporation", 10], ["Cisco Systems", 11], ["Meta Platforms", 20], ["Google LLC", 30], ["Citi", 31]];
  await insertJobs(rows, names.map(([c, n], i) => ({ ...probe, job_key: `greenhouse:x${i}:${i}`, group_key: `${c.toLowerCase()}|r${i}`, job_keys: [`greenhouse:x${i}:${i}`], company: c,
    title: "Data Analyst", posted: day(n), first_seen: day(n), source: null, source_date: null })));
  const [A] = fixtureProfiles(TODAY);
  M.forgetCompanies();
  const page = async (kw) => { const q = M.searchQuery({ userId: A.profile.user_id, kw, place: "", sponsor: "", fn: "", level: "all", page: 0, size: 30 }, await M.companyRank(kw)); return (await rows(q.sql, q.params)).map((r) => r.company); };
  const oldOrder = names.map(([c]) => c);                                  // newest first: what search always did
  for (const [kw, first] of [["meta", "Meta Platforms"], ["google", "Google LLC"], ["Apple", "Apple Inc."], ["amazon", "Amazon.com"], ["cisco", "Cisco Systems"],
    ["bank of america", "Bank of America Corporation"], ["  GOOGLE  ", "Google LLC"]]) {
    const got = await page(kw);
    assert.equal(got[0], first, kw);
    assert.deepEqual(got.slice(1), oldOrder.filter((c) => c !== first && got.includes(c)), `${kw}: the rest in the old order`);
  }
  // a common word: nothing is put first, the order is the old one
  for (const kw of ["data", "health", "analyst", "applied", "bank", "met"]) {
    const got = await page(kw);
    assert.deepEqual(got, oldOrder.filter((c) => got.includes(c)), `${kw}: the old order`);
  }
  const none = M.searchQuery({ userId: A.profile.user_id, kw: "", place: "", sponsor: "", fn: "", level: "all", page: 0, size: 30 }, await M.companyRank(""));
  assert.ok(!/hit\.first|as first\b/.test(none.sql), "no keyword: the query is the one it was");
  // a plain word (no open job's company has that name): the very text the query always had, with no ranking in it
  const plainQ = async (kw) => M.searchQuery({ userId: A.profile.user_id, kw, place: "", sponsor: "", fn: "", level: "all", page: 0, size: 30 }, await M.companyRank(kw));
  for (const kw of ["data", "analyst", "health", "met", "nonesuch"]) assert.deepEqual(await M.companyRank(kw), [], kw);
  assert.equal((await plainQ("data")).sql, M.searchQuery({ userId: A.profile.user_id, kw: "data", place: "", sponsor: "", fn: "", level: "all", page: 0, size: 30 }).sql);
  assert.ok(/as first\b/.test((await plainQ("meta")).sql));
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
  assert.deepEqual(await M.companyRank("Google"), ["Google LLC"], "the names are the ones the jobs have");
  assert.deepEqual(CN.typedCompanyKeys("Meta"), ["meta", "meta platforms"]);
  assert.deepEqual(CN.typedCompanyKeys("  !! "), []);
});

test("the list of company names behind search is renewed by an import and by switching off, and is one list for the whole program", async () => {
  await pg.exec("delete from cards; delete from jobs");
  await rows("delete from refresh_state");
  await choice("on");
  globalThis.__matchExec = async (s) => void (await pg.exec(s));
  M.forgetCompanies();
  assert.deepEqual(await M.companyRank("google"), [], "nothing yet; this look is kept");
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
  assert.deepEqual(await M.companyRank("google"), ["Google LLC"], "searched once before the import, found at once after it");
  const q = M.searchQuery({ userId: UID, kw: "google", place: "", sponsor: "", fn: "", level: "all", page: 0, size: 30 }, await M.companyRank("google"));
  assert.equal((await rows(q.sql, q.params))[0]?.company, "Google LLC");
  // switching off removes them, and the search forgets them at once
  await X.turnOff();
  assert.deepEqual(await M.companyRank("google"), []);
  assert.deepEqual((await M.companyRank("aws")), []);
  assert.deepEqual(M.typedCompanyKeys?.("aws") ?? (await import("../src/lib/company-names.ts")).typedCompanyKeys("aws"), ["aws", "amazon web services", "amazon"]);
});
