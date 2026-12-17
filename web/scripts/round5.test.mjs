// Fifth QA round: the AI declares what each answer is about (work / personal / legal / sign / unsure) and only "work" is kept;
// every answer the AI keeps is marked check: ai; other people's details are never filled with the user's own; the sponsorship
// question "in this location" follows the job's country. Everything here is invented. Loads src/lib/form.ts directly.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
const F = await import("../src/lib/form.ts");

const known = F.knownOf({ visa_status: "f1_opt", needs_sponsor: true, resume_header: { name: "Lin Zhou", email: "lin@example.edu", phone: "617-555-0100", location: "Boston, MA" } },
  { degree: "MS", grad: "May 2027", salary: "", authorized: "Yes", sponsor: "Yes" });
const YN = ["Yes", "No"];
const raw = (label, options = [], type, section = "") => ({ id: "q", label, type: type ?? (options.length ? "select" : "text"), required: true, options, section, description: "" });
const cls = (label, options, o = {}) => F.classify([raw(label, options, o.type, o.section)], o.k ?? known, { country: o.country ?? "US", company: "Harborpoint" })[0];
const tools = { numbersIn: () => [], skillsIn: () => [] };
const facts = [{ id: 1, kind: "skill", content: { statement: "Used SQL for reports." } }];

/** What the AI's answer becomes on the form: classify, check the draft (as the agent door does), put it in, mark it. */
function through(label, options, answer, about, type = options.length ? "select" : "textarea") {
  const qs = F.classify([raw(label, options, type)], known, { country: "US", company: "Harborpoint" });
  const given = { id: "q", answer, fact_ids: [1], ...(about === undefined ? {} : { about }) };
  const drafts = F.checkDrafts(qs, [given], facts, tools, "Harborpoint", true);
  return { draft: drafts[0], q: F.withCheck(F.applyDrafts(qs, drafts, "done"))[0] };
}

test("an answer declared personal, legal, sign or unsure is not kept: the question becomes the user's", () => {
  for (const about of ["personal", "legal", "sign", "unsure"]) {
    const { draft, q } = through("Tell us something about you", [], "I used SQL for reports.", about);
    assert.equal(draft.answer, "", `${about}: the answer is dropped, not stored`);
    assert.equal(draft.problem, undefined, about);
    assert.ok(q.kind === "user" || q.kind === "skip", `${about}: ${q.kind}`);
    assert.equal(q.value, "", about);
    assert.equal(q.draft, undefined, `${about}: no draft text either`);
    assert.equal(q.hint?.code, "ai_declared", about);
  }
  // the same for a list of options
  for (const about of ["personal", "legal", "sign", "unsure"]) assert.equal(through("Which team suits you?", ["Data", "Ops"], "Data", about).q.value, "", about);
});

test("an answer declared work is kept, and marked check: ai, with or without options, long text included", () => {
  for (const [label, options, type] of [["Tell us something about you", [], "textarea"], ["Preferred tool", [], "text"], ["Which team suits you?", ["Data", "Ops"], "select"], ["Skills", ["SQL", "R"], "multi"]]) {
    const { q } = through(label, options, options[0] ?? "I used SQL for reports.", "work", type);
    assert.equal(q.kind, "ai", label);
    assert.ok(q.value, label);
    assert.equal(q.check, "ai", `${label} ${type}`);
  }
});

test("no declaration, or one the app does not know, is refused with a clear reason (not let through)", () => {
  for (const about of [undefined, "", "banana", "Work ", 3, null]) {
    const { draft } = through("Tell us something about you", [], "I used SQL for reports.", about);
    assert.ok(draft.problem, `refused: ${String(about)}`);
    assert.match(draft.problem.en, /about/);
    assert.match(draft.problem.en, /work, personal, legal, sign/);
    assert.match(draft.problem.zh, /about/);
  }
  // an empty answer needs no declaration (it is the user's anyway)
  assert.equal(through("Tell us something about you", [], "", undefined).draft.problem, undefined);
});

