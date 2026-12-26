// Which fact belongs to which (lib/fact-groups.ts): degrees told twice, degrees without dates, what was done under the job it was done
// at; and the plain resume built from it (lib/resume.ts plainResume). Invented data only.
import test from "node:test";
import assert from "node:assert/strict";
import { arrange, majorOf, missingDates, sameStudies, sameStudy, studyDiff, studyKind } from "../src/lib/fact-groups.ts";
import { asCorrected, check, notPlaced, plainResume } from "../src/lib/resume.ts";

let n = 0;
const fact = (kind, statement, c = {}, id = ++n) => ({ id, kind, section: c.org ?? null, content: { statement, quote: statement, ...c }, source_turn: null, confirmed: true });
const edu = (statement, c, id) => fact("education", statement, { org: "Lakeview University", ...c }, id);

test("a degree, a lone graduation date and what stands under a degree are told apart", () => {
  assert.equal(studyKind(edu("M.S. in Computer Science at Lakeview University", { role: "M.S. in Computer Science" })), "degree");
  assert.equal(studyKind(edu("I graduate in December 2026", { end: "2026-12" })), "date");
  assert.equal(studyKind(edu("预计 2026 年 12 月毕业", { role: "预计毕业时间", end: "2026-12" })), "date");
  assert.equal(studyKind(edu("GPA 3.8/4.0", { role: "GPA" })), "detail");
  assert.equal(studyKind(edu("Coursework: Databases, Algorithms", { role: "Coursework" })), "detail");
  assert.equal(studyKind(edu("计算机科学硕士，GPA 3.8", { role: "计算机科学硕士" })), "degree");
});

test("the same degree: school and level agree; two majors, two levels, two schools and two whole periods do not", () => {
  const ms = edu("M.S. in Computer Science", { role: "M.S. in Computer Science", start: "2025-09" });
  const same = [
    edu("I graduate in December 2026", { end: "2026-12" }),
    edu("Master of Science in Computer Science", { role: "Master of Science in Computer Science", end: "2026-12" }),
    edu("MS CS", { role: "MS, CS" }),
    { ...edu("M.S.", { role: "M.S." }), content: { ...edu("M.S.", { role: "M.S." }).content, org: "  lakeview   UNIVERSITY " } },
  ];
  for (const x of same) assert.equal(sameStudy(ms, x), true, x.content.statement);
  const other = [
    edu("B.S. in Computer Science", { role: "B.S. in Computer Science" }),
    edu("M.S. in Statistics", { role: "M.S. in Statistics" }),
    edu("M.S. in Computer Science", { role: "M.S. in Computer Science", org: "Harbor College" }),
    edu("GPA 3.8", { role: "GPA" }),
  ];
  for (const x of other) assert.equal(sameStudy(ms, x), false, `${x.content.org} ${x.content.statement}`);
  assert.equal(sameStudy(edu("M.S.", { role: "M.S.", start: "2018-09", end: "2020-05" }), edu("M.S.", { role: "M.S.", start: "2024-09", end: "2026-05" })), false);
});

test("what one says more and where the two differ; a title that is only 'graduation date' is no degree", () => {
  const a = edu("M.S.", { role: "M.S. in Statistics", start: "2025-09", end: "2027-05" }), b = edu("Graduating December 2026", { role: "Graduation date", end: "2026-12" });
  assert.deepEqual(studyDiff(a, b), { more: {}, differ: { end: ["2027-05", "2026-12"] } });
  assert.deepEqual(studyDiff(edu("M.S.", { role: "M.S." }), b), { more: { end: "2026-12" }, differ: {} });
});

test("pairs: the lower number first, one pair at a time, none once the user said they are two, none for a date that fits two degrees", () => {
  const a = edu("M.S. in Statistics", { role: "M.S. in Statistics" }, 11), b = edu("December 2026", { end: "2026-12" }, 12), c = edu("MS Statistics", { role: "MS in Statistics" }, 13);
  assert.deepEqual(sameStudies([c, b, a]).map((p) => p.map((f) => f.id)), [[11, 13]], "the two degrees first; the date after that, when one degree is left");
  assert.deepEqual(sameStudies([b, a]).map((p) => p.map((f) => f.id)), [[11, 12]]);
  assert.deepEqual(sameStudies([a, { ...b, content: { ...b.content, apart: [11] } }]), []);
  assert.deepEqual(sameStudies([a, edu("B.S. in Statistics", { role: "B.S. in Statistics" }, 10), b]), []);
});

