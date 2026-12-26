// F-1 (in school, OPT, STEM OPT) and sponsorship: any question about "now or in the future" is answered as needing sponsorship, whatever the profile's own
// "needs sponsorship" says (lib/work-auth.ts sponsorAnswer); one about today alone by whether the user may work today; one that counts OPT or CPT as
// sponsorship as Yes. How long the user means to stay is asked of the user, never answered. The page (lib/form.ts) and the extension (extension/fill.js)
// are asked the same questions with what each of them is given. Everyone here is invented. Run: node --test scripts/
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
const F = await import("../src/lib/form.ts");
const W = await import("../src/lib/work-auth.ts");
const { workdayProfile } = await import("../src/lib/workday-pack.ts");

const box = { setTimeout, Event: class {}, HTMLInputElement: class {}, HTMLTextAreaElement: class {}, HTMLSelectElement: class {} };
box.globalThis = box;
vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "extension", "fill.js"), "utf8"), box);

const F1 = [["f1_opt"], ["f1_stem_opt"], ["f1_student", "approved"], ["f1_student", "not_yet"], ["f1_student", null]];
const mayWork = ([visa, f1]) => W.mayWork(visa, f1 ? { f1_work: f1 } : {});
/** The page's question for someone with this status and this answer to "needs sponsorship" */
function page(label, [visa, f1], needs, { options = ["Yes", "No"], description = "", type } = {}) {
  const k = F.knownOf({ visa_status: visa, needs_sponsor: needs, resume_header: {}, onboarding: f1 ? { f1_work: f1 } : {} },
    { degree: "", grad: "", salary: "", authorized: mayWork([visa, f1]) ? "Yes" : "", sponsor: W.sponsorAnswer(visa, needs) });
  return F.withCheck(F.classify([{ id: "q", label, type: type ?? "select", required: true, options, section: "", description }], k, { country: "US", company: "Harborpoint" }))[0];
}
const extension = (label, who, needs, description = "") => box.__jh.legalWant(label,
  workdayProfile({ visa_status: who[0], needs_sponsor: needs }, {}, mayWork(who), W.freeToWork(who[0])), { options: ["Yes", "No"], description, section: "", company: "Harborpoint", country: "US" })?.answer || "";
/** Both sides say `want` ("" = left to the user), for each answer the profile may hold */
function both(label, who, want, needs = [true, false, null]) {
  for (const n of needs) {
    const q = page(label, who, n), v = q.kind === "profile" ? q.value : "";
    assert.equal(v, want, `page, ${who}/${n}: ${label}`);
    if (v) assert.equal(q.check, "legal", `yellow: ${label}`);
    assert.equal(extension(label, who, n), want, `extension, ${who}/${n}: ${label}`);
  }
}

test("on F-1, sponsorship 'now or in the future' is always needed, whatever the profile says and however it is asked", () => {
  for (const who of F1) {
    for (const label of ["Will you now or in the future require sponsorship for employment visa status (e.g., H-1B visa status)?", "Will you now or in the future require visa sponsorship?",
      "Do you now or will you require sponsorship?", "Will you require sponsorship in the future?", "Do you require sponsorship?", "Will you ever require sponsorship?",
      "Do you anticipate needing sponsorship in the future?", "Will you at any point require sponsorship to continue working in the U.S.?", "Will you require sponsorship after your OPT ends?",
      "Will you need sponsorship once your OPT expires?", "Will you require sponsorship when your current work authorization expires?",
      "Do you now or will you in the future require immigration sponsorship or support?", "Will you now or in the future require visa support?", "Do you require visa support?"]) both(label, who, "Yes");
    for (const label of ["Are you authorized to work in the U.S. without sponsorship now or in the future?", "Are you authorized to work in the U.S. without sponsorship?", "Can you work without visa support?",
      "I am currently authorized to work in the U.S. and will not require sponsorship."]) both(label, who, "No");
  }
});

