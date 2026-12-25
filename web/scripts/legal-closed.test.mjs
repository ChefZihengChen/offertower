// Third QA round: the exceptions of the legal-question whitelist are removed, signatures and dates are the user's, and topics about
// who the user is (or what work permit they hold) never go to the AI. Everything here is invented. Loads src/lib/form.ts directly.
import assert from "node:assert/strict";
import test from "node:test";
const F = await import("../src/lib/form.ts");

const known = (visa, needs) => F.knownOf({ visa_status: visa, needs_sponsor: needs, resume_header: { name: "Lin Zhou", email: "lin@example.edu" } },
  { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: needs ? "Yes" : "No" });
const NEED = known("f1_opt", true), H1B = known("h1b", true), CITIZEN = known("citizen", false);
const YN = ["Yes", "No"];
const ask = (label, k, { options = YN, section = "", description = "", type, company = "Harborpoint" } = {}) =>
  F.classify([{ id: "q", label, type: type ?? (options.length ? "select" : "text"), required: true, options, section, description }], k, { country: "US", company })[0];
const said = (label, k, o) => { const r = ask(label, k, o); return r.kind === "profile" ? r.value : ""; };

test("a legal yes-or-no question has no option exceptions: only {Yes, No} plus fixed placeholders and a decline", () => {
  for (const options of [["Yes, on my F-1 OPT visa", "Yes, on a green card", "No"], ["Yes, but not on F-1 or H-1B", "Yes, for an O-1", "No, citizen"],
    ["Yes", "No", "Select if you need sponsorship"], ["Yes", "No", "Choose this if on OPT"], ["Yes", "Yes", "No"], ["Y", "N"],
    ["No", "Yes (but I do not want it)"], ["Yes, Netherlands Highly Skilled Migrant Visa", "Yes, F-1 Visa OPT (USA)", "No"]])
    for (const k of [NEED, CITIZEN]) for (const label of ["Will you require sponsorship?", "Are you authorized to work in the US?", "Can you work without sponsorship?"])
      assert.equal(said(label, k, { options }), "", `${label} ${options.join("|")}`);
  for (const options of [["", "Yes", "No"], ["Select", "Yes", "No"], ["Select...", "Yes", "No"], ["Select one", "Yes", "No"], ["Select an option", "Yes", "No"],
    ["Please select", "Yes", "No"], ["Choose one", "Yes", "No"], ["--", "Yes", "No"], ["Yes", "No", "Prefer not to say"], ["Yes", "No", "I don't know"]])
    assert.equal(said("Will you require sponsorship?", CITIZEN, { options }), "No", options.join("|"));
});

test("a section title decides: only fixed harmless titles let a legal question be answered", () => {
  for (const section of ["", "Application questions", "Application Questions", "Additional information", "Additional Information", "Work authorization", "US work authorization", "General", "Questions", "Screening questions"])
    assert.equal(said("Will you require sponsorship?", CITIZEN, { section }), "No", `[${section}]`);
  for (const section of ["Canada applicants", "About your spouse", "For dependents only", "Questions for our Toronto office"])
    for (const label of ["Will you require sponsorship?", "Are you authorized to work in the US?"])
      assert.equal(said(label, CITIZEN, { section }), "", `[${section}] ${label}`);
});

test("'current' means the present only, like 'currently'", () => {
  for (const label of ["Do you need current sponsorship?", "Will you require current visa sponsorship?"]) {
    assert.equal(said(label, H1B), "", label);
    assert.equal(said(label, NEED), /^Will/.test(label) ? "" : "No", label);   // on OPT: no employer sponsors them today; "will you ... current" can be read both ways
    assert.equal(said(label, CITIZEN), "No", label);
  }
  assert.equal(said("Can you work without current sponsorship?", H1B), "");
  assert.equal(said("Can you work without current sponsorship?", NEED), "Yes");
  assert.equal(said("Can you work without current sponsorship?", CITIZEN), "Yes");
  assert.equal(said("Will you require current or future sponsorship?", NEED), "Yes");
});

test("the company in 'require X to commence' is only us / the company / this company / the employer / the job's own company", () => {
  const sentence = (who) => `Will you now or in the future require ${who} to commence ("sponsor") an immigration case in order to employ you?`;
  for (const who of ["us", "our company", "the company", "this company", "the employer", "Harborpoint"]) assert.equal(said(sentence(who), CITIZEN), "No", who);
  for (const who of ["Acme", "Globex Corp", "Nobody", "No one", "Anyone", "Another employer", "Someone", "Your spouse"]) assert.equal(said(sentence(who), CITIZEN), "", who);
  assert.equal(said(sentence("Acme"), CITIZEN, { company: "Acme" }), "No", "Acme is this job's company");
});

