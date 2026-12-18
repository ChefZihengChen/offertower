// A company name in a work-authorization or sponsorship sentence takes out the name and NOTHING else: whatever is left (without sponsorship, only
// temporarily, under OPT ...) is judged as it would be beside "this company". The combination test below is the guard: every standard sentence, every
// limiting phrase, several company names and both kinds of people must answer exactly as the same sentence with "this company". Invented names only.
import assert from "node:assert/strict";
import test from "node:test";
const F = await import("../src/lib/form.ts");

const student = F.knownOf({ visa_status: "f1_opt", needs_sponsor: true, resume_header: {} }, { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: "Yes" });
const citizen = F.knownOf({ visa_status: "citizen", needs_sponsor: false, resume_header: {} }, { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: "No" });
const answer = (label, company, k) => {
  const r = F.withCheck(F.classify([{ id: "q", label, type: "select", required: true, options: ["Yes", "No"], section: "", description: "" }], k, { country: "US", company }))[0];
  return r.kind === "profile" ? r.value : "";
};

const TEMPLATES = [
  (c, q) => `Are you authorized to work in the US for ${c}${q}?`,
  (c, q) => `Are you legally authorized to work in the U.S. for ${c}${q}?`,
  (c, q) => `Will you require ${c} to sponsor you${q}?`,
  (c, q) => `Do you require sponsorship for ${c}${q}?`,
  (c, q) => `Will you now or in the future require ${c} to commence an immigration case in order to employ you${q}?`,
  (c, q) => `Will you require sponsorship to work for ${c}${q}?`,
];
const QUALIFIERS = ["", " without sponsorship", " without visa sponsorship", " without requiring sponsorship", " only temporarily", " long term", " under OPT", " using CPT", " until 2030",
  " beyond 2027", " part time", " with sponsorship", " after graduation", " in Toronto", " Toronto", " overseas", " remotely abroad", " no sponsorship", " not", " unless sponsored",
  " permanently", " indefinitely", " without restrictions", " on an H-1B", " now", " starting June", " internship only", " for 2 years", " if hired", " as a contractor", " or your current employer",
  " and your spouse", " never", " no longer"];
// [how the sentence writes the company, the job's company]
const COMPANIES = [["Acme", "Acme"], ["Acme, Inc.", "Acme"], ["Brightwater Labs", "Brightwater"], ["Brightwater", "Brightwater Labs"], ["Goldman Sachs & Co. LLC", "Goldman Sachs"], ["Goldman Sachs", "Goldman Sachs"]];

test("a company name changes nothing: the answer is the one given when the sentence says 'this company'", () => {
  assert.ok(QUALIFIERS.length >= 25);
  let compared = 0, answered = 0;
  for (const make of TEMPLATES) for (const q of QUALIFIERS) for (const [written, company] of COMPANIES) for (const k of [student, citizen]) {
    const plain = answer(make("this company", q), company, k);
    const named = answer(make(written, q), company, k);
    assert.equal(named, plain, `${make(written, q)} [job: ${company}]`);
    compared++; if (plain) answered++;
  }
  assert.ok(answered > 100, `the comparison is not empty (${answered} of ${compared} answered)`);
});

test("the sentences QA found: the limiting phrase after the company is not swallowed", () => {
  const n = (label, company = "Acme") => [answer(label, company, student), answer(label, company, citizen)];
  assert.deepEqual(n("Are you legally authorized to work in the U.S. for Acme without sponsorship?"), ["No", "Yes"]);
  assert.deepEqual(n("Are you authorized to work in the US for Acme without visa sponsorship?"), ["No", "Yes"]);
  assert.deepEqual(n("Are you eligible to work for Acme without requiring sponsorship?"), ["No", "Yes"]);
  assert.deepEqual(n("Are you legally authorized to work in the United States for Goldman Sachs without sponsorship?", "Goldman Sachs"), ["No", "Yes"]);
  for (const tail of ["only temporarily", "long term", "under OPT", "until 2030", "part time", "with sponsorship", "after graduation", "Toronto", "overseas"])
    assert.deepEqual(n(`Are you authorized to work for Acme ${tail}?`), ["", ""], tail);
});

test("a company whose name is an ordinary word is never taken out of a sentence", () => {
  for (const [label, company] of [["Will you need sponsorship for family members?", "Family"], ["Will you need sponsorship for your spouse?", "Your"],
    ["Will you require sponsorship for dependents?", "Dependents"], ["Do you require sponsorship for no sponsorship?", "No Sponsorship"], ["Will you require not to be sponsored?", "Not"]])
    assert.deepEqual([answer(label, company, student), answer(label, company, citizen)], ["", ""], label);
});

test("the usual titles that were left empty are filled", () => {
  const known = { ...F.knownOf({ visa_status: "f1_opt", needs_sponsor: true, resume_header: { name: "Lin Zhou", email: "lin@example.edu", phone: "617-555-0100", location: "Boston, MA",
    website: "lin.example.com" } }, { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: "Yes" }), school: "Lakeview University", voluntary: {} };
  for (const label of ["First Name (Preferred)", "Email Address (Primary)", "Home phone", "Daytime phone number", "Personal Website / Portfolio", "College/University", "City, State, Country"]) {
    const r = F.classify([{ id: "question_1", label, type: "text", required: true, options: [], section: "", description: "" }], known, { country: "US", company: "Acme" })[0];
    assert.equal(r.kind, "profile", label);
    assert.ok(r.value, label);
  }
});
