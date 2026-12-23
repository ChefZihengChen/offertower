// What Zane's real application (Robinhood, Greenhouse, 12-23) showed the extension missing, on the form's own questions and options, with no network:
// "have you worked here", a sentence with a warning after it and options that are sentences; the job code the posting gives; the voluntary questions
// (race or ethnicity with Asia split and Middle Eastern, military status, LGBTQ+). node --test scripts/
import assert from "node:assert/strict";
import test from "node:test";
const F = await import("../src/lib/form.ts");
const V = await import("../src/lib/voluntary.ts");

const known = (vol = {}) => ({ ...F.knownOf({ resume_header: { name: "Mei Lin", email: "mei@example.edu", location: "Chicago, IL" } },
  { degree: "Master's", grad: "May 2027", authorized: "Yes", sponsor: "Yes", salary: "" }), voluntary: { ...V.VOLUNTARY_DEFAULTS, ...vol } });
const row = (label, o = {}) => ({ label, type: "select", required: true, options: [], section: "", description: "", id: label, ...o });
const one = (r, ctx = {}, vol = {}) => F.withCheck(F.classify([r], known(vol), { company: "Acme Pay", ...ctx }))[0];

const WORKED = "Have you ever worked for Acme Pay as an employee, intern or contractor? Note that providing false or misleading information may result in disqualification from the hiring process.";
const WORKED_OPTS = ["I currently work at Acme Pay as a full-time employee or intern", "I have previously worked at Acme Pay as a full-time employee or intern (Alumni)",
  "I currently work at Acme Pay in a contractor role", "I have previously worked at Acme Pay in a contractor role", "I have never worked at Acme Pay"];
const job = (org, role, end) => ({ kind: "experience", content: { org, role, end } });

test("worked here: a warning after the question asks nothing more, and the option that says the facts' answer is chosen", () => {
  const r = row(WORKED, { options: WORKED_OPTS });
  const at = (facts) => { const x = one(r, { orgs: F.orgsOf(facts) }); return x.kind === "profile" ? x.value : x.kind; };
  assert.equal(at([job("Northwind", "Analyst", "2024-05")]), WORKED_OPTS[4]);
  assert.equal(one(r, { orgs: F.orgsOf([job("Northwind", "Analyst", "2024-05")]) }).check, "facts", "worked out from the facts: marked to check");
  assert.equal(at([job("Acme Pay", "Product Design Intern", "2024-08")]), WORKED_OPTS[1]);
  assert.equal(at([job("Acme Pay", "Designer", "Present")]), WORKED_OPTS[0]);
  assert.equal(at([job("Acme Pay", "Contract Designer", "2023-01")]), WORKED_OPTS[3]);
  // no end on file, or a name close to the company's: only the user knows
  assert.equal(at([job("Acme Pay", "Designer", null)]), "user");
  assert.equal(at([job("Acme Pay Crypto", "Designer", "2023-01")]), "user");
  // plain Yes / No with the same sentence
  const yn = row(WORKED, { options: ["Yes", "No"] });
  assert.equal(one(yn, { orgs: F.orgsOf([job("Northwind", "Analyst", "2024-05")]) }).value, "No");
  assert.equal(one(yn, { orgs: F.orgsOf([job("Acme Pay", "Intern", "2024-08")]) }).value, "Yes");
  // one kind of work alone narrows the question: the facts do not say it
  assert.equal(one(row("Have you ever worked for Acme Pay as a contractor?", { options: ["Yes", "No"] }), { orgs: F.orgsOf([job("Acme Pay", "Designer", "2024-08")]) }).kind, "user");
  // a tail that asks more is still the user's
  assert.equal(one(row("Have you ever worked for Acme Pay? Please list the team.", { options: ["Yes", "No"] }), { orgs: F.orgsOf([job("Northwind", "Analyst", "2024-05")]) }).kind, "user");
});

