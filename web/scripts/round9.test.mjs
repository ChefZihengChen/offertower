// The job's company in a sponsorship sentence is matched loosely but safely (sameCompany): the same name without punctuation or a legal ending, a
// short name against a longer one that starts with it, and nothing that points at somebody else. A sponsorship sentence that is still not known
// goes to the user with the legal note, never with the voluntary-disclosure note. Everything here is invented. Loads src/lib/form.ts directly.
import assert from "node:assert/strict";
import test from "node:test";
const F = await import("../src/lib/form.ts");

const citizen = F.knownOf({ visa_status: "citizen", needs_sponsor: false, resume_header: {} }, { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: "No" });
const student = F.knownOf({ visa_status: "f1_opt", needs_sponsor: true, resume_header: {} }, { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: "Yes" });
const cls = (label, company, k = student) => F.withCheck(F.classify([{ id: "question_1", label, type: "select", required: true, options: ["Yes", "No"], section: "", description: "" }], k,
  { country: "US", company }))[0];
const sentence = (who) => `Will you now or in the future require ${who} to commence an immigration case in order to employ you?`;

test("sameCompany: the rules, one by one", () => {
  // [the name as the sentence writes it, the job's company]
  const same = [["Brightwater Labs", "Brightwater Labs"], ["Brightwater Labs Inc.", "Brightwater Labs"], ["Acme, Inc", "ACME"], ["Acme LLC", "Acme Corp"], ["Brightwater", "Brightwater Labs"],
    ["Brightwater Labs", "Brightwater"], ["Acme Capital", "Acme"], ["Goldman Sachs & Co. LLC", "Goldman Sachs"], ["Goldman Sachs", "Goldman Sachs"], ["O'Neil Group", "ONeil Group Ltd"],
    ["Acme Technologies Group", "Acme"]];
  const different = [["Acme", "Brightwater Labs"], ["your current employer", "Acme"], ["not Acme", "Acme"], ["Acme or your current employer", "Acme"], ["Acme and Globex", "Acme"],
    ["Acme Former Client", "Acme"], ["Acme Alpha Beta Gamma", "Acme"], ["First Republic", "First"], ["First", "First Republic"], ["The", "The Trade Desk"], ["Ab", "Ab Systems"],
    ["General Motors", "General"], ["Acme", ""], ["", "Acme"], ["Brightwater Other", "Brightwater"], ["Brightwater Current", "Brightwater"], ["Acme Customer", "Acme"],
    ["Acme without sponsorship", "Acme"], ["Acme only temporarily", "Acme"], ["Acme Toronto", "Acme"], ["Acme Labs Capital Group", "Acme"],
    // a company whose "name" is an ordinary word or holds one: nothing is replaced
    ["family", "Family"], ["your", "Your"], ["dependents", "Dependents"], ["no sponsorship", "No Sponsorship"], ["not", "Not"], ["visa services", "Visa Services"], ["sponsor", "Sponsor"]];
  for (const [a, b] of same) assert.equal(F.sameCompany(a, b), true, `${a} / ${b}`);
  for (const [a, b] of different) assert.equal(F.sameCompany(a, b), false, `${a} / ${b}`);
});

test("the standard sentence is answered when the job's company is written differently in the question", () => {
  for (const [who, company] of [["Brightwater Labs", "Brightwater"], ["Brightwater", "Brightwater Labs"], ["Brightwater Labs, Inc.", "Brightwater Labs"], ["Brightwater Labs", "Brightwater Labs Inc"],
    ["Brightwater Labs", "Brightwater Labs"], ["the company", "Brightwater Labs"]]) {
    assert.equal(cls(sentence(who), company).value, "Yes", `${who} / ${company}`);
    assert.equal(cls(sentence(who), company, citizen).value, "No", `${who} / ${company}`);
  }
  for (const label of ["Do you require sponsorship for Brightwater Labs?", "Will you require visa sponsorship for Brightwater Labs Inc.?"])
    assert.equal(cls(label, "Brightwater").value, "Yes", label);
});

test("another company, your current employer, or a sentence that points at somebody else stays with the user, with the legal note", () => {
  for (const who of ["Globex", "your current employer", "not Brightwater", "Brightwater or your current employer", "Brightwater and your former employer", "your spouse", "Other Employers"]) {
    for (const k of [student, citizen]) {
      const r = cls(sentence(who), "Brightwater Labs", k);
      assert.equal(r.value, "", who);
      assert.equal(r.kind, "user", who);
      assert.notEqual(r.hint?.code, "voluntary_option", `${who}: the voluntary note`);
      assert.equal(r.hint?.code, "legal", who);
    }
  }
  // a question about who the user is keeps the voluntary note
  for (const label of ["Are you an immigrant?", "When did you immigrate to the United States?", "Where were you born?"])
    assert.equal(cls(label, "Brightwater").hint?.code, "voluntary_option", label);
});
