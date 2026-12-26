// What each application form question gets (src/lib/form.ts), without the network: node --test scripts/
import assert from "node:assert/strict";
import test from "node:test";
const F = await import("../src/lib/form.ts");

const known = F.knownOf({ resume_header: { name: "Lin Zhou", email: "lin@example.edu", phone: "555-0100", linkedin: "linkedin.com/in/x", location: "Chicago, IL" },
  school: "Lakeview University", major: "Business Analytics" }, { degree: "Master's", grad: "May 2027", authorized: "Yes", sponsor: "Yes", salary: "85000" });
const row = (label, o = {}) => ({ label, type: "text", required: true, options: [], section: "", description: "", id: o.id ?? label, ...o });
const kindOf = (r) => F.classify([r], known)[0];

test("profile answers by fixed rules", () => {
  assert.equal(kindOf(row("First Name", { id: "first_name" })).value, "Lin");
  assert.equal(kindOf(row("Last Name", { id: "last_name" })).value, "Zhou");
  assert.equal(kindOf(row("Email", { id: "email" })).value, "lin@example.edu");
  assert.equal(kindOf(row("Are you legally authorized to work in the United States?", { type: "select", options: ["Yes", "No"] })).value, "Yes");
  assert.equal(kindOf(row("Will you now or in the future require visa sponsorship?", { type: "select", options: ["Yes", "No"] })).value, "Yes");
  // the question asked the other way round
  assert.equal(kindOf(row("Are you able to work in the US without requiring sponsorship?", { type: "select", options: ["Yes", "No"] })).value, "No");
  // an option with words after Yes / No is a third meaning: the user chooses
  assert.equal(kindOf(row("Do you require sponsorship?", { type: "select", options: ["Yes, I will require sponsorship", "No, I will not"] })).value, "");
});

test("what goes to the model, to the user, or nowhere", () => {
  assert.equal(kindOf(row("Why do you want to join us?", { type: "textarea" })).kind, "ai");
  // an answer the options do not contain is the model's to map: a school onto the form's list of schools
  assert.equal(kindOf(row("School", { id: "school", type: "select", options: ["Lake View Univ.", "Other"] })).kind, "ai");
  assert.equal(kindOf(row("Gender", { type: "select", section: "EEO", required: false })).kind, "user");
  assert.equal(kindOf(row("What gender do you identify as?", { type: "select" })).section, "EEO");
  assert.equal(kindOf(row("I consent to receive text messages", { type: "checkbox" })).kind, "consent");
  assert.equal(kindOf(row("We record interviews with an AI note-taking tool. Do you agree?", { type: "select", options: ["Yes", "No"] })).kind, "consent");
  assert.equal(kindOf(row("Resume/CV", { id: "resume", type: "file" })).kind, "resume");
  assert.equal(kindOf(row("Cover Letter", { id: "cover_letter", type: "file", required: false })).kind, "cover");   // an optional one too: a letter is written
  assert.equal(kindOf(row("Longitude", { id: "longitude" })).kind, "skip");
  assert.equal(kindOf(row("Website", { required: false })).kind, "skip");   // nothing in the profile, optional
  assert.equal(kindOf(row("Github Profile")).kind, "user");                  // nothing in the profile, required
});

// M3: work authorization and sponsorship are answered by the fixed rules from the profile, or by the user. Never by the model.
test("sponsorship and work authorization never go to the model", () => {
  const legal = [
    // no rule knows the wording, or no option says the same as the profile's answer
    row("Work Status", { type: "select", options: ["I am authorized to work in the US", "I am not"] }),
    row("Will you now or in the future require visa sponsorship?", { type: "select", options: ["I will need an H-1B", "I hold a green card", "Other"] }),
    row("Are you legally authorized to work in the United States?", { type: "select", options: ["Citizen", "Permanent resident", "Visa holder"] }),
    row("Are you able to work in the US without requiring sponsorship?", { type: "select", options: ["I can", "I cannot"] }),
    row("What is your current visa status?", { type: "text" }),
    row("Are you a U.S. citizen or permanent resident?", { type: "select", options: ["Yes", "No"] }),
    row("Are you on OPT or CPT?", { type: "select", options: ["OPT", "CPT", "Neither"] }),
    row("Please describe your immigration status", { type: "textarea" }),
    // (round 6: the id no longer takes part in the meaning: this box says it in its title)
    row("Details of your work authorization", { id: "question_7", type: "textarea" }),
    row("Do you need an employment visa?", { type: "select", options: ["Yes", "No"], required: false }),
  ];
  for (const r of legal) {
    const got = kindOf(r);
    assert.notEqual(got.kind, "ai", r.label);
    assert.ok(got.kind === "user" || got.kind === "profile", `${r.label}: ${got.kind}`);
  }
  assert.equal(F.forModel(F.classify(legal, known)).length, 0);
  // and an answer the model volunteers for one of them is not taken
  const out = F.applyModel(F.classify(legal, known), legal.map((r) => ({ id: r.id, answer: "Yes" })));
  assert.ok(out.every((x) => x.source !== "ai"));
  // with nothing in the profile the question is the user's, even when optional questions are otherwise skipped
  const blank = F.classify([row("Will you require sponsorship?", { type: "select", options: ["Yes", "No"] })], { ...known, sponsor: "" })[0];
  assert.equal(blank.kind, "user");
  // ordinary questions that only sound similar still go to the model
  assert.equal(kindOf(row("Would you like to opt in to our talent newsletter?", { type: "select", options: ["Yes", "No"] })).kind, "ai");
});

