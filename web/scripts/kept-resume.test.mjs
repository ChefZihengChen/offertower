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
  assert.equal(list[0].confirm, undefined, "a number is not waved through");
  assert.equal(said(now(facts, change((r) => { r.experience[0].bullets[0] = { heading: "Order Cleaning", text: "Cleaned 4,000 order records every week.", fact_ids: [3] }; }))), "");
  // put right twice, the line put right by hand in between
  const twice = put(facts, 3, { statement: "Cleaned 400 order records every week" }, day(14));
  assert.match(said(now(twice, change((r) => { r.experience[0].bullets[0].text = "Cleaned 4,000 order records every week."; }))), /4000/);
});

test("a number put right counts in no line that cites another fact read from the same sentence", () => {
  const quote = "Cleaned 40,000 order records every week and led a team of analysts on a pricing review";
  const facts = put(FACTS.map((f) => ([3, 4].includes(f.id) ? { ...f, content: { ...f.content, quote } } : f)), 3, { statement: "Cleaned 4,000 order records every week" });
  assert.match(said(now(facts, change((r) => { r.experience[0].bullets[1].text += " Cleaned 40,000 order records."; }))), /Pricing Review: .*40000/);
});

const REVIEW = "Northwind Foods · Pricing Review";
/** The bullet about the pricing review, in these words; the fact under it, in those. */
const bullet = (text, heading = "Pricing Review") => change((r) => { Object.assign(r.experience[0].bullets[1], { heading, text }); });
const told = (statement, more = {}) => FACTS.map((f) => (f.id === 4 ? { ...f, content: { ...f.content, statement, quote: statement, ...more } } : f));
const wheres = (list) => [...new Set(list.map((x) => x.where))];

test("what a fact says changed: the line is to be looked at again, whatever words it uses, unless the fact says all of it now", () => {
  const was = "Led a pricing review with analysts", facts = put(told(was), 4, { statement: "Helped on a pricing review with analysts" });
  for (const mode of ["agent", "no_ai"]) for (const text of ["Led a pricing review with analysts.", "Ran the pricing review.", "Owned the pricing review.", "Drove the pricing review with analysts.", "Assisted with a pricing review."]) {
    const list = now(facts, bullet(text), { mode });
    assert.deepEqual(wheres(list), [REVIEW], text);
    assert.deepEqual(list[0].now, ["Helped on a pricing review with analysts"], text);
  }
  const [x] = now(facts, bullet("Ran the pricing review."));
  assert.equal(x.problem.zh, "这条经历你改过，看看这句还对不对");
  assert.ok(x.confirm && x.line === "experience-0-1");
  assert.equal(said(now(facts, bullet("Helped on a pricing review with analysts."))), "", "word for word what the fact says");
  // another fact the line cites says all of it
  const both = change((r) => { r.experience[0].bullets[1] = { heading: "Orders", text: "Led the weekly order review.", fact_ids: [4, 6] }; });
  assert.equal(said(now([...facts, F(6, "accomplishment", { ...ORG, role: "Orders", statement: "Led the weekly order review" })], both)), "");
  // half from the one, half from the other is not that
  const mixed = change((r) => { r.experience[0].bullets[1] = { heading: "Pricing Review", text: "Led a pricing review.", fact_ids: [4, 6] }; });
  assert.deepEqual(wheres(now([...facts, F(6, "accomplishment", { ...ORG, role: "Orders", statement: "Led the weekly order review" })], mixed)), [REVIEW]);
  // changed before it was written: no business of this one
  assert.equal(said(now(put(told(was), 4, { statement: "Led a group of analysts on a pricing review" }, day(5)))), "");
});

