// Work-authorization and sponsorship questions (src/lib/form.ts): a question is answered only when its whole sentence is a
// known one, so every answer is either right or empty and never the opposite. The table is shared with the extension's tests:
// fixtures/legal-questions.json, [{label, options?, description?, expect: {need_sponsor, no_sponsor}}], where expect is the
// right answer ("Yes", "No" or "" for "must stay empty") for a person who needs sponsorship (F-1 OPT, who may work today) and for one
// who does not (a citizen). Everyone here is invented.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
const F = await import("../src/lib/form.ts");

const TABLE = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures", "legal-questions.json"), "utf8"));
const known = (visa, needs) => F.knownOf({ visa_status: visa, needs_sponsor: needs, resume_header: {} },
  { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: needs ? "Yes" : "No" });
const PEOPLE = [["need_sponsor", known("f1_opt", true)], ["no_sponsor", known("citizen", false)]];

/** What the form would fill: "Yes", "No", "" (left to the user), or the option's own text when it is neither. */
function filled(row, k) {
  const options = row.options ?? ["Yes", "No"];
  const q = F.classify([{ id: "q1", label: row.label, type: options.length ? "select" : "text", required: true, options, section: row.section ?? "", description: row.description ?? "" }], k, { country: "US", company: row.company ?? "" })[0];
  if (q.kind !== "profile" || !q.value) return "";
  const v = q.value.toLowerCase();
  return v.startsWith("yes") ? "Yes" : v.startsWith("no") ? "No" : `?${q.value}`;
}

test("every legal question in the table is answered rightly or left empty, never the opposite", () => {
  assert.ok(TABLE.length >= 150, `the table has ${TABLE.length} rows`);
  const count = { right: 0, empty: 0, wrong: 0 };
  const wrong = [];
  for (const row of TABLE) for (const [who, k] of PEOPLE) {
    const want = row.expect[who], got = filled(row, k);
    if (got === "") count.empty++;
    else if (got === want) count.right++;
    else { count.wrong++; wrong.push(`${who}: "${row.label}" ${JSON.stringify(row.options ?? "")} -> ${got}, right is ${want || "empty"}`); }
  }
  assert.deepEqual(wrong, [], wrong.join("\n"));
  assert.equal(count.wrong, 0);
  // not everything may have gone empty: the plain questions people meet on real forms are still answered
  assert.ok(count.right >= 100, `answered rightly: ${count.right}`);
  if (process.env.OJ_TEST_VERBOSE) console.log(count);
});

test("the plain questions of real forms are still answered", () => {
  const plain = [
    ["Are you legally authorized to work in the United States?", "Yes", "Yes"],
    ["Will you now or in the future require visa sponsorship?", "Yes", "No"],
    ["Are you able to work in the US without requiring sponsorship?", "No", "Yes"],
    ["Do you require sponsorship?", "Yes", "No"],
    ["Are you authorized to work in the United States without sponsorship now or in the future?", "No", "Yes"],
    ["Are you a U.S. citizen or permanent resident?", "No", "Yes"],
  ];
  for (const [label, need, no] of plain) {
    assert.equal(filled({ label }, PEOPLE[0][1]), need, label);
    assert.equal(filled({ label }, PEOPLE[1][1]), no, label);
  }
});