test("the model's answers: options must match, empty goes to the user", () => {
  const qs = F.classify([row("Are you comfortable in an open-plan office?", { id: "a", type: "select", options: ["Yes", "No"] }), row("Favourite tool?", { id: "b" }),
    row("Languages", { id: "c", type: "multi", options: ["English", "Mandarin", "Spanish"] }), row("Pick one", { id: "d", type: "select", options: ["Red", "Blue"] })], known);
  const out = F.applyModel(qs, [{ id: "a", answer: "yes" }, { id: "b", answer: "" }, { id: "c", answer: "Mandarin; English; Klingon" }, { id: "d", answer: "Green" }]);
  assert.deepEqual(out.map((x) => [x.kind, x.value]), [["ai", "Yes"], ["user", ""], ["ai", "Mandarin; English"], ["user", ""]]);
});

// ------------------------------------------------------------------------------------------------------------------
// QA 2026-12-11, P0-4: every case below was answered wrongly on a real form. Each must come out right, or be the
// user's (kind "user" / "consent", shown in red or as an agreement), never a guess.
const yn = { type: "select", options: ["Yes", "No"] };
const profile = (visa, needs) => ({ resume_header: { name: "Lin Zhou", email: "lin@example.edu", website: "minjipark.design" }, visa_status: visa, needs_sponsor: needs });
const as = (visa, needs = true) => F.knownOf(profile(visa, needs),
  { degree: "", grad: "", authorized: visa === "other" || !visa ? "" : "Yes", sponsor: needs === true ? "Yes" : needs === false ? "No" : "", salary: "400" });
const got = (r, k, ctx) => F.classify([r], k, ctx)[0];
const mine = (x) => x.kind === "user" && x.value === "";

test("P0-4 sponsorship options that name visas or countries are the user's: no list of visas is picked from, and no \"No\" among several Yes", () => {
  const gitlab = row("Will you now or in the future require sponsorship?", { type: "select",
    options: ["Yes, Netherlands Highly Skilled Migrant Visa", "Yes, F-1 Visa OPT (USA)", "Yes, H-1B (USA)", "No"] });
  for (const v of ["f1_student", "f1_opt", "f1_stem_opt", "h1b", "h4_ead", "other"]) assert.ok(mine(got(gitlab, as(v), { country: "US" })), v);
  assert.ok(mine(got(gitlab, as("f1_opt", false), { country: "US" })));
  assert.ok(mine(got(gitlab, as("f1_opt"))));
  assert.ok(mine(got(gitlab, as(null), { country: "US" })));
  const two = row("Do you need sponsorship?", { type: "select", options: ["Yes, for an H-1B transfer", "Yes, I will need a new visa", "No"] });
  assert.ok(mine(got(two, as("f1_opt"), { country: "US" })));
  // a job in another country: the profile speaks about the United States only
  assert.ok(mine(got(gitlab, as("f1_opt"), { country: "Netherlands" })));
  assert.ok(mine(got(row("Will you require sponsorship to work in Canada?", yn), as("f1_opt"), { country: "US" })));
  assert.ok(mine(got(row("Are you authorized to work in the country where this role is based?", yn), as("citizen"))));
  assert.equal(got(row("Are you authorized to work in the country where this role is based?", yn), as("citizen", false), { country: "US" }).value, "Yes");
  // pickOption itself never takes the first of several
  assert.equal(F.pickOption(["Yes, A", "Yes, B", "No"], "Yes"), "");
  assert.equal(F.pickOption(["Yes, A", "No"], "Yes"), "Yes, A");
});

// The phrasings of "authorized" that ask for more than permission to work today (listed in the round's report).
const NO_LIMITS = [
  "Are you authorized to work in the United States without restrictions or time limitations?",
  "Are you legally authorized to work in the U.S. without any restriction?",
  "Are you authorized to work in the United States on a permanent basis?",
  "Are you permanently authorized to work in the United States?",
  "Are you authorized to work in the US indefinitely?",
  "Do you have unrestricted authorization to work in the United States?",
  "Do you have the right to work in the US with no time limit?",
];
test("P0-4 'authorized without restrictions' is not Yes on F-1, OPT, CPT, H-1B or H-4", () => {
  for (const label of NO_LIMITS) {
    for (const v of ["f1_student", "f1_opt", "f1_stem_opt", "h1b", "h4_ead"]) assert.equal(got(row(label, yn), as(v)).value, "No", `${v}: ${label}`);
    for (const v of ["citizen", "green_card"]) assert.equal(got(row(label, yn), as(v, false)).value, "Yes", `${v}: ${label}`);
    for (const v of ["other", null]) assert.ok(mine(got(row(label, yn), as(v))), `${v}: ${label}`);
    assert.notEqual(got(row(label, yn), known).kind, "ai");
  }
  // "for any employer": certain for a citizen, a green card, an H-1B (tied to one employer) and a student before OPT
  const any = row("Are you authorized to work for any employer in the United States?", yn);
  assert.equal(got(any, as("citizen", false)).value, "Yes");
  assert.equal(got(any, as("h1b")).value, "No");
  assert.equal(got(any, as("f1_student")).value, "No");
  assert.ok(mine(got(any, as("f1_opt"))));
  assert.ok(mine(got(any, as("h4_ead"))));
  // the plain question keeps its answer
  assert.equal(got(row("Are you legally authorized to work in the United States?", yn), as("f1_opt")).value, "Yes");
});