test("told in Chinese, written in English: what cannot be compared is looked at again", () => {
  const line = bullet("Led a pricing review.");
  for (const [a, b] of [["主导了定价复盘", "参与了定价复盘"], ["负责定价复盘", "协助定价复盘"], ["带领团队做了价格分析", "协助团队做了价格分析"], ["整理了门店数据", "核对了门店数据"], ["做了三次定价复盘", "做了两次定价复盘"], ["主导了定价复盘", "没主导定价复盘"],
    ["主导了定价复盘", "主导了部分定价复盘"], ["主导了定价复盘", "主持了定价复盘"], ["主导了定价复盘", "协助同事主导了定价复盘"],
    // one character is enough, whichever it is, and so is one taken out
    ["写了清洗脚本", "用了清洗脚本"], ["修了清洗脚本", "看了清洗脚本"], ["主导了定价复判", "主导了定价复盘"], ["主导了全部定价复盘", "主导了定价复盘"], ["主導了定價復盤", "主持了定价复盘"]]) {
    const list = now(put(told(a), 4, { statement: b }), line);
    assert.deepEqual(wheres(list), [REVIEW], `${a} -> ${b}`);
    assert.deepEqual(list[0].now, [b]);
  }
  for (const [a, b] of [["主导了定价复盘", "主导了全公司的季度定价复盘"], ["主导了定价复盘", "主导了定价复盘。"], ["主導了定價復盤", "主导了定价复盘"], ["主导了定价复盘，用SQL", "主导了定价复盘, 用ＳＱＬ"], ["主导了 定价复盘", "主导了定价复盘"]]) assert.equal(said(now(put(told(a), 4, { statement: b }), line)), "", `${a} -> ${b}`);
  // its English, written again from the new words
  const facts = put(told("主导了定价复盘"), 4, { statement: "参与了定价复盘", en: "Took part in a pricing review" });
  assert.equal(said(now(facts, bullet("Took part in a pricing review."))), "");
  assert.deepEqual(wheres(now(facts, line)), [REVIEW]);
});

test("words added that turn the meaning, an employer or a title that is another one", () => {
  const line = bullet("Led a team of analysts on a pricing review.");
  for (const c of [{ statement: "Never led a team of analysts on a pricing review" }, { statement: "Helped the manager who led a team of analysts on a pricing review" }, { statement: "Co-led a team of analysts on a pricing review" },
    { org: "Harbor Books" }, { statement: "Led a team of analysts" }]) assert.ok(wheres(now(put(FACTS, 4, c), line)).includes(REVIEW), JSON.stringify(c));
});

test("an English word spelled otherwise: the same word by its form alone; two words that only look alike, or cannot be told, are looked at again", () => {
  const asked = (a, b) => wheres(now(put(told(`${a} the store data`), 4, { statement: `${b} the store data` }), bullet("Took care of the numbers."))).length > 0;
  for (const [a, b] of [["Led", "Fed"], ["Wrote", "Rote"], ["Compiled", "Complied"], ["Adapted", "Adopted"], ["Contracted", "Contacted"], ["Planned", "Planed"], ["Stripped", "Striped"], ["Scraped", "Scrapped"], ["Filled", "Filed"], ["Trailed", "Trialed"],
    ["Casual", "Causal"], ["Pouring", "Poring"], ["Dessert", "Desert"], ["Refereed", "Referred"], ["Rewrote", "Remote"], ["Monitored", "Mentored"]]) assert.ok(asked(a, b) && asked(b, a), `${a} / ${b}`);
  for (const [a, b] of [["Priceing", "Pricing"], ["Occured", "Occurred"], ["Sucessfully ran", "Successfully ran"], ["Organised", "Organized"], ["Analysed", "Analyzed"], ["Modelled", "Modeled"], ["Colour coded", "Color coded"], ["Comittee work on", "Committee work on"], ["Cleaning", "Cleaned"]])
    assert.equal(asked(a, b), false, `${a} / ${b}`);
});

test("\"still right\" taken back: the line is asked about as before, and what was agreed to earlier counts again", () => {
  const facts = put(told("主导了定价复盘"), 4, { statement: "参与了定价复盘" }), line = bullet("Led a pricing review."), kept = (resume) => ({ mode: "agent", resume, issues: [], stale: true, at: WRITTEN });
  const [x] = now(facts, line), held = R.stillRight(kept(line), facts, null, {}, x.confirm);
  assert.deepEqual(R.agreedTo(held), [x.confirm]);
  assert.equal(R.takenBack(held, "made-up"), null);
  assert.deepEqual(now(facts, R.takenBack(held, x.confirm)), now(facts, line));
  // agreed to twice: the second one taken back leaves the first
  const more = put(facts, 4, { statement: "旁听了定价复盘" }, day(14)), [y] = now(more, held), twice = R.stillRight(kept(held), more, null, {}, y.confirm);
  assert.equal(said(now(more, twice)), "");
  const back = R.takenBack(twice, y.confirm);
  assert.equal(said(now(facts, back)), "");
  assert.deepEqual(wheres(now(more, back)), [REVIEW]);
});

