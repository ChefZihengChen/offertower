// A posting that says in plain words it is only for undergraduates: the text rule (lib/degree-only.ts), the same rule in
// Postgres (db/parts/97_degree_only.sql, set by a trigger whenever jd_text is written), and the score (lib/match.ts):
// a master's or PhD student gets points off with the reason written, a bachelor's student does not. Run with `npm test`.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { fixtureJobs, fixtureProfiles, insertJobs } from "./match-fixtures.mjs";
import { loadMatch } from "./match-load.mjs";

const D = await import("../src/lib/degree-only.ts");

const FLAGGED = [
  "You are currently pursuing a Bachelor's degree in Computer Science or a related field.",
  "Currently pursuing a Bachelor\u2019s degree (curly apostrophe).",
  "Candidates must be currently enrolled in an undergraduate program at an accredited university.",
  "This internship is open to undergraduate students only.",
  "Open only to current undergraduates.",
  "We are looking for rising seniors who finish in 2028.",
  "Rising juniors and rising sophomores are encouraged to apply.",
  "Pursuing a bachelors degree in business.",
  "This role is open to undergraduate students only. Graduate students are not eligible.",
  "Currently pursuing a Bachelor's degree. Not open to graduate students.",
  "Rising seniors only; master's and PhD students will not be considered.",
  "Currently pursuing a bachelor's degree. Proficiency in MS Excel and MS Office is required.",
];
const NOT_FLAGGED = [
  "Currently pursuing a Bachelor's or Master's degree in a quantitative field.",
  "Currently pursuing a bachelor's degree. Master's students are welcome too.",
  "Undergraduate or graduate students only.",
  "Currently pursuing an MBA or a Bachelor's degree.",
  "Pursuing a Bachelor's, Master's or PhD.",
  "Open to rising seniors and graduate students.",
  "Currently pursuing a bachelor's degree or higher; an advanced degree is a plus.",
  "Bachelor's degree required. 2+ years of experience.",         // not "pursuing": a degree held, not a student
  "We are a fast-growing team that likes interns.",
  "Currently pursuing a Ph.D. in statistics.",
  "Rising seniors who will graduate in 2028.",                    // "graduate" anywhere: leave it alone
  "Currently pursuing a bachelor's degree. Graduate students are welcome to apply; undergraduates are not required to have experience.",
  "Currently pursuing a bachelor's degree or an MS in computer science.",   // "MS" alone is a master's
  "Currently pursuing a bachelor's degree. Graduate students are not the only ones we want; master's students apply too.",
  "",
  null,
];

test("the text rule: plain wording flags, any other degree named anywhere does not", () => {
  for (const t of FLAGGED) assert.equal(D.undergradOnly(t), true, t);
  for (const t of NOT_FLAGGED) assert.equal(D.undergradOnly(t), false, String(t));
});

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
const pg = await PGlite.create({ extensions: { pg_trgm } });
const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
const { M } = await loadMatch(rows);
const TODAY = new Date();

test("the same rule in Postgres gives the same answer on every text, on insert and on update, and old rows are filled in", async () => {
  const all = [...FLAGGED, ...NOT_FLAGGED.filter((t) => t !== null)];
  for (const [i, t] of all.entries()) {
    await rows("insert into jobs (job_key, group_key, company, title, url, ats, first_seen, jd_text) values ($1, $1, 'Example Co', 'Intern', 'https://x.example/1', 'greenhouse', current_date, $2)", [`d:${i}`, t]);
    assert.equal((await rows("select ugrad_only from jobs where job_key = $1", [`d:${i}`]))[0].ugrad_only, D.undergradOnly(t), t);
  }
  // a new text is read again
  await rows("update jobs set jd_text = 'Open to undergraduate students only.' where job_key = 'd:0'");
  assert.equal((await rows("select ugrad_only from jobs where job_key = 'd:0'"))[0].ugrad_only, true);
  await rows("update jobs set jd_text = 'Master''s students welcome.' where job_key = 'd:0'");
  assert.equal((await rows("select ugrad_only from jobs where job_key = 'd:0'"))[0].ugrad_only, false);
  // a job with no text is false, not null
  await rows("insert into jobs (job_key, group_key, company, title, url, ats, first_seen) values ('d:none', 'd:none', 'Example Co', 'Intern', 'https://x.example/2', 'greenhouse', current_date)");
  assert.equal((await rows("select ugrad_only from jobs where job_key = 'd:none'"))[0].ugrad_only, false);
  // the file applies again, and a row left null (from before the column) is filled in
  await rows("alter table jobs disable trigger jobs_ugrad_only");
  await rows("update jobs set ugrad_only = null where job_key = 'd:1'");
  await rows("alter table jobs enable trigger jobs_ugrad_only");
  await pg.exec(fs.readFileSync(path.join(SQL, "parts", "97_degree_only.sql"), "utf8"));
  assert.equal((await rows("select ugrad_only from jobs where job_key = 'd:1'"))[0].ugrad_only, D.undergradOnly(all[1]));
  assert.equal((await rows("select count(*)::int as n from jobs where ugrad_only is null"))[0].n, 0);
});

test("the score: a master's or PhD student loses 30 points and is told why; a bachelor's student is not touched", async () => {
  await insertJobs(rows, fixtureJobs(TODAY));
  const [A, B] = fixtureProfiles(TODAY);
  const pick = (await M.candidates(A.profile, M.meOf(A.profile, A.facts, TODAY), TODAY))[0];
  assert.ok(pick, "a candidate to score");
  const NO_FB = { companies: new Set(), functions: new Map(), states: new Map(), tooSenior: 0, sponsorUnclear: 0 };
  const sc = (u, job) => M.score(job, u.profile, M.meOf(u.profile, u.facts, TODAY), NO_FB, TODAY);
  const plain = { ...pick, ugrad_only: false };
  const only = { ...pick, ugrad_only: true };
  const a0 = sc(A, plain), a1 = sc(A, only);
  assert.equal(a0.base - a1.base, Math.min(30, a0.base), "30 points off for a master's student");
  assert.match(a1.reason.zh, /只招本科生.*硕士/);
  assert.match(a1.reason.en, /undergraduates only.*master's/);
  assert.doesNotMatch(a0.reason.en, /undergraduates only/);
  // a PhD student the same
  const phd = { ...A, profile: { ...A.profile, degree: "phd" } };
  assert.match(sc(phd, only).reason.en, /PhD/);
  assert.equal(sc(phd, plain).base - sc(phd, only).base, Math.min(30, sc(phd, plain).base));
  // a bachelor's student, and a job with no flag (null: a pasted job), are not touched
  const b0 = sc(B, plain), b1 = sc(B, only);
  assert.equal(b0.base, b1.base);
  assert.deepEqual(b0.reason, b1.reason);
  assert.deepEqual(sc(A, { ...pick, ugrad_only: null }).reason, a0.reason);
});