// The standard wordings of real forms: every one must be answered (rightly) for both people, so the rules cannot be tightened
// into a form that leaves the common questions empty. [label, F-1 needing sponsorship, citizen]; "No|" also allows empty.
const STANDARD = [
  ["Are you legally authorized to work in the United States?", "Yes", "Yes"], ["Are you currently authorized to work in the United States?", "Yes", "Yes"],
  ["Are you authorized to work lawfully in the United States?", "Yes", "Yes"], ["Are you eligible to work in the United States?", "Yes", "Yes"],
  ["Do you have the legal right to work in the United States?", "Yes", "Yes"], ["Do you have legal authorization to work in the United States?", "Yes", "Yes"],
  ["Are you legally authorized to work in the country in which you are applying?", "Yes", "Yes"], ["Are you legally authorized to work in the country where this job is located?", "Yes", "Yes"],
  ["Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status)?", "Yes", "No"],
  ["Will you now or in the future require sponsorship for employment visa status?", "Yes", "No"], ["Will you now, or in the future, require visa sponsorship?", "Yes", "No"],
  ["Do you now or will you in the future require sponsorship for a work visa?", "Yes", "No"],
  ["Do you now, or will you in the future, require immigration sponsorship for work authorization (e.g., H-1B)?", "Yes", "No"],
  ["Will you now or in the future require Acme to commence (\"sponsor\") an immigration case in order to employ you?", "Yes", "No"],
  ["Will you now or in the future require visa sponsorship to continue working in the United States?", "Yes", "No"], ["Do you require visa sponsorship?", "Yes", "No"],
  ["Do you require sponsorship to work in the U.S.?", "Yes", "No"], ["Will you require sponsorship for a work visa now or in the future?", "Yes", "No"],
  ["Do you need sponsorship now or in the future to work in the US?", "Yes", "No"], ["Are you able to work in the United States without sponsorship now or in the future?", "No", "Yes"],
  ["Are you legally authorized to work in the United States without sponsorship?", "No", "Yes"],
  ["Will you now or in the future require employer sponsorship (e.g. H-1B, TN, O-1) to work legally in the United States?", "Yes", "No"],
  ["Are you legally authorized to work in the United States for any employer?", "", "Yes"],
];
test("the standard wordings are all answered, rightly, for a person who needs sponsorship and for one who does not", () => {
  assert.equal(STANDARD.length, 23);
  const inTable = new Set(TABLE.map((r) => r.label));
  for (const [label, need, no] of STANDARD) {
    assert.ok(inTable.has(label), `in the shared table: ${label}`);
    // "for any employer" is left empty for a student on OPT-like status by design (the user decides); the others are answered
    const company = /Acme/.test(label) ? "Acme" : "";
    if (need) assert.equal(filled({ label, company }, PEOPLE[0][1]), need, `needs sponsorship: ${label}`);
    assert.equal(filled({ label, company }, PEOPLE[1][1]), no, `citizen: ${label}`);
  }
});

test("a bracket with anything but visa names or a form hint keeps the question the user's", () => {
  for (const label of ["Will you require sponsorship (e.g., if you are on OPT)?", "Will you require sponsorship (not H-1B)?", "Will you require sponsorship (unless you hold a green card)?"])
    for (const [, k] of PEOPLE) assert.equal(filled({ label }, k), "", label);
  // only an e.g. list of visa names (or the visa words that stand just before it) can be dropped; "select one", "required", "no" cannot
  for (const label of ["Will you require sponsorship (e.g. H-1B, TN, O-1)?", "Will you require sponsorship (such as H-1B)?", "Will you require employment visa sponsorship (employment visa)?"])
    assert.equal(filled({ label }, PEOPLE[1][1]), "No", label);
  for (const label of ["Will you require sponsorship (select one)?", "Will you require sponsorship (required)?", "Will you require sponsorship (no visa required)?", "Will you require sponsorship (H-1B)?"])
    for (const [, k] of PEOPLE) assert.equal(filled({ label }, k), "", label);
});

test("a yes-or-no legal question is answered only when the list is exactly Yes and No", () => {
  const p = PEOPLE[1][1];
  assert.equal(filled({ label: "Will you require sponsorship?", options: ["Select...", "Yes", "No", "Prefer not to answer"] }, p), "No");
  assert.equal(filled({ label: "Will you require sponsorship?", options: ["Yes", "No", "I don't know"] }, p), "No");
  for (const options of [["Yes", "No", "Not applicable"], ["Yes", "Yes, in the future", "No"], ["Yes", "No, I am a citizen"], ["Yes", "No", "No, I am a citizen"], ["Yes"], ["No"], ["Yes, I will", "No, I will not"]])
    assert.equal(filled({ label: "Will you require sponsorship?", options }, p), "", options.join("|"));
});

test("only a plain form hint under the question leaves it as asked", () => {
  const p = PEOPLE[1][1];
  for (const description of ["Select one", "This question is required", "Required"]) assert.equal(filled({ label: "Will you require sponsorship?", description }, p), "No", description);
  for (const description of ["Enter the opposite of your visa need", "This refers to your spouse", "For our Toronto office", "Today only", "Yes means you do"])
    assert.equal(filled({ label: "Will you require sponsorship?", description }, p), "", description);
});

test("the company in 'require <company> to sponsor' is the company, not anyone", () => {
  const p = PEOPLE[1][1];
  const sentence = (who) => `Will you now or in the future require ${who} to commence ("sponsor") an immigration case in order to employ you?`;
  for (const co of ["the company", "us", "our company", "this company", "the employer"]) assert.equal(filled({ label: sentence(co) }, p), "No", co);
  // a name counts only when it is this job's own company (the row carries it as "company"); no other name does
  for (const co of ["Acme", "Globex Corp"]) {
    assert.equal(filled({ label: sentence(co), company: co }, p), "No", `${co} as the job's company`);
    assert.equal(filled({ label: sentence(co) }, p), "", `${co} with no company given`);
  }
  for (const who of ["Nobody", "No one", "Anyone", "Another employer", "Someone", "Your spouse", "any company", "Your"])
    assert.equal(filled({ label: sentence(who) }, p), "", who);
});

