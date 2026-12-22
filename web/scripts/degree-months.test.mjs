// The month of a degree's dates (lib/resume.ts withMonths, datesLacking, educationGaps): printed when the facts have it, never made up,
// asked for when it is missing. Each way it could be added wrongly, or asked for wrongly, has a case here. Everybody is invented.
import assert from "node:assert/strict";
import test from "node:test";

const R = await import("../src/lib/resume.ts");
const P = await import("../src/lib/pdf.ts");

const day = (d) => `2026-12-${String(d).padStart(2, "0")}T00:00:00.000000Z`;
const F = (id, content, more = {}) => ({ id, kind: "education", section: content.org ?? null, source_turn: null, confirmed: false, created_at: day(1), updated_at: day(1), ...more,
  content: { numbers: [], quote: content.statement, ...content } });
const ORG = "Lakeview University";
const ms = (id, c = {}) => F(id, { org: ORG, role: "M.S. in Statistics", statement: "M.S. in Statistics at Lakeview University", ...c });
const bs = (id, c = {}) => F(id, { org: ORG, role: "B.S. in Mathematics", statement: "B.S. in Mathematics at Lakeview University", ...c });
const lone = (id, c) => F(id, { org: ORG, statement: "A date at Lakeview University", ...c });
const who = (more = {}) => ({ school: ORG, degree: "master", major: "Statistics", grad_date: "2027-05-01", resume_header: {}, ...more });
const entry = (more = {}) => ({ school: ORG, degree: "M.S. in Statistics", location: null, start: "2025", end: "2027", details: [], fact_ids: [1], ...more });
const resume = (...education) => ({ education: education.length ? education : [entry()], experience: [], projects: [], skills: [] });
const shown = (facts, r = resume(), p = null, o) => { const e = R.asKept(r, R.asCorrected(facts), p, o).education[0]; return [e.start, e.end]; };
const lacking = (facts, p = null) => R.datesLacking(R.asCorrected(facts), p).map((x) => [x.fact.id, x.missing]);
const gaps = (facts, r = resume(), p = null) => R.educationGaps(R.asKept(r, R.asCorrected(facts), p), R.asCorrected(facts)).map((g) => [g.kind, g.id]);
const pdfText = async (r) => {
  const { bytes } = await P.resumeDoc(r, { name: "Lin Zhou", email: "lin.zhou@example.com" });
  const { PDFDocument, PDFRawStream, decodePDFRawStream } = await import("pdf-lib");
  const doc = await PDFDocument.load(bytes);
  return doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream)
    .map(([, o]) => Buffer.from(decodePDFRawStream(o).decode()).toString("latin1"))
    .join("\n").replace(/<([0-9A-F]+)> Tj/g, (_, h) => `(${Buffer.from(h, "hex").toString("latin1")})`);
};

test("the facts have the month and the resume wrote only the year: the month is printed, on a new and on an old resume, and in the PDF", async () => {
  const facts = [ms(1, { start: "2025-09", end: "2027-05" })];
  assert.deepEqual(shown(facts), ["Sep 2025", "May 2027"]);
  const written = R.tidy(resume(), facts, null).education[0];
  assert.deepEqual([written.start, written.end], ["Sep 2025", "May 2027"]);
  assert.deepEqual(R.check(resume(written), facts), [], "the month it put in passes the check");
  assert.deepEqual(shown(facts, resume(entry({ end: "Expected 2027" }))), ["Sep 2025", "Expected May 2027"], "their word stays");
  assert.match(await pdfText(R.asKept(resume(), facts, null)), /Sep 2025 . May 2027/);
  assert.deepEqual(lacking(facts), []);
  assert.deepEqual(gaps(facts), []);
});

test("a start and an end of one year stay two", () => {
  const facts = [ms(1, { start: "2025-01", end: "2025-12" })];
  const e = R.tidy(resume(entry({ start: "2025", end: "2025" })), facts, null).education[0];
  assert.deepEqual([e.start, e.end], ["Jan 2025", "Dec 2025"]);
});

