// Speed at the size of the real job pool (about 37,000 open jobs from 6,700 boards): a made-up pool that big goes in
// through the importer, then the search page's query (lib/match.ts searchQuery) and the daily feed's candidates()
// must stay quick, and their plans must not fall back to the shapes that made them slow. Wall-clock limits here are
// generous (a slow laptop, a busy test run); the plan checks catch the regressions. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { importJobs } from "../src/lib/jobs-import-core.mjs";
import { loadMatch } from "./match-load.mjs";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const N = 37_000;
const TITLES = ["Data Analyst", "Business Analyst", "Software Engineer", "Software Engineer, New Grad", "Product Analyst",
  "Financial Analyst", "Marketing Associate", "Operations Analyst", "Machine Learning Engineer", "Data Scientist",
  "Associate Product Manager", "UX Designer", "Accountant", "Senior Software Engineer", "Staff Data Scientist"];
const FN = ["data_analytics", "data_analytics", "software_engineering", "software_engineering", "data_analytics", "finance_accounting",
  "marketing", "operations", "data_science_ml", "data_science_ml", "product_management", "design", "finance_accounting", "software_engineering", "data_science_ml"];
const STATES = [["NY"], ["CA"], ["WA"], ["TX"], ["MA"], ["IL"], [], ["GA"], ["CO"], ["PA"]];
const SPONSOR = ["jd_yes", "jd_no", "history_strong", "history_some", "no_record", "citizens_only", "no_record"];

function pool() {
  const rows = [];
  for (let i = 0; i < N; i++) {
    const t = i % TITLES.length, s = STATES[i % STATES.length];
    rows.push({
      job_key: `greenhouse:fictional${Math.floor(i / 6)}:${i}`, group_key: `fictional ${Math.floor(i / 6)}|${TITLES[t].toLowerCase()} ${i}`,
      company: `Fictional Company ${Math.floor(i / 6)}`, title: TITLES[t], url: `https://example.com/${i}`, ats: "greenhouse", status: "open",
      first_seen: `2026-11-${String(1 + (i % 28)).padStart(2, "0")}`, posted: `2026-11-${String(1 + ((i * 7) % 28)).padStart(2, "0")}`,
      jd_text: `Made-up posting ${i}: SQL, Python and Tableau.`, function: FN[t], states: s, workplace: s.length ? "onsite" : "remote",
      seniority: t >= 13 ? "senior" : "entry", sponsor_status: SPONSOR[i % SPONSOR.length],
      sponsor_detail: i % 11 === 0 ? { opt: true, opt_quote: "Students on OPT are welcome." } : {},
    });
  }
  return rows;
}

const pg = await PGlite.create({ extensions: { pg_trgm } });
for (const f of ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))])
  await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
const db = { query: rows, exec: async (s) => void (await pg.exec(s)) };
const { M } = await loadMatch(rows);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oj-perf-"));
fs.writeFileSync(path.join(dir, "jobs.v1.jsonl.gz"), zlib.gzipSync(pool().map((r) => JSON.stringify(r)).join("\n") + "\n"));
const t0 = Date.now();
const imported = await importJobs(db, { jobs: path.join(dir, "jobs.v1.jsonl.gz"), employers: null }, {});
const importMs = Date.now() - t0;
const [{ id: uid }] = await rows("insert into auth.users (email) values ('perf@demo.local') returning id");
// a user with some decisions, so the join with cards has something to find
await rows(`insert into cards (user_id, job_key, source, decision)
            select $1, job_key, 'search', 'want' from jobs order by job_key limit 40`, [uid]);

async function timed(sql, params) {
  await rows(sql, params);                               // the first run warms the cache, as a page the user reopens
  // the quickest of three: one stall of a busy machine must not fail a test that is about the query's shape
  let ms = Infinity, out = [];
  for (let i = 0; i < 3; i++) {
    const t = Date.now();
    out = await rows(sql, params);
    ms = Math.min(ms, Date.now() - t);
  }
  return { ms, out };
}
const plan = async (sql, params) => (await rows("explain analyze " + sql, params)).map((r) => r["QUERY PLAN"]).join("\n");

test("37,000 jobs go in quickly and leave fresh planner statistics", () => {
  assert.equal(imported.imported, N);
  assert.ok(importMs < 120_000, `import took ${importMs} ms`);
});

test("the planner knows how big the job table is after an import", async () => {
  const [{ n }] = await rows("select reltuples::int as n from pg_class where relname = 'jobs'");
  assert.ok(n > N * 0.9, `planner thinks jobs has ${n} rows`);
});