test("\"still right\": kept for that line and those words of the fact, until the fact changes once more", () => {
  const facts = put(told("主导了定价复盘"), 4, { statement: "参与了定价复盘" }), kept = (resume) => ({ mode: "agent", resume, issues: [], stale: true, at: WRITTEN });
  const line = bullet("Led a pricing review."), [x] = now(facts, line);
  const held = R.stillRight(kept(line), facts, null, {}, x.confirm);
  assert.equal(said(now(facts, held)), "");
  assert.equal(R.stillRight(kept(line), facts, null, {}, "made-up"), null);
  // a typo put right after that, another fact changed: it stays. The same fact changed again, also a third time back to the second words: it is asked again, or answered already
  assert.equal(said(now(put(facts, 4, { statement: "参与了定价复盘会" }, day(13)), held)), "");
  const more = put(facts, 4, { statement: "旁听了定价复盘" }, day(14));
  assert.deepEqual(wheres(now(more, held)), [REVIEW]);
  assert.equal(R.stillRight(kept(held), more, null, {}, x.confirm), null, "what was on the page before is not what is agreed to");
  assert.equal(said(now(put(more, 4, { statement: "参与了定价复盘" }, day(15)), held)), "");
  // other words in the line: nobody said that of them
  const other = structuredClone(held); other.experience[0].bullets[1].text = "Ran a pricing review.";
  assert.deepEqual(wheres(now(facts, other)), [REVIEW]);
  // a number or a date that does not match, a fact that is gone: not to be waved through
  for (const list of [now(put(FACTS, 3, { statement: "Cleaned 4,000 order records every week" })), now(FACTS.filter((f) => f.id !== 4)), now(put(FACTS, 2, { end: "2025-07", statement: "Data Analyst Intern at Northwind Foods" }))])
    assert.ok(list.length && list.every((y) => !y.confirm), said(list));
});

test("put right by hand: held to the facts of that moment", () => {
  const four = put(FACTS, 3, { statement: "Cleaned 4,000 order records every week" });
  const line = change((r) => { r.experience[0].bullets[0].text = "Cleaned 4,000 order records every week."; });
  const mine = R.heldTo(line, four, ["Data Cleaning\nCleaned 4,000 order records every week."]);
  assert.equal(said(now(four, mine)), "");
  // the fact is put back: the line is the one that does not match now, and the resume is not even stale
  const back = put(four, 3, { statement: "Cleaned 40,000 order records every week" }, day(14));
  for (const stale of [true, false]) assert.match(said(now(back, mine, { stale })), /Data Cleaning: .*4000/);
  assert.equal(said(now(back)), "", "the one that was never touched fits again");
});