test("worked here: never more than the facts say (review of 12-23)", () => {
  const at = (label, options, facts) => { const x = one(row(label, { options }), { orgs: F.orgsOf(facts) }); return x.kind === "profile" ? x.value : x.kind; };
  const analyst = [job("Acme Pay", "Analyst", "2023-01")], intern = [job("Acme Pay", "SWE Intern", "2023-01")], contractor = [job("Acme Pay", "Contract Designer", "2023-01")];
  const none = [job("Northwind", "Analyst", "2024-05")];
  const ask = "Have you ever worked for Acme Pay?";
  // one Yes option left, but it says more than the facts
  assert.equal(at(ask, ["I currently work at Acme Pay", "No"], analyst), "user", "ended job: not current");
  assert.equal(at(ask, ["I currently work at Acme Pay", "No"], [job("Acme Pay", "Analyst", null)]), "user", "no end on file");
  assert.equal(at(ask, ["I have previously worked at Acme Pay as a contractor", "No"], analyst), "user");
  assert.equal(at(ask, ["Yes, as an intern", "No"], analyst), "user");
  assert.equal(at(ask, ["Yes, as a full-time employee", "No"], intern), "user");
  // options that say two things
  assert.equal(at(ask, ["Yes, currently", "Not currently, but I did previously", "No"], analyst), "user");
  assert.equal(at(ask, ["Yes, as an employee", "Not as an employee, but as a contractor", "No"], contractor), "user");
  assert.equal(at(ask, ["Yes", "No, but I have applied before", "No"], none), "user");
  assert.equal(at(ask, ["Yes", "No, but I was referred by an employee", "No, never"], none), "user");
  // the kinds of work the question lists: widened only when the fact's kind is one of them, and never by a qualifier
  const yn = ["Yes", "No"];
  assert.equal(at("Have you ever worked for Acme Pay as a temporary or contract employee?", yn, analyst), "user");
  assert.equal(at("Have you ever worked for Acme Pay as a full-time employee or intern?", yn, contractor), "user");
  assert.equal(at("Have you ever worked for Acme Pay as an employee or intern?", yn, contractor), "user");
  assert.equal(at("Have you ever worked for Acme Pay as an employee or intern?", yn, intern), "Yes");
  assert.equal(at("Have you ever worked for Acme Pay as an employee, intern or contractor?", yn, contractor), "Yes");
  // a tail that asks for something keeps the Yes the user's (a No needs nothing more)
  for (const tail of ["Note: if yes, please list dates and manager.", "Important: list your manager.", "NB please include whether you were terminated.", "Any false statements may lead to rejection. If yes, list dates."]) {
    assert.equal(at(`${ask} ${tail}`, yn, analyst), "user", tail);
  }
  assert.equal(at(`${ask} Note that providing false or misleading information may result in disqualification.`, yn, analyst), "Yes");
});

test("the job code the posting gives, and nothing when it gives none or several", () => {
  const r = row("Please indicate the job code number in the job posting here.", { type: "text" });
  const jd = "Base Pay Range: $77,459 - $89,077 per year\nTo Apply: Apply by clicking APPLY NOW. Indicate job code 12262009 in your application.";
  const x = one(r, { jd });
  assert.equal(x.kind, "profile");
  assert.equal(x.value, "12262009");
  assert.equal(x.source, "job_code");
  assert.equal(x.check, "posting", "copied from someone else's text: marked to check");
  assert.equal(one(row("Job ID", { type: "text" }), { jd: "Job ID: R-10452. We are hiring." }).value, "R-10452");
  assert.equal(one(r, { jd: "No code here." }).value, "");
  assert.equal(one(r, { jd: "Job code 111. Also see job code 222." }).value, "", "two codes: not chosen");
  assert.equal(one(r, {}).value, "", "no posting text");
  for (const label of ["Employee ID number", "Referral code", "If you applied before, what was the job code of the other position?"])
    assert.equal(one(row(label, { type: "text" }), { jd }).value, "", label);
});

