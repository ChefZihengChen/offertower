// The product owner's round of 2026-12-21 (form filling): work authorization and sponsorship by the profile whatever the wording, an AI that only says what a
// question asks, "worked here before" from the facts, voluntary questions declined, 18 and where the user lives, the cover letter's box.
// Made-up people and companies only: node --test scripts/
import assert from "node:assert/strict";
import test from "node:test";
const F = await import("../src/lib/form.ts");
const { VOLUNTARY_DEFAULTS } = await import("../src/lib/voluntary.ts");

const YN = ["Yes", "No"], D = "I prefer not to answer";
const profile = (visa, need, auth, vol = {}) => ({ ...F.knownOf({ resume_header: { name: "Lin Zhou", email: "lin@example.edu", phone: "617 555 0123", location: "Boston, MA" }, school: "Lakeview University", visa_status: visa, needs_sponsor: need },
  { degree: "Master's", grad: "May 2027", authorized: auth, sponsor: need === true ? "Yes" : need === false ? "No" : "", salary: "" }), voluntary: { ...VOLUNTARY_DEFAULTS, ...vol } });
const needs = profile("f1_opt", true, "Yes"), needsNot = profile("green_card", false, "Yes"), unset = profile(null, null, "");
const ORGS = [{ name: "Brightwater Labs", kind: "experience", now: false }];
const ask = (label, k, o = {}, c = {}) => F.withCheck(F.classify([{ id: "q", label, type: "select", required: true, options: YN, section: "", description: "", ...o }], k, { company: "Angi", country: "US", orgs: ORGS, ...c }))[0];
/** [needs sponsorship, needs none, nothing in the profile]: the value, or "user" */
const three = (label, o, c) => [needs, needsNot, unset].map((k) => { const x = ask(label, k, o, c); assert.notEqual(x.kind, "ai", label); return x.value || x.kind; });

test("the four questions of the task, for each of the three profiles", () => {
  assert.deepEqual(three("Are you legally authorized to work in the US today?"), ["Yes", "Yes", "user"]);
  assert.deepEqual(three("Will you now, or in the future, require visa sponsorship in order to continue employment?"), ["Yes", "No", "user"]);
  assert.deepEqual(three("Have you previously been employed by Angi or any of its subsidiaries?"), ["No", "No", "No"]);
  assert.deepEqual(three("Which of the following communities do you belong to? Please select all that apply.", { type: "multi", options: ["Asian", "LGBTQ+", "Veteran", D] }), [D, D, D]);
  for (const [label, check, o] of [["Are you legally authorized to work in the US today?", "legal"], ["Will you now, or in the future, require visa sponsorship in order to continue employment?", "legal"],
    ["Have you previously been employed by Angi or any of its subsidiaries?", "facts"], ["Which of the following communities do you belong to? Please select all that apply.", "voluntary", { type: "multi", options: ["Asian", D] }]])
    assert.equal(ask(label, needs, o).check, check, label);
});

test("the same two questions in other words are answered from the profile", () => {
  for (const label of ["As of today, are you authorized to work in the United States?", "Are you currently authorized to work in the US?", "At this time, are you legally authorized to work in the United States?"])
    assert.deepEqual(three(label), ["Yes", "Yes", "user"], label);
  for (const label of ["Will you require sponsorship at this time or in the future?", "Will you ever require sponsorship?", "Will you require visa sponsorship if hired?", "Will you require visa sponsorship to extend your current work authorization?",
    "Will you now or in the future require Angi to sponsor an immigration case in order to employ you?", "Do you now or in the future require immigration sponsorship in order to continue your employment with Angi?",
    "Will you, now or in the future, need sponsorship from an employer to obtain, extend or renew your authorization to work in the United States?"])
    assert.deepEqual(three(label), ["Yes", "No", "user"], label);
});

test("turned round, or two questions in one: never filled the wrong way", () => {
  for (const label of ["Are you not authorized to work in the US?", "Are you authorized to work in the US and will you require sponsorship?", "Are you legally authorized to work in the US today and not require sponsorship?",
    "Is there anything preventing you from working legally in the US today?", "Do you need no sponsorship to work here today?", "Will you require sponsorship for your spouse today?"])
    assert.deepEqual(three(label), ["user", "user", "user"], label);
  assert.deepEqual(three("Are you authorized to work in the US today without sponsorship, now or in the future?"), ["No", "Yes", "user"]);
  // "today" alone: someone on OPT needs none today (yellow, with the reason); on any other status "needs sponsorship" is now or later, so it is the user's
  const today = "Do you require sponsorship to work in the US today?";
  const now = ask(today, needs), h1b = ask(today, profile("h1b", true, "Yes"));
  assert.deepEqual([now.value, now.check, now.hint.code], ["No", "legal", "f1_now"]);
  assert.deepEqual([h1b.kind, h1b.hint.code], ["user", "sponsor_now"]);
  assert.equal(ask("Do you require sponsorship to work in the US today?", needsNot).value, "No");
});

