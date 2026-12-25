// The fixed answers to voluntary self-identification questions (lib/voluntary.ts) and how the form rules use them
// (lib/form.ts classify / withCheck / legalPreview), with no network: node --test scripts/
// The rule under test: an answer is filled only when exactly one option says it; otherwise the question stays the user's.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
const F = await import("../src/lib/form.ts");
const V = await import("../src/lib/voluntary.ts");
const { applyBy } = await import("../src/lib/apply-by.ts");
const J = createRequire(import.meta.url)("../../extension/fill.js");

const base = F.knownOf({ resume_header: { name: "Lin Zhou", email: "lin@example.edu" }, school: "Lakeview University", visa_status: "f1_student", needs_sponsor: true },
  { degree: "Master's", grad: "May 2027", authorized: "Yes", sponsor: "Yes", salary: "" });
const row = (label, options, o = {}) => ({ label, type: "select", required: false, options, section: "EEO", description: "", id: label, ...o });
/** What the rules do with one question for these answers (missing keys are "decline"). */
const run = (r, answers) => F.classify([r], { ...base, voluntary: { ...V.VOLUNTARY_DEFAULTS, ...answers } })[0];
const picked = (r, answers) => { const x = run(r, answers); return x.kind === "profile" ? x.value : ""; };

const DECLINES = ["I don't wish to answer", "I do not want to answer", "Decline to self-identify", "Decline To Self Identify", "Prefer not to say",
  "Prefer not to answer", "Choose not to disclose", "I choose not to disclose", "I decline to answer", "I do not wish to disclose", "I don’t wish to answer"];

test("the allowed values are closed lists with decline first, and unset means decline", () => {
  for (const k of V.VOLUNTARY_KEYS) assert.equal(Object.keys(V.VOLUNTARY[k].values)[0], "decline", k);
  assert.deepEqual(V.voluntaryOf(null), V.VOLUNTARY_DEFAULTS);
  assert.deepEqual(V.voluntaryOf({ voluntary_answers: { gender: "male", race: "nope", veteran: 7 } }), { ...V.VOLUNTARY_DEFAULTS, gender: "male" });
});

test("a change merges key by key; any unknown key or value refuses the whole change", () => {
  const cur = { voluntary_answers: { gender: "male", race: "asian" } };
  assert.deepEqual(V.mergeVoluntary(cur, { hispanic: "no" }), { ...V.VOLUNTARY_DEFAULTS, gender: "male", race: "asian", hispanic: "no" });
  assert.equal(V.mergeVoluntary(cur, { gender: "female" }).race, "asian", "the other answers stay");
  for (const bad of [{ gender: "other" }, { sexuality: "decline" }, { gender: "male", race: "x" }, {}, [], null, "male", { gender: ["male"] }, { __proto__x: 1, gender: "toString" }])
    assert.equal(V.mergeVoluntary(cur, bad), null, JSON.stringify(bad));
});

test("decline is understood in many wordings, and chosen only when exactly one option says it", () => {
  for (const d of DECLINES) {
    assert.equal(picked(row("Gender", ["Male", "Female", d]), {}), d, d);
    assert.equal(picked(row("Gender", ["Male", "Female", d, "Prefer not to say"]), {}), "", "two declining options: left to the user");
  }
  assert.equal(picked(row("Gender", ["Male", "Female"]), {}), "", "no declining option: never the closest one");
  assert.equal(picked(row("Gender", ["Male", "Female", "Decline", "I prefer not to say"]), {}), "");
  assert.equal(picked(row("Gender", []), {}), "", "no options: a text box is the user's");
  // an option that merely contains "not" is not a decline
  assert.equal(picked(row("Veteran status", ["I am not a protected veteran", "I identify as one or more of the classifications of protected veteran"]), {}), "");
});