test("a month the writer got wrong becomes the one on file, not another", () => {
  const e = R.tidy(resume(entry({ start: "Aug 2025", end: "Jun 2027" })), [ms(1, { start: "2025-09", end: "2027-05" })], null).education[0];
  assert.deepEqual([e.start, e.end], ["Sep 2025", "May 2027"]);
});

test("only the year on file: no month anywhere, and it is asked for", async () => {
  const facts = [ms(1, { start: "2025", end: "2027" })];
  assert.deepEqual(shown(facts), ["2025", "2027"]);
  const written = R.tidy(resume(entry({ start: "Sep 2025", end: "May 2027" })), facts, null).education[0];
  assert.deepEqual([written.start, written.end], ["2025", "2027"], "a month nobody gave is taken off");
  assert.doesNotMatch(await pdfText(R.asKept(resume(), facts, null)), /(Jan|May|Sep) 20/);
  assert.deepEqual(lacking(facts), [[1, ["start", "end"]]]);
  assert.deepEqual(gaps(facts), [["month", 1]]);
});

test("another year, a term, Present, a month already there: left as written", () => {
  const facts = [ms(1, { start: "2025-09", end: "2027-05" })];
  assert.deepEqual(shown(facts, resume(entry({ start: "2024", end: "2026" }))), ["2024", "2026"]);
  assert.deepEqual(shown(facts, resume(entry({ start: "Fall 2025", end: "Present" }))), ["Fall 2025", "Present"]);
  assert.deepEqual(shown(facts, resume(entry({ start: "Oct 2025", end: null }))), ["Oct 2025", null]);
  assert.deepEqual(gaps(facts, resume(entry({ start: "2024", end: "2026" }))), [["stale", 1]], "the facts have months this resume could not take");
});

test("a month of another degree at the same school is not borrowed", () => {
  const facts = [bs(1, { start: "2021", end: "2025-05" }), ms(2, { start: "2025", end: "2027" })];
  assert.deepEqual(shown(facts, resume(entry({ fact_ids: [2] }))), ["2025", "2027"]);
  assert.deepEqual(shown(facts, resume(entry({ fact_ids: [1, 2] }))), ["2025", "2027"], "nor when the heading cites both");
  assert.deepEqual(lacking(facts), [[1, ["start"]], [2, ["start", "end"]]]);
});

test("another fact about the same degree gives the month; two that disagree give none; a date that fits two degrees is nobody's", () => {
  const one = [ms(1, { start: "2025", end: "2027" }), lone(2, { end: "2027-05" })];
  assert.deepEqual(shown(one), ["2025", "May 2027"]);
  assert.deepEqual(lacking(one).find((x) => x[0] === 1), [1, ["start"]], "the end is not asked for: it is on file");
  assert.deepEqual(R.check(R.asKept(resume(), one, null), one), [], "and the check accepts it");
  assert.deepEqual(R.issuesNow({ mode: "no_ai", resume: resume(), issues: [], stale: true, at: day(10) }, one, null), []);
  const two = [...one, lone(3, { end: "2027-12" })];
  assert.deepEqual(shown(two), ["2025", "2027"]);
  const either = [bs(1, { end: "2027" }), ms(2, { end: "2027" }), lone(3, { end: "2027-05" })];
  assert.deepEqual(shown(either, resume(entry({ fact_ids: [2] }))), [ "2025", "2027"]);
});

test("a month the user has since corrected does not come back", () => {
  const was = { statement: "M.S. in Statistics at Lakeview University", org: ORG, role: "M.S. in Statistics", start: "2025-09", end: "2027-05", at: day(5) };
  const facts = [ms(1, { start: "2025", end: "2027", was: [was] })];
  facts[0].updated_at = day(5);
  assert.deepEqual(shown(facts, resume(), who()), ["2025", "2027"], "not from the profile's graduation date either");
});