test("a typo put right that the line never had (finanace, finance): the line said all along what the fact says now, and is not asked about", () => {
  const was = "Built finanace reports for the leadership team", facts = put(told(was), 4, { statement: "Built finance reports for the leadership team" });
  // by its letters alone "finanace" cannot be told from another word, so the fact does say something else: the lines that never said the
  // old word and already say the new one have nothing to be looked at, whatever their other words are
  for (const [text, heading] of [["Built finance reports for the leadership team.", "Pricing Review"], ["Prepared finance reports for leadership.", "Financial Reporting"], ["Wrote weekly summaries for the finance office.", "Reporting"]])
    for (const mode of ["agent", "no_ai"]) assert.equal(said(now(facts, bullet(text, heading), { mode })), "", `${text} (${mode})`);
  // the line has the old spelling, or says neither: it is looked at
  for (const text of ["Built finanace reports for the leadership team.", "Prepared reports for leadership.", "Prepared financial reports for leadership."]) assert.deepEqual(wheres(now(facts, bullet(text))), [REVIEW], text);
  // the heading counts as the line does
  assert.equal(said(now(facts, bullet("Prepared reports for leadership.", "Finance Reports"))), "");
  assert.deepEqual(wheres(now(facts, bullet("Prepared finance reports.", "Finanace Reports"))), ["Northwind Foods · Finanace Reports"]);
  // only for words: a word taken out that the line has, a word put in that makes it less (though the line has it somewhere), a number, an
  // employer or a title that is another one are looked at as before
  const line = bullet("Prepared finance reports for leadership and helped onboard two interns.");
  for (const c of [{ statement: "Built finance reports" }, { statement: "Helped build finance reports for the leadership team" }, { statement: "Built 2 finance reports for the leadership team" },
    { statement: "Built finance reports for the leadership team", org: "Harbor Books" }, { statement: "Reviewed finance reports for the leadership team" }])
    assert.ok(wheres(now(put(told(was), 4, c), line)).includes(REVIEW), JSON.stringify(c));
  // one word for another, and the line said the new one all along
  assert.equal(said(now(put(told(was), 4, { statement: "Prepared finance reports for the leadership team" }), bullet("Prepared finance reports for leadership.", "Reporting"))), "");
  assert.deepEqual(wheres(now(put(told(was), 4, { statement: "Prepared finance reports for the leadership team" }), bullet("Prepared and built finance reports for leadership."))), [REVIEW], "it still says the word taken out");
  // in Chinese nothing can be compared with an English line: as before
  assert.deepEqual(wheres(now(put(told("做了财物报表"), 4, { statement: "做了财务报表" }), bullet("Built finance reports."))), [REVIEW]);
  // changed twice: counted from what the fact said when the line was written, not from the change before the last
  const twice = put(put(told(was), 4, { statement: "Reviewed finanace reports for the leadership team" }, day(11)), 4, { statement: "Reviewed finance reports for the leadership team" }, day(12));
  assert.deepEqual(wheres(now(twice, bullet("Built finance reports for leadership."))), [REVIEW], "the line still says Built");
  assert.equal(said(now(twice, bullet("Reviewed finance reports for leadership.", "Reporting"))), "");
});

test("a typo, a word added, another spelling of the employer: the old line holds", () => {
  const typo = FACTS.map((f) => (f.id === 4 ? { ...f, content: { ...f.content, statement: "Led a team of annalysts on a priceing review" } } : f));
  const line = change((r) => { r.experience[0].bullets[1].text = "Led a team of annalysts on a priceing review."; });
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
  const look = (text, ids, facts = led, held) => R.changesSince(facts, WRITTEN).review([text], ids, held)?.now ?? null, helped = ["Helped a team of analysts on a pricing review"];
  for (const text of ["I led a team of analysts on a pricing review.", "I ran the pricing review.", "I owned it."]) assert.deepEqual(look(text, [4]), helped, text);
  assert.equal(look("Helped a team of analysts.", [4]), null);
  assert.equal(look("I ran the pricing review.", [4], FACTS), null);
  assert.equal(look("I cleaned order records.", [3]), null, "another fact");
  assert.deepEqual(look("I led the review.", [4], put(told("主导了定价复盘"), 4, { statement: "参与了定价复盘" })), ["参与了定价复盘"]);
  // which facts it rests on was not kept with it: any of them may be the one
  assert.deepEqual(look("I ran the pricing review.", null), helped);
  assert.equal(look("I ran the pricing review.", null, FACTS), null);
  assert.equal(look("I ran the pricing review.", null, put(FACTS, 4, { statement: "Led a team of analysts on a priceing review" })), null, "a typo");
  // "still right"
  const held = R.changesSince(led, WRITTEN).told([4]);
  assert.equal(look("I ran the pricing review.", [4], led, held), null);
  assert.equal(look("I ran the pricing review.", null, led, held), null);
  assert.ok(look("I ran the pricing review.", [4], put(led, 4, { statement: "Watched a pricing review" }, day(14)), held));
});