test("F-1 with 'no sponsorship needed' in the profile: the form still says sponsorship is needed, with the reason", () => {
  for (const visa of ["f1_student", "f1_opt", "f1_stem_opt"]) {
    const x = ask("Will you now or in the future require sponsorship?", profile(visa, false, "Yes"));
    assert.deepEqual([x.value, x.check, x.hint.code], ["Yes", "legal", "f1_sponsor"]);
  }
  assert.equal(ask("Will you now or in the future require sponsorship?", needsNot).hint, undefined);
  assert.equal(ask("Will you now or in the future require sponsorship?", needs).hint, undefined);
});

const NEED = { kind: "need_sponsor", when: "any" }, MAY = { kind: "authorized", when: "any" };
test("a wording the rules do not know: the AI says what it asks, the answer comes from the profile", () => {
  const odd = "Is company sponsorship necessary for you to take this job?";
  assert.deepEqual(three(odd), ["user", "user", "user"]);
  assert.deepEqual(three(odd, { legal: NEED }), ["Yes", "No", "user"]);
  const x = ask(odd, needs, { legal: NEED });
  assert.deepEqual([x.check, x.hint.code], ["legal", "ai_read"]);
  assert.deepEqual(three("Do you have the legal right to be employed in the U.S. as things stand?", { legal: MAY }), ["Yes", "Yes", "user"]);
  // what an AI says never beats a sentence the rules know
  assert.deepEqual(three("Will you now or in the future require sponsorship?", { legal: MAY }), ["Yes", "No", "user"]);
});

test("the AI's word is not taken when it is not on the list, or the question's own words speak against it", () => {
  const odd = "Is company sponsorship necessary for you to take this job?";
  for (const legal of [{ kind: "unsure", when: "any" }, { kind: "need_sponsor", when: "someday" }, { kind: "Yes" }, "need_sponsor", null, [NEED], MAY, { kind: "no_sponsor", when: "any" }])
    assert.deepEqual(three(odd, { legal }), ["user", "user", "user"], JSON.stringify(legal));
  for (const said of [NEED, MAY, { kind: "need_sponsor", when: "now" }]) for (const label of [
    "Are you unable to work in the US unless the company sponsors a visa?", "Is there anything preventing you from working legally in the US?", "Can you take this job without us having to sponsor you?",
    "Do you need sponsorship and are you on OPT?", "Would your spouse need sponsorship?", "Would you be willing to pay for your own visa sponsorship?", "Is your ability to do this job independent of sponsorship?",
    "Do you have the legal right to be employed in the U.S.? Will you need sponsorship?", "Has an employer needed to sponsor you before?", "Are you prohibited from being employed in the US?"])
    assert.deepEqual(three(label, { legal: said }), ["user", "user", "user"], `${label} ${JSON.stringify(said)}`);
  // the time: "today" in the question, "any time" from the AI
  assert.equal(ask("Is company sponsorship necessary for you to take this job today?", needs, { legal: NEED }).value, "");
  // an options list that is not Yes and No stays the user's
  assert.equal(ask(odd, needs, { legal: NEED, options: ["Yes, an H-1B", "Yes, other", "No"] }).value, "");
});

test("what the AI is asked holds only the question and its options", () => {
  const rows = [{ id: "a", label: "Is company sponsorship necessary for you to take this job?" }, { id: "b", label: "Will you require sponsorship?" }, { id: "c", label: "Are you not authorized to work in the US?" },
    { id: "d", label: "What is your current visa status?", type: "text", options: [] }, { id: "e", label: "Do you hold a security clearance?" }]
    .map((r) => ({ type: "select", required: true, options: YN, section: "", description: "", ...r }));
  const secret = profile("f1_opt", null, "");
  const list = F.legalAsk(F.classify(rows, secret, { company: "Angi", country: "US" }), { company: "Angi" });
  assert.deepEqual(list, [{ id: "a", question: rows[0].label, options: YN }]);
  // the same list whatever the profile says: the asking itself tells nothing about the user
  assert.deepEqual(F.legalAsk(F.classify(rows, needsNot, { company: "Angi", country: "US" }), { company: "Angi" }), list);
  // and a question already understood is not asked about again, also after a round through the store
  const kept = F.rawOf({ ...rows[0], legal: { ...NEED, note: "ignored" } });
  assert.deepEqual(kept.legal, NEED);
  assert.deepEqual(F.legalAsk(F.classify([kept], unset, { country: "US" }), {}), []);
});

