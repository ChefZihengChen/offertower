// The web side of the daily email check, round 3 (QA findings): the same email is not taken again after an undo even when its subject or day
// is written a little differently; an email dated one day ahead is a time zone, not an error; the application number the runner is given.
// The real database (PGlite) with the real SQL files and lib/track-core.ts. Everyone and everything here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as T from "../src/lib/track-core.ts";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
const pg = await PGlite.create({ extensions: { pg_trgm } });
for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
const db = { q: async (sql, p = []) => (await pg.query(sql, p)).rows, one: async (sql, p = []) => (await pg.query(sql, p)).rows[0] ?? null };
const K = T.trackWith(db);
const U = "00000000-0000-4000-8000-0000000000d1";
await pg.query("insert into auth.users (id, email) values ($1, 'd@demo.local') on conflict do nothing", [U]);
const day = (offset = 0) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const clock = { today: day(0), tz: "UTC" };

async function cards(list) {
  await pg.exec("delete from card_updates; delete from events; delete from cards; delete from jobs;");
  const out = {};
  for (const [k, co, ti, url] of list) {
    await pg.query(`insert into jobs (job_key, group_key, company, title, url, ats, status, first_seen, jd_text) values ($1, $1, $2, $3, $4, 'greenhouse', 'open', current_date, 'x')`, [k, co, ti, url ?? `https://example.com/${k}`]);
    out[k] = (await db.one("insert into cards (user_id, job_key, source, decision) values ($1, $2, 'search', 'want') returning id::int", [U, k])).id;
    await K.markApplied(U, out[k], "user");
    // applied ten days ago: an email older than the application is asked about, not applied (see the test at the end of this file)
    await pg.query("update cards set applied_at = now() - interval '10 days' where id = $1", [out[k]]);
  }
  return out;
}
const mail = (card, o = {}) => ({ card, to_stage: "interview", source: "ai_email", summary: "They want to set up a call.", email_subject: "Next steps - Data Analyst", email_date: day(-1), due_on: null, sure: true, ...o });
const stageOf = async (id) => (await db.one("select stage from cards where id = $1", [id])).stage;

test("QA: an undone email change does not come back when the same email is reported with another case, dash, 'Re:' or a day off", async () => {
  const c = await cards([["a", "Lumenfield Analytics", "Data Analyst"]]);
  let r = await K.submit(U, [mail(c.a)], clock, { runId: "r1" });
  assert.equal(r.auto, 1);
  assert.equal(await stageOf(c.a), "interview");
  const h = (await K.history(U, c.a)).at(-1);
  assert.deepEqual(await K.undoUpdate(U, h.id), { ok: true });
  assert.equal(await stageOf(c.a), "applied");
  const same = [
    { email_subject: "Next Steps - Data Analyst" },               // case
    { email_subject: "Next steps – Data Analyst" },               // en dash
    { email_subject: "Next steps — Data Analyst" },               // em dash
    { email_subject: "Next steps  -  Data  Analyst!" },           // spaces and punctuation
    { email_subject: "Re: Next steps - Data Analyst" },           // a reply
    { email_subject: "FWD: RE: Next steps - Data Analyst" },
    { email_date: day(0) },                                        // a day later (time zone)
    { email_date: day(-2) },                                       // a day earlier
  ];
  for (const v of same) {
    r = await K.submit(U, [mail(c.a, v)], clock, { runId: "r2" });
    assert.deepEqual([JSON.stringify(v), r.auto, r.skipped[0]?.reason], [JSON.stringify(v), 0, "duplicate"]);
    assert.equal(await stageOf(c.a), "applied", `still not changed again: ${JSON.stringify(v)}`);
  }
  // another email is news: another subject, or a day more than one apart
  r = await K.submit(U, [mail(c.a, { email_subject: "Scheduling your interview" })], clock, { runId: "r3" });
  assert.equal(r.auto, 1);
  await K.undoUpdate(U, (await K.history(U, c.a)).at(-1).id);
  r = await K.submit(U, [mail(c.a, { email_date: day(-4) })], clock, { runId: "r3" });
  assert.equal(r.auto, 1, "three days apart is another email");
});

test("the same rule holds for a letter held for the user (candidates) and for one the user dismissed", async () => {
  const c = await cards([["a", "Quillstone Software", "Product Analyst"], ["b", "Quillstone Software", "Associate PM"]]);
  const cand = (o = {}) => ({ candidates: [c.a, c.b], to_stage: "assessment", source: "ai_email", summary: "An online assessment.", email_subject: "Your assessment", email_date: day(-1), sure: true, ...o });
  let r = await K.submit(U, [cand()], clock, { runId: "r1" });
  assert.deepEqual([r.proposed, r.auto], [1, 0]);
  const p = (await K.proposals(U, "UTC"))[0];
  await K.dismissUpdate?.(U, p.id);
  for (const v of [{ email_subject: "YOUR ASSESSMENT." }, { email_subject: "Re: Your assessment" }, { email_date: day(0) }]) {
    r = await K.submit(U, [cand(v)], clock, { runId: "r2" });
    assert.equal(r.skipped[0]?.reason, "duplicate", JSON.stringify(v));
  }
});

test("an email dated one day ahead of the user's today is a time zone: it counts as today; two days ahead is refused", async () => {
  const c = await cards([["a", "Lumenfield Analytics", "Data Analyst"]]);
  const r = await K.submit(U, [mail(c.a, { email_date: day(1) })], clock, { runId: "r1" });
  assert.deepEqual([r.ok, r.auto], [true, 1]);
  const row = await db.one("select email_date::text as d from card_updates where card_id = $1 and source = 'ai_email'", [c.a]);
  assert.equal(row.d, day(0), "stored as today");
  const bad = await K.submit(U, [mail(c.a, { email_date: day(2), email_subject: "Far" })], clock, { runId: "r1" });
  assert.equal(bad.ok, false);
  assert.equal(bad.problems[0].where, "email_date");
});

test("application number: read from the job's link or key only when it is plain to see; never guessed", () => {
  const id = T.applicationId;
  assert.equal(id("https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/Austin-TX/Data-Analyst_R-10442", "workday:acme:x"), "R-10442");
  assert.equal(id("https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/Remote/Data-Analyst_R12345-1", ""), "R12345");
  assert.equal(id("https://careers.example.com/jobs/JR2201/apply", ""), "JR2201");
  assert.equal(id("https://careers.example.com/job/REQ-123", ""), "REQ-123");
  assert.equal(id("https://boards.greenhouse.io/acme/jobs/4012345?gh_src=x", "greenhouse:acme:4012345"), "4012345");
  assert.equal(id("https://acme.com/careers?gh_jid=5550101", ""), "5550101");
  assert.equal(id("https://careers-acme.icims.com/jobs/2345/data-analyst/job", ""), "2345");
  assert.equal(id("", "greenhouse:acme:9988776"), "9988776");
  assert.equal(id("https://jobs.lever.co/acme/0a1b2c3d-4e5f-6789-abcd-ef0123456789", "lever:acme:0a1b2c3d-4e5f-6789-abcd-ef0123456789"), "", "a long identifier is not an application number");
  assert.equal(id("https://example.com/careers/data-analyst", "ashby:acme:data-analyst"), "");
  assert.equal(id(null, null), "");
  assert.equal(id("not a link at all", ""), "");
});