test("P0-4 the other authorization questions: sponsorship now or later, citizen or resident, clearance, export control", () => {
  const later = [
    "Are you authorized to work in the United States without sponsorship now or in the future?",
    "Can you work in the US without current or future sponsorship?",
    "Are you eligible to work in the U.S. without the need for employer sponsorship?",
  ];
  for (const label of later) {
    assert.equal(got(row(label, yn), as("f1_opt", true)).value, "No", label);
    assert.equal(got(row(label, yn), as("citizen", false)).value, "Yes", label);
    assert.equal(got(row(label, yn), as("green_card", null)).value, "Yes", label);
    // on F-1 the answer does not wait for the profile's "needs sponsorship": the work permission ends
    for (const needs of [null, false]) assert.equal(got(row(label, yn), as("f1_opt", needs)).value, "No", label);
    assert.ok(mine(got(row(label, yn), as("h1b", null))), label);
  }
  const resident = row("Are you a U.S. citizen or permanent resident?", yn);
  assert.equal(got(resident, as("f1_opt")).value, "No");
  assert.equal(got(resident, as("h1b")).value, "No");
  assert.equal(got(resident, as("green_card", false)).value, "Yes");
  assert.equal(got(resident, as("citizen", false)).value, "Yes");
  assert.ok(mine(got(resident, as("other"))));
  const citizen = row("Are you a United States citizen?", yn);
  assert.equal(got(citizen, as("green_card", false)).value, "No");
  assert.equal(got(citizen, as("citizen", false)).value, "Yes");
  // asked the other way round, or with a status the profile does not hold: the user's
  assert.ok(mine(got(row("Are you a non-citizen who will need a visa?", yn), as("citizen", false))));
  assert.ok(mine(got(row("Are you a U.S. citizen, permanent resident, refugee or asylee?", yn), as("f1_opt"))));
  // security clearance, export control, "U.S. person": never answered, whatever the status
  const never = ["Do you hold an active security clearance?", "Are you able to obtain a U.S. government security clearance?",
    "Are you a U.S. person as defined by export control regulations (ITAR/EAR)?", "This role is subject to export control laws. Are you a U.S. Person?",
    "Will you require an export license to access controlled technology?"];
  for (const label of never) for (const v of ["citizen", "green_card", "f1_opt", null]) assert.ok(mine(got(row(label, yn), as(v, false))), `${v}: ${label}`);
});

test("P0-4 passwords and logins are never answered from the profile", () => {
  const k = as("f1_opt");
  for (const label of ["Please share your portfolio password", "Portfolio passcode (if any)", "Website login", "Password for your work samples"]) {
    const x = got(row(label), k);
    assert.ok(mine(x), label);
    assert.equal(x.hint.code, "secret");
    assert.equal(got(row(label, { required: false }), k).kind, "skip", label);
  }
  assert.equal(got(row("Portfolio"), k).value, "minjipark.design");
});

test("P0-4 salary: only from a posted range with its period and currency, in the question's own unit", () => {
  const ask = row("What are your salary expectations?");
  const yearly = { min: 80000, max: 100000, period: "year", currency: "USD" };
  // "400" with no unit (BillionToOne): the profile's old answer is not used, and nothing is typed
  assert.ok(mine(got(ask, as("f1_opt"))));
  assert.ok(mine(got(ask, as("f1_opt"), { pay: { min: 400, max: 400, period: null, currency: "USD" } })));
  assert.ok(mine(got(ask, as("f1_opt"), { pay: { min: 400, max: 400, period: "unclear", currency: "USD" } })));
  assert.ok(mine(got(ask, as("f1_opt"), { pay: { min: 400, max: 400, period: "year", currency: "USD" } })));   // a yearly 400 was read wrong
  assert.ok(mine(got(ask, as("f1_opt"), { pay: { ...yearly, currency: null } })));
  assert.equal(got(ask, as("f1_opt"), { pay: yearly }).value, "85000");
  assert.equal(got(ask, as("f1_opt"), { pay: yearly }).hint.data, "$80,000–$100,000 per year");
  // hourly and yearly are never mixed
  const hourly = { min: 40, max: 48, period: "hour", currency: "USD" };
  assert.equal(got(ask, as("f1_opt"), { pay: hourly }).value, "$42 per hour");
  assert.ok(mine(got(row("Desired annual salary"), as("f1_opt"), { pay: hourly })));
  assert.ok(mine(got(row("Expected hourly rate (salary)"), as("f1_opt"), { pay: yearly })));
  assert.ok(mine(got(row("Desired salary", { type: "number" }), as("f1_opt"), { pay: hourly })));
  assert.equal(got(row("Desired salary", { type: "number" }), as("f1_opt"), { pay: yearly }).value, "85000");
  assert.equal(got(ask, as("f1_opt"), { pay: { ...yearly, currency: "EUR" } }).value, "EUR 85000");
  // task 7: the posting asks for more years of work than the facts show: the user's, with the range in the note
  const senior = got(ask, as("f1_opt"), { pay: yearly, expMin: 2, years: 0.3 });
  assert.ok(mine(senior));
  assert.deepEqual(senior.hint, { code: "salary_fit", data: "$80,000–$100,000 per year|2|0.3" });
  assert.equal(got(ask, as("f1_opt"), { pay: yearly, expMin: 2, years: 2.5 }).value, "85000");
});

test("P0-4 statements the applicant signs are agreements, whatever the field", () => {
  const says = ["I hereby authorize Saviynt to investigate my references, work record and education",
    "I certify that the information in this application is true and complete", "I agree to the terms above",
    "I acknowledge that I have read the candidate privacy notice", "By submitting this application I confirm the above",
    "I understand that false statements may lead to dismissal", "Electronic signature: type your full name"];
  for (const label of says)
    for (const o of [yn, { type: "text" }, { type: "textarea" }, { type: "checkbox" }, { type: "select", options: ["Yes", "No", "N/A"] }, { type: "multi", options: ["I agree"] }])
      assert.equal(got(row(label, o), as("f1_opt")).kind, "consent", `${label} [${o.type}]`);
  // and none of them reaches the model
  assert.equal(F.askList(F.classify(says.map((l) => row(l, yn)), as("f1_opt"))).length, 0);
});

