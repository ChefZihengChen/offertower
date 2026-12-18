// What the user corrected counts nowhere any more (lib/corrected.mjs through lib/resume.ts asCorrected), and what they did not
// touch still does. Everybody here is invented.
import assert from "node:assert/strict";
import test from "node:test";

const R = await import("../src/lib/resume.ts");

const Q = "Data Analyst Intern, Northwind Foods, Chicago, Jun 2025 to Aug 2025: built a Tableau dashboard, cleaned 40,000 records";
const ORG = { org: "Northwind Foods" };
const F = (id, kind, content, more = {}) => ({ id, kind, section: content.org ?? null, source_turn: null, confirmed: false, updated_at: "2026-12-01T00:00:00.000000Z", ...more, content: { numbers: [], ...content } });
const job = (c = {}, more) => F(1, "experience", { ...ORG, role: "Data Analyst Intern", start: "2025-06", end: "2025-08", statement: "Data Analyst Intern at Northwind Foods in Chicago", quote: Q, ...c }, more);
const dash = (c = {}, more) => F(2, "accomplishment", { ...ORG, role: "Dashboard", statement: "Built a dashboard", quote: Q, ...c }, more);
const clean = (c = {}, more) => F(3, "accomplishment", { ...ORG, role: "Cleaning", statement: "Cleaned 40,000 records", numbers: ["40,000"], quote: Q, ...c }, more);
/** A fact as api/facts leaves it: the new fields, and what it said before. */
const put = (f, c, at = "2026-12-10T00:00:00.000000Z") => {
  const { statement, org = null, role = null, start = null, end = null, was = [] } = f.content;
  return { ...f, confirmed: true, updated_at: at, content: { ...f.content, numbers: (c.statement ?? statement).match(/\d[\d,]*/g) ?? [], ...c, was: [...was, { statement, org, role, start, end, at }] } };
};
const of = (facts, id) => R.asCorrected(facts).find((f) => f.id === id).content;
const resume = (facts, change = () => {}) => { const r = R.plainResume(facts); for (const e of r.experience) e.bullets = [{ heading: "", text: "Built a dashboard", fact_ids: [2] }]; change(r.experience[0], r); return r; };
const problems = (stored, change) => { const facts = R.asCorrected(stored); return R.check(resume(facts, change), facts, null).map((x) => x.problem.en); };

test("a number put right in one fact counts in no other that was read from the same sentence", () => {
  const facts = [job(), dash(), put(clean(), { statement: "Cleaned 4,000 records" })];
  for (const id of [1, 2, 3]) {
    assert.doesNotMatch(of(facts, id).quote, /40,000/, `#${id}`);
    assert.match(of(facts, id).quote, /Tableau/, "the rest of the sentence still counts");
    assert.equal(of(facts, id).quote_before, Q);
  }
  for (const cite of [[2], [3], [1, 2, 3]]) assert.match(problems(facts, (e) => { e.bullets[0] = { heading: "", text: "Cleaned 40,000 records", fact_ids: cite }; }).join(), /40,?000/, `cited: ${cite}`);
  assert.deepEqual(problems(facts, (e) => { e.bullets[0] = { heading: "", text: "Cleaned 4,000 records", fact_ids: [3] }; }), []);
  assert.ok(!("was" in of(facts, 3)), "what it said before goes no further");
});

test("a fact that says the same number itself keeps it", () => {
  const other = F(4, "accomplishment", { ...ORG, statement: "Labelled 40,000 photos", numbers: ["40,000"], quote: `${Q}; labelled 40,000 photos` });
  const facts = [job(), dash(), other, put(clean(), { statement: "Cleaned 4,000 records" })];
  assert.equal(of(facts, 4).statement, "Labelled 40,000 photos");
  assert.deepEqual(of(facts, 4).numbers, ["40,000"]);
  assert.match(of(facts, 4).quote, /labelled 40,000 photos/);
  assert.doesNotMatch(of(facts, 4).quote, /cleaned 40,000/);
  assert.deepEqual(problems(facts, (e) => { e.bullets[0] = { heading: "", text: "Labelled 40,000 photos", fact_ids: [4] }; }), []);
});

test("a date put right: the old one heads no job any more, whatever else still has it, and the sentence still backs the rest", () => {
  const facts = [put(job(), { end: "2025-09" }), dash(), clean()];
  assert.deepEqual(problems(facts), []);
  assert.match(problems(facts, (e) => { e.end = "Aug 2025"; }).join(), /Aug 2025/);
  assert.match(problems(facts, (e) => { e.end = "Present"; }).join(), /Present/);
  assert.deepEqual(problems(facts, (e) => { e.bullets[0].text = "Built a Tableau dashboard"; }), [], "only the date was changed");
  assert.equal(of([put(job({ quote: "Data Analyst Intern at Northwind Foods in Chicago" }), { end: "2025-09" }), dash()], 1).quote, "Data Analyst Intern at Northwind Foods in Chicago", "the old date is not in it: nothing is taken out");
  assert.equal(of([put(job({ quote: "Data Analyst Intern at Northwind Foods in Chicago" }), { end: "2025-09" }), dash()], 1).quote_before, undefined);
});

test("a heading's dates are those of the position, not of what was done there", () => {
  const facts = [job(), F(5, "accomplishment", { ...ORG, statement: "Presented the results in Dec 2025", start: "2025-12", quote: "Presented the results in Dec 2025" })];
  assert.match(problems(facts, (e) => { e.end = "Dec 2025"; e.fact_ids = [1, 5]; }).join(), /Dec 2025/);
  const twice = [job(), F(6, "experience", { ...ORG, role: "Data Analyst", start: "2026-01", end: "2026-06", statement: "Data Analyst at Northwind Foods" })];
  assert.match(problems(twice, (e) => { e.end = "Jun 2026"; }).join(), /Jun 2026/, "nor of another position at the same place");
});