test("the jobs file for the runner carries the application number (appliedForMail), empty when there is none; no database column for it", async () => {
  const c = await cards([
    ["w", "Orrin & Vale", "Data Scientist", "https://orrin.wd1.myworkdayjobs.com/en-US/External/job/Boston/Data-Scientist_R-7781"],
    ["x", "Orrin & Vale", "Business Analyst", "https://example.com/careers/business-analyst"],
  ]);
  const list = await K.appliedForMail(U);
  const by = new Map(list.map((j) => [j.card, j.application_id]));
  assert.equal(by.get(c.w), "R-7781");
  assert.equal(by.get(c.x), "");
  assert.equal(list.length, 2);
  assert.ok(list.every((j) => ["card", "company", "title", "ats", "applied_on", "stage", "due_on", "application_id"].every((k) => k in j)));
  assert.equal((await db.q("select 1 from information_schema.columns where column_name = 'application_id'")).length, 0, "no column");
  // the manual way (applied list) has the same number, so "match the number" works there too
  const manual = await K.appliedForAi(U);
  assert.equal(manual.find((j) => j.card === c.w).application_id, "R-7781");
  assert.ok(manual.every((j) => !("url" in j) && !("job_key" in j)), "the link and the key stay out of the list");
});

test("QA: a reply of the next day that sets or moves a date is news; the same letter with the same date, even undone, is never taken again", async () => {
  const c = await cards([["a", "Glimmerwell Data", "Data Analyst"]]);
  const dueOf = async () => (await db.one("select due_on::text as d from cards where id = $1", [c.a])).d;
  // 1. the invitation without a time, then the reply of the next day with the agreed day
  let r = await K.submit(U, [mail(c.a, { email_subject: "Interview request - Data Analyst", email_date: day(-3) })], clock, { runId: "r1" });
  assert.equal(r.auto, 1);
  r = await K.submit(U, [mail(c.a, { email_subject: "Re: Interview request - Data Analyst", email_date: day(-2), due_on: day(3) })], clock, { runId: "r2" });
  assert.deepEqual([r.skipped.length, await dueOf()], [0, day(3)], "not dropped as a duplicate: the day is on the job");
  // 2. the same reply again: a duplicate; the same reply a day later in the answer: a duplicate
  for (const v of [{}, { email_date: day(-1) }, { email_subject: "RE: re: Interview request – Data Analyst" }]) {
    r = await K.submit(U, [mail(c.a, { email_subject: "Re: Interview request - Data Analyst", email_date: day(-2), due_on: day(3), ...v })], clock, { runId: "r3" });
    assert.equal(r.skipped[0]?.reason, "duplicate", JSON.stringify(v));
  }
  // 3. the day moves again in a later reply: news
  r = await K.submit(U, [mail(c.a, { email_subject: "Re: Re: Interview request - Data Analyst", email_date: day(-1), due_on: day(5) })], clock, { runId: "r4" });
  assert.deepEqual([r.skipped.length, await dueOf()], [0, day(5)]);
  // 4. an assessment deadline that is extended in the same thread
  const d = await cards([["b", "Quillstone Software", "Product Analyst"]]);
  await K.submit(U, [mail(d.b, { to_stage: "assessment", email_subject: "Your online assessment", email_date: day(-4), due_on: day(1) })], clock, { runId: "r5" });
  r = await K.submit(U, [mail(d.b, { to_stage: "assessment", email_subject: "RE: Your online assessment", email_date: day(-3), due_on: day(6) })], clock, { runId: "r6" });
  assert.equal(r.skipped.length, 0);
  assert.equal((await db.one("select due_on::text as d from cards where id = $1", [d.b])).d, day(6));
});

test("QA: an undone letter does not come back with its own date; a reply after the undo that brings a new date is a new letter", async () => {
  const c = await cards([["a", "Glimmerwell Data", "Data Analyst"]]);
  const letter = { email_subject: "Interview request - Data Analyst", email_date: day(-3), due_on: day(2) };
  let r = await K.submit(U, [mail(c.a, letter)], clock, { runId: "r1" });
  assert.equal(r.auto, 1);
  await K.undoUpdate(U, (await K.history(U, c.a)).at(-1).id);
  assert.equal(await stageOf(c.a), "applied");
  // the user's undo comes first: whatever date the AI reads in the same letter this time (none, one day more, a different one)
  for (const v of [{}, { email_subject: "RE: Interview request - Data Analyst" }, { email_date: day(-2) }, { due_on: null }, { due_on: day(3) }, { due_on: day(5), email_date: day(-2) },
    { email_subject: "Re: Interview request - Data Analyst", email_date: day(-2), due_on: day(4) }]) {
    r = await K.submit(U, [mail(c.a, { ...letter, ...v })], clock, { runId: "r2" });
    assert.equal(r.skipped[0]?.reason, "duplicate", JSON.stringify(v));
    assert.equal(await stageOf(c.a), "applied", JSON.stringify(v));
  }
  assert.equal((await db.one("select count(*)::int as n from card_updates where card_id = $1 and source = 'ai_email'", [c.a])).n, 1, "nothing new was written");
});

test("QA: a letter the user turned down ('no' on a suggestion) is a repeat for good too, even with a new date", async () => {
  const c = await cards([["a", "Quillstone Software", "Product Analyst"], ["b", "Quillstone Software", "Associate PM"]]);
  const cand = (o = {}) => ({ candidates: [c.a, c.b], to_stage: "assessment", source: "ai_email", summary: "An online assessment.", email_subject: "Your assessment", email_date: day(-1), sure: true, ...o });
  await K.submit(U, [cand()], clock, { runId: "r1" });
  await K.dismissUpdate(U, (await K.proposals(U, "UTC"))[0].id);
  for (const v of [{}, { due_on: day(3) }, { email_subject: "Re: Your assessment", due_on: day(4), email_date: day(0) }]) {
    const r = await K.submit(U, [cand(v)], clock, { runId: "r2" });
    assert.equal(r.skipped[0]?.reason, "duplicate", JSON.stringify(v));
  }
});

test("QA: a reply with a new date changes the date only while the job is in that stage now; if the user moved it, nothing is changed", async () => {
  const c = await cards([["a", "Glimmerwell Data", "Data Analyst"]]);
  const letter = { email_subject: "Interview request - Data Analyst", email_date: day(-3) };
  assert.equal((await K.submit(U, [mail(c.a, letter)], clock, { runId: "r1" })).auto, 1);
  await K.setStage(U, c.a, "offer", { source: "user" });   // the user moved the job on by hand (the letter itself was not taken back)
  const r = await K.submit(U, [mail(c.a, { ...letter, email_subject: "Re: Interview request - Data Analyst", email_date: day(-2), due_on: day(3) })], clock, { runId: "r2" });
  assert.equal(r.skipped[0]?.reason, "duplicate");
  assert.equal(await stageOf(c.a), "offer");
  assert.equal((await db.one("select due_on::text as d from cards where id = $1", [c.a])).d, null);
});

