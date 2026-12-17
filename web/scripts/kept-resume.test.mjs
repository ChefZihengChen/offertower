// A resume written earlier, asked again after the facts changed (lib/resume.ts issuesNow): only a line that rests on a fact the user
// really changed or took away may stop matching because of it. Everybody here is invented.
import assert from "node:assert/strict";
import test from "node:test";

const R = await import("../src/lib/resume.ts");

const day = (d, h = 0) => `2026-12-${String(d).padStart(2, "0")}T${String(h).padStart(2, "0")}:00:00.000000Z`;
const WRITTEN = day(10);
const F = (id, kind, content, more = {}) => ({ id, kind, section: content.org ?? null, source_turn: null, confirmed: false, created_at: day(1), updated_at: day(1), ...more, content: { numbers: [], quote: content.statement, ...content } });
const ORG = { org: "Northwind Foods" };
const FACTS = [
  F(1, "education", { org: "Lakeview University", role: "M.S. in Business Analytics", end: "2027-05", statement: "M.S. in Business Analytics at Lakeview University, expected graduation May 2027" }),
  F(2, "experience", { ...ORG, role: "Data Analyst Intern", start: "2025-06", end: "2025-08", statement: "Data Analyst Intern at Northwind Foods, Jun to Aug 2025" }),
  F(3, "accomplishment", { ...ORG, role: "Cleaning", statement: "Cleaned 40,000 order records every week" }),
  F(4, "accomplishment", { ...ORG, role: "Team", statement: "Led a team of analysts on a pricing review" }),
  F(5, "skill", { statement: "Excel, SQL" }),
];
const RESUME = {
  education: [{ school: "Lakeview University", degree: "M.S. in Business Analytics", location: null, start: null, end: "Expected May 2027", details: [], fact_ids: [1] }],
  experience: [{ org: "Northwind Foods", title: "Data Analyst Intern", location: null, start: "Jun 2025", end: "Aug 2025", fact_ids: [2], bullets: [
    { heading: "Data Cleaning", text: "Cleaned 40,000 order records every week.", fact_ids: [3] },
    { heading: "Pricing Review", text: "Led a team of analysts on a pricing review.", fact_ids: [4] }] }],
  projects: [], skills: [{ category: "Tools", items: ["Excel", "SQL"], fact_ids: [5] }],
};
/** As api/facts leaves an edited fact. */
const put = (facts, id, c, at = day(12)) => facts.map((f) => {
  if (f.id !== id) return f;
  const { statement, org = null, role = null, start = null, end = null, was = [] } = f.content;
  return { ...f, confirmed: true, updated_at: at, content: { ...f.content, numbers: (c.statement ?? statement).match(/\d[\d,]*/g) ?? [], ...c, was: [...was, { statement, org, role, start, end, at }] } };
});
const added = (facts, kind, content, at = day(12)) => [...facts, F(99, kind, content, { confirmed: true, created_at: at, updated_at: at })];
const change = (f) => { const r = structuredClone(RESUME); f(r); return r; };
const now = (facts, resume = RESUME, o = {}) => R.issuesNow({ mode: "agent", resume, issues: [], stale: true, at: WRITTEN, ...o }, facts, null);
const said = (list) => list.map((x) => `${x.where}: ${x.problem.en}`).join("\n");
// written when "Expected" was not asked for, and a title the check of today refuses
const OLDER = change((r) => { r.education[0].end = "May 2027"; r.experience[0].title = "Senior Data Analyst Intern"; });

test("nothing changed but the profile: every line is as it was", () => assert.deepEqual(now(FACTS), []));

test("a fact added: no line written before it stops matching, also not in older materials", () => {
  for (const facts of [added(FACTS, "experience", { org: "Harbor Books", role: "Cashier", start: "2022-01", end: "2022-06", statement: "Cashier at Harbor Books" }),
    added(FACTS, "experience", { ...ORG, role: "Data Analyst Intern", start: "2025-07", end: "2025-09", statement: "Data Analyst Intern at Northwind Foods" }),
    added(FACTS, "education", { org: "Lakeview University", role: "B.A. in Economics", end: "2025-05", statement: "B.A. in Economics at Lakeview University, May 2025" })])
    for (const [what, r] of [["today's", RESUME], ["older", OLDER]]) for (const mode of ["agent", ...(what === "older" ? [] : ["no_ai"])]) assert.equal(said(now(facts, r, { mode })), "", `${what}, ${mode}`);
});