test("a question that counts OPT or CPT as sponsorship is Yes on F-1, also when it asks about today only", () => {
  for (const who of F1) for (const label of ["Will you now or in the future require sponsorship (including OPT extension)?", "Will you now or in the future require sponsorship (e.g., H-1B, OPT, CPT)?",
    "Will you now or in the future require sponsorship (e.g., F-1 OPT, STEM OPT, H-1B)?", "Will you now or in the future require sponsorship (H-1B, OPT, CPT)?", "Will you now or in the future require sponsorship, including OPT or CPT?",
    "Do you now, or will you in the future, require visa support, including OPT/CPT?", "Do you now or will you in the future require sponsorship for an employment-based visa, including F-1 OPT, CPT, or H-1B?",
    "Do you currently require sponsorship (including OPT or CPT)?", "Do you currently require sponsorship, including OPT/CPT?"]) {
    both(label, who, "Yes");
    assert.equal(page(label, who, true).hint?.code, "wide_opt_f1", label);
  }
  // said in the note under the question: the page answers; the extension leaves any question with such a note to the user, as before
  for (const description of ["For purposes of this question, sponsorship includes OPT, CPT, STEM OPT and H-1B.", "Please note this includes OPT/CPT."]) for (const label of ["Will you now or in the future require sponsorship?", "Do you currently require sponsorship?"]) {
    const q = page(label, ["f1_opt"], false, { description });
    assert.deepEqual([q.value, q.check, q.hint?.code], ["Yes", "legal", "wide_note_f1"], `${label} [${description}]`);
    assert.notEqual(extension(label, ["f1_opt"], false, description), "No");
  }
});

test("a question about today only: by whether the user may work today, yellow and with the reason", () => {
  for (const who of F1) {
    const may = mayWork(who);
    for (const label of ["Do you currently require visa sponsorship?", "Do you require visa sponsorship at this time?", "Do you require sponsorship to work in the US today?"]) both(label, who, may ? "No" : "");
    both("Are you currently authorized to work in the U.S. without sponsorship?", who, may ? "Yes" : "");
    assert.equal(page("Do you currently require visa sponsorship?", who, true).hint?.code, may ? "f1_now" : "f1_work");
  }
});

test("words that look past today make it Yes on F-1; a question that could be read both ways, or lists OPT as a permit to work, is left to the user", () => {
  for (const who of F1) {
    for (const label of ["Do you currently need sponsorship at any point?", "Do you currently require future sponsorship?", "Do you currently anticipate needing sponsorship?", "Will you require sponsorship to continue your current employment?",
      "Will you ever require sponsorship to maintain your current employment?", "Will you require sponsorship to extend your current authorization to work in the US?", "Will you now or in the future require immigration support?",
      "Do you currently, or will you in the future, require sponsorship for employment visa status?", "Will you require visa sponsorship, either now or in the future?",
      "Will you now or in the future require sponsorship (including, but not limited to, H-1B, OPT, CPT)?"]) both(label, who, "Yes");
    for (const label of ["Are you currently authorized to work in the US without requiring sponsorship at any point?", "Are you currently authorized to work in the US without the need for future sponsorship?"]) both(label, who, "No");
    for (const label of ["Will you now require sponsorship?", "Will you require sponsorship at this time?", "Do you currently require sponsorship to continue working in the US?", "Are you authorized to work in the US at any time?",
      "Are you currently authorized to work in the US (including OPT/CPT) without sponsorship?", "Are you authorized to work in the U.S. (e.g., OPT, CPT) without visa sponsorship?", "Do you have work authorization without sponsorship (e.g., OPT, F-1, CPT)?"]) both(label, who, "");
    assert.equal(page("Are you currently authorized to work in the US without sponsorship?", who, true, { description: "This includes OPT/CPT." }).value, "");
  }
  assert.equal(page("Will you require sponsorship at this time?", ["f1_opt"], false).hint?.code, "f1_when");
  // an AI that read "now" into a question that never says it does not turn the answer into a No
  const k = F.knownOf({ visa_status: "f1_opt", needs_sponsor: true, resume_header: {}, onboarding: {} }, { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: "Yes" });
  for (const label of ["Are you seeking a role that will require visa sponsorship?", "Will you be needing sponsorship?", "Are you currently requiring or going to require sponsorship?", "Will you eventually require sponsorship beyond your current status?",
    "Do you require sponsorship now or down the road?", "Do you now require, or might you require, visa sponsorship?", "Do you currently need, or see yourself needing, sponsorship?", "Is sponsorship something you require today?"]) {
    const q = F.classify([{ id: "q", label, type: "select", required: true, options: ["Yes", "No"], section: "", description: "", legal: { kind: "need_sponsor", when: "now" } }], k, { country: "US" })[0];
    assert.notEqual(q.value, "No", label);
  }
  // "now only" in words the rules do not know: the AI's reading alone gives no Yes either
  for (const label of ["Do you need sponsorship at the moment?", "Do you require immediate visa sponsorship?", "Do you need sponsorship at the present time?"]) {
    const q = F.classify([{ id: "q", label, type: "select", required: true, options: ["Yes", "No"], section: "", description: "", legal: { kind: "need_sponsor", when: "now" } }], k, { country: "US" })[0];
    assert.equal(q.value, "", label);
  }
});