const RACE = ["American Indian or Alaskan Native", "Black or African American", "East Asian", "Hispanic or Latino", "Middle Eastern or North African",
  "Native Hawaiian or Other Pacific Islander", "South Asian", "Southeast Asian", "White", "Two or More Races", "I don't wish to answer"];
const MILITARY = ["I am on active duty", "I am part of the national guard or on reserve", "I have never served in the military", "I identify as a protected veteran",
  "I identify as a non-protected veteran", "I identify in multiple military status categories", "I don't wish to answer"];
const DIS = ["Yes, I have a disability", "No, I don't have a disability", "I don't wish to answer"];
const LGBTQ = ["Yes", "No", "Questioning", "I don't wish to answer"];
const demo = (label, options) => row(label, { options, section: "Demographic" });
const pick = (label, options, vol) => { const x = one(demo(label, options), {}, vol); return x.kind === "profile" ? x.value : ""; };

test("the voluntary questions of that form: each the user's own answer, or the declining line", () => {
  // nothing set: every one declines
  for (const [l, o] of [["What is your race or ethnicity?", RACE], ["What is your military status?", MILITARY], ["What is your disability status?", DIS], ["Do you identify as part of the LGBTQ+ community?", LGBTQ]])
    assert.equal(pick(l, o, {}), "I don't wish to answer", l);
  const mine = { race: "east_asian", hispanic: "no", veteran: "never_served", disability: "no", lgbtq: "no" };
  assert.equal(pick("What is your race or ethnicity?", RACE, mine), "East Asian");
  assert.equal(pick("What is your military status?", MILITARY, mine), "I have never served in the military");
  assert.equal(pick("What is your disability status?", DIS, mine), "No, I don't have a disability");
  assert.equal(pick("Do you identify as part of the LGBTQ+ community?", LGBTQ, mine), "No");
  assert.equal(one(demo("Do you identify as part of the LGBTQ+ community?", LGBTQ), {}, mine).check, "voluntary", "marked in yellow");
  assert.equal(pick("Do you identify as part of the LGBTQ+ community?", LGBTQ, { lgbtq: "yes" }), "Yes");
});