test("worked here before: No when no fact names the company, Yes when one does, the user's when it cannot be told", () => {
  const at = (label, orgs, o) => { const x = ask(label, needs, o, { orgs }); return x.value || x.kind; };
  const was = [{ name: "Angi Inc.", kind: "experience", now: false }], is = [{ name: "Angi", kind: "experience", now: true }];
  for (const label of ["Have you previously been employed by Angi or any of its subsidiaries?", "Have you ever worked for Angi?", "Have you worked here before?", "Are you a current or former employee of Angi?", "Are you currently, or have you ever been, employed by Angi?"]) {
    assert.equal(at(label, ORGS), "No", label);
    assert.equal(at(label, was), "Yes", label);
  }
  assert.equal(at("Are you currently employed by Angi?", was), "No");
  assert.equal(at("Are you currently employed by Angi?", is), "Yes");
  assert.equal(at("Are you currently employed by Angi?", F.orgsOf([{ kind: "experience", content: { org: "Angi", end: null } }])), "user", "no end date on file: they may still be there");
  // a subsidiary the question names
  assert.equal(at("Have you ever been employed by Angi, Handyworks or any of its affiliates?", [{ name: "Handyworks", kind: "experience", now: false }]), "Yes");
  // no facts, a name close to it, a school project for it: only the user knows
  assert.equal(at("Have you ever worked for Angi?", undefined), "user");
  assert.equal(at("Have you ever worked for Angi?", [{ name: "Angi Homeservices", kind: "experience", now: false }]), "user");
  assert.equal(at("Have you ever worked for Angi?", [{ name: "Angi", kind: "project", now: false }]), "user");
  // more than that question
  for (const label of ["Have you previously applied to Angi?", "Have you ever interviewed with Angi?", "Have you or a family member ever worked for Angi?", "Have you ever worked with Angi as a client?", "Have you never worked for Angi?", "Have you ever worked for a competitor of Angi?", "Have you ever been terminated by Angi?"])
    for (const orgs of [ORGS, was]) assert.equal(at(label, orgs), "user", label);
  assert.equal(at("Have you worked for Angi in the last 12 months?", ORGS), "No");
  assert.equal(at("Have you worked for Angi in the last 12 months?", was), "user");
  // "If yes, when?": nothing to add to a No
  assert.equal(at("Have you ever worked for Angi? If yes, please provide dates.", ORGS, { type: "text", options: [] }), "No");
  assert.equal(at("Have you ever worked for Angi? If yes, please provide dates.", was, { type: "text", options: [] }), "user");
  // options that are sentences: the one that says the facts' answer (no doubt about now or before: the fact gives an end)
  assert.equal(at("Have you ever worked for Angi?", ORGS, { options: ["Current employee", "Former employee", "Never"] }), "Never");
  assert.equal(at("Have you ever worked for Angi?", was, { options: ["Current employee", "Former employee", "Never"] }), "Former employee");
  assert.equal(at("Have you ever worked for Angi?", F.orgsOf([{ kind: "experience", content: { org: "Angi", end: null } }]), { options: ["Current employee", "Former employee", "Never"] }), "user", "no end on file: now or before cannot be told");
});

test("voluntary questions: declined by default, the user's own setting first, never a guess", () => {
  const multi = { type: "multi", options: ["Asian", "White", D] };
  for (const label of ["Which of the following communities do you belong to?", "I identify my ethnicity as (select all that apply)", "Please select the race/ethnicity you identify with", "Are you Asian?"]) assert.equal(ask(label, needs, multi).value, D, label);
  // no such line: theirs
  assert.equal(ask("Which of the following communities do you belong to?", needs, { type: "multi", options: ["Asian", "Veteran", "None"] }).kind, "user");
  // an answer of their own
  assert.equal(ask("Race", profile("f1_opt", true, "Yes", { race: "asian" }), { section: "EEO", options: ["Asian", "White", D] }).value, "Asian");
  assert.equal(ask("I identify my ethnicity as (select all that apply)", profile("f1_opt", true, "Yes", { race: "asian" }), multi).kind, "user");
  // a request, and a question of law, are no disclosure
  assert.equal(ask("Do you need any accommodations for the interview?", needs, { options: ["Yes", "No", D] }).kind, "user");
  assert.equal(ask("Are you authorized to work in the US?", needs, { section: "EEO", options: ["Yes", "No", D] }).kind, "user");
});