test("P0-4 history the profile cannot know is the user's; 'how did you hear' takes only a neutral option", () => {
  const k = as("f1_opt");
  const hear = (options) => got(row("How did you hear about this job?", { type: "select", options }), k);
  assert.equal(hear(["LinkedIn", "Job Board", "Company careers page", "Other"]).value, "Job Board");
  assert.equal(hear(["LinkedIn", "Company Website", "Recruiter", "Other (please specify)"]).value, "Other (please specify)");
  assert.equal(hear(["LinkedIn", "Indeed", "Online job board (Indeed, Glassdoor)", "Referral"]).value, "Online job board (Indeed, Glassdoor)");
  assert.ok(mine(hear(["LinkedIn", "Company Website", "Saviynt Career Site", "Palantir Website"])));
  assert.ok(mine(got(row("How did you hear about us?"), k)));          // free text: no source is typed for the user
  assert.equal(got(row("How did you hear about us?", { required: false }), k).kind, "skip");
  const history = ["Prior US Government employment?", "Have you worked here before?", "Have you previously been employed by Saviynt or its affiliates?",
    "Have you ever applied to Saviynt?", "Do you have any relatives currently working at the company?", "Are you subject to a non-compete agreement?",
    "Are you bound by any restrictive covenant with a current or former employer?",
    // GitLab's own wording, from the real run of this round
    "Are you subject to any employment agreements and/or post-employment restrictions with your current employer or a past employer?",
    "Have you previously worked at or consulted for Saviynt?", "Have you ever been convicted of a felony?",
    "Were you referred by a current employee?", "What is your date of birth?", "Are you related to anyone on our board?",
    "Have you ever been terminated or asked to resign?", "Are you a current or former government official?"];
  for (const label of history) {
    const x = got(row(label, yn), k, { company: "Saviynt" });
    assert.ok(mine(x), label);
    assert.equal(F.askList([x]).length, 0, label);
  }
  // questions about experience that only sound similar still go to the model, to be answered from the facts
  for (const label of ["Have you worked with SQL before?", "Have you ever used Tableau in a previous internship?", "Describe a project you are proud of"])
    assert.equal(got(row(label, { type: "textarea" }), k, { company: "Saviynt" }).kind, "ai", label);
});

// From the real run of this round (GitLab, Greenhouse): the options as the live form has them, and its two questions
// about where the applicant is.
test("real form: GitLab's sponsorship options and country questions", () => {
  const options = ["No", "Yes, Netherlands Highly Skilled Migrant Visa", "Yes, Ireland Highly Skilled Worker Visa", "Yes, EU Blue Card",
    "Yes, USMCA Professional (TN) Visa (USA)", "Yes, F-1 Visa OPT (USA)", "Yes, but not one of the visas listed here"];
  const ask = row("Will you now or in the future require sponsorship for a visa to remain in your current location?", { type: "select", options });
  // a list of visas is never picked from, for anyone (the user chooses)
  for (const v of ["f1_student", "h1b"]) assert.ok(mine(got(ask, as(v), { country: "US" })), v);
  assert.ok(mine(got(ask, as("f1_opt", false), { country: "US" })));
  assert.ok(mine(got(ask, as("f1_opt"), { country: "Canada" })));
  // the country the user lives in: only from a resume header whose city is in a US state
  const countries = ["Canada", "United Kingdom", "United States", "United States Minor Outlying Islands"];
  const home = (location) => ({ ...as("f1_opt"), location });
  for (const label of ["What is your current country of residence?", "Please choose the country in which you are located.", "Country"]) {
    const y = got(row(label, { type: "select", options: countries }), home("Boston, MA"));
    assert.deepEqual([y.kind, y.value, y.source], ["profile", "United States", "country"], label);
    assert.notEqual(got(row(label, { type: "select", options: countries }), home("Toronto")).kind, "profile", label);
    assert.notEqual(got(row(label, { type: "select", options: countries }), home("")).kind, "profile", label);
  }
  assert.equal(got(row("Country of residence"), home("Seattle, WA 98101")).value, "United States");
  // not a question about where the user lives
  for (const label of ["Country of citizenship", "Which country issued your passport?", "Are you located in a country where we have an entity?"])
    assert.notEqual(got(row(label, { type: "select", options: ["Yes", "No", ...countries] }), home("Boston, MA")).value, "United States", label);
});

// ------------------------------------------------------------------------------------------------------------------
const R = await import("../src/lib/resume.ts");
const FACTS = [
  { id: 1, kind: "education", content: { statement: "M.S. in Business Analytics at Lakeview University, Sep 2025 to May 2027. GPA 3.82/4.0.", org: "Lakeview University", role: "M.S. in Business Analytics", start: "2025-09", end: "2027-05" } },
  { id: 2, kind: "education", content: { statement: "B.A. in Economics at Eastbridge University.", org: "Eastbridge University", role: "B.A. in Economics", start: "2021-09", end: "2025-06" } },
  { id: 3, kind: "experience", content: { statement: "Data Analyst Intern at Brightline Retail in Shanghai, Jun to Sep 2024.", org: "Brightline Retail", role: "Data Analyst Intern", start: "2024-06", end: "2024-09" } },
  { id: 4, kind: "accomplishment", content: { statement: "Built a weekly sales dashboard in Tableau and SQL that 6 regional managers used to review store performance.", org: "Brightline Retail", numbers: ["6"] } },
  { id: 5, kind: "skill", content: { statement: "Python, SQL, Tableau, Excel, scikit-learn" } },
];