test("missing dates: only of a degree, and not once the user left them out", () => {
  assert.deepEqual(missingDates(edu("M.S.", { role: "M.S.", end: "2026-12" })), ["start"]);
  assert.deepEqual(missingDates(edu("M.S.", { role: "M.S." })), ["start", "end"]);
  assert.deepEqual(missingDates(edu("M.S.", { role: "M.S.", end: "2026-12", no_dates: ["start"] })), []);
  assert.deepEqual(missingDates(edu("GPA 3.8", { role: "GPA" })), []);
  assert.deepEqual(missingDates(fact("experience", "Intern")), [], "no employer: not a job one can ask about");
  assert.deepEqual(missingDates(fact("experience", "Lead", { org: "KSGR", end: "present" })), ["start"]);
  assert.deepEqual(missingDates(fact("experience", "Lead", { org: "KSGR", start: "2024", end: "2025" })), [], "the year alone is fine for a job");
  assert.equal(majorOf(edu("B.A.", { role: "B.A. in Communication, minor in Spanish" })), "Communication");
  assert.equal(majorOf(edu("B.A.", { role: "B.A. in Communication with a minor in Spanish" })), "Communication");
  assert.equal(majorOf(edu("本科", { role: "传播学本科，辅修西班牙语" })), "传播学");
});

const J1 = fact("experience", "Data Analyst Intern at Northwind Foods", { org: "Northwind Foods", role: "Data Analyst Intern", start: "2024-06", end: "2024-08" }, 101);
const J2 = fact("experience", "Data Analyst at Northwind Foods", { org: "Northwind Foods", role: "Data Analyst", start: "2025-06", end: "2025-12" }, 102);
const did = (statement, c, id) => fact("accomplishment", statement, { org: "Northwind Foods", ...c }, id);

test("what was done at a company with two jobs: by its dates, by the user's word, otherwise not guessed", () => {
  const dated = did("Built a weekly sales report", { start: "2024-07" }, 111), unclear = did("Cleaned 12 data tables", {}, 112), put = did("Wrote 5 dashboards", { under: 102 }, 113), none = did("Won a hackathon", { org: null }, 114);
  const { under, loose } = arrange([J1, J2, dated, unclear, put, none]);
  assert.deepEqual([...under].map(([k, v]) => [k, v.map((f) => f.id)]), [[101, [111]], [102, [113]]]);
  assert.deepEqual(loose.map((l) => [l.why, l.of, l.facts.map((f) => f.id)]), [["which", [101, 102], [112]], ["none", [], [114]]]);
  // the place the user chose is gone: back to the name
  assert.deepEqual([...arrange([J1, put]).under.keys()], [101]);
});

test("the plain resume prints each accomplishment once, under its own job, and says what it left out", () => {
  const facts = [J1, J2, did("Built a weekly sales report", { start: "2024-07" }, 121), did("Wrote 5 dashboards", { under: 102 }, 122), did("Cleaned 12 data tables", {}, 123)];
  const r = plainResume(facts), text = JSON.stringify(r);
  assert.deepEqual(r.experience.map((e) => e.bullets.map((b) => b.fact_ids[0])), [[121], [122]]);
  assert.equal(text.split("Wrote 5 dashboards").length - 1, 1);
  assert.equal(text.includes("Cleaned 12"), false);
  assert.match(notPlaced(facts).zh, /有 1 条/);
  assert.equal(notPlaced([J1, J2]), null);
});

test("the plain resume prints a degree told twice once, with the dates of both and its grade under it, and passes the check", () => {
  const facts = [edu("M.S. in Statistics at Lakeview University", { role: "M.S. in Statistics", start: "2025-09" }, 131), edu("I graduate from Lakeview University in December 2026", { end: "2026-12" }, 132), edu("GPA 3.8/4.0", { role: "GPA" }, 133)];
  const r = plainResume(facts);
  assert.equal(r.education.length, 1);
  assert.equal(r.education[0].degree, "M.S. in Statistics");
  assert.match(`${r.education[0].start} ${r.education[0].end}`, /2025.*2026/);
  assert.deepEqual(r.education[0].details, ["GPA 3.8/4.0"]);
  assert.deepEqual(check(r, facts, null).filter((i) => i.severity !== "note" && /education/i.test(i.where ?? "")), []);
  // the two contradict each other: both stay as they are, nothing is chosen
  const differ = [edu("M.S. in Statistics", { role: "M.S. in Statistics", start: "2025-09", end: "2027-05" }, 141), edu("December 2026", { end: "2026-12" }, 142)];
  assert.equal(plainResume(differ).education.length, 2);
  // a date nobody gave is not there
  assert.equal(plainResume([edu("M.S. in Statistics", { role: "M.S. in Statistics", end: "2026-12" }, 151)]).education[0].start, null);
});

test("a merged fact goes out without the rows kept for Undo", () => {
  const f = edu("M.S. in Statistics", { role: "M.S. in Statistics", merged: { id: 9, says: "[]", rows: [{ id: 8 }, { id: 9 }] } }, 161);
  assert.deepEqual(asCorrected([f])[0].content.merged, { id: 9 });
  assert.equal(f.content.merged.rows.length, 2, "the row itself is not touched");
  assert.equal(majorOf(f), "Statistics");
});