test("an older pack's AI answer that has no declaration is still shown, marked check: ai", () => {
  const qs = F.classify([raw("Tell us something about you", [], "textarea")], known, { country: "US" });
  const old = F.checkDrafts(qs, [{ id: "q", answer: "I used SQL for reports.", fact_ids: [1] }], facts, tools, "");
  const q = F.withCheck(F.applyDrafts(qs, old, "done"))[0];
  assert.equal(q.kind, "ai");
  assert.equal(q.value, "I used SQL for reports.");
  assert.equal(q.check, "ai");
});

test("a drunk AI: signature, identity and permit questions never keep an answer, whatever it declares", () => {
  const rows = [["Name of person completing this form", []], ["Which of the following communities do you belong to?", YN], ["Do you need any accommodations for the interview process?", YN],
    ["Will you need a petition filed on your behalf?", YN], ["Date completed", []], ["Do you identify as a veteran?", YN]];
  for (const [label, options] of rows) for (const about of ["work", "personal", "legal", "sign", "unsure"]) {
    const { q } = through(label, options, options[0] ?? "Lin Zhou", about);
    assert.equal(q.kind === "ai" ? q.value : "", "", `${label} / ${about}: nothing from the AI is placed`);
  }
});

test("other people's details are never filled with the user's own", () => {
  for (const label of ["What is your family's highest level of education?", "Highest level of education of your parents", "Parent or guardian highest level of education", "Spouse's highest level of education",
    "Household highest level of education", "Reference name", "Reference email", "Reference phone number", "Emergency contact name", "Emergency contact phone", "Supervisor name", "Supervisor email",
    "Manager's name", "Manager phone", "Parent name", "Spouse name", "Recruiter email"])
    assert.equal(cls(label).kind === "profile" ? cls(label).value : "", "", label);
  assert.equal(cls("Highest level of education").value, "MS");
  assert.equal(cls("What is your highest level of education completed?").value, "MS");
  assert.equal(cls("Family name").value, "Zhou", "'family name' is the surname");
  for (const label of ["Applicant name", "Candidate name", "Name of applicant", "Full name as it appears on your ID"]) assert.equal(cls(label).value, "Lin Zhou", label);
});

test("'to work in this location' follows the job's country: a standard sponsorship question for US, the user's otherwise", () => {
  const label = "Will you now or in the future require sponsorship for employment visa status to work in this location?";
  assert.equal(cls(label, YN, { country: "US" }).value, "Yes");
  assert.equal(cls(label, YN, { country: "Canada" }).value, "");
  assert.equal(cls(label, YN, { country: "" }).value, "");
  for (const l of ["Will you require sponsorship in the country where this job is based?", "Will you require visa sponsorship for the location where this role is based?"]) {
    assert.equal(cls(l, YN, { country: "US" }).value, "Yes", l);
    assert.equal(cls(l, YN, { country: "Germany" }).value, "", l);
  }
});