const SEARCHES = {
  "keyword": { kw: "analyst" },
  "two words": { kw: "data analyst" },
  "no hit": { kw: "zzqxv" },
  "company by its name": { company: "Fictional Company 12" },
  "company by its beginning": { company: "fictional comp", page: 3 },
  "company and title": { company: "fictional comp", kw: "analyst" },
  "sponsorship ok": { sponsor: "ok" },
  "OPT welcome": { sponsor: "opt" },
  "one state": { place: "NY" },
  "everything": { kw: "analyst", place: "CA", sponsor: "ok", fn: "data_analytics" },
  "deep page": { kw: "analyst", page: 40 },
  "all levels, deep": { kw: "engineer", level: "all", page: 100 },
};
for (const [name, o] of Object.entries(SEARCHES)) {
  test(`search, ${name}: one page fast, no loop over every match`, async () => {
    const co = await M.companyMatch(o.company ?? "");
    assert.ok(!co.first.length || co.first.length === co.all.length, "no company on top of another here: the plain query, no ranking in it");
    const { sql, params } = M.searchQuery({ userId: uid, kw: "", company: "", place: "", sponsor: "", fn: "", level: "", page: 0, size: 30, ...o }, co);
    assert.ok(!/as first\b/.test(sql));
    const { ms, out } = await timed(sql, params);
    console.log(`PERF search ${name}: ${ms} ms`);
    assert.ok(out.length <= 31);
    if (name !== "no hit") assert.ok(out.length > 0, `${name}: nothing found`);
    assert.ok(ms < 150, `${name}: ${ms} ms`);
    const p = await plan(sql, params);
    // the slow shape: the user's cards joined to every matching job before the limit
    const removed = Number(/Rows Removed by Join Filter: (\d+)/.exec(p)?.[1] ?? 0);
    assert.ok(removed < 5000, `${name}: the cards join ran over ${removed} rows\n${p}`);
  });
}

test("search by a company's name: only its jobs, in well under 100 ms; the list of names is read once", async () => {
  M.forgetCompanies();
  const t0 = Date.now();
  const co = await M.companyMatch("Fictional Company 12");
  const rankMs = Date.now() - t0;
  assert.deepEqual(co.all, ["Fictional Company 12"]);
  const again = Date.now();
  await M.companyMatch("fictional company 13");
  assert.ok(Date.now() - again < 20, "the second look uses the kept list");
  const { sql, params } = M.searchQuery({ userId: uid, kw: "", company: "Fictional Company 12", place: "", sponsor: "", fn: "", level: "all", page: 0, size: 30 }, co);
  const { ms, out } = await timed(sql, params);
  console.log(`PERF company search: ${ms} ms (+ ${rankMs} ms for the list of names, once a minute)`);
  assert.ok(out.length > 0 && out.every((r) => r.company === "Fictional Company 12"), "only the company's jobs");
  assert.ok(ms < 100, `company search ${ms} ms`);
  assert.ok(rankMs < 500, `reading the names took ${rankMs} ms`);
  // a short name: the jobs of the company it stands for
  await rows("update jobs set company = 'Meta Platforms' where job_key in (select job_key from jobs where company = 'Fictional Company 20')");
  M.forgetCompanies();
  const meta = await M.companyMatch("facebook");
  const q2 = M.searchQuery({ userId: uid, kw: "", company: "facebook", place: "", sponsor: "", fn: "", level: "all", page: 0, size: 30 }, meta);
  const r2 = await timed(q2.sql, q2.params);
  assert.ok(r2.out.length > 0 && r2.out.every((r) => r.company === "Meta Platforms"), "facebook finds Meta Platforms");
  assert.ok(r2.ms < 100, `short-name search ${r2.ms} ms`);
});

test("a search page shows the user's own decision and pages do not overlap", async () => {
  const q = (page) => M.searchQuery({ userId: uid, kw: "", place: "", sponsor: "", fn: "", level: "all", page, size: 30 });
  const a = await rows(q(0).sql, q(0).params), b = await rows(q(1).sql, q(1).params);
  assert.equal(a.length, 31);
  const keys = new Set(a.slice(0, 30).map((r) => r.job_key));
  assert.ok(b.every((r) => !keys.has(r.job_key)), "page 2 repeats page 1");
  const mine = await rows(`select job_key from cards where user_id = $1 limit 1`, [uid]);
  const found = await rows(`select x.mine from (${q(0).sql.replace(/limit \d+ offset \d+/, "")}) x where x.job_key = $2`, [...q(0).params, mine[0].job_key]);
  assert.equal(found[0]?.mine, "want");
});

test("the daily feed's candidates stay quick on the full pool", async () => {
  const profile = { user_id: uid, needs_sponsor: true, target_roles: ["data_analytics", "software_engineering"], target_places: ["anywhere"],
    degree: "master", grad_date: "2027-05-01", seeking: "full_time" };
  const me = { seeker: { seeking: "full_time", degree: "master", grad: "2027-05-01", years: 0 }, skills: [], majors: [] };
  const t = Date.now();
  const got = await M.candidates(profile, me, new Date("2026-12-12"));
  const ms = Date.now() - t;
  assert.ok(got.length > 0);
  assert.ok(ms < 5000, `candidates took ${ms} ms`);
});