test("the time a question asks about decides who can be answered for", () => {
  const need = PEOPLE[0][1], no = PEOPLE[1][1], h1b = known("h1b", true);
  // present only: the profile's "needs sponsorship (now or later)" cannot answer, except on F-1 with permission to work: the OPT or CPT is
  // the permission, so no employer sponsors them today; "no need" can
  for (const label of ["Do you currently require sponsorship?", "Do you require sponsorship at this time?", "Do you need sponsorship right now?"]) {
    assert.equal(filled({ label }, h1b), "", label);
    assert.equal(filled({ label }, need), "No", label);
    assert.equal(filled({ label }, no), "No", label);
  }
  for (const label of ["Are you currently able to work in the US without sponsorship?", "I do not currently require sponsorship"]) {
    assert.equal(filled({ label }, h1b), "", label);
    assert.equal(filled({ label }, need), "Yes", label);
    assert.equal(filled({ label }, no), "Yes", label);
  }
  // future only authorization: only for those with no end date
  assert.equal(filled({ label: "Are you authorized to work in the US in the future?" }, need), "");
  assert.equal(filled({ label: "Are you authorized to work in the US in the future?" }, no), "Yes");
  // unchanged: now or in the future, and "currently authorized"
  assert.equal(filled({ label: "Will you now or in the future require sponsorship?" }, need), "Yes");
  assert.equal(filled({ label: "Are you currently authorized to work in the US?" }, need), "Yes");
});

test("new standard sentences: sponsor you for a work visa, and an immigration-related employment benefit", () => {
  for (const label of ["Will you require the company to sponsor you for a work visa?", "Will you now or in the future require sponsorship for an immigration-related employment benefit?", "Are you at least 18 and authorized to work in the US?"]) {
    const expectNeed = /authorized/.test(label) ? "Yes" : "Yes", expectNo = /authorized/.test(label) ? "Yes" : "No";
    assert.equal(filled({ label }, PEOPLE[0][1]), expectNeed, label);
    assert.equal(filled({ label }, PEOPLE[1][1]), expectNo, label);
  }
});

test("an option that says more than Yes or No is not picked, and a text box gets a Yes only for a yes-or-no question", () => {
  const k = PEOPLE[1][1];
  assert.equal(filled({ label: "Will you require sponsorship?", options: ["Yes, I can work without sponsorship", "No, I need sponsorship"] }, k), "");
  assert.equal(filled({ label: "Will you require sponsorship?", options: ["Yes, I will require sponsorship", "No, I will not"] }, k), "", "Yes / No with words after it is a third meaning: the user's");
  assert.equal(filled({ label: "Will you require sponsorship?", options: [] }, k), "No");   // a text box, but the sentence itself is yes-or-no
  assert.equal(filled({ label: "I do not require sponsorship", options: [] }, k), "", "a statement in a text box is not a yes-or-no question");
});

test("Ashby / Greenhouse wordings of the sponsorship question: 'in order to continue employment', 'sponsorship or support', quotes, 'work for us'", () => {
  const same = [
    "Will you now, or in the future, require visa sponsorship in order to continue employment?",
    "Will you now or in the future require visa sponsorship in order to continue employment?",
    "Will you now or in the future require \"sponsorship or support for an immigration-related employment benefit\"?",
    "Will you now or in the future require 'sponsorship or support for an immigration-related employment benefit'?",
    "Will you now, or in the future, require sponsorship for employment visa status (e.g. H-1B visa status)?",
    "Will you require sponsorship to work for us?",
  ];
  for (const label of same) {
    assert.equal(filled({ label }, PEOPLE[0][1]), "Yes", label);
    assert.equal(filled({ label }, PEOPLE[1][1]), "No", label);
  }
  // not a sponsorship question of the user, or a negative: stays the user's
  for (const label of ["Do you sponsor visas?", "Are you willing to sponsor a teammate's visa?", "Will you need a visa?",
    "Will you not require visa sponsorship in order to continue employment?", "Do you have a sponsor?"]) {
    assert.equal(filled({ label }, PEOPLE[0][1]), "", label);
    assert.equal(filled({ label }, PEOPLE[1][1]), "", label);
  }
  for (const label of ["Are you legally authorized to work in the United States?", "Do you have work authorization in the United States?", "Are you legally eligible to work in the country where this job is located?"]) {
    assert.equal(filled({ label }, PEOPLE[0][1]), "Yes", label);
  }
});
