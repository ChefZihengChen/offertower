// Agreements and signatures are the user's own; voluntary self-identification answers only for questions that ask who the user is.
// Everything here is invented. Loads src/lib/form.ts directly (no network, no server).
import assert from "node:assert/strict";
import test from "node:test";
const F = await import("../src/lib/form.ts");

const known = F.knownOf({ visa_status: "f1_opt", needs_sponsor: true, resume_header: { name: "Lin Zhou", email: "lin@example.edu" } },
  { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: "Yes" });
const one = (label, options, k = known, extra = {}) =>
  F.classify([{ id: "q1", label, type: options.length ? "select" : "text", required: true, options, section: "", description: "", ...extra }], k, { country: "US" })[0];

test("an agreement, an opt-in or a signature is never answered by the AI or the profile", () => {
  const consent = [
    ["Do you agree to our Terms of Service?", ["Yes", "No"]], ["Do you agree to receive SMS messages?", ["Yes", "No"]],
    ["I have read the candidate privacy statement", ["Yes"]], ["I accept", ["Yes"]], ["Do you accept the terms of use?", ["Yes", "No"]],
    ["Opt in to receive text messages", ["Yes"]], ["Please check the box to opt in to text messages", ["Yes", "No"]], ["Signature", []],
    ["Type your full name to sign", []], ["Please sign here", []], ["Full name (as electronic signature)", []], ["I agree to the arbitration agreement", ["Yes", "No"]],
    ["Do you authorize us to contact your current employer?", ["Yes", "No"]], ["I have read and understood the AI usage policy", ["Yes", "No"]],
    ["Are the statements above true and complete?", ["Yes", "No"]], ["Do you consent to SMS?", ["Yes", "No"]],
  ];
  for (const [label, options] of consent) assert.equal(one(label, options).kind, "consent", label);
  // the date beside a signature is part of signing; dates with a meaning of their own are not
  for (const label of ["Today's Date", "Date signed", "Signature date", "Date of signature", "Date"]) assert.equal(one(label, [], known, { type: "date" }).kind, "consent", label);
  for (const label of ["When can you start?", "Graduation date", "Start date", "Date of birth"]) assert.notEqual(one(label, [], known, { type: "date" }).kind, "consent", label);
  // ordinary questions that only sound alike stay ordinary
  for (const [label, options] of [["Would you like to opt in to our talent newsletter?", ["Yes", "No"]], ["Would you accept relocation?", ["Yes", "No"]],
    ["Do you have experience with sign language?", ["Yes", "No"]], ["Are you willing to undergo a background check?", ["Yes", "No"]]])
    assert.notEqual(one(label, options).kind, "consent", label);
  assert.equal(one("Are you authorized to work in the United States?", ["Yes", "No"]).kind, "profile", "work authorization is not an agreement");
  assert.equal(F.isConsentQuestion({ label: "Please sign here", type: "text", options: [], section: "" }), true);
});

test("an answer the AI hands in for an agreement, a signature or a legal question is refused", () => {
  const qs = F.classify([
    { id: "a", label: "Do you agree to our Terms of Service?", type: "select", required: true, options: ["Yes", "No"], section: "", description: "" },
    { id: "b", label: "Type your full name to sign", type: "text", required: true, options: [], section: "", description: "" },
    { id: "c", label: "Do you require no sponsorship or visa support at all in the future?", type: "select", required: true, options: ["Yes", "No"], section: "", description: "" },
    { id: "d", label: "Do you identify as Black or African American?", type: "select", required: true, options: ["Yes", "No"], section: "", description: "" },
    { id: "e", label: "Why do you want to join us?", type: "textarea", required: true, options: [], section: "", description: "" },
  ], known, { country: "US" });
  const tools = { numbersIn: () => [], skillsIn: () => [] };
  const facts = [{ id: 1, kind: "education", content: { statement: "Studied business analytics at Lakeview University." } }];
  const out = F.checkDrafts(qs, ["a", "b", "c", "d"].map((id) => ({ id, answer: id === "b" ? "Lin Zhou" : "Yes", fact_ids: [1] })), facts, tools, "Lin Zhou");
  assert.ok(out[0].problem && out[1].problem, "the agreement and the signature are refused");
  assert.ok(out[3].problem, "a self-identification question is refused");
  // a work-authorization question the rules left to the user is refused too
  const legal = F.classify([{ id: "l", label: "Will you require sponsorship?", type: "select", required: true, options: ["Yes", "No"], section: "", description: "Select Yes if you need sponsorship" }], known, { country: "US" });
  assert.equal(legal[0].kind, "user");
  assert.ok(F.checkDrafts(legal, [{ id: "l", answer: "Yes", fact_ids: [1] }], facts, tools)[0].problem, "refused");
});