test("the profile's graduation date: the end only, of its own school, level and year", () => {
  const facts = [ms(1, { start: "2025", end: "2027" })];
  assert.deepEqual(shown(facts, resume(), who()), ["2025", "May 2027"]);
  assert.deepEqual(lacking(facts, who()), [[1, ["start"]]]);
  for (const [why, p] of Object.entries({ "another school": who({ school: "Harbor College" }), "a school whose name only holds this one": who({ school: "Lakeview State University" }),
    "no school in the profile": who({ school: null }), "another level": who({ degree: "bachelor" }), "no level": who({ degree: null }), "another year": who({ grad_date: "2028-05-01" }) })) {
    assert.deepEqual(shown(facts, resume(), p), ["2025", "2027"], why);
    assert.deepEqual(lacking(facts, p), [[1, ["start", "end"]]], why);
  }
  const majors = [ms(1, { end: "2027" }), F(2, { org: ORG, role: "M.S. in Economics", statement: "M.S. in Economics at Lakeview University", end: "2027" })];
  assert.deepEqual(shown(majors, resume(), who()), ["2025", "2027"], "two degrees of that level: whose date it is cannot be told");
  // the facts win over the profile
  assert.deepEqual(shown([ms(1, { end: "2027-12" })], resume(), who()), ["2025", "Dec 2027"]);
});

test("an applied job keeps what was handed in", () => {
  const facts = [ms(1, { start: "2025-09", end: "2027-05" })];
  assert.deepEqual(shown(facts, resume(), null, { sent: true }), ["2025", "2027"]);
  const e = R.tidy(resume(), facts, null, { sent: true }).education[0];
  assert.deepEqual([e.start, e.end], ["2025", "2027"]);
});

test("\"the year is enough\" ends the question; an ongoing end was never one", () => {
  assert.deepEqual(lacking([ms(1, { start: "2025", end: "2027", no_dates: ["start", "end"] })]), []);
  assert.deepEqual(gaps([ms(1, { start: "2025", end: "2027", no_dates: ["start", "end"] })]), []);
  assert.deepEqual(lacking([ms(1, { start: "2025-09", end: "present" })]), []);
  assert.deepEqual(gaps([ms(1, { start: "2025-09", end: "present" })], resume(entry({ end: "Present" }))), []);
});

test("no date at all is said as that", () => {
  const facts = [ms(1, { end: "2027-05" })];
  assert.deepEqual(gaps(facts, resume(entry({ start: null, end: "May 2027" }))), [["date", 1]]);
});

test("the month added on the profile shows on the old resume, with nothing to check again", () => {
  const before = { statement: "M.S. in Statistics at Lakeview University", org: ORG, role: "M.S. in Statistics", start: "2025", end: "2027", at: day(12) };
  const facts = [ms(1, { start: "2025-09", end: "2027-05", was: [before] })];
  Object.assign(facts[0], { updated_at: day(12), confirmed: true });
  for (const mode of ["agent", "no_ai"]) assert.deepEqual(R.issuesNow({ mode, resume: resume(), issues: [], stale: true, at: day(10) }, facts, null), [], mode);
  assert.deepEqual(shown(facts), ["Sep 2025", "May 2027"]);
  assert.deepEqual(gaps(facts), []);
});

// ---- the month is only in the words of the degree's fact, the fields have the year ----
const said = (words, c = {}) => ms(1, { statement: `M.S. in Statistics at Lakeview University. ${words}`, start: "2025", end: "2027", ...c });

test("months the words plainly give as the start or the end are used, and then not asked for", () => {
  for (const [words, start, end] of [
    ["Sep 2025 – May 2027", "Sep 2025", "May 2027"],
    ["September 2025 to May 2027", "Sep 2025", "May 2027"],
    ["Sept. 2025 - May, 2027", "Sep 2025", "May 2027"],
    ["2025.09-2027.05", "Sep 2025", "May 2027"],
    ["09/2025 ~ 05/2027", "Sep 2025", "May 2027"],
    ["2025年9月-2027年5月", "Sep 2025", "May 2027"],
    ["2025年9月至2027年5月", "Sep 2025", "May 2027"],
    ["2025年9月入学", "Sep 2025", "2027"],
    ["入学时间：2025年9月，预计2027年5月毕业", "Sep 2025", "Expected May 2027"],   // "Expected": their word, as before
    ["Enrolled in September 2025", "Sep 2025", "2027"],
    ["Expected May 2027", "2025", "Expected May 2027"],
    ["Expected graduation: May 2027", "2025", "Expected May 2027"],
    ["Graduated in May 2027", "2025", "May 2027"],
    ["Marketing track, Sep 2025 - May 2027", "Sep 2025", "May 2027"],
  ]) {
    const facts = [said(words)];
    assert.deepEqual(shown(facts), [start, end], words);
    assert.deepEqual(lacking(facts).flatMap((x) => x[1]), [start === "2025" && "start", end === "2027" && "end"].filter(Boolean), `asked: ${words}`);
    assert.deepEqual(R.check(R.asKept(R.tidy(resume(), facts, null), facts, null), facts), [], `checked: ${words}`);
  }
  assert.deepEqual(shown([ms(1, { start: "2025", end: "2027", quote: "M.S. Statistics, Sep 2025 - May 2027" })]), ["Sep 2025", "May 2027"], "the quote alone");
  assert.deepEqual(gaps([said("Sep 2025 – May 2027")]), []);
});