test("older materials: a line that rests on another fact than the changed one keeps what was found when it was written", () => {
  const facts = put(FACTS, 3, { statement: "Cleaned 4,000 order records every week" });
  assert.deepEqual([...new Set(now(facts, OLDER).map((x) => x.where))], ["Northwind Foods · Data Cleaning"]);
  // what was wrong when it was written stays so
  const bad = change((r) => { r.experience[0].bullets[1].text = "Led a team of 12 analysts on a pricing review."; });
  const then = [{ where: "Northwind Foods · Pricing Review", problem: { zh: "x", en: "x" } }];
  for (const stale of [true, false]) assert.match(said(now(facts, bad, { issues: then, stale })), /Pricing Review: Numbers not in the cited facts: 12/);
  // and goes when it is put right
  assert.equal(said(now(FACTS, RESUME, { issues: then, stale: false })), "");
});

test("an older heading without Expected: the app writes it when the user's words are certain, and only then", () => {
  const end = (statement, r = OLDER) => R.asKept(r, [F(1, "education", { org: "Lakeview University", role: "M.S. in Business Analytics", end: "2027-05", statement })], null).education[0].end;
  assert.equal(end("M.S. in Business Analytics at Lakeview University, expected graduation May 2027"), "Expected May 2027");
  assert.equal(end("M.S. in Business Analytics at Lakeview University, expected graduation May 2027", RESUME), "Expected May 2027", "not twice");
  assert.equal(end("M.S. in Business Analytics at Lakeview University, May 2027"), "May 2027");
  assert.equal(end("Finished a B.A. in 2025; M.S. in Business Analytics expected May 2027"), "May 2027", "two degrees: not certain");
  assert.equal(end("M.S. in Business Analytics, originally expected May 2027"), "May 2027");
  assert.equal(OLDER.education[0].end, "May 2027", "what is stored is not touched");
  // the same for a base resume a job starts from
  assert.equal(R.startingResume({ ...change((r) => { r.education[0].end = "May 2027"; }), mode: "agent" }, FACTS, null).education[0].end, "Expected May 2027");
});

test("a number put right: the line with the old one", () => {
  const facts = put(FACTS, 3, { statement: "Cleaned 4,000 order records every week" });
  const list = now(facts);
  assert.deepEqual(list.map((x) => x.where), ["Northwind Foods · Data Cleaning"]);
  assert.match(list[0].problem.en, /40000/);
  assert.equal(said(now(facts, change((r) => { r.experience[0].bullets[0].text = "Cleaned 4,000 order records every week."; }))), "");
  // put right twice, the line put right by hand in between
  const twice = put(facts, 3, { statement: "Cleaned 400 order records every week" }, day(14));
  assert.match(said(now(twice, change((r) => { r.experience[0].bullets[0].text = "Cleaned 4,000 order records every week."; }))), /4000/);
});

test("a number put right counts in no line that cites another fact read from the same sentence", () => {
  const quote = "Cleaned 40,000 order records every week and led a team of analysts on a pricing review";
  const facts = put(FACTS.map((f) => ([3, 4].includes(f.id) ? { ...f, content: { ...f.content, quote } } : f)), 3, { statement: "Cleaned 4,000 order records every week" });
  assert.match(said(now(facts, change((r) => { r.experience[0].bullets[1].text += " Cleaned 40,000 order records."; }))), /Pricing Review: .*40000/);
});