test("voluntary answers only for questions about the user's own identity", () => {
  const vol = (o) => ({ ...known, voluntary: { gender: "decline", race: "decline", hispanic: "decline", veteran: "decline", disability: "decline", ...o } });
  const D = "I don't wish to answer";
  const got = (label, options, o) => { const r = one(label, options, vol(o)); return r.kind === "profile" ? r.value : ""; };
  // someone else, or work: never from the profile
  assert.equal(got("Are you the spouse of a protected veteran?", ["Yes", "No", D], { veteran: "no" }), "");
  assert.equal(got("Do you care for someone with a disability?", ["Yes", "No", D], { disability: "yes" }), "");
  assert.equal(got("Do you have experience with disability services?", ["Yes", "No"], { disability: "yes" }), "");
  assert.equal(got("Do you have experience working with veterans?", ["Yes", "No"], { veteran: "no" }), "");
  // asked backwards
  assert.equal(got("Are you without a disability?", ["Yes", "No", D], { disability: "no" }), "");
  assert.equal(got("Are you not Hispanic or Latino?", ["Yes", "No", D], { hispanic: "no" }), "");
  // Asian is not Asian Indian, and the answer "no" is not "a veteran, but not a protected veteran"
  assert.equal(got("Race", ["Asian Indian", "Chinese", "White", D], { race: "asian" }), "");
  assert.equal(got("Race", ["Asian Indian", "Black", "White", D], { race: "asian" }), "");
  assert.equal(got("Race", ["Asian", "White", D], { race: "asian" }), "Asian");
  assert.equal(got("Veteran Status", ["I am a veteran, but not a protected veteran", "I am not a veteran", D], { veteran: "no" }), "I am not a veteran");
  assert.equal(got("Veteran Status", ["I am a veteran, but not a protected veteran", "I identify as protected veteran", D], { veteran: "no" }), "");
  // the plain ones still work
  assert.equal(got("Gender", ["Male", "Female", D], { gender: "male" }), "Male");
  assert.equal(got("Are you Hispanic/Latino?", ["Yes", "No", D], { hispanic: "no" }), "No");
  // one group asked as yes or no, or any wording that is not a standard one: never the AI's and never Yes or No from the profile. "I don't wish to
  // answer" when the list has it and the user set no answer of their own on that subject; the user's otherwise
  for (const label of ["Do you identify as Black or African American?", "Do you identify as a person of color?", "Are you Asian?", "Are you of Asian descent?",
    "Are you Native American?", "Are you female?", "Are you a man?", "Are you a woman in tech?", "Is your manager female?", "Are you Hispanic, and if so which origin?",
    "Are you a disabled veteran?", "Are you a recently separated veteran?", "Are you married to a veteran?", "Is your race other than Asian?"]) {
    for (const o of [["Yes", "No", D], ["Yes", "No"]]) for (const p of [{}, { race: "asian", gender: "female" }]) {
      const r = one(label, o, vol(p)), about = /black|colou?r|asian|native|female|\bman\b|woman|hispanic|race/i.test(label) && !/hispanic/i.test(label);
      const declines = o.includes(D) && !(p.race && about);
      assert.equal(r.kind, declines ? "profile" : "user", label);
      assert.equal(r.value, declines ? D : "", label);
    }
  }
  // a race list with a group outside the US equal-employment categories: no option for the profile's one answer
  for (const list of [["South Asian", "East Asian", "White", D], ["Asian", "Hmong", "White", D], ["Asian", "Taiwanese", "White", D], ["Asian", "Middle Eastern or North African", "White", D]])
    assert.equal(got("Race", list, { race: "asian" }), "", list.join());
  assert.equal(got("Race", ["Asian", "White", "Black or African American", "Two or more races", D], { race: "asian" }), "Asian");
  // the standard wordings still answer
  assert.equal(got("Veteran Status", ["Yes", "No", D], { veteran: "no" }), "No");
  assert.equal(got("Disability Status", ["Yes, I have a disability", "No, I do not have a disability", D], { disability: "no" }), "No, I do not have a disability");
  assert.equal(got("Are you Hispanic or Latino?", ["Yes", "No", D], { hispanic: "no" }), "No");
});