test("voluntary: never a guess", () => {
  // "Asian" alone does not say which part of Asia; White beside Middle Eastern or North African is not certain either
  assert.equal(pick("What is your race or ethnicity?", RACE, { race: "asian", hispanic: "no" }), "");
  assert.equal(pick("What is your race or ethnicity?", RACE, { race: "white", hispanic: "no" }), "");
  // the list asks Hispanic too: an East Asian user who declined that one is left to choose
  assert.equal(pick("What is your race or ethnicity?", RACE, { race: "east_asian" }), "");
  // a part of Asia on a list that only says Asian: Asian
  assert.equal(pick("Race", ["Asian", "White", "Black or African American", "I don't wish to answer"], { race: "south_asian" }), "Asian");
  // not a veteran says nothing about active duty or the reserves; never served does
  assert.equal(pick("What is your military status?", MILITARY, { veteran: "no" }), "");
  assert.equal(pick("Veteran status", ["I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "I don't wish to answer"], { veteran: "never_served" }), "I am not a protected veteran");
  // an LGBTQ+ answer of their own: a sexual-orientation list is theirs, not declined for them; nothing set, it declines
  const sexual = ["Heterosexual", "Gay or Lesbian", "Bisexual", "Prefer not to say"];
  assert.equal(pick("Sexual Orientation", sexual, { lgbtq: "no" }), "");
  assert.equal(pick("Sexual Orientation", sexual, {}), "Prefer not to say");
  assert.equal(pick("Do you identify as part of the LGBTQ+ community?", ["Yes", "No", "Questioning"], { lgbtq: "decline" }), "", "no declining line");
});

test("the new answers are closed lists with decline first", () => {
  assert.deepEqual(Object.keys(V.VOLUNTARY.lgbtq.values), ["decline", "no", "yes"]);
  assert.equal(V.voluntaryOf({ voluntary_answers: { lgbtq: "maybe", race: "east_asian" } }).lgbtq, "decline");
  assert.equal(V.voluntaryOf({ voluntary_answers: { race: "east_asian", veteran: "never_served" } }).veteran, "never_served");
  assert.equal(V.mergeVoluntary({}, { lgbtq: "yes" }).lgbtq, "yes");
});

test("second review of 12-23: roles that do not settle the kind of work, a non-veteran, a two-part job code", () => {
  const at = (label, options, facts) => { const x = one(row(label, { options }), { orgs: F.orgsOf(facts) }); return x.kind === "profile" ? x.value : x.kind; };
  // a consultant may be on staff, a "Contracts Manager" is staff, a volunteer or a summer analyst is none of the listed kinds for sure
  assert.equal(at(WORKED, WORKED_OPTS, [job("Acme Pay", "Senior Consultant", "2023-01")]), "user");
  assert.equal(at(WORKED, WORKED_OPTS, [job("Acme Pay", "Volunteer", "2023-01")]), "user");
  assert.equal(at(WORKED, WORKED_OPTS, [job("Acme Pay", "Contracts Manager", "2023-01")]), WORKED_OPTS[1]);
  assert.equal(at("Have you ever worked for Acme Pay?", ["Yes, as an employee", "Yes, as an intern", "No"], [job("Acme Pay", "Summer Analyst", "2023-08")]), "user");
  assert.equal(at("Have you ever worked for Acme Pay?", ["Yes, as an employee", "Yes, as an intern", "No"], [job("Acme Pay", "Summer Intern", "2023-08")]), "Yes, as an intern");
  // full-time and part-time split: the fact must say which
  const split = ["Yes, as a full-time employee", "Yes, as a part-time employee", "No"];
  assert.equal(at("Have you ever worked for Acme Pay?", split, [job("Acme Pay", "Analyst", "2023-01")]), "user");
  assert.equal(at("Have you ever worked for Acme Pay?", split, [job("Acme Pay", "Part-time Analyst", "2023-01")]), "Yes, as a part-time employee");
  // a contractor is not an employee
  const yn = ["Yes", "No"], contractor = [job("Acme Pay", "Contract Designer", "2023-01")];
  assert.equal(at("Have you ever been an employee of Acme Pay?", yn, contractor), "user");
  assert.equal(at("Have you ever been employed by Acme Pay?", yn, contractor), "user");
  assert.equal(at("Have you ever been employed by Acme Pay?", yn, [job("Acme Pay", "Analyst", "2023-01")]), "Yes");
  // not a veteran is not "never served"
  assert.equal(pick("Military status", ["No military service", "I am a protected veteran", "I don't wish to answer"], { veteran: "no" }), "");
  assert.equal(pick("Are you a veteran?", ["No, I have never served", "Yes", "I don't wish to answer"], { veteran: "no" }), "");
  assert.equal(pick("Are you a veteran?", ["No", "Yes", "I don't wish to answer"], { veteran: "no" }), "No");
  assert.equal(pick("Military status", ["No military service", "I am a protected veteran", "I don't wish to answer"], { veteran: "never_served" }), "No military service");
  // a box that asks two things is the user's; a code with a word after it stops at the code
  const jd = "Indicate job code 12262009 in your application.";
  assert.equal(one(row("Recruiter's name and job code", { type: "text" }), { jd }).value, "");
  assert.equal(one(row("Job ID", { type: "text" }), { jd: "Job ID: 12345-Remote" }).value, "12345");
  assert.equal(one(row("Job ID", { type: "text" }), { jd: "Job ID: 2024-ENG-118" }).value, "2024-ENG-118");
  // contract and vendor staff jobs, and volunteering: the user's
  for (const role of ["Contract Analyst", "Vendor Manager", "Contract Specialist"]) assert.equal(at(WORKED, WORKED_OPTS, [job("Acme Pay", role, "2023-01")]), "user", role);
  assert.equal(at("Have you ever worked for Acme Pay?", yn, [job("Acme Pay", "Volunteer", "2023-01")]), "user");
});