test("18 or older, from the education facts; no other age", () => {
  const edu = (role, start, end) => [{ kind: "education", content: { statement: "", org: "Lakeview University", role, start, end } }], day = new Date(2026, 11, 21);
  assert.equal(F.adultOf(edu("M.S. in Business Analytics", "2025-09", "2027-05"), day), true);
  assert.equal(F.adultOf(edu("B.S. in Statistics", "2021-09", "2025-05"), day), true);
  assert.equal(F.adultOf(edu("B.S. in Statistics", "2026-09", "2030-05"), day), false);
  assert.equal(F.adultOf(edu("High school diploma", "2020-09", "2024-05"), day), false);
  assert.equal(F.adultOf([], day), false);
  for (const label of ["Are you at least 18 years of age?", "Are you 18 years or older?", "Are you over the age of 18?", "Are you 18 years of age or older?"]) assert.equal(ask(label, needs, {}, { adult: true }).value, "Yes", label);
  assert.equal(ask("Are you under 18?", needs, {}, { adult: true }).value, "No");
  for (const label of ["Are you at least 21 years of age?", "Are you 18 or older and authorized to work?"]) assert.equal(ask(label, needs, {}, { adult: true }).value, "", label);
  assert.equal(ask("Are you at least 18 years of age?", needs, {}, { adult: false }).value, "");
});

test("18 or older, the way the app goes: stored without the facts first (lib/tailor.ts), sorted again with them when the page is read", () => {
  const twice = (label, c, o = {}) => {
    const stored = F.classify([{ id: "q", label, type: "select", required: true, options: YN, section: "", description: "", ...o }], F.knownOf({ resume_header: {} }, { degree: "", grad: "", authorized: "", sponsor: "", salary: "" }));
    return F.withCheck(F.classify(JSON.parse(JSON.stringify(stored)).map(F.rawOf), needs, { company: "Angi", country: "US", orgs: ORGS, ...c }))[0];
  };
  for (const label of ["Are you at least 18 years of age?", "Are you 18 years or older?", "Are you over the age of 18?", "Are you 18 years of age or older?"]) {
    const x = twice(label, { adult: true });
    assert.deepEqual([x.value, x.source, x.check], ["Yes", "adult", "facts"], label);
    assert.equal(twice(label, { adult: false }).value, "", `${label}: the facts do not say`);
  }
  assert.equal(twice("Are you under 18?", { adult: true }).value, "No");
  // what is really voluntary stays so, and another age is never answered
  assert.equal(twice("What is your age range?", { adult: true }, { options: ["18-24", "25-34", D] }).value, D);
  assert.notEqual(twice("Are you over the age of 40?", { adult: true }, { options: ["Yes", "No", D] }).value, "Yes");
});

test("where the user lives, from the resume header", () => {
  const text = { type: "text", options: [] };
  assert.equal(ask("What city and state do you live in?", needs, text).value, "Boston, MA");
  assert.equal(ask("City", needs, text).value, "Boston");
  assert.equal(ask("In which state do you currently reside?", needs, { options: ["Massachusetts", "Texas"] }).value, "Massachusetts");
  assert.equal(ask("State", needs, { options: ["MA", "TX"] }).value, "MA");
  const us = ask("Do you currently reside in the United States?", needs);
  assert.deepEqual([us.value, us.check], ["Yes", "facts"]);
  for (const [label, o] of [["State", { ...text, section: "Education" }], ["Do you live in the US and have a car?", {}], ["What state is your current employer in?", text]]) assert.equal(ask(label, needs, o).value, "", label);
  assert.equal(ask("State", { ...needs, location: "Toronto, ON" }, text).value, "");
});

test("the cover letter's box: a file or a text box, optional ones too; nothing else that mentions one", () => {
  const kind = (label, type, o = {}) => ask(label, needs, { type, options: [], required: false, ...o }).kind;
  for (const [label, type] of [["Cover Letter", "file"], ["Cover letter (optional)", "textarea"], ["Please attach your cover letter", "file"], ["Paste your cover letter here", "textarea"]]) assert.equal(kind(label, type), "cover", label);
  for (const [label, type] of [["Resume/Cover Letter", "file"], ["In lieu of a cover letter, tell us why you want this job", "textarea"], ["Do you have a cover letter?", "select"], ["Cover letter and writing sample", "file"]]) assert.notEqual(kind(label, type), "cover", label);
  const rows = [["Cover Letter", "file", false], ["Cover Letter", "file", true], ["Cover Letter", "textarea", false], ["Cover letter", "text", false]].map(([label, type, required], i) => ({ id: `c${i}`, label, type, required, options: [], section: "", description: "", kind: "cover", value: "", source: "cover" }));
  const none = F.withCover(rows, null);
  assert.deepEqual(none.map((x) => x.kind), ["skip", "user", "skip", "skip"]);
  const some = F.withCheck(F.withCover(rows, { text: "Dear Hiring Team,\n\nI built a report." }));
  assert.deepEqual(some.map((x) => x.value), ["", "", "Dear Hiring Team,\n\nI built a report.", "Dear Hiring Team, I built a report."]);
  assert.equal(some[2].check, "ai");
  const wrong = F.withCover(rows, { text: "x", problem: { zh: "不对", en: "wrong" } });
  assert.ok(wrong.every((x) => x.kind === "user" && !x.value));
});