test("a month in the words that may be something else is not used: it is asked for, with their sentence shown", () => {
  for (const [why, words] of Object.entries({
    "a grade as of a month": "GPA 3.8 as of Dec 2025", "an award": "Won a fellowship in May 2027", "an internship": "Intern Jun 2025 - Aug 2025",
    "an activity inside the study": "Dean's list Sep 2026 - May 2027", "an award that is expected": "Expected to receive the award May 2027",
    "a graduation internship": "2027年5月毕业实习", "two possible months": "Expected May 2027 or December 2027",
    "a month the range does not explain": "2025.01 exchange; 2025.09-2027.05; thesis 2027.01", "a start of work": "Started as an assistant in Sep 2025",
    "still going": "Sep 2025 - present",
  })) {
    const facts = [said(words)];
    assert.deepEqual(shown(facts), ["2025", "2027"], why);
    assert.deepEqual(lacking(facts), [[1, ["start", "end"]]], why);
    const [gap] = R.educationGaps(R.asKept(resume(), facts, null), facts);
    assert.equal(gap.kind, "month", why);
    assert.ok(gap.said.includes(words), why);
  }
  // one side plain, the other not
  assert.deepEqual(shown([said("Sep 2025 - May 2027. GPA 3.8 as of Dec 2025")]), ["2025", "May 2027"]);
});

test("the words of something else give no month: another degree, what was done there, a corrected month, \"the year is enough\"", () => {
  const two = [bs(1, { start: "2021", end: "2025", statement: "B.S. in Mathematics at Lakeview University, Sep 2021 - May 2025" }), ms(2, { start: "2025", end: "2027" })];
  assert.deepEqual(shown(two, resume(entry({ fact_ids: [2] }))), ["2025", "2027"]);
  assert.deepEqual(shown([ms(1, { start: "2025", end: "2027" }), lone(2, { statement: "Teaching assistant, graduated in May 2027" , end: "2027" })]).slice(0, 1), ["2025"]);
  assert.deepEqual(shown([said("Sep 2025 – May 2027", { gone_dates: ["2025-09"] })]), ["2025", "May 2027"]);
  assert.deepEqual(shown([said("Sep 2025 – May 2027", { no_dates: ["start", "end"] })]), ["2025", "2027"]);
  assert.deepEqual(shown([said("Sep 2024 - May 2026")]), ["2025", "2027"], "other years than the ones on file");
});

test("the fields come before the words; words that disagree with each other or with the profile give nothing", () => {
  assert.deepEqual(shown([said("Sep 2025 – May 2027", { start: "2025-08" })]), ["Aug 2025", "May 2027"]);
  assert.deepEqual(shown([said("Expected May 2027"), lone(2, { start: "2025", end: "2027" })]), ["2025", "Expected May 2027"]);
  assert.deepEqual(shown([said("Expected May 2027"), F(2, { org: ORG, role: "M.S. in Statistics", statement: "Lakeview University, expected June 2027", end: "2027" })]), ["2025", "Expected 2027"], "no month; their \"expected\" stays");
  assert.deepEqual(shown([said("Expected June 2027")], resume(), who()), ["2025", "Expected 2027"], "the profile says May");
  assert.deepEqual(shown([said("Expected May 2027")], resume(), who()), ["2025", "Expected May 2027"]);
});