test("P1-5 school, degree, major, GPA and graduation come from the education facts when the profile is empty", () => {
  const edu = F.eduOf(FACTS);
  assert.deepEqual(edu, { school: "Lakeview University", degree: "Master's", major: "Business Analytics", grad: "May 2027", gpa: "3.82/4.0" });
  const k = as("f1_opt");                                             // no school, degree, major or graduation in the profile
  const v = (label, o) => got(row(label, o), k, { edu }).value;
  assert.equal(v("School", { id: "school--0", type: "education" }), "Lakeview University");
  assert.equal(v("Degree", { id: "degree--0", type: "education" }), "Master's");
  assert.equal(v("Discipline", { id: "discipline--0", type: "education" }), "Business Analytics");
  assert.equal(v("GPA"), "3.82/4.0");
  assert.equal(v("Expected graduation date"), "May 2027");
  assert.equal(v("Highest level of education", { type: "select", options: ["Bachelor's Degree", "Master's Degree", "Doctorate"] }), "Master's Degree");
  // the profile's own fields win; and with neither, the question is the user's, never the model's
  assert.equal(got(row("School"), { ...k, school: "Profile U" }, { edu }).value, "Profile U");
  assert.ok(mine(got(row("GPA"), k, { edu: F.eduOf(FACTS.slice(1)) })));
  assert.ok(mine(got(row("School"), k)));
  assert.equal(F.yearsOf(FACTS, new Date("2026-12-11")), 0.3);
  assert.equal(F.yearsOf([...FACTS, { kind: "experience", content: { start: "2024-08", end: "present" } }], new Date("2026-12-11")), 2.6);
});

test("QA section 3: a written answer may only say what the facts it cites say", () => {
  const tools = { numbersIn: R.numbersIn, skillsIn: (s) => ["Seurat", "Scanpy", "scikit-learn", "Tableau", "SQL", "Adobe Illustrator"].filter((x) => s.toLowerCase().includes(x.toLowerCase())) };
  const bad = (answer, ids = [4]) => F.answerProblem(answer, ids, FACTS, tools, "Why are you a fit for the Data Analyst role at Saviynt?");
  assert.equal(bad("At Brightline Retail I built a weekly sales dashboard in Tableau and SQL that 6 regional managers used."), null);
  assert.match(bad("I built dashboards.", []).en, /none of your facts/);
  assert.match(bad("I built dashboards.", [99]).en, /do not exist: 99/);
  assert.match(bad("I built a dashboard that 40 managers used.").en, /Numbers not in the cited facts: 40/);
  assert.match(bad("I analysed single-cell data using Seurat, Scanpy and scikit-learn.").en, /Seurat, Scanpy/);
  assert.match(bad("I work daily in Adobe Illustrator.").en, /Adobe Illustrator/);
  assert.match(bad("I work daily in Tableau and SQL.").en, /do not say: daily/);
  assert.match(bad("I have 3 years of experience with Tableau.").en, /3/);
  assert.equal(bad("I want to bring my Tableau work to Saviynt as a Data Analyst."), null);   // names from the question are not claims

  const qs = F.classify([row("Why us?", { id: "w", type: "textarea" }), row("Pick one", { id: "p", type: "select", options: ["Red", "Blue"] }),
    row("Tools you use", { id: "t" }), row("Anything else?", { id: "e", required: false })], known);
  const drafts = F.checkDrafts(qs, [{ id: "w", answer: "I built a weekly sales dashboard in Tableau and SQL.}", fact_ids: [4] },
    { id: "p", answer: "Blue", fact_ids: [] }, { id: "t", answer: "I work daily in Adobe Illustrator.", fact_ids: [4] }], FACTS, tools);
  assert.equal(drafts[0].answer, "I built a weekly sales dashboard in Tableau and SQL.");      // the stray brace is gone (QA P2)
  const out = F.applyDrafts(qs, drafts, "done");
  assert.deepEqual(out.map((x) => [x.kind, x.value]), [["ai", "I built a weekly sales dashboard in Tableau and SQL."], ["ai", "Blue"], ["user", ""], ["skip", ""]]);
  assert.equal(out[2].draft, "I work daily in Adobe Illustrator.");    // kept for the user to correct, never filled in
  assert.equal(out[2].hint.code, "unbacked");
  // while the answers are being written nothing is decided; when the call failed, the open questions are the user's
  assert.equal(F.applyDrafts(qs, [], "running")[0].kind, "ai");
  assert.deepEqual(F.applyDrafts(qs, [], "failed").map((x) => x.kind), ["user", "user", "user", "skip"]);
  assert.equal(F.tidyAnswer("Thanks (see {this})."), "Thanks (see {this}).");
  // lib/tailor.ts's own form call gets no questions any more
  assert.equal(F.forModel(qs).length, 0);
});