test("the other statuses are answered as before: by the user's own 'needs sponsorship'", () => {
  const label = "Will you now or in the future require visa sponsorship?";
  for (const visa of ["h1b", "h4_ead", "citizen", "green_card", "other"]) {
    both(label, [visa], "No", [false]);
    both(label, [visa], "Yes", [true]);
    both(label, [visa], "", [null]);
    assert.equal(page(label, [visa], false).hint, undefined, visa);
  }
  both("Will you now or in the future require sponsorship, including OPT or CPT?", ["citizen"], "No", [false]);
  both("Will you now or in the future require sponsorship, including OPT or CPT?", ["green_card"], "No", [false]);
  // someone else on a permit that ends, who said "not needed": left to them, not a No
  both("Will you now or in the future require sponsorship, including OPT or CPT?", ["h4_ead"], "", [false]);
});

test("how long the user means to stay is the user's to answer: never filled, never handed to the AI", () => {
  for (const label of ["How long do you intend to stay with us?", "What is your long-term plan to work in the U.S.?", "Can you commit to staying for two years?", "How long do you plan to work for our company?", "Do you see yourself staying with us long term?", "Would you stay with us for at least two years?", "What is your expected length of stay?",
    "How long do you see yourself in this role?", "Will you return to your home country after your studies?", "How long would you like to work for our company?", "Are you looking to stay long term?", "Do you plan on going back to your home country?", "Do you intend to return to China after graduation?",
    "Will you leave the U.S. after your program ends?", "What is your intended duration of employment with us?", "How long would you commit to this role?", "What is the minimum length of time you can commit to this position?",
    "How long do you plan to stay in the United States?", "Do you plan to stay in the US after OPT?", "Do you plan to apply for an H-1B visa?", "Do you intend to enter the H-1B lottery?"])
    for (const o of [{}, { type: "textarea", options: [] }]) {
      const q = page(label, ["f1_opt"], false, o);
      assert.deepEqual([q.kind, q.value], ["user", ""], label);
      assert.equal(extension(label, ["f1_opt"], false), "", label);
    }
  // questions about the work itself, in like words, are not swept in
  for (const label of ["How long have you worked with Python?", "How long would it take you to learn a new tool?", "How do you plan to stay organized in a remote role?", "Do you plan to stay current with new technology?", "How many years do you have working with SQL?",
    "How many years would you say you have been working in marketing?", "How long do you typically work with stakeholders before a launch?", "Do you expect to remain enrolled during the internship?", "Can you stay on your feet for 8 hours?", "What would make you want to stay with a company for a long time?", "Do you wish to remain in consideration for other roles?", "Why do you want to stay in the analytics field?"]) assert.notEqual(page(label, ["f1_opt"], false, { type: "textarea", options: [] }).hint?.code, "stay_plan", label);
});