test("every answer the AI made is marked check: ai, written text included (round 5)", () => {
  const opts = (type, options) => ({ id: "q", label: "Which office do you prefer?", type, required: true, options, section: "", description: "" });
  const mark = (r, answer) => F.withCheck(F.applyModel(F.classify([r], known), [{ id: "q", answer }]))[0];
  assert.equal(mark(opts("select", ["NYC", "SF"]), "NYC").check, "ai");
  assert.equal(mark(opts("multi", ["NYC", "SF"]), "NYC").check, "ai");
  assert.equal(mark(opts("text", []), "NYC").check, "ai");
});

test("agreements judged by title, options and note together; skills and past facts are not agreements", () => {
  const YN = ["Yes", "No"];
  const agree = [
    ["Do you agree?", YN], ["I have reviewed the Code of Conduct", ["Yes"]], ["By continuing you permit us to store your profile", ["OK"]],
    ["May we text you about this role?", YN], ["Can we keep your resume on file for future openings?", YN], ["Subscribe to job alerts", ["Yes"]],
    ["Initials", []], ["Print your name below", []], ["Today's date (MM/DD/YYYY)", []], ["Date of application", []], ["Current date", []], ["Enter today's date", []],
    ["Information provided is truthful", ["True", "False"]], ["Do you allow us to process your personal data?", YN], ["Mutual NDA", ["Agreed"]],
    ["Arbitration", ["I agree", "I disagree"]], ["Privacy", ["I have read and accept"]], ["Data retention", ["I consent", "I do not consent"]],
    ["Candidate acknowledgment", ["Acknowledge"]], ["SMS opt-in", YN], ["Do you agree to our use of AI in hiring?", YN], ["Waiver", ["I waive"]],
    ["Do you waive your right to review references?", YN], ["Certification", ["I certify"]],
    // the title says nothing; the options or the note do
    ["Policy update", ["I agree", "I do not agree"]], ["Statement", ["Yes"]], ["Please confirm", ["I acknowledge"]],
  ];
  for (const [label, options] of agree) assert.equal(one(label, options).kind, "consent", label);
  assert.equal(one("Notice", YN, known, { description: "By selecting Yes you consent to the processing of your data." }).kind, "consent");
  assert.equal(one("Tick to continue", ["Yes"], known, { type: "checkbox" }).kind, "consent", "a single tickable item");
  for (const [label, options] of [["Do you hold a certification in Tableau?", YN], ["List any certifications", []], ["Have you read our engineering blog?", YN],
    ["Do you have experience with e-signature products?", YN], ["Have you signed a lease in NYC?", YN], ["Start date", []], ["Graduation date", []],
    ["Would you accept relocation?", YN], ["Do you agree to work on-site?", YN]])
    assert.notEqual(one(label, options).kind, "consent", label);
});