test("a degree written in full or in short is the same degree; a different kind of degree is not", () => {
  const fact = (id, kind, statement, org = null, role = null) => ({ id, kind, content: { statement, quote: statement, org, role } });
  const tools = { numbersIn: () => [], skillsIn: () => [] };
  const say = (answer, ...statements) => F.answerProblem(answer, [1], statements.map((s, i) => fact(i + 1, "education", s, "Fictional State University", "Student")), tools, "Why us?");
  // the same degree in other words passes
  for (const [answer, have] of [
    ["I am finishing a Master's degree in Data Science.", "M.S. in Data Science"],
    ["I am finishing a Master of Science in Data Science.", "M.S. in Data Science"],
    ["I earned an M.S. in Data Science.", "Master of Science in Data Science"],
    ["I earned a Master's degree.", "M.A. in History"],                               // a bare "Master's degree": any master's
    ["I hold a Bachelor's degree in Computer Science.", "B.S. in Computer Science"],
    ["I hold a Bachelor of Science in Computer Science.", "B.S. in Computer Science"],
    ["I hold a B.S. in Computer Science.", "Bachelor of Science in Computer Science"],
    ["I hold a Bachelor's degree.", "B.E. in Electronics"], ["I hold a B.E. in Electronics.", "Bachelor of Engineering in Electronics"],
    ["I hold a B.A. in Economics.", "Bachelor of Arts in Economics"], ["I hold an MBA.", "MBA, Fictional School of Business"],
  ]) assert.equal(say(answer, have), null, `${answer} | ${have}`);
  // another kind, or a degree the facts do not have
  for (const [answer, have, word] of [
    ["I am finishing an MBA.", "M.S. in Data Science", "MBA"],
    ["I am finishing a Master of Arts in Data Science.", "M.S. in Data Science", "Master of Arts"],
    ["I earned an M.A. in Data Science.", "M.S. in Data Science", "M\\.A"],
    ["I hold a B.S. in Electronics.", "B.E. in Electronics", "B\\.S"],
    ["I hold a Bachelor of Science in Electronics.", "B.E. in Electronics", "Bachelor of Science"],
    ["I hold a B.E. in Electronics.", "B.S. in Electronics", "B\\.E"],
    ["I earned a Ph.D. in Data Science.", "M.S. in Data Science", "Ph\\.D"],
    ["I am a PhD candidate.", "M.S. in Data Science", "PhD"],
    ["I earned a Master's degree.", "B.S. in Data Science", "Master"],               // no master's in the facts at all
    ["I am finishing a Master of Science in Data Science.", "Master's degree in Data Science", "Master of Science"],   // the facts do not say which kind
    ["I earned a Master of Public Policy.", "M.S. in Data Science", "Master of Public Policy"],
  ]) assert.match(say(answer, have)?.en ?? "(passed)", new RegExp(`Not in your facts: .*${word}`), `${answer} | ${have}`);
  // a person's initial is not a degree: "M. Lee" / "B. Lee" in a fact back no "Master's degree" or "Bachelor's degree"
  for (const [answer, have, word] of [
    ["I earned a Master's degree.", "Worked with M. Lee on a dashboard", "Master"],
    ["I hold a Bachelor's degree.", "Mentored by B. Lee in the lab", "Bachelor"],
  ]) assert.match(say(answer, have)?.en ?? "(passed)", new RegExp(`Not in your facts: .*${word}`), `${answer} | ${have}`);
  assert.equal(say("I hold a Bachelor's degree.", "B.Tech in Civil Engineering"), null);
  assert.equal(say("I earned a Master's degree.", "M.B.A., Fictional School of Business"), null);
  // the question or the job (the "around" text) does not back a degree
  assert.match(F.answerProblem("I earned an MBA.", [1], [fact(1, "education", "M.S. in Data Science")], tools, "MBA preferred")?.en ?? "", /MBA/);
  // other words are not loosened: a name still has to be in the facts
  assert.match(say("I studied at Harvard for my Master's degree.", "M.S. in Data Science").en, /Harvard/);
});

test("every question given to the AI is answered or left to the user in so many words; one left is shown to the user", () => {
  const tools = { numbersIn: R.numbersIn, skillsIn: () => [] };
  const qs = F.classify([row("Why us?", { id: "w", type: "textarea" }), row("Tools you use", { id: "t" }), row("Anything else?", { id: "e", required: false })], known);
  const asked = F.askList(qs);
  assert.deepEqual(asked.map((x) => x.id), ["w", "t", "e"]);
  const check = (answers) => F.checkDrafts(qs, F.givenAnswers(answers), FACTS, tools);
  const lacking = (answers) => F.missingAnswers(asked, check(answers)).map((x) => x.id);
  // no entry, an empty one, an empty one about the work, an entry for another question: lacking
  assert.deepEqual(lacking([]), ["w", "t", "e"]);
  assert.deepEqual(lacking([{ id: "w", answer: "", fact_ids: [] }, { id: "t", answer: "  ", fact_ids: [] }, { id: "e", answer: "", fact_ids: [], about: "work" }]), ["w", "t", "e"]);
  assert.deepEqual(lacking([{ id: "w", answer: "", leave_to_user: "yes" }, { id: "nobody asked", answer: "x", fact_ids: [4], about: "work" }]), ["w", "t", "e"], "only true counts");
  // answered, or left in so many words, or declared not about the work
  assert.deepEqual(lacking([{ id: "w", answer: "I built a weekly sales dashboard in Tableau.", fact_ids: [4], about: "work" }, { id: "t", answer: "", fact_ids: [], leave_to_user: true },
    { id: "e", answer: "", fact_ids: [], about: "personal" }]), []);
  assert.deepEqual(lacking([{ id: "w", answer: "", leave_to_user: true }, { id: "t", answer: "", leave_to_user: true }]), ["e"], "an optional question is no exception");
  // a mark with an answer beside it does not leave anything: the answer is what counts (and is checked)
  const both = check([{ id: "w", answer: "I built a weekly sales dashboard in Tableau.", fact_ids: [4], about: "work", leave_to_user: true }]);
  assert.equal(both[0].leave, undefined);
  // the page: a left question is the user's, even when it is optional, with its own hint; the others are as before
  const left = F.applyDrafts(qs, check([{ id: "w", answer: "", leave_to_user: true }, { id: "e", answer: "", leave_to_user: true }]), "done");
  assert.deepEqual(left.map((x) => [x.id, x.kind, x.hint?.code]), [["w", "user", "ai_left"], ["t", "user", undefined], ["e", "user", "ai_left"]]);
});