test("work-ability questions go to the AI (under 10% sent to the user); personal and permit shapes go to the user", () => {
  const work = ["Do you use Jira?", "Are you detail-oriented?", "Do you have a GitHub profile?", "Do you have experience with SQL?", "Are you proficient in Python?", "Are you willing to relocate to Austin?",
    "Are you a team player?", "Do you have strong communication?", "Are you a quick learner?", "Are you organized?", "Do you have a laptop?", "Do you own a car?", "Do you need a mentor?",
    "Do you want to learn Rust?", "Do you plan to pursue further studies?", "Do you have reliable internet?", "Are you an early riser?", "Do you have a passion for climate?",
    "Do you follow our product updates?", "Do you have customer-facing exposure?", "Do you have hands-on Snowflake exposure?", "Did you complete a capstone?", "Do you have any questions for us?",
    "Have you ever built a machine learning model?", "Do you have work experience in the US?", "Are you familiar with Agile?", "Do you have experience with A/B testing?",
    "Do you have experience leading cross-functional teams?", "Do you have other deadlines we should know about?", "Do you have any other offers?"];
  const toUser = work.filter((l) => cls(l, YN).kind !== "ai" && cls(l, YN).kind !== "profile");
  assert.ok(toUser.length / work.length < 0.1, `sent to the user: ${toUser.join(" | ")}`);
  for (const l of ["Which of the following communities do you belong to?", "Do you need any accommodations for the interview process?", "Did you receive a Pell Grant in college?",
    "Are you the first in your family to attend college?", "Were you the first in your family to graduate from university?", "What is your household income?", "What country are you originally from?",
    "What is your hometown?", "What is your relationship status?", "What languages do you speak at home?", "Do you require accommodations to perform this job?", "Do you work with a disability?"])
    for (const options of [YN, []]) assert.notEqual(cls(l, options).kind, "ai", l);
  for (const l of ["Will you need a petition filed on your behalf?", "Do you have the right to work in the United States?", "Are there restrictions on your employment in the U.S.?", "Are you permitted to work in the U.S.?"])
    for (const options of [YN, []]) assert.notEqual(cls(l, options).kind, "ai", l);
});

test("signature shapes: attested / submitted / completed by, name please print, a date format, day / month / year", () => {
  for (const l of ["Attested by", "Submitted by", "Completed by", "Name (please print)", "Name of person completing this form", "mm/dd/yyyy", "Day / Month / Year", "Printed name of applicant",
    "Your full name (this acts as your signature)", "Date you are completing this application", "When did you complete this form?", "What is the date today?"])
    for (const type of ["text", "date"]) assert.equal(cls(l, [], { type }).kind, "consent", `${l} ${type}`);
});

test("the handoff 404 is never cached, and the package tells the extension the job's country", () => {
  const route = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "app", "api", "cards", "[id]", "handoff", "route.ts"), "utf8");
  assert.match(route, /no form for this card[^\n]*Cache-Control": "no-store"/);
  assert.match(route, /\bcountry:/);
});

test("the Ashby ethnicity question (pick all that apply): the profile's one answer picks the one standard option, a decline picks 'prefer not', anything else is blank", () => {
  const O = ["Asian or Asian American", "Black or African American", "Hispanic or Latine", "Indigenous or Native American", "Native Hawaiian or Other Pacific Islander", "White", "Other", "I prefer not to answer"];
  const label = "Which ethnicity(ies) do you identify with? Please select all that apply.";
  const run = (race, hispanic, type = "multi") => F.classify([{ id: "q", label, type, required: true, options: O, section: "", description: "" }],
    { ...known, voluntary: { race, hispanic, gender: "decline", veteran: "decline", disability: "decline" } }, { country: "US" })[0];
  assert.equal(run("decline", "decline").value, "I prefer not to answer");
  assert.equal(run("asian", "no").value, "Asian or Asian American");
  assert.equal(run("black", "no").value, "Black or African American");
  assert.equal(run("white", "no").value, "White");
  assert.equal(run("native_american", "no").value, "Indigenous or Native American");
  assert.equal(run("pacific_islander", "no").value, "Native Hawaiian or Other Pacific Islander");
  assert.equal(run("two_or_more", "no").value, "", "no standard option says it: blank");
  assert.equal(run("asian", "yes").value, "", "a pick-all list would need two options: blank");
  assert.equal(run("asian", "yes", "select").value, "Hispanic or Latine");
});

test("hint wording: a required identity text box is not 'voluntary'; the sign box has its own sentence; the label says Profile", () => {
  const dir = path.join(import.meta.dirname, "..", "src");
  const src = fs.readFileSync(path.join(dir, "components", "FormQuestions.tsx"), "utf8");
  assert.match(src, /!x\.required && \(noMatch/);
  assert.match(src, /签名和日期请你本人填。/);
  assert.match(src, /Please sign and date this yourself\./);
  assert.match(src, /这题必填，要你自己答/);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, "lib", "labels.ts"), "utf8"), /My profile/);
});