test("one letter with different news for two jobs (same subject and day) is two changes, not a repeat", async () => {
  const c = await cards([["a", "Sorrel Dynamics", "Data Engineer"], ["b", "Sorrel Dynamics", "Machine Learning Engineer"]]);
  const r = await K.submit(U, [mail(c.a, { email_subject: "Your applications at Sorrel Dynamics" }), mail(c.b, { to_stage: "rejected", email_subject: "Your applications at Sorrel Dynamics" })], clock, { runId: "r1" });
  assert.deepEqual([r.ok, r.auto, r.skipped.length], [true, 2, 0]);
  assert.deepEqual([await stageOf(c.a), await stageOf(c.b)], ["interview", "rejected"]);
});

// ------------------------------------------------------------------------------------------------ round 7: "is it the same letter?" first

const pair = () => cards([["a", "Glimmerwell Data", "Data Analyst"], ["b", "Glimmerwell Data", "Data Scientist"]]);
const cand = (ids, o = {}) => ({ candidates: ids, to_stage: "interview", source: "ai_email", summary: "They want to set up a call.", email_subject: "Next steps - Data Analyst", email_date: day(-2), sure: true, ...o });
const sub = async (items, run) => { const r = await K.submit(U, items, clock, { runId: run }); return [r.auto, r.proposed, r.skipped.map((s) => s.reason).join()].join("/"); };
const waiting = async () => (await K.proposals(U, "UTC")).length;
const dueOf = async (id) => (await db.one("select due_on::text as d from cards where id = $1", [id])).d;

test("round 7, rule 1: a question still waiting: the next-day re-read (one job, other candidates, a date) is a repeat; a new date goes onto the question", async () => {
  for (const re of [(c) => mail(c.a, { email_date: day(-2) }), (c) => mail(c.b, { email_subject: "RE: Next steps - Data Analyst", email_date: day(-1) }),
    (c) => cand([c.a, c.b], { due_on: day(4) }), (c) => cand([c.b, c.a], { email_date: day(-1) })]) {
    const c = await pair();
    assert.equal(await sub([cand([c.a, c.b])], "r1"), "0/1/");
    assert.equal(await sub([re(c)], "r2"), "0/0/duplicate");
    assert.equal(await waiting(), 1, "still one question");
    assert.deepEqual([await stageOf(c.a), await stageOf(c.b)], ["applied", "applied"], "no job was changed by itself");
  }
  const c = await pair();
  await sub([cand([c.a, c.b])], "r1");
  await sub([cand([c.a, c.b], { due_on: day(4) })], "r2");
  assert.equal((await K.proposals(U, "UTC"))[0].due_on, day(4), "the date went onto the question");
  await sub([mail(c.a, { due_on: day(6) })], "r3");
  assert.equal((await K.proposals(U, "UTC"))[0].due_on, day(6));
  // a really new letter (another subject) is not touched by this
  assert.equal(await sub([cand([c.a, c.b], { email_subject: "A second interview round" })], "r4"), "0/1/");
});

test("round 7, rule 2: taken back or turned down: a repeat for good, even read as another job or (the same day) another stage", async () => {
  let c = await pair();
  await sub([cand([c.a, c.b])], "r1");
  await K.dismissUpdate(U, (await K.proposals(U, "UTC"))[0].id);
  for (const re of [mail(c.a), mail(c.b, { email_date: day(-1) }), cand([c.a, c.b], { due_on: day(5) }), mail(c.a, { to_stage: "assessment", email_subject: "next steps - data analyst!", email_date: day(-2) })])
    assert.equal(await sub([re], "r2"), "0/0/duplicate", JSON.stringify(re));
  assert.deepEqual([await stageOf(c.a), await stageOf(c.b), await waiting()], ["applied", "applied", 0]);
  // an automatic change taken back
  c = await pair();
  await sub([mail(c.a)], "r1");
  await K.undoUpdate(U, (await K.history(U, c.a)).at(-1).id);
  assert.equal(await sub([mail(c.a, { to_stage: "offer" })], "r2"), "0/0/duplicate", "the same day, another stage the AI reads now");
  assert.equal(await sub([cand([c.a, c.b])], "r2"), "0/0/duplicate", "now named by a candidate list");
  assert.equal(await sub([mail(c.a, { to_stage: "offer", email_date: day(-3) })], "r3"), "1/0/", "another day and another stage: a different letter");
});

test("round 7, rule 3: a change that took effect: the record's job decides; a new date on a job still in that stage sets the date only", async () => {
  let c = await pair();
  await sub([cand([c.a, c.b])], "r1");
  const q = (await K.proposals(U, "UTC"))[0];
  assert.deepEqual(await K.confirmUpdate(U, q.id, c.a), { ok: true, changed: true, card: c.a });
  // the AI now names the other job, or the list, or a date: the record's job (a) decides
  assert.equal(await sub([mail(c.b, { email_date: day(-1) })], "r2"), "0/0/duplicate");
  assert.equal(await sub([cand([c.a, c.b])], "r2"), "0/0/duplicate");
  assert.deepEqual([await stageOf(c.a), await stageOf(c.b), await waiting()], ["interview", "applied", 0]);
  assert.equal(await sub([cand([c.a, c.b], { due_on: day(5) })], "r3"), "1/0/", "a date is news: set on the record's job only");
  assert.deepEqual([await dueOf(c.a), await dueOf(c.b), await stageOf(c.b)], [day(5), null, "applied"]);
  assert.equal(await sub([cand([c.a, c.b], { due_on: day(5) })], "r4"), "0/0/duplicate", "the same date again");
  // the job moved on since: the date is not set, a repeat
  await K.setStage(U, c.a, "offer");
  assert.equal(await sub([mail(c.a, { due_on: day(9) })], "r5"), "0/0/duplicate");
  assert.equal(await stageOf(c.a), "offer");
  // an automatic change read again as the other job
  c = await pair();
  await sub([mail(c.a)], "r1");
  assert.equal(await sub([mail(c.b)], "r2"), "1/0/", "no job in common with the record: another letter, it stands");
});

test("round 7: letters about different jobs stand apart: different news in one letter, two jobs of one company both turned down, a new letter after a question", async () => {
  let c = await pair();
  assert.equal(await sub([mail(c.a, { email_subject: "Update on your applications" }), mail(c.b, { to_stage: "rejected", email_subject: "Update on your applications" })], "r1"), "2/0/");
  c = await pair();
  assert.equal(await sub([mail(c.a, { to_stage: "rejected", email_subject: "Update on your application" }), mail(c.b, { to_stage: "rejected", email_subject: "Update on your application" })], "r1"), "2/0/");
  assert.deepEqual([await stageOf(c.a), await stageOf(c.b)], ["rejected", "rejected"]);
  // the next day, the same two read again: nothing new
  assert.equal(await sub([mail(c.a, { to_stage: "rejected", email_subject: "Update on your application", email_date: day(-1) }), mail(c.b, { to_stage: "rejected", email_subject: "Update on your application", email_date: day(-1) })], "r2"), "0/0/duplicate,duplicate");
  // a question about one letter, then a really new letter (another subject) about the same jobs
  c = await pair();
  await sub([cand([c.a, c.b])], "r1");
  assert.equal(await sub([mail(c.a, { to_stage: "assessment", email_subject: "Online assessment invitation" })], "r2"), "1/0/");
});

// ------------------------------------------------------------------------------------------------ round 8: the email's own id (fingerprint)