const P = await import("../src/app/add/posting.ts");
test("P1-9 the pay range of a pasted posting: range, period and currency", () => {
  const pay = (s) => P.payIn(s);
  assert.deepEqual(pay("The base salary range for this role is $130,000 - $155,000."), { min: 130000, max: 155000, period: "year", currency: "USD" });
  assert.deepEqual(pay("Compensation: $108,000–$126,000 plus equity"), { min: 108000, max: 126000, period: "year", currency: "USD" });
  assert.deepEqual(pay("Pay: $58,000–$72,000 annually"), { min: 58000, max: 72000, period: "year", currency: "USD" });
  assert.deepEqual(pay("Salary $120k-$150k"), { min: 120000, max: 150000, period: "year", currency: "USD" });
  assert.deepEqual(pay("Salary: $120-150k per year"), { min: 120000, max: 150000, period: "year", currency: "USD" });
  assert.deepEqual(pay("Hourly rate: $45.00 - $55.00 per hour"), { min: 45, max: 55, period: "hour", currency: "USD" });
  assert.deepEqual(pay("This internship pays $40/hr."), { min: 40, max: 40, period: "hour", currency: "USD" });
  assert.deepEqual(pay("Salary range: CAD $90,000 to $110,000"), { min: 90000, max: 110000, period: "year", currency: "CAD" });
  assert.deepEqual(pay("€60,000 – €70,000 per year"), { min: 60000, max: 70000, period: "year", currency: "EUR" });
  assert.deepEqual(pay("Salary: $90,000 - $110,000 CAD"), { min: 90000, max: 110000, period: "year", currency: "CAD" });
  // a number whose unit nobody stated is not a salary we can type (QA: "400")
  assert.equal(pay("Compensation: $400"), null);
  assert.equal(pay("Pay range $400 - $500").period, "unclear");
  // money that is not pay, and numbers that are not money
  assert.equal(pay("We raised $50 million from investors and serve 2 - 3 million users. 401k match."), null);
  assert.equal(pay("A $5,000 sign-on bonus and 3-5 years of experience required."), null);
  assert.equal(pay(""), null);
  // the range wins over other money in the text
  assert.deepEqual(pay("We raised $120 million. The salary range is $95,000 to $115,000 per year, plus a $2,000 stipend."), { min: 95000, max: 115000, period: "year", currency: "USD" });
});

test("P2 company names lose the posting channel the board was named for", () => {
  assert.equal(P.cleanCompany("CTC Lateral - Website & LinkedIn"), "CTC Lateral");
  assert.equal(P.cleanCompany("Acme (External)"), "Acme");
  assert.equal(P.cleanCompany("Acme - Careers Page"), "Acme");
  assert.equal(P.cleanCompany("Procter & Gamble"), "Procter & Gamble");
  assert.equal(P.cleanCompany("Coca-Cola"), "Coca-Cola");
  assert.equal(P.cleanCompany("Indeed"), "Indeed");
  assert.equal(P.cleanCompany("Lakeview University - Campus"), "Lakeview University");
});

test("school questions worded as 'currently working toward', 'major(s)/minor(s)' and 'anticipated graduation term' come from the profile", () => {
  assert.equal(kindOf(row("What is your major(s)/minor(s)?")).value, "Business Analytics");
  assert.equal(kindOf(row("What degree are you currently working toward?")).value, "Master's");
  assert.equal(kindOf(row("When is your anticipated graduation term?")).value, "May 2027");
  // a minor alone is not in the profile: not guessed from the major
  assert.notEqual(kindOf(row("What is your minor?")).kind, "profile");
  // a question about someone else's school is still not the user's
  assert.notEqual(kindOf(row("What degree is your manager working toward?")).kind, "profile");
});

// a sponsorship question with a note that only says what "sponsorship" covers (a public Greenhouse form's own words)
const DEFINING = "<p>For purposes of this question &ldquo;sponsorship or support for an immigration-related employment benefit&rdquo; means &ldquo;an H-1B visa petition, an O-1 visa petition, an E-3 visa petition, F-1 OPT STEM application, TN status and &lsquo;job flexibility benefits&rsquo; (also known as I-140 portability or Adjustment of Status portability) for long-delayed adjustment of status applications that have been pending for 180 days or longer.&rdquo;&nbsp;</p>\n<p>(Please ask us if you are uncertain whether you may need immigration sponsorship or desire clarification.)</p>";
test("a note that only widens what sponsorship means keeps a Yes and leaves a No to the user", () => {
  const label = "Will you now or in the future require “sponsorship or support for an immigration-related employment benefit\"?";
  const q = (sponsor, description) => F.classify([row(label, { type: "select", options: ["Yes", "No"], description })],
    { ...known, sponsor, authorized: "Yes" }, { country: "US", company: "Acme" })[0];
  assert.equal(q("Yes", "").value, "Yes");
  // the usual wording, with "/" between kinds, and "including" lists that name H-1B
  for (const note of ["For purposes of this question, 'sponsorship' means an H-1B petition, O-1, TN, E-3, or OPT/STEM OPT extension.", "Sponsorship includes H-1B, O-1 and green card petitions.",
    "Sponsorship means H-1B and an extension.", "Sponsorship means an H-1B petition or extension.", "Sponsorship means an O-1 visa petition, an H-1B visa petition, TN status."]) {
    assert.equal(q("Yes", note).value, "Yes", note);
    assert.equal(q("Yes", note).hint?.code, "wide_note", note);
    assert.equal(q("No", note).kind, "user", note);
  }
  const yes = q("Yes", DEFINING);
  assert.equal(yes.kind, "profile");
  assert.equal(yes.value, "Yes");
  assert.equal(yes.hint?.code, "wide_note");
  // a wider meaning could turn a No into a Yes: the user answers
  const no = q("No", DEFINING);
  assert.equal(no.kind, "user");
  assert.equal(no.value, "");
  // a note that asks something else stays the user's, with either answer
  for (const note of ["If you are willing to pay for your own visa, select Yes.", "Sponsorship means a visa petition. Would your spouse need sponsorship too?",
    "For purposes of this question sponsorship means an H-1B visa petition. Select Yes only if your employer pays the cost.",
    "Sponsorship means an H-1B petition for your dependents.", "Sponsorship means an H-1B petition for your children.", "Sponsorship includes visa petitions for a husband or wife.",
    "Sponsorship means a visa petition for members of your household.", "Sponsorship means a green card petition only (not H-1B).",
    "Sponsorship means OPT STEM extension paperwork only.", "Sponsorship means an H-1B transfer from your current employer.",
    // a list of kinds without H-1B narrows the question: the user answers
    "Sponsorship means CPT.", "Sponsorship refers to a green card application.", "Sponsorship means an I-140 or I-485 application that have been pending 365 days or longer.",
    "Sponsorship means an H-1B extension.", "Sponsorship means an H-1B status extension.", "Sponsorship means H-1B portability.",
    "Sponsorship means an H-1B petition that have been pending 365 days or longer.", "Sponsorship means H-1B status adjustment.",
    // a word in front of H-1B narrows it just like one behind it
    "Sponsorship means an extension of H-1B status.", "Sponsorship means portability of an H-1B petition.", "Sponsorship means pending H-1B petitions.",
    "Sponsorship means long-delayed H-1B petitions.", "Sponsorship means adjustment of H-1B status.",
    "Sponsorship means an O-1 or E-3 petition.","For purposes of this question, sponsorship means TN or E-3 status.", "Sponsorship means H-1B1 status."])
    for (const s of ["Yes", "No"]) assert.equal(q(s, note).kind, "user", `${s}: ${note}`);
});