test("gender, hispanic, veteran, disability: each answer picks its one option", () => {
  const gender = row("Gender", ["Male", "Female", "Non-binary", "Decline To Self Identify"]);
  assert.equal(picked(gender, { gender: "male" }), "Male");
  assert.equal(picked(gender, { gender: "female" }), "Female");
  assert.equal(picked(gender, { gender: "non_binary" }), "Non-binary");
  assert.equal(picked(row("Gender", ["Male", "Female", "Decline"]), { gender: "non_binary" }), "", "no option says it");
  const hisp = row("Are you Hispanic or Latino?", ["Yes", "No", "I don't wish to answer"]);
  assert.equal(picked(hisp, { hispanic: "yes" }), "Yes");
  assert.equal(picked(hisp, { hispanic: "no" }), "No");
  assert.equal(picked(hisp, {}), "I don't wish to answer");
  const hisp2 = row("Ethnicity", ["Hispanic or Latino", "Not Hispanic or Latino", "Decline to self-identify"]);
  assert.equal(picked(hisp2, { hispanic: "yes" }), "Hispanic or Latino");
  assert.equal(picked(hisp2, { hispanic: "no" }), "Not Hispanic or Latino");
  const vet = row("Veteran Status", ["I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "I don't wish to answer"]);
  assert.equal(picked(vet, { veteran: "no" }), "I am not a protected veteran");
  assert.equal(picked(vet, { veteran: "protected" }), "I identify as one or more of the classifications of protected veteran");
  assert.equal(picked(vet, {}), "I don't wish to answer");
  // a "no" never lands on the "yes" option, whichever order they come in
  assert.equal(picked(row("Veteran Status", ["I identify as one or more of the classifications of protected veteran", "I am not a protected veteran"]), { veteran: "no" }), "I am not a protected veteran");
  // "I am a veteran, but not a protected veteran" is a veteran: "no" never picks it, only "I am not a veteran"
  assert.equal(picked(row("Veteran Status", ["I am not a veteran", "I am a veteran, but not a protected veteran", "I don't wish to answer"]), { veteran: "no" }), "I am not a veteran");
  assert.equal(picked(row("Veteran Status", ["I am a veteran, but not a protected veteran", "I identify as protected veteran", "I don't wish to answer"]), { veteran: "no" }), "");
  const dis = row("Disability Status", ["Yes, I have a disability, or have had one in the past", "No, I do not have a disability and have not had one in the past", "I do not want to answer"]);
  assert.equal(picked(dis, { disability: "yes" }), "Yes, I have a disability, or have had one in the past");
  assert.equal(picked(dis, { disability: "no" }), "No, I do not have a disability and have not had one in the past");
  assert.equal(picked(dis, {}), "I do not want to answer");
  // "I do not have a disability" is not a decline
  assert.equal(picked(row("Disability Status", ["I have a disability", "I do not have a disability"]), {}), "");
});

test("race: single list, multi-select, two or more", () => {
  const list = ["American Indian or Alaska Native", "Asian", "Black or African American", "Native Hawaiian or Other Pacific Islander", "White", "Two or more races", "I prefer not to say"];
  const race = row("Race", list);
  const expect = { asian: "Asian", white: "White", black: "Black or African American", native_american: "American Indian or Alaska Native",
    pacific_islander: "Native Hawaiian or Other Pacific Islander", two_or_more: "Two or more races", decline: "I prefer not to say" };
  for (const [v, o] of Object.entries(expect)) assert.equal(picked(race, { race: v }), o, v);
  // a multi-select question follows the same rule: one option, or none
  const multi = row("Race (select all that apply)", list.filter((x) => x !== "Two or more races"), { type: "multi" });
  assert.equal(picked(multi, { race: "asian" }), "Asian");
  assert.equal(picked(multi, { race: "two_or_more" }), "", "no single option says two or more");
  assert.equal(picked(multi, {}), "I prefer not to say");
});

test("race and Hispanic in one question: a guess about Hispanic is never made for the user", () => {
  const combined = ["Hispanic or Latino", "White (Not Hispanic or Latino)", "Black or African American (Not Hispanic or Latino)", "Asian (Not Hispanic or Latino)",
    "American Indian or Alaska Native (Not Hispanic or Latino)", "Native Hawaiian or Other Pacific Islander (Not Hispanic or Latino)", "Two or More Races (Not Hispanic or Latino)", "Decline To Self Identify"];
  const r = row("Race", combined);
  assert.equal(picked(r, { race: "asian", hispanic: "decline" }), "", "Asian chosen, Hispanic left undecided: picking it would say 'not Hispanic'");
  assert.equal(run(r, { race: "asian", hispanic: "decline" }).hint?.code, "voluntary_option");
  assert.equal(run(r, { race: "asian", hispanic: "decline" }).kind, "user");
  assert.equal(picked(r, { race: "asian", hispanic: "no" }), "Asian (Not Hispanic or Latino)");
  assert.equal(picked(r, { race: "two_or_more", hispanic: "no" }), "Two or More Races (Not Hispanic or Latino)");
  assert.equal(picked(r, { race: "asian", hispanic: "yes" }), "Hispanic or Latino");
  assert.equal(picked(r, { race: "decline", hispanic: "decline" }), "Decline To Self Identify");
  assert.equal(picked(r, { race: "decline", hispanic: "no" }), "", "declining race while saying 'not Hispanic' is not one option");
  assert.equal(picked(r, { race: "decline", hispanic: "yes" }), "");
  // the Hispanic option alone in a race list (Lever style)
  const lever = row("Race", ["Hispanic or Latino", "White", "Asian", "Decline to self-identify"]);
  assert.equal(picked(lever, { race: "asian", hispanic: "decline" }), "");
  assert.equal(picked(lever, { race: "asian", hispanic: "no" }), "Asian");
  assert.equal(picked(lever, { race: "decline", hispanic: "decline" }), "Decline to self-identify");
});

test("a form that splits Asian into regions gets no guess", () => {
  const split = ["East Asian", "South Asian", "Southeast Asian", "White", "Black or African American", "Decline to self-identify"];
  assert.equal(picked(row("Race", split), { race: "asian" }), "");
  assert.equal(run(row("Race", split), { race: "asian" }).kind, "user");
  assert.equal(picked(row("Race", split), { race: "white" }), "", "a list with sub-groups outside the equal-employment categories is the user's whole");
  assert.equal(picked(row("Race", ["Asian", "South Asian", "White", "Decline"]), { race: "asian" }), "", "Asian listed beside South Asian: still the user's");
  assert.equal(picked(row("Race", ["Asian (East)", "Asian (South)", "White", "Decline"]), { race: "asian" }), "");
});

test("questions with no field of their own: only a single declining option, else the user", () => {
  const sexual = row("Sexual Orientation", ["Heterosexual", "Gay or Lesbian", "Bisexual", "Prefer not to say"]);
  assert.equal(picked(sexual, { gender: "male", race: "asian" }), "Prefer not to say", "whatever the other answers are");
  assert.equal(picked(row("Sexual Orientation", ["Heterosexual", "Gay or Lesbian", "Bisexual"]), {}), "");
  assert.equal(picked(row("Are you transgender?", ["Yes", "No", "Decline to self-identify"]), {}), "Decline to self-identify");
  assert.equal(picked(row("Are you transgender?", ["Yes", "No"]), {}), "");
  assert.equal(picked(row("Pronouns", ["He/him", "She/her", "They/them", "Prefer not to say", "Choose not to disclose"]), {}), "", "two declining options");
  assert.equal(picked(row("Are you a first-generation college student?", ["Yes", "No", "I'd rather not say"], { section: "Demographic" }), {}), "I'd rather not say");
  assert.equal(picked(row("Do you identify as part of the LGBTQ+ community?", ["Yes", "No", "I do not wish to answer"]), {}), "I do not wish to answer");
  assert.equal(picked(row("Pronouns", [], { type: "text" }), {}), "", "a text box is the user's");
});

test("signature, name and date of a disability form, and a text box, are always the user's", () => {
  for (const r of [row("Name", [], { type: "text" }), row("Signature", [], { type: "text" }), row("Date", [], { type: "date" }), row("Employee ID", [], { type: "text" })]) {
    const x = run(r, { disability: "no" });
    assert.ok(x.kind === "user" || x.kind === "consent", `${r.label}: ${x.kind}`);   // a signature is an agreement: also the user's
    assert.equal(x.value, "");
    assert.notEqual(x.source, "voluntary");
  }
  assert.equal(run(row("Do you have a disability that requires accommodation?", ["Yes", "No"], { section: "" }), { disability: "no" }).kind, "user");
  assert.equal(run(row("Do you have a disability that requires accommodation?", ["Yes", "No"], { section: "" }), { disability: "no" }).value, "", "not a standard wording: nothing from the profile");
});

test("with no answers given the voluntary questions stay the user's, as before", () => {
  const x = F.classify([row("Gender", ["Male", "Female", "Decline"])], base)[0];
  assert.equal(x.kind, "user");
  assert.equal(x.value, "");
  assert.equal(F.classify([row("What gender do you identify as?", ["Male", "Female"], { section: "" })], base)[0].section, "EEO");
});

test("a voluntary question found by its wording outside an EEO section is handled the same", () => {
  const x = run(row("What gender do you identify as?", ["Man", "Woman", "Prefer not to say"], { section: "" }), { gender: "female" });
  assert.equal(x.kind, "profile");
  assert.equal(x.value, "Woman");
  assert.equal(x.section, "EEO");
  assert.equal(x.source, "voluntary");
});

test("check: legal answers and voluntary answers are marked, and only when filled", () => {
  const qs = F.withCheck(F.classify([
    row("Will you now or in the future require visa sponsorship?", ["Yes", "No"], { section: "", required: true }),
    row("Are you legally authorized to work in the United States?", ["Yes", "No"], { section: "", required: true }),
    row("Gender", ["Male", "Female", "Decline To Self Identify"]),
    row("Race", ["Asian", "White"]),                      // no decline option: left to the user
    row("Why do you want to join us?", [], { type: "textarea", section: "" }),
    row("First Name", [], { type: "text", id: "first_name", section: "" }),
  ], { ...base, voluntary: V.VOLUNTARY_DEFAULTS }));
  const by = (l) => qs.find((x) => x.label === l);
  assert.equal(by("Will you now or in the future require visa sponsorship?").check, "legal");
  assert.equal(by("Are you legally authorized to work in the United States?").check, "legal");
  assert.equal(by("Gender").check, "voluntary");
  assert.equal(by("Race").check, undefined);
  assert.equal(by("Race").kind, "user");
  assert.equal(by("Why do you want to join us?").check, undefined);
  assert.equal(by("First Name").check, undefined);
  // a legal question left to the user (a status that is "other") carries no check
  const other = F.withCheck(F.classify([row("Do you require sponsorship?", ["Yes", "No"], { section: "" })], { ...base, visa: "other", needsSponsor: null, sponsor: "", authorized: "" }));
  assert.equal(other[0].kind, "user");
  assert.equal(other[0].check, undefined);
});

test("legalPreview answers with the same rules the form uses", () => {
  const k = (visa, needs) => F.knownOf({ visa_status: visa, needs_sponsor: needs, resume_header: {} },
    { degree: "", grad: "", authorized: ["f1_student", "f1_opt", "h1b", "green_card", "citizen"].includes(visa) ? "Yes" : "", sponsor: needs === true ? "Yes" : needs === false ? "No" : "", salary: "" });
  assert.deepEqual(F.legalPreview(k("f1_student", true)), { authorized: "Yes", sponsor: "Yes" });
  assert.deepEqual(F.legalPreview(k("citizen", false)), { authorized: "Yes", sponsor: "No" });
  assert.deepEqual(F.legalPreview(k("other", null)), { authorized: "", sponsor: "" });
  assert.deepEqual(F.legalPreview(k(null, null)), { authorized: "", sponsor: "" });
  // what the preview says is what a plain question gets on a form
  for (const [visa, needs] of [["f1_student", true], ["citizen", false], ["h1b", true], ["other", null]]) {
    const known = k(visa, needs);
    const p = F.legalPreview(known);
    const q = (label) => F.classify([{ label, type: "select", required: true, options: ["Yes", "No"], section: "", description: "", id: label }], known, { country: "US" })[0];
    assert.equal(q("Are you legally authorized to work in the United States?").value, p.authorized, visa);
    assert.equal(q("Will you now or in the future require visa sponsorship?").value, p.sponsor, visa);
  }
});

test("the extension's best() picks each full option text of a form, and nothing when two read the same", () => {
  const sets = [
    ["Male", "Female", "Decline To Self Identify"],
    ["I am not a protected veteran", "I identify as one or more of the classifications of protected veteran", "I don't wish to answer"],
    ["Yes, I have a disability, or have had one in the past", "No, I do not have a disability and have not had one in the past", "I do not want to answer"],
    ["Hispanic or Latino", "White (Not Hispanic or Latino)", "Asian (Not Hispanic or Latino)", "Two or More Races (Not Hispanic or Latino)", "Decline To Self Identify"],
    ["Yes", "No", "I don’t wish to answer"],
    ["Asian", "Asian or Pacific Islander", "White"],
  ];
  for (const set of sets) for (const o of set) assert.equal(J.best(set, o, (x) => x), o, o);
  assert.equal(J.best(["Yes, I do", "Yes, I do"], "Yes, I do", (x) => x), null, "two identical options: no pick");
});

test("apply_by: Greenhouse, Ashby and Lever are filled by the extension, Workday needs an account", () => {
  assert.equal(applyBy({ ats: "greenhouse" }), "extension");
  assert.equal(applyBy({ ats: "Ashby" }), "extension");
  assert.equal(applyBy({ ats: "lever" }), "extension");
  assert.equal(applyBy({ ats: "workday" }), "account");
  assert.equal(applyBy({ ats: "icims" }), "account");
  assert.equal(applyBy({ ats: "sample" }), "other");
  assert.equal(applyBy({ job_key: "workday:acme/wd5/ext:J-1" }), "account");
  assert.equal(applyBy(null), "other");
});

test("the same fact asked another way is answered from the one answer (12-25: race, ethnicity and Hispanic apart or together, military service)", () => {
  const me = { race: "east_asian", hispanic: "no" };
  assert.equal(picked(row("Please identify your race", ["Asian", "White", "Black or African American", "Hispanic or Latino", "I don't wish to answer"]), me), "Asian");
  // a Hispanic line written another way beside a list that splits Asia: the part of Asia the user gave, once their Hispanic answer is there too
  for (const hisp of ["Hispanic or Latinx", "Hispanic, Latinx or of Spanish Origin"]) {
    const r = row("How would you describe your racial/ethnic background?", ["East Asian", "South Asian", "White", hisp, "I prefer not to answer"]);
    assert.equal(picked(r, me), "East Asian", hisp);
    assert.equal(picked(r, { race: "east_asian", hispanic: "decline" }), "", "Hispanic not answered: picking a race would say 'not Hispanic'");
    assert.equal(picked(r, { race: "east_asian", hispanic: "yes" }), hisp);
  }
  assert.equal(picked(row("Ethnic background", ["East Asian", "South Asian", "Southeast Asian", "White", "Black", "Hispanic or Latinx", "Prefer not to say"]), me), "East Asian");
  // "Have you ever served in the military?": No only for "never served", Yes only for a protected veteran; a plain "not a veteran" may have served
  const served = row("Have you ever served in the military?", ["Yes", "No", "Prefer not to say"]);
  assert.equal(picked(served, { veteran: "never_served" }), "No");
  assert.equal(picked(served, { veteran: "protected" }), "Yes");
  assert.equal(picked(served, { veteran: "no" }), "");
  assert.equal(picked(served, { veteran: "decline" }), "Prefer not to say");
  assert.equal(picked(row("Did you serve in the U.S. Armed Forces?", ["Yes", "No"]), { veteran: "never_served" }), "No");
});