const ID1 = "msg-aaaa-0001", ID2 = "msg-bbbb-0002", ID3 = "msg-cccc-0003";
const rej = (o = {}) => ({ to_stage: "rejected", source: "ai_email", summary: "A rejection.", email_subject: "Update on your application", email_date: day(-2), sure: true, ...o });
const keysOf = async () => (await db.q("select email_key from card_updates where source = 'ai_email' order by id")).map((r) => r.email_key);

test("round 8: two letters, same company, same subject, a day apart, neither names the job: two questions, and the second is not swallowed (QA adv6)", async () => {
  const c = await pair();
  assert.equal(await sub([cand([c.a, c.b], { to_stage: "rejected", email_subject: "Update on your application", email_id: ID1 })], "r1"), "0/1/");
  assert.equal(await sub([cand([c.a, c.b], { to_stage: "rejected", email_subject: "Update on your application", email_id: ID2, email_date: day(-1), summary: "A second rejection." })], "r2"), "0/1/");
  assert.equal(await waiting(), 2);
  // the same two letters read again the next day: nothing more
  assert.equal(await sub([cand([c.a, c.b], { to_stage: "rejected", email_subject: "Update on your application", email_id: ID1 }), cand([c.a, c.b], { to_stage: "rejected", email_subject: "Update on your application", email_id: ID2, email_date: day(-1) })], "r3"), "0/0/duplicate,duplicate");
  assert.equal(await waiting(), 2);
  // the user picked A for the first; the second letter names B: B changes; unclear: another question
  let [q1] = await K.proposals(U, "UTC");
  assert.equal((await K.confirmUpdate(U, q1.id, c.a)).ok, true);
  assert.equal(await sub([mail(c.b, { to_stage: "rejected", email_subject: "Update on your application", email_id: ID3, email_date: day(-1) })], "r4"), "1/0/");
  assert.deepEqual([await stageOf(c.a), await stageOf(c.b)], ["rejected", "rejected"]);
  assert.equal(await sub([cand([c.a, c.b], { to_stage: "rejected", email_subject: "Update on your application", email_id: "msg-dddd-0004", email_date: day(-1) })], "r5"), "0/1/", "another letter: another question");
});

test("round 8: the same email read again (same fingerprint, jobs in common): no new question, no change, whatever step or subject; only a missing date is added", async () => {
  // a question still waiting
  let c = await pair();
  await sub([cand([c.a, c.b], { email_id: ID1 })], "r1");
  for (const re of [mail(c.a, { email_id: ID1, email_subject: "Another subject entirely", email_date: day(-1) }), mail(c.b, { email_id: ID1, to_stage: "offer" }), cand([c.a, c.b], { email_id: ID1, to_stage: "rejected" })])
    assert.equal(await sub([re], "r2"), "0/0/duplicate");
  assert.deepEqual([await stageOf(c.a), await stageOf(c.b), await waiting()], ["applied", "applied", 1]);
  assert.equal((await K.proposals(U, "UTC"))[0].due_on, null);
  await sub([mail(c.a, { email_id: ID1, to_stage: "offer", due_on: day(5) })], "r3");
  assert.equal((await K.proposals(U, "UTC"))[0].due_on, null, "another step: the date is not taken");
  await sub([mail(c.a, { email_id: ID1, due_on: day(5) })], "r3");
  assert.equal((await K.proposals(U, "UTC"))[0].due_on, day(5), "the same step, no date on record: added");
  await sub([mail(c.a, { email_id: ID1, due_on: day(9), email_date: day(-2) })], "r4");
  assert.equal((await K.proposals(U, "UTC"))[0].due_on, day(5), "a date on record: kept (the same letter has no new date)");
  // a change that took effect
  c = await pair();
  await sub([mail(c.a, { email_id: ID1 })], "r1");
  assert.equal(await stageOf(c.a), "interview");
  for (const re of [mail(c.a, { email_id: ID1, to_stage: "rejected", email_subject: "Different" }), cand([c.a, c.b], { email_id: ID1 }), mail(c.b, { email_id: ID1, email_subject: "x" })])
    assert.equal(await sub([re], "r2"), re.card === c.b ? "0/1/" : "0/0/duplicate", "a job in common = same letter; none, from an earlier check = a question");
  assert.equal(await stageOf(c.a), "interview");
  assert.equal(await sub([mail(c.a, { email_id: ID1, due_on: day(4) })], "r3"), "1/0/", "the same step, no date on record, the job still there: the date is set");
  assert.equal(await dueOf(c.a), day(4));
  assert.equal(await sub([mail(c.a, { email_id: ID1, due_on: day(8) })], "r4"), "0/0/duplicate");
  assert.equal(await dueOf(c.a), day(4));
  // the job moved on since: a missing date is not added
  c = await pair();
  await sub([mail(c.a, { email_id: ID1 })], "r1");
  await K.setStage(U, c.a, "offer");
  assert.equal(await sub([mail(c.a, { email_id: ID1, due_on: day(4) })], "r2"), "0/0/duplicate");
  assert.equal(await dueOf(c.a), null);
});

test("round 8: taken back or turned down stays so for that email; another email (another fingerprint) is a new letter, also for the same job", async () => {
  let c = await pair();
  await sub([cand([c.a, c.b], { email_id: ID1 })], "r1");
  await K.dismissUpdate(U, (await K.proposals(U, "UTC"))[0].id);
  for (const re of [mail(c.a, { email_id: ID1, to_stage: "offer", email_subject: "zzz", email_date: day(-2) }), cand([c.a, c.b], { email_id: ID1, due_on: day(3) })])
    assert.equal(await sub([re], "r2"), "0/0/duplicate");
  assert.deepEqual([await stageOf(c.a), await waiting()], ["applied", 0]);
  assert.equal(await sub([mail(c.a, { email_id: ID2 })], "r3"), "1/0/", "the same subject and day, another email: it counts");
  // an automatic change taken back
  c = await pair();
  await sub([mail(c.a, { email_id: ID1 })], "r1");
  await K.undoUpdate(U, (await K.history(U, c.a)).at(-1).id);
  assert.equal(await sub([mail(c.a, { email_id: ID1, to_stage: "offer", email_subject: "other", email_date: day(-2) })], "r2"), "0/0/duplicate");
  assert.equal(await sub([mail(c.a, { email_id: ID2 })], "r3"), "1/0/", "another email about the job that was taken back: as usual");
  assert.equal(await stageOf(c.a), "interview");
  // taken back after a pick: the question is back, and the same email read again is not a second question
  c = await pair();
  await sub([cand([c.a, c.b], { email_id: ID1 })], "r1");
  const q = (await K.proposals(U, "UTC"))[0];
  await K.confirmUpdate(U, q.id, c.a);
  assert.deepEqual(await K.undoUpdate(U, q.id), { ok: true, reopened: true });
  assert.equal(await waiting(), 1);
  assert.deepEqual((await keysOf()), [(await keysOf())[0], (await keysOf())[0]], "the question came back with its fingerprint");
  assert.equal(await sub([mail(c.a, { email_id: ID1 })], "r2"), "0/0/duplicate");
  assert.equal(await waiting(), 1);
});