test("a verb changed: the line that still says the old one, and what the user wrote instead", () => {
  const facts = put(FACTS, 4, { statement: "Helped a team of analysts on a pricing review" });
  for (const mode of ["agent", "no_ai"]) {
    const list = now(facts, RESUME, { mode });
    assert.deepEqual(list.map((x) => x.where), ["Northwind Foods · Pricing Review"], mode);
    assert.match(list[0].problem.en, /"Led"/i);
    assert.match(list[0].problem.zh, /「Led」/i);
  }
  const as = (text) => said(now(facts, change((r) => { r.experience[0].bullets[1].text = text; })));
  assert.notEqual(as("Leading a team of analysts on a pricing review."), "");
  assert.notEqual(as("Managed a team of analysts on a pricing review."), "", "another word for leading them");
  assert.equal(as("Helped a team of analysts on a pricing review."), "");
  assert.equal(as("Assisted a team of analysts with a pricing review."), "");
  // another fact the line cites says the word itself
  const both = change((r) => { r.experience[0].bullets[1] = { heading: "Reviews", text: "Led the weekly order review.", fact_ids: [4, 6] }; });
  assert.equal(said(now([...facts, F(6, "accomplishment", { ...ORG, role: "Orders", statement: "Led the weekly order review" })], both)), "");
  // changed before it was written: no business of this one
  assert.equal(said(now(put(FACTS, 4, { statement: "Led a group of analysts on a pricing review" }, day(5)))), "");
});

test("told in Chinese, written in English: who led a team and now helped it", () => {
  const told = (statement) => FACTS.map((f) => (f.id === 4 ? { ...f, content: { ...f.content, statement, quote: statement } } : f));
  const line = change((r) => { r.experience[0].bullets[1].text = "Led a team on a pricing review."; });
  assert.deepEqual([...new Set(now(put(told("带领团队做了价格分析"), 4, { statement: "协助团队做了价格分析" }), line).map((x) => x.where))], ["Northwind Foods · Pricing Review"]);
  assert.equal(said(now(put(told("带领团队做了价格份析"), 4, { statement: "带领团队做了价格分析" }), line)), "", "a typo");
});

test("a typo, a word added, another spelling of the employer: the old line holds", () => {
  const typo = FACTS.map((f) => (f.id === 4 ? { ...f, content: { ...f.content, statement: "Led a team of anaylsts on a priceing review" } } : f));
  const line = change((r) => { r.experience[0].bullets[1].text = "Led a team of anaylsts on a priceing review."; });
  assert.equal(said(now(put(typo, 4, { statement: "Led a team of analysts on a pricing review" }), line)), "");
  assert.equal(said(now(put(FACTS, 4, { statement: "Led a team of analysts on a quarterly pricing review for the finance office" }))), "");
  assert.equal(said(now(put(FACTS, 4, { statement: "On a pricing review, led a team of analysts" }))), "");
  assert.equal(said(now(put(FACTS, 4, { org: "Northwind Foods Inc." }))), "");
  // nor does the heading of older materials
  assert.equal(said(now(put(FACTS, 2, { statement: "Data Analyst Intern at Northwind Foods, June to Aug 2025" }), OLDER)), "");
});

test("a fact taken away: the lines that rest on it, in materials of any age", () => {
  for (const [what, r] of [["today's", RESUME], ["older", OLDER]]) for (const stale of [true, false])
    assert.deepEqual([...new Set(now(FACTS.filter((f) => f.id !== 4), r, { stale }).map((x) => x.where))], ["Northwind Foods · Pricing Review"], `${what}, ${stale}`);
  const gone = now(FACTS.filter((f) => f.id !== 1), OLDER);
  assert.ok(gone.some((x) => x.where === "Lakeview University"));
});

test("a date put right: the heading with the old one", () => {
  assert.match(said(now(put(FACTS, 2, { end: "2025-07", statement: "Data Analyst Intern at Northwind Foods" }))), /Aug 2025/);
});

test("a written answer: the same", () => {
  const led = put(FACTS, 4, { statement: "Helped a team of analysts on a pricing review" });
  const gone = (text, ids, facts = led) => R.changesSince(facts, WRITTEN).goneIn(text, ids);
  assert.deepEqual(gone("I led a team of analysts on a pricing review.", [4]), ["led"]);
  assert.deepEqual(gone("I helped a team of analysts.", [4]), []);
  assert.deepEqual(gone("I led a team of analysts.", [4], FACTS), []);
  // which facts it rests on is not known: only a sentence that tells the same thing
  assert.deepEqual(gone("I like orders. I led a team of analysts on a pricing review.", null), ["led"]);
  assert.deepEqual(gone("I led my school's chess club.", null), []);
});