test("a question that points at the one above is sent with the real one above it", () => {
  const heard = row("How did you hear about this job?", { type: "select", options: ["Job board", "LinkedIn", "Other"], id: "heard" });
  const grad = row("Expected graduation date", { id: "grad" });
  const other = row("If you selected 'Other' for the question above, please tell us where", { type: "textarea", required: false, id: "other_src" });
  const qs = F.classify([grad, heard, other], known);
  // the box above is the "how did you hear" one, filled with a source that is not Other: nothing to ask the model
  assert.equal(qs[1].value, "Job board");
  assert.equal(qs[2].kind, "skip");
  assert.equal(F.askList(qs).length, 0);
  // the box above is still empty: the model gets the true question above and sees "not filled in", never the graduation date
  const open = F.classify([grad, row("Where did you see this job?", { type: "select", options: ["LinkedIn", "Referral"], id: "src", required: false }), other], known);
  const sent = F.askList(open).find((x) => x.id === "other_src");
  assert.ok(sent);
  assert.match(sent.question, /question above it in the form is "Where did you see this job\?"/);
  assert.match(sent.question, /not filled in/);
  assert.doesNotMatch(sent.question, /graduation/i);
  // only "selected Other" is the Other question: "answered Yes to ... any other question above" is not, and a required one is never dropped
  const explain = row("If you answered Yes to this or any other question above, please explain.", { type: "textarea", required: false, id: "why" });
  assert.equal(F.classify([heard, explain], known)[1].kind, "ai");
  assert.equal(F.classify([heard, row("If you chose other countries, list them", { type: "textarea", required: false })], known)[1].kind, "ai");
  assert.equal(F.classify([heard, row("If you selected Other, please say where", { type: "textarea", required: false })], known)[1].kind, "skip");
  assert.equal(F.classify([heard, row("If you selected Other for any question, explain", { type: "textarea", required: false })], known)[1].kind, "ai");
  const must = row("If you selected 'Other' for the question above, please tell us where", { type: "textarea", required: true, id: "must" });
  assert.equal(F.classify([heard, must], known)[1].kind, "ai");
  assert.match(F.askList(F.classify([heard, must], known)).find((x) => x.id === "must").question, /question above it in the form is "How did you hear/);
});

test("degree wordings pick the same degree of a list, never another", () => {
  for (const [v, opts, want] of [["Master's", ["Bachelors", "Masters", "PhD"], "Masters"], ["Masters", ["Bachelor's", "Master's"], "Master's"], ["Master's", ["MA", "Master's Degree"], "Master's Degree"],
    ["M.S.", ["MA", "MS"], "MS"], ["MS", ["M.S.", "MA"], "M.S."], ["Bachelor's", ["Bachelors", "Masters"], "Bachelors"], ["B.A.", ["BS", "BA"], "BA"],
    ["B.S.", ["Bachelor's degree", "BS"], "BS"], ["Bachelor's", ["Bachelor's Degree"], "Bachelor's Degree"], ["Master’s", ["Masters"], "Masters"]])
    assert.equal(F.pickOption(opts, v), want, `${v} in ${opts}`);
  // another degree is not picked for it, and a general "Master's" is not turned into a particular one
  assert.equal(F.pickOption(["Bachelors", "PhD"], "Master's"), "");
  assert.equal(F.pickOption(["MA", "MS"], "M.S."), "MS");
  assert.equal(F.pickOption(["MA", "MSc", "MEng"], "M.S."), "");
  assert.equal(F.pickOption(["BS", "BE"], "B.A."), "");
  assert.equal(F.pickOption(["BA", "BE"], "BS"), "");
  assert.equal(F.pickOption(["MA", "MS"], "Master's"), "");
  assert.equal(F.pickOption(["BA", "BS", "BE"], "Bachelor's"), "");
  assert.equal(kindOf(row("Highest degree", { type: "select", options: ["Bachelors", "Masters", "PhD"] })).value, "Masters");
});

test("job keys and form links", () => {
  assert.deepEqual(F.parseJobKey("ashby:flosports:18bad3c7"), { ats: "ashby", board: "flosports", id: "18bad3c7" });
  assert.equal(F.parseJobKey("workday:x:1"), null);
  assert.equal(F.applyUrl("greenhouse", "ixl", "88"), "https://job-boards.greenhouse.io/embed/job_app?for=ixl&token=88");
  assert.equal(F.applyUrl("lever", "a", "b"), "https://jobs.lever.co/a/b/apply");
  assert.equal(F.stripHtml("<p>One &amp; two</p><p>three</p>"), "One & two\nthree");
});