test("round 8: one email, news for different jobs: each stands; no jobs in common is never the same letter", async () => {
  let c = await pair();
  assert.equal(await sub([mail(c.a, { email_id: ID1, email_subject: "Your applications" }), mail(c.b, { email_id: ID1, to_stage: "rejected", email_subject: "Your applications" })], "r1"), "2/0/");
  assert.deepEqual([await stageOf(c.a), await stageOf(c.b)], ["interview", "rejected"]);
  assert.equal(await sub([mail(c.a, { email_id: ID1, email_subject: "Your applications" }), mail(c.b, { email_id: ID1, to_stage: "rejected", email_subject: "Your applications" })], "r2"), "0/0/duplicate,duplicate");
  c = await pair();
  assert.equal(await sub([rej({ card: c.a, email_id: ID1 }), rej({ card: c.b, email_id: ID1 })], "r1"), "2/0/", "two jobs of one company both turned down by one email");
});

test("round 8: a record or a letter without a fingerprint: the earlier judgement (subject, a day apart, step, jobs in common)", async () => {
  let c = await pair();
  await sub([cand([c.a, c.b])], "r1");                                                         // no id
  assert.equal(await sub([mail(c.a, { email_id: ID1, email_subject: "Next steps - Data Analyst", email_date: day(-1) })], "r2"), "0/0/duplicate", "the record has none: same subject, same step, a day apart");
  assert.equal(await sub([mail(c.a, { email_id: ID1, email_subject: "Quite another subject" })], "r3"), "1/0/");
  c = await pair();
  await sub([cand([c.a, c.b], { email_id: ID1 })], "r1");
  assert.equal(await sub([cand([c.a, c.b])], "r2"), "0/0/duplicate", "this letter has none");
  assert.equal(await sub([cand([c.a, c.b], { email_subject: "Quite another subject" })], "r3"), "0/1/");
  // an old row (written before the fingerprint existed) is a row with a null key
  c = await pair();
  await sub([mail(c.a)], "r1");
  await db.q("update card_updates set email_key = null");
  assert.equal(await sub([mail(c.a, { email_id: ID1 })], "r2"), "0/0/duplicate");
});

test("round 8: a bad id is taken without one; one id on different subjects is a copying mistake; the id itself is never stored", async () => {
  let c = await pair();
  for (const bad of ["short", "has space in it", "x".repeat(65), "semi;colon-id", 12345678, ""]) {
    c = await pair();
    assert.equal(await sub([mail(c.a, { email_id: bad })], "r1"), "1/0/", `taken: ${String(bad)}`);
    assert.deepEqual(await keysOf(), [null]);
  }
  c = await pair();
  assert.equal(await sub([mail(c.a, { email_id: ID1, email_subject: "First" }), mail(c.b, { email_id: ID1, email_subject: "Second, quite different" })], "r1"), "2/0/");
  assert.deepEqual(await keysOf(), [null, null], "the same id on two subjects: no fingerprint for either");
  c = await pair();
  await sub([mail(c.a, { email_id: ID1 })], "r1");
  const rows = JSON.stringify(await db.q("select * from card_updates"));
  assert.ok(!rows.includes(ID1), "the id is not in the table");
  const [{ email_key }] = await db.q("select email_key from card_updates where source = 'ai_email'");
  assert.match(email_key, /^[0-9a-f]{32}$/);
  assert.equal(email_key, T.emailKeyOf(ID1));
  // the runner's own fingerprint is only taken from the daily check, never from an AI's submit
  const r = await K.submit(U, [mail(c.b, { email_key: "0".repeat(32), email_subject: "from an AI" })], clock, { runId: "r2" });
  assert.equal(r.auto, 1);
  assert.equal((await keysOf()).at(-1), null);
  const r2 = await K.submit(U, [mail(c.b, { email_key: "1".repeat(32), email_subject: "from the runner", to_stage: "offer" })], clock, { runId: "r3", keys: true });
  assert.equal(r2.auto, 1);
  assert.equal((await keysOf()).at(-1), "1".repeat(32));
});

// ------------------------------------------------------------------------------------------------ round 9: the AI took a thread's id for the email's

const mI = (card, o = {}) => mail(card, { email_id: ID1, email_subject: "Interview", ...o });

test("round 9: same fingerprint, two days or more apart: another email (a thread id reused: the later reject / moved date is not swallowed)", async () => {
  let c = await pair();
  assert.equal(await sub([mI(c.a, { email_date: day(-3) })], "r1"), "1/0/");
  assert.equal(await sub([mI(c.a, { to_stage: "rejected", email_subject: "Re: Interview", email_date: day(-1) })], "r2"), "1/0/", "the reject reply two days later counts");
  assert.equal(await stageOf(c.a), "rejected");
  c = await pair();
  await sub([mI(c.a, { email_date: day(-3), due_on: day(3) })], "r1");
  assert.equal(await sub([mI(c.a, { email_subject: "Re: Interview", email_date: day(-1), due_on: day(6) })], "r2"), "1/0/", "the moved date counts");
  assert.equal(await dueOf(c.a), day(6));
  c = await pair();
  await sub([mI(c.a, { to_stage: "assessment", email_date: day(-5) })], "r1");
  assert.equal(await sub([mI(c.a, { email_date: day(-1) })], "r2"), "1/0/");
  assert.equal(await stageOf(c.a), "interview");
});

test("round 9: same fingerprint, the same day or this reading a day earlier: the same email read again (whatever the step)", async () => {
  const c = await pair();
  await sub([mI(c.a, { email_date: day(-1) })], "r1");
  assert.equal(await sub([mI(c.a, { to_stage: "rejected", email_date: day(-1) })], "r2"), "0/0/duplicate");
  assert.equal(await sub([mI(c.a, { to_stage: "rejected", email_date: day(-2) })], "r2"), "0/0/duplicate");
  assert.equal(await stageOf(c.a), "interview");
});

test("round 9: a day later, the same step: the same email; a different date on record is updated while the job is still in that step", async () => {
  let c = await pair();
  await sub([mI(c.a, { email_date: day(-2), due_on: day(3) })], "r1");
  assert.equal(await sub([mI(c.a, { email_date: day(-1), due_on: day(3) })], "r2"), "0/0/duplicate");
  assert.equal(await sub([mI(c.a, { email_date: day(-1), due_on: day(6) })], "r3"), "1/0/");
  assert.equal(await dueOf(c.a), day(6));
  assert.equal(await sub([mI(c.a, { email_date: day(-1), due_on: day(6) })], "r4"), "0/0/duplicate");
  assert.equal(await sub([mI(c.a, { email_date: day(-1), due_on: day(8) })], "r5"), "0/0/duplicate", "the same day now: no new date");
  // the job moved on: the date is not touched
  c = await pair();
  await sub([mI(c.a, { email_date: day(-2), due_on: day(3) })], "r1");
  await K.setStage(U, c.a, "offer");
  assert.equal(await sub([mI(c.a, { email_date: day(-1), due_on: day(6) })], "r2"), "0/0/duplicate");
  assert.equal(await dueOf(c.a), null);
  // a question still waiting takes the new date
  c = await pair();
  await sub([cand([c.a, c.b], { email_id: ID1, email_date: day(-2), due_on: day(3) })], "r1");
  assert.equal(await sub([cand([c.a, c.b], { email_id: ID1, email_date: day(-1), due_on: day(6) })], "r2"), "0/0/duplicate");
  assert.equal((await K.proposals(U, "UTC"))[0].due_on, day(6));
  assert.equal(await waiting(), 1);
});