test("common positives with a full-time basis, 'at any time in the future' and a closing (H-1B, etc.), with their negations", () => {
  const rows = [
    ["Are you authorized to work in the United States on a full-time basis?", "Yes", "Yes"],
    ["Will you now or at any time in the future require sponsorship?", "Yes", "No"],
    ["Will you require visa sponsorship now or in the future? (H-1B, etc.)", "Yes", "No"],
    ["I will not require sponsorship now or at any time in the future", "No", "Yes"],
    ["I do not require visa sponsorship now or in the future (H-1B, etc.)", "No", "Yes"],
    ["Are you authorized to work in the US without sponsorship now or at any time in the future?", "No", "Yes"],
  ];
  for (const [label, need, no] of rows) { assert.equal(said(label, NEED), need, label); assert.equal(said(label, CITIZEN), no, label); }
});

test("signatures typed in a text box, and dates that go with them, are the user's; plain names and other dates are not", () => {
  const mine = ["Type your legal name", "Type your full name", "Type your name", "Name and date", "Applicant certification", "Signature", "Your signature", "Sign here", "Electronic signature",
    "Date:", "Date today", "Date (mm/dd/yyyy)", "Submission date", "Date submitted", "Today", "Do you accept?", "Agreed?", "Are you OK with us recording the call?",
    "Would you like to join our talent community?", "Please confirm you have reviewed our candidate guide", "Cookies"];
  for (const label of mine) for (const type of ["text", "date"]) assert.equal(ask(label, NEED, { options: [], type }).kind, "consent", `${label} (${type})`);
  assert.equal(ask("Cookies", NEED, { options: ["Allow all", "Reject all"] }).kind, "consent");
  for (const label of ["Full name", "Legal name", "First name", "Last name", "Start date", "Graduation date", "Available from", "Earliest start date"])
    assert.notEqual(ask(label, NEED, { options: [], type: label.includes("date") || label === "Available from" ? "date" : "text" }).kind, "consent", label);
});

test("who the user is never goes to the AI, in any wording, with a list or a text box", () => {
  const topics = ["Are you pregnant?", "Are you over 40?", "What is your age range?", "Are you married?", "Do you have children?", "Are you gay?", "Are you cisgender?",
    "What title do you use (Mr/Ms)?", "Are you Middle Eastern or North African?", "What is your mother tongue?", "Do you have a chronic illness?", "What is your religion?",
    "Are you neurodivergent?", "Are you deaf or hard of hearing?", "Do you have a visual impairment?", "Do you have any physical or mental condition?", "Are you a reservist?",
    "Are you an immigrant?", "What is your national origin?", "What is your ethnic heritage?", "What is your marital status?", "What is your sexual orientation?", "What is your gender identity?"];
  for (const label of topics) for (const options of [YN, []]) {
    const r = ask(label, NEED, { options });
    assert.notEqual(r.kind, "ai", label);
    assert.equal(r.value, "", label);
  }
  for (const label of ["Are you fluent in Spanish?", "Do you speak German?", "Which programming language do you use most?"])
    assert.equal(ask(label, NEED, { options: YN }).kind, "ai", label);
});

test("a work-permit question the rules do not know is the user's, never the AI's", () => {
  for (const label of ["Are you able to work in the United States?", "Are you legally able to work in the US?", "Do you have an EAD?", "Is your I-94 valid?",
    "Are you a permanent US resident?", "Are you a lawful resident?", "Are you a foreign national?", "Are you an international student?",
    "Do you have the documents to prove you can work in the US?", "What is your residency status?", "Will you need help with your I-9?"]) {
    const r = ask(label, NEED);
    assert.notEqual(r.kind, "ai", label);
    assert.equal(r.value, "", label);
  }
  // which status the user holds is the profile's to say (F-1 OPT here), never the AI's
  for (const [label, v] of [["Are you on an F-1?", "Yes"], ["Do you have a STEM extension?", "No"]]) {
    const r = ask(label, NEED);
    assert.equal(r.kind, "profile", label);
    assert.equal(r.value, v, label);
  }
});

test("withCheck marks every answer the AI gave to a question with options, whatever its type, and every checkbox", () => {
  const mark = (type, options) => {
    const r = { id: "q", label: "Preferred office", type, required: true, options, section: "", description: "" };
    return F.withCheck(F.applyModel(F.classify([r], NEED), [{ id: "q", answer: options[0] ?? "NYC" }]))[0].check;
  };
  for (const type of ["select", "multi", "checkbox", "text", "location", "education", "number", "date"]) assert.equal(mark(type, ["NYC", "SF"]), "ai", `${type} with options`);
  assert.equal(mark("checkbox", []), undefined, "a lone checkbox is an agreement: consent, never the AI's");
  // round 5: written text is marked too, with no exception
  assert.equal(mark("text", []), "ai");
  assert.equal(mark("textarea", []), "ai");
});