test("the profile's own answer is left alone: the difference is shown with one button, and no reason of the user's goes on a form", () => {
  assert.deepEqual([W.sponsorDiffers("f1_opt", false), W.sponsorDiffers("f1_opt", true), W.sponsorDiffers("f1_opt", null), W.sponsorDiffers("h1b", false), W.sponsorDiffers("citizen", false)], [true, false, false, false, false]);
  const q = page("Will you now or in the future require visa sponsorship?", ["f1_opt"], false);
  assert.deepEqual([q.value, q.hint?.code], ["Yes", "f1_sponsor"]);
  const src = (p) => fs.readFileSync(path.join(import.meta.dirname, "..", "src", p), "utf8");
  for (const p of ["app/settings/StandardAnswers.tsx", "app/onboarding/Onboarding.tsx"]) assert.match(src(p), /sponsorDiffers\([\s\S]{0,400}<SponsorFix/, p);
  // every place that turns the profile into a form's answer goes through the one rule
  for (const p of ["app/apply/form-pack.ts", "lib/workday-pack.ts", "lib/tailor.ts"]) {
    assert.match(src(p), /sponsorAnswer\(/, p);
    assert.doesNotMatch(src(p), /needs_sponsor === true \? "Yes"/, p);
  }
});

test("no written answer tells the employer about the user's own visa plans or how long they mean to stay", () => {
  const facts = [{ id: 1, kind: "experience", content: { org: "Harborpoint", role: "Data Analyst", statement: "Built weekly sales reports in SQL." } }];
  const tools = { numbersIn: (s) => s.match(/\d[\d,.]*/g) ?? [], skillsIn: (s) => ["SQL"].filter((x) => s.includes(x)) };
  const qs = [{ id: "q", label: "Where do you see yourself in five years?", kind: "ai", source: "", options: [], description: "", type: "textarea", required: true, value: "" }];
  const problem = (answer) => F.checkDrafts(qs, [{ id: "q", answer, fact_ids: [1], about: "work" }], facts, tools, "", true)[0].problem?.en ?? "";
  for (const a of ["I am not planning to enter the visa lottery.", "I don't plan to apply for an H-1B.", "Yes, I will return home after my studies.", "After that I want to go back to my home country.", "I only plan to stay for a few months.", "I plan to stay for the length of my OPT.", "My plan is to return home after graduation.", "I plan to go back to China after I graduate.",
    "I am going to leave the United States when my program ends.", "I plan to stay about a year.", "I plan to go home after I graduate.",
    "I only need this job for my OPT year.", "My plan is to work in the U.S. for one year and then head back to China.", "I hope to gain experience here before returning to my home country.", "I have no plans to stay in the U.S. long-term.",
    "I'm not looking to stay in the United States permanently.", "In five years, I see myself back in my home country running a data team.",
    "I don't plan to stay in the United States.", "I do not want to stay in the U.S. after graduation.", "I would like to go home after a year.", "I'm only looking for a one-year role before I go home.", "I am only here temporarily and will go home next year.",
    "I will only be in the United States for twelve months.", "I am hoping to spend a year in the U.S. before I return home.", "I never plan to apply for a green card or an H-1B.", "My plan after graduation is to return home.", "I am leaving the United States after my program.",
    "I'd like to return to China after my OPT.", "I have decided to return to China after graduation.", "My long-term goal is to return to Korea and start my own company.", "I have no intention of staying in the United States after my program.", "I plan to go back to Shanghai once my OPT is over.", "I plan to stay one year.", "I'm only planning to be in the US temporarily.", "I plan to relocate back to Shanghai when my OPT period finishes.", "I see myself moving back to Vietnam in three years.", "I want to gain a year of U.S. experience and then return to China."])
    assert.match(problem(a), /own plans/, a);
  // the same for a cover letter and the two "why" answers, and for the app's own fallback sentence (lib/agent.ts uses writtenProblem)
  assert.match(F.writtenProblem("I plan to go home after I graduate.", [1], facts, tools).en, /own plans/);
  for (const a of ["I built weekly sales reports in SQL and want to lead that work.", "I want to stay with one team and go deeper in SQL.", "I like to work from the home office.", "I built a model for patients returning home after surgery.", "I built a tool so that nurses go home on time.",
    "I helped families move back home after a flood.", "When a report broke, I did not go home until it was fixed.", "I only work on one report at a time until it is right.", "I work best early, so I opt for quiet mornings.", "I want to help patients go home sooner.",
    "I have never wanted to remain long-term in a role where I stop learning.", "I go home with new ideas after every hackathon.", "I plan to go back to SQL for this.", "I would go home each day knowing the reports helped the store teams.", "I would return home from the store with notes on what shoppers asked.", "Before going home I checked each report in SQL.",
    "I will be available for about three months this summer.", "I hope to work on pricing during my first few months.", "I will work through the backlog in my first two months.", "I'm hoping to be with a team for several years.", "Back in my home country, I ran a tutoring group.",
    "I went back to my home country for a summer internship at a bank.", "I want to stay and grow with one team.", "I plan to stay with the team for at least five years.", "I tracked trucks leaving the country at a border crossing.",
    "I would like to work here for a few years as an analyst and then move into management.", "I will use my OPT to start full time in June.", "I plan to move to Germany in September to join your Berlin office.", "I plan to go home to Ohio after graduation.",
    "I do not need H-1B sponsorship now, but I will need it later.", "I have not worked with H-1B filings before."]) assert.doesNotMatch(problem(a), /own plans/, a);
});