test("round 9: a day later, another step: a record that took effect is not swallowed and not changed by itself: one question, once", async () => {
  const c = await pair();
  await sub([mI(c.a, { email_date: day(-2) })], "r1");
  assert.equal(await sub([mI(c.a, { to_stage: "rejected", email_date: day(-1) })], "r2"), "0/1/");
  assert.deepEqual([await stageOf(c.a), await waiting()], ["interview", 1]);
  const q = (await K.proposals(U, "UTC"))[0];
  assert.deepEqual([q.card?.id, q.candidates.length, q.to_stage], [c.a, 0, "rejected"], "one job: the usual question about one job");
  for (const run of ["r3", "r4"]) assert.equal(await sub([mI(c.a, { to_stage: "rejected", email_date: day(-1) })], run), "0/0/duplicate", "read again: no second question");
  assert.equal((await K.confirmUpdate(U, q.id)).ok, true);
  assert.equal(await stageOf(c.a), "rejected");
  assert.equal(await sub([mI(c.a, { to_stage: "rejected", email_date: day(-1) })], "r5"), "0/0/duplicate");
  // turned down: also once
  const d = await pair();
  await sub([mI(d.a, { email_date: day(-2) })], "r1");
  await sub([mI(d.a, { to_stage: "rejected", email_date: day(-1) })], "r2");
  await K.dismissUpdate(U, (await K.proposals(U, "UTC"))[0].id);
  assert.equal(await sub([mI(d.a, { to_stage: "rejected", email_date: day(-1) })], "r3"), "0/0/duplicate");
  assert.deepEqual([await stageOf(d.a), await waiting()], ["interview", 0]);
});

test("round 9: a day later after a record that was turned down or taken back: the same step does nothing, another step asks", async () => {
  let c = await pair();
  await sub([mI(c.a, { email_date: day(-2) })], "r1");
  await K.undoUpdate(U, (await K.history(U, c.a)).at(-1).id);
  assert.equal(await sub([mI(c.a, { email_date: day(-1), due_on: day(5) })], "r2"), "0/0/duplicate", "same step: nothing");
  assert.equal(await sub([mI(c.a, { to_stage: "rejected", email_date: day(-1) })], "r3"), "0/1/", "another step: a question");
  assert.deepEqual([await stageOf(c.a), await waiting()], ["applied", 1]);
  assert.equal(await sub([mI(c.a, { to_stage: "rejected", email_date: day(-1) })], "r4"), "0/0/duplicate");
  c = await pair();
  await sub([cand([c.a, c.b], { email_id: ID1, email_date: day(-2) })], "r1");
  await K.dismissUpdate(U, (await K.proposals(U, "UTC"))[0].id);
  assert.equal(await sub([cand([c.a, c.b], { email_id: ID1, email_date: day(-1) })], "r2"), "0/0/duplicate", "turned down, same step");
  assert.equal(await sub([mI(c.a, { to_stage: "rejected", email_date: day(-1) })], "r3"), "0/1/", "turned down, another step");
});

test("round 9: the same fingerprint on other jobs than the record's, from an earlier check: a question; in one check: each job stands; read again: all repeats", async () => {
  let c = await pair();
  await sub([mI(c.a)], "r1");
  assert.equal(await sub([mI(c.b)], "r2"), "0/1/", "another job, an earlier check: not changed by itself");
  assert.deepEqual([await stageOf(c.b), await waiting()], ["applied", 1]);
  assert.equal((await K.proposals(U, "UTC"))[0].card.id, c.b);
  assert.equal(await sub([mI(c.b)], "r3"), "0/0/duplicate", "once");
  // one email, news for several jobs, in one check
  c = await pair();
  assert.equal(await sub([mI(c.a), mI(c.b, { to_stage: "rejected" })], "r1"), "2/0/");
  assert.equal(await sub([mI(c.a), mI(c.b, { to_stage: "rejected" })], "r2"), "0/0/duplicate,duplicate", "read again the next day: both are repeats");
  assert.deepEqual([await stageOf(c.a), await stageOf(c.b), await waiting()], ["interview", "rejected", 0]);
  // in one check, by the daily check's own fingerprints too
  c = await pair();
  const K1 = "d".repeat(32);
  const keyed = (card, o = {}) => ({ ...mail(card, o), email_key: K1 });
  assert.equal((await K.submit(U, [keyed(c.a), keyed(c.b, { to_stage: "rejected" })], clock, { runId: "r1", keys: true })).auto, 2);
  const again = await K.submit(U, [keyed(c.a), keyed(c.b, { to_stage: "rejected" })], clock, { runId: "r2", keys: true });
  assert.deepEqual([again.auto, again.proposed, again.skipped.length], [0, 0, 2]);
});

test("round 8: the database upgrade adds email_key once and keeps old rows (null); running the file again is harmless", async () => {
  const c = await pair();
  await sub([mail(c.a)], "r1");
  const part = fs.readFileSync(path.join(SQL, "parts", "90_track.sql"), "utf8");
  await pg.exec("alter table card_updates drop column email_key");
  assert.equal((await db.q("select 1 from information_schema.columns where table_name = 'card_updates' and column_name = 'email_key'")).length, 0);
  await pg.exec(part);
  await pg.exec(part);
  assert.equal((await db.q("select 1 from information_schema.columns where table_name = 'card_updates' and column_name = 'email_key'")).length, 1);
  assert.deepEqual(await keysOf(), [null]);
  assert.equal(await sub([mail(c.b, { email_id: ID1 })], "r2"), "1/0/");
  await assert.rejects(() => db.q("update card_updates set email_key = 'not a fingerprint'"), "only 32 hex characters fit");
});

test("round 10: a question made because the same email changed step the next day, or changed job, says why (and the step it was last read as); a taken-back pick keeps it", async () => {
  let c = await pair();
  await sub([mI(c.a, { email_date: day(-2) })], "r1");
  assert.equal(await sub([mI(c.a, { to_stage: "rejected", email_date: day(-1) })], "r2"), "0/1/");
  let q = (await K.proposals(U, "UTC"))[0];
  assert.deepEqual([q.why, q.why_stage], ["reread_stage", "interview"], "read as an interview before");
  // other jobs than the record's, from an earlier check
  c = await pair();
  await sub([mI(c.a)], "r1");
  assert.equal(await sub([mI(c.b)], "r2"), "0/1/");
  q = (await K.proposals(U, "UTC"))[0];
  assert.deepEqual([q.why, q.why_stage], ["reread_job", null]);
  assert.equal(q.why_job?.id, c.a, "the job it was matched to before, for the page to name");
  assert.ok(q.why_job.company && q.why_job.title, "with company and title");
  assert.equal((await K.proposals(U, "UTC")).filter((p) => p.why !== "reread_job").every((p) => p.why_job === null), true);
  // an ordinary question has no reason; a pick taken back is the same question again, with the reason
  c = await pair();
  await sub([cand([c.a, c.b], { email_id: ID2 })], "r1");
  assert.deepEqual([(await K.proposals(U, "UTC"))[0].why, (await K.proposals(U, "UTC"))[0].why_stage], [null, null]);
  c = await pair();
  await sub([mI(c.a)], "r1");
  await sub([mI(c.b)], "r2");
  const id = (await K.proposals(U, "UTC"))[0].id;
  assert.equal((await K.confirmUpdate(U, id)).ok, true);
  assert.deepEqual(await K.undoUpdate(U, (await K.history(U, c.b)).at(-1).id), { ok: true, reopened: true });
  assert.equal((await K.proposals(U, "UTC"))[0].why, "reread_job", "the reopened question keeps its reason");
});