test("several facts about one position: the dates of the one the user put right last, and the page can say which differ", () => {
  const second = F(7, "experience", { ...ORG, role: "Data Analyst Intern", start: "2025-06", end: "2025-08", statement: "Worked as a Data Analyst Intern", quote: Q });
  let facts = [put(job(), { end: "2025-09" }), second, dash()];
  assert.deepEqual([of(facts, 7).end, of(facts, 7).dates_told], ["2025-09", { start: "2025-06", end: "2025-08", by: 1 }]);
  assert.equal(of(facts, 1).dates_told, undefined);
  assert.match(problems(facts, (e) => { e.end = "Aug 2025"; e.fact_ids = [7]; }).join(), /Aug 2025/);
  facts = [put(job(), { end: "2025-09" }), put(second, { end: "2025-10" }, "2026-12-11T00:00:00.000000Z"), dash()];
  assert.deepEqual([of(facts, 1).end, of(facts, 1).dates_told.by, of(facts, 7).end], ["2025-10", 7, "2025-10"]);
  // two stays, one after the other, are two positions
  const later = F(8, "experience", { ...ORG, role: "Data Analyst Intern", start: "2026-06", end: "2026-08", statement: "Data Analyst Intern again" });
  assert.deepEqual([of([put(job(), { end: "2025-09" }), later], 8).end, of([put(job(), { end: "2025-09" }), later], 8).dates_told], ["2026-08", undefined]);
});

test("a sentence that still has the old date: no line of the resume may, and the page can say so", () => {
  const own = "Data Analyst Intern at Northwind Foods, Jun 2025 to Aug 2025", facts = [put(job({ statement: own }), { end: "2025-09" }), dash()];
  assert.deepEqual(R.asCorrected(facts).map(R.oldDateIn), [true, false]);
  assert.match(problems(facts, (e) => { e.end = "Aug 2025"; }).join(), /Aug 2025/);
  assert.match(problems(facts, (e) => { e.bullets[0] = { heading: "", text: "Built a dashboard in Aug 2025", fact_ids: [1, 2] }; }).join(), /corrected this date/);
  assert.deepEqual(problems(facts, (e) => { e.bullets[0] = { heading: "", text: "Built a dashboard by Sep 2025", fact_ids: [1, 2] }; }), []);
  // told of something else at the same place, by the user: it stands
  const other = F(5, "accomplishment", { ...ORG, statement: "Presented the dashboard in Aug 2025" });
  assert.deepEqual(problems([...facts, other], (e) => { e.bullets[0] = { heading: "", text: "Presented the dashboard in Aug 2025", fact_ids: [5] }; }), []);
});

test("put right twice, and back again", () => {
  const once = put(clean(), { statement: "Cleaned 4,000 records" }), back = put(once, { statement: "Cleaned 40,000 records" }, "2026-12-11T00:00:00.000000Z");
  assert.match(of([job(), back], 1).quote, /40,000/);
  assert.deepEqual(problems([job(), dash(), back], (e) => { e.bullets[0] = { heading: "", text: "Cleaned 40,000 records", fact_ids: [3] }; }), []);
});

test("from before corrections were kept: the quote goes only when its numbers or dates say something else than the fact", () => {
  const said = (c) => of([F(1, "accomplishment", { ...ORG, ...c }, { confirmed: true })], 1);
  assert.doesNotMatch(said({ statement: "Cleaned 4,000 records", quote: "I cleaned 40,000 records" }).quote ?? "", /40,000/);
  for (const c of [{ statement: "Cleaned 40,000 records", quote: "I cleaned 40,000 records in Excel" }, { statement: "Cleaned records in Excel", quote: "I cleaned 40,000 records in Excel" }, { statement: "Built a report", quote: "I built a Tableau report" }])
    assert.deepEqual([said(c).quote, said(c).quote_before], [c.quote, undefined], c.statement);
  assert.equal(of([F(1, "accomplishment", { ...ORG, statement: "Cleaned 4,000 records", quote: "I cleaned 40,000 records" })], 1).quote, "I cleaned 40,000 records", "nobody changed it");
});

test("a deleted fact takes its numbers out of the sentence the others share", () => {
  const all = [job(), dash(), clean()], kept = R.leftBehind(all[2], all, "2026-12-10T00:00:00.000Z");
  assert.deepEqual(kept.map(([id]) => id), [1, 2]);
  const left = all.slice(0, 2).map((f) => ({ ...f, content: { ...f.content, was: kept.find(([id]) => id === f.id)[1] } }));
  for (const id of [1, 2]) assert.doesNotMatch(of(left, id).quote, /40,000/);
  assert.match(of(left, 2).quote, /Tableau/);
  assert.deepEqual([of(left, 1).start, of(left, 1).end], ["2025-06", "2025-08"]);
  assert.deepEqual(R.leftBehind(F(9, "skill", { statement: "SQL" }), all, "x"), []);
});

test("in Chinese", () => {
  const quote = "在北风食品做数据分析实习，2025年6月到2025年8月，清洗了4万条记录，用 Tableau 做了看板";
  const facts = [F(1, "experience", { org: "Northwind Foods", role: "Data Analyst Intern", start: "2025-06", end: "2025-08", statement: "在北风食品做数据分析实习", quote }), put(F(3, "accomplishment", { org: "Northwind Foods", statement: "清洗了4万条记录", quote }), { statement: "清洗了4千条记录" })];
  for (const id of [1, 3]) { assert.doesNotMatch(of(facts, id).quote ?? "", /4万/); assert.match(of(facts, id).quote ?? "", /Tableau/); }
  assert.match(of(facts, 1).quote, /2025年6月/);
});