test("round 10: a question whose jobs are all at that step already is not shown or counted anywhere; it is back when one of them is not (nothing was deleted)", async () => {
  const c = await pair();
  await sub([cand([c.a, c.b], { email_id: ID3, email_date: day(-1) })], "r9");
  assert.deepEqual([await waiting(), await K.navCount(U), await K.toPickInRun(U, "r9")], [1, 1, 1]);
  await K.setStage(U, c.a, "interview", {});
  assert.deepEqual([await waiting(), await K.toPickInRun(U, "r9")], [1, 1], "one of the two is still elsewhere: the question stays");
  await K.setStage(U, c.b, "interview", {});
  assert.deepEqual([await waiting(), await K.navCount(U), await K.toPickInRun(U, "r9")], [0, 0, 0], "both are there already: nothing left to ask");
  assert.equal((await db.one("select count(*)::int as n from card_updates where status = 'proposed'")).n, 1, "the row is still there");
  await K.setStage(U, c.b, "applied", {});
  assert.deepEqual([await waiting(), await K.navCount(U), await K.toPickInRun(U, "r9")], [1, 1, 1], "back, with its choices");
  // a dropped job is not one of the choices: with the other at the step, nothing is left to ask either
  await K.setStage(U, c.a, "interview", {});
  await K.setStage(U, c.b, "dropped", {});
  assert.deepEqual([await waiting(), await K.navCount(U)], [0, 0]);
});

test("round 15: an email read and matched to a job that changed nothing is remembered: on another day another job is asked about, not changed", async () => {
  const c = await pair();
  await K.setStage(U, c.a, "interview", {});
  await K.setStage(U, c.b, "assessment", {});
  // day 1: matched to job a, which is in that step already: nothing changes, no record in card_updates
  assert.equal(await sub([mI(c.a)], "r1"), "0/0/same_stage");
  assert.equal((await db.one("select count(*)::int as n from card_updates where email_key is not null")).n, 0);
  assert.equal((await db.one("select count(*)::int as n from email_seen")).n, 1);
  // day 2: the same email (same fingerprint) now matched to job b: asked, job b is not changed
  assert.equal(await sub([mI(c.b)], "r2"), "0/1/");
  assert.equal(await stageOf(c.b), "assessment");
  const q = (await K.proposals(U, "UTC"))[0];
  assert.deepEqual([q.why, q.why_job?.id], ["reread_job", c.a], "asked because it named another job than the first time; the page can name the first one");
  assert.ok(q.why_job.company && q.why_job.title);
});

test("round 15: remembered email read as another step the next day is asked about (reread_stage); read again as it was it does nothing; two jobs in one run are not a question", async () => {
  let c = await pair();
  await K.setStage(U, c.a, "interview", {});
  assert.equal(await sub([mI(c.a, { email_date: day(-2) })], "r1"), "0/0/same_stage");
  // as it was: nothing
  assert.equal(await sub([mI(c.a, { email_date: day(-2) })], "r2"), "0/0/duplicate");
  assert.equal(await sub([mI(c.a, { email_date: day(-1) })], "r3"), "0/0/duplicate");
  // another step a day later: a question, not a change
  assert.equal(await sub([mI(c.a, { to_stage: "rejected", email_date: day(-1) })], "r4"), "0/1/");
  assert.equal(await stageOf(c.a), "interview");
  const q = (await K.proposals(U, "UTC"))[0];
  assert.deepEqual([q.why, q.why_stage], ["reread_stage", "interview"]);
  // one email naming two jobs in the same check (one entry per call, as the import does it, or both in one call) is not a re-read
  c = await pair();
  await K.setStage(U, c.a, "interview", {});
  assert.equal(await sub([mI(c.a), mI(c.b)], "r5"), "1/0/same_stage");
  assert.equal(await stageOf(c.b), "interview");
  c = await pair();
  await K.setStage(U, c.a, "interview", {});
  assert.equal(await sub([mI(c.a)], "r6"), "0/0/same_stage");
  assert.equal(await sub([mI(c.b)], "r6"), "1/0/", "same check: the second job is taken");
  assert.equal(await stageOf(c.b), "interview");
});

test("round 15: `submit` counts the two kinds of question apart: between jobs (pick) and about one job (confirm)", async () => {
  const c = await pair();
  await K.setStage(U, c.a, "offer", {});
  const r = await K.submit(U, [mail(c.a, { to_stage: "interview", email_subject: "A step back" }), cand([c.a, c.b], { email_subject: "Which of the two" })], clock, { runId: "r1" });
  assert.deepEqual([r.proposed, r.proposedPick, r.proposedConfirm], [2, 1, 1]);
});

test("round 15: the runner lists the fingerprinted emails it matched to one job, with or without a change; the web app remembers them from the result file", async () => {
  const R = await import("../mail-runner/runner-core.mjs");
  const c = await pair();
  const jobs = [{ card: c.a, company: "Glimmerwell Data", title: "Data Analyst", applied_on: day(-5), stage: "interview" }];
  const a = R.validateAnswer({ emails: [{ email_id: "msg-zzzz-0009", email_subject: "Next steps", email_date: day(-1), what: "interview", cards: [c.a], job_words: "", summary: "A call.", due_on: null, quote: "UNIQUE-QUOTE", sure: true }] }, { jobs, today: day(0) });
  assert.deepEqual([a.updates.length, a.seen.length], [0, 1], "nothing changes, but the email is listed");
  assert.deepEqual(Object.keys(a.seen[0]).sort(), ["card", "email_date", "email_key", "to_stage"], "only the fingerprint, the job, the step and the day");
  assert.match(a.seen[0].email_key, /^[0-9a-f]{32}$/);
});

test("night-run question 5: an email older than the day the job was applied to is not applied by itself, it is a question that says why; same day, no email date or no applied date: as before", async () => {
  const c = await pair();
  await pg.query("update cards set applied_at = now() - interval '2 days' where id = $1", [c.a]);   // applied two days ago
  // older than that day (dated 5 days ago): asked, nothing changed
  let r = await K.submit(U, [mail(c.a, { email_date: day(-5) })], clock, { runId: "e1" });
  assert.deepEqual([r.auto, r.proposed], [0, 1]);
  assert.equal(await stageOf(c.a), "applied");
  const ps = await K.proposals(U, "UTC");
  assert.deepEqual([ps.length, ps[0].before_applied, ps[0].card.id], [1, true, c.a], "the page can say why");
  // the user confirms: it is applied then (the question is theirs)
  await K.confirmUpdate(U, ps[0].id);
  assert.equal(await stageOf(c.a), "interview");
  // the same day as the application, and later: by itself, as before
  const c3 = await pair();
  await pg.query("update cards set applied_at = now() - interval '2 days' where id = $1", [c3.a]);
  r = await K.submit(U, [mail(c3.a, { email_date: day(-2), email_subject: "Same day" })], clock, { runId: "e2" });
  assert.deepEqual([r.auto, r.proposed], [1, 0], "dated the day of the application");
  assert.equal(await stageOf(c3.a), "interview");
  assert.equal((await K.proposals(U, "UTC")).some((p) => p.before_applied), false);
  // a question that names several jobs is not marked (it asks anyway, as before)
  const c2 = await pair();
  r = await K.submit(U, [cand([c2.a, c2.b], { email_date: day(-9) })], clock, { runId: "e3" });
  assert.equal(r.proposed, 1);
  assert.equal((await K.proposals(U, "UTC"))[0].before_applied, false);
});

test("night-run question 4: the 5-second Undo after 'I applied' puts the job back as it was: not applied, no record, the click on apply forgotten", async () => {
  const c = await pair();
  await pg.query("update cards set applied_at = null, stage = null, stage_at = null, apply_clicked = null where id = $1", [c.a]);
  await db.q("delete from card_updates where card_id = $1", [c.a]);
  await K.markApplied(U, c.a, "user");
  assert.equal(await stageOf(c.a), "applied");
  assert.equal(await K.undoMark(U, c.a), true);
  assert.deepEqual(await db.one("select applied_at, apply_clicked, stage, stage_at, unapplied, ask_dismissed_at from cards where id = $1", [c.a]),
    { applied_at: null, apply_clicked: null, stage: null, stage_at: null, unapplied: null, ask_dismissed_at: null });
  assert.equal((await db.q("select 1 from card_updates where card_id = $1", [c.a])).length, 0, "the record of the click is gone");
  assert.equal((await K.appliedList(U, clock)).some((i) => i.id === c.a), false, "not on the Applications board");
  // a job the user had opened the apply page of keeps that click
  await pg.query("update cards set apply_clicked = now() - interval '3 days' where id = $1", [c.b]);
  await pg.query("update cards set applied_at = null, stage = null, stage_at = null where id = $1", [c.b]);
  await db.q("delete from card_updates where card_id = $1", [c.b]);
  await K.markApplied(U, c.b, "user");
  assert.equal(await K.undoMark(U, c.b), true);
  const b = await db.one("select applied_at, apply_clicked is not null as clicked from cards where id = $1", [c.b]);
  assert.deepEqual([b.applied_at, b.clicked], [null, true]);
  // the job moved on after the click (a later change is on record): it falls back to "I did not apply" and is not wiped
  await K.markApplied(U, c.b, "user");
  await K.setStage(U, c.b, "interview", {});
  assert.equal(await K.undoMark(U, c.b), true);
  assert.equal((await db.one("select applied_at from cards where id = $1", [c.b])).applied_at, null);
  assert.deepEqual(await K.reapply(U, c.b), { changed: true }, "the old way back still works there");
});

test("night2-d: Undo after 'I applied' on a SAVED job puts the decision and its date back (not 'want': that would open a tailor task); a wanted job stays wanted", async () => {
  const c = await pair();
  const reset = (id) => pg.query("update cards set applied_at = null, stage = null, stage_at = null, apply_clicked = null where id = $1", [id]);
  const row = (id) => db.one("select decision, decided_at::text as d from cards where id = $1", [id]);
  await reset(c.a); await db.q("delete from card_updates where card_id = $1", [c.a]);
  await pg.query("update cards set decision = 'saved', decided_at = '2026-01-02T03:04:05Z' where id = $1", [c.a]);
  const before = await row(c.a);
  await K.markApplied(U, c.a, "user");
  assert.equal((await row(c.a)).decision, "want", "marking turns a saved job into a wanted one");
  assert.equal(await K.undoMark(U, c.a), true);
  assert.deepEqual(await row(c.a), before, "decision and decided_at are back as before the click");
  assert.equal((await db.q("select 1 from tasks where card_id = $1 and kind = 'tailor' and status = 'open'", [c.a])).length, 0, "no tailor task (it is made only for a wanted job)");
  // a wanted job stays wanted, with its date
  await reset(c.b); await db.q("delete from card_updates where card_id = $1", [c.b]);
  await pg.query("update cards set decision = 'want', decided_at = '2026-01-02T03:04:05Z' where id = $1", [c.b]);
  const wb = await row(c.b);
  await K.markApplied(U, c.b, "user");
  assert.equal(await K.undoMark(U, c.b), true);
  assert.deepEqual(await row(c.b), wb);
});

test("night2-d round 3: 'Undo Applied' on a SAVED job that moved on since (so it falls back to 'did not apply') and 'I did not apply' keep it saved, never wanted; applied again it is wanted", async () => {
  const c = await pair();
  const row = (id) => db.one("select decision, decided_at::text as d, applied_at is not null as applied from cards where id = $1", [id]);
  const tasks = async (id) => (await db.q("select 1 from tasks where card_id = $1 and kind = 'tailor' and status = 'open'", [id])).length;
  await pg.query("update cards set applied_at = null, stage = null, stage_at = null, apply_clicked = null, unapplied = null, decision = 'saved', decided_at = '2026-01-02T03:04:05Z' where id = $1", [c.a]);
  await db.q("delete from card_updates where card_id = $1", [c.a]);
  const saved = await row(c.a);
  // a later change on record: the undo falls back to unapply, which must not leave the job wanted
  await K.markApplied(U, c.a, "user");
  await K.setStage(U, c.a, "interview", {});
  assert.equal(await K.undoMark(U, c.a), true);
  assert.deepEqual([(await row(c.a)).decision, (await row(c.a)).d, (await row(c.a)).applied], [saved.decision, saved.d, false]);
  assert.equal(await tasks(c.a), 0, "no tailor task for a saved job");
  // "I did not apply after all" (the Applications page): the same
  await pg.query("update cards set unapplied = null where id = $1", [c.a]);
  await K.markApplied(U, c.a, "user");
  assert.equal(await K.unapply(U, c.a), true);
  assert.equal((await row(c.a)).decision, "saved");
  // and taken back ("I did apply"): it is the wanted one that marking makes
  assert.deepEqual(await K.reapply(U, c.a), { changed: true });
  assert.deepEqual([(await row(c.a)).decision, (await row(c.a)).applied], ["want", true]);
  // the user decides on it again themselves (saved -> marked -> not applied -> saved -> they press "want"), then applies again and says "I did not apply":
  // it is theirs now, not put back to saved
  await K.unapply(U, c.a);
  assert.equal((await row(c.a)).decision, "saved");
  await pg.query("update cards set decision = 'want', decided_at = now() + interval '1 minute' where id = $1", [c.a]);
  assert.deepEqual(await K.reapply(U, c.a), { changed: true });
  assert.equal(await K.unapply(U, c.a), true);
  assert.equal((await row(c.a)).decision, "want", "the user's own 'want' stays");
  // a job that was wanted before stays wanted through unapply
  await pg.query("update cards set applied_at = null, stage = null, stage_at = null, apply_clicked = null, unapplied = null, decision = 'want' where id = $1", [c.b]);
  await db.q("delete from card_updates where card_id = $1", [c.b]);
  await K.markApplied(U, c.b, "user");
  await K.unapply(U, c.b);
  assert.equal((await row(c.b)).decision, "want");
});
