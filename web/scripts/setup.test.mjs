// What setting up leaves open (lib/setup.ts): one list for the onboarding page, the reminders on the profile and settings pages and the user's AI.
// Answered = done everywhere; skipped = not asked again, still reminded; "each form myself" = done. No server.
import test from "node:test";
import assert from "node:assert/strict";
import { mergeSetup, SETUP_KEYS, settled, setupHushed, setupLeft, setupMarks, voluntaryAnswered } from "../src/lib/setup.ts";

const H = { name: "Mei Lin", email: "mei.lin@example.com" };
const base = (p = {}, more = {}) => ({ profile: { needs_sponsor: null, visa_status: null, grad_date: null, target_roles: [], target_places: [], resume_header: {}, onboarding: {}, ...p },
  facts: 0, base: false, answers: {}, interns: true, ...more });

test("a new user: everything is open, in the order onboarding asks it", () => {
  const left = setupLeft(base()).map((i) => i.key);
  assert.deepEqual(left.slice(0, 3), ["facts", "visa_status", "needs_sponsor"], "the status first: on F-1 the sponsorship question is asked another way");
  assert.ok(!left.includes("f1_work"), "no status yet: the CPT/OPT question does not apply");
  assert.ok(!left.includes("seeking"), "seeking has a default from the graduation date: never reminded");
  assert.deepEqual(left.slice(left.indexOf("resume_header") + 1).filter((k) => !k.startsWith("voluntary.")), ["stories", "base_resume", "salary", "start_date", "relocate", "return_school", "work_prefs", "apply_auth"]);
  assert.ok(!left.includes("prefs") && setupLeft(base(), true).at(-1).key === "prefs", "the look at the other settings is asked for once, never reminded of");
  assert.equal(left.filter((k) => k.startsWith("voluntary.")).length, 6);
  const it = setupLeft(base()).find((i) => i.key === "apply_auth");
  assert.deepEqual([it.where, it.required, it.ai], ["settings", false, true], "asked in the chat too (more than now needs the user's own click: lib/apply-auth-cmd.ts)");
  assert.equal(setupLeft(base()).filter((i) => i.key.startsWith("voluntary.")).every((i) => i.ai), true, "the voluntary questions are asked in the chat too");
});

test("answered is done; F-1 adds the CPT/OPT question; full-time drops back-to-school", () => {
  const p = { needs_sponsor: true, visa_status: "f1_student", grad_date: "2027-05-01", target_roles: ["data_analytics"], target_places: ["CA"], resume_header: H };
  let left = setupLeft(base(p, { facts: 3, base: true, answers: { salary: true, start_date: true, relocate: true } })).map((i) => i.key);
  assert.ok(left.includes("f1_work"));
  assert.ok(left.includes("return_school"));
  assert.ok(!left.includes("facts") && !left.includes("base_resume") && !left.includes("resume_header"));
  left = setupLeft(base({ ...p, onboarding: { f1_work: "not_yet" } }, { facts: 3, base: true, interns: false, answers: { salary: true, start_date: true, relocate: true } })).map((i) => i.key);
  assert.ok(!left.includes("f1_work") && !left.includes("return_school"));
});

test("skip: still reminded, marked skipped, not asked in the chat; self: done", () => {
  const onboarding = { setup: { salary: "skip", relocate: "self", bogus: "skip", start_date: "maybe" } };
  assert.deepEqual(setupMarks(onboarding), { salary: "skip", relocate: "self" }, "unknown keys and values are dropped");
  const left = setupLeft(base({ onboarding }));
  const sal = left.find((i) => i.key === "salary");
  assert.deepEqual([sal.skipped, sal.ai], [true, true]);
  assert.equal(left.find((i) => i.key === "relocate"), undefined, "answered on each form: never reminded");
  assert.equal(settled("relocate", base({ onboarding })), true);
});

test("mergeSetup: merges, takes a mark off with null, refuses anything unknown", () => {
  assert.deepEqual(mergeSetup({ setup: { salary: "skip" } }, { relocate: "self" }), { salary: "skip", relocate: "self" });
  assert.deepEqual(mergeSetup({ setup: { salary: "skip" } }, { salary: null }), {});
  for (const bad of [{}, null, "salary", ["salary"], { nope: "skip" }, { salary: "later" }]) assert.equal(mergeSetup({}, bad), null, JSON.stringify(bad));
  assert.ok(SETUP_KEYS.includes("voluntary.race") && SETUP_KEYS.includes("apply_auth"));
  // "each form myself" is for the form answers only: sponsorship, status, the experience are answered or skipped, never "done" without an answer
  for (const k of ["needs_sponsor", "visa_status", "f1_work", "facts", "base_resume", "voluntary.race"]) {
    assert.equal(mergeSetup({}, { [k]: "self" }), null, k);
    assert.equal(settled(k, base({ visa_status: k === "f1_work" ? "f1_student" : null, onboarding: { setup: { [k]: "self" } } })), false, k);
  }
});

test("done: the questions that are settled by having been looked at; the experience is settled when it is told", () => {
  assert.deepEqual(mergeSetup({}, { work_prefs: "done", prefs: "done" }), { work_prefs: "done", prefs: "done" });
  assert.equal(mergeSetup({}, { salary: "done" }), null);
  assert.equal(settled("work_prefs", base({ onboarding: { setup: { work_prefs: "done" } } })), true);
  assert.equal(settled("work_prefs", base({}, { answers: { onsite: true, remote: true, travel: true, weekend_work: true, night_shift: true, part_time: true } })), true, "answered one by one in settings");
  assert.deepEqual([settled("stories", base()), settled("stories", base({}, { told: true }))], [false, true]);
});

test("the voluntary questions count one by one; answers saved before the list was kept count as all answered", () => {
  assert.deepEqual(voluntaryAnswered({}), []);
  assert.deepEqual(voluntaryAnswered({ voluntary_set: ["race", "nope", "gender"] }), ["race", "gender"]);
  assert.equal(voluntaryAnswered({ voluntary_answers: { gender: "decline" } }).length, 6);
  const left = setupLeft(base({ onboarding: { voluntary_set: ["gender", "race"] } })).filter((i) => i.key.startsWith("voluntary.")).map((i) => i.key);
  assert.deepEqual(left, ["voluntary.hispanic", "voluntary.veteran", "voluntary.disability", "voluntary.lgbtq"]);
});

test("hushed: only what the library or a resume needs is kept by the reminders", () => {
  assert.equal(setupHushed({ setup_hush: true }), true);
  assert.equal(setupHushed({ setup_hush: "yes" }), false);
  assert.equal(setupHushed(null), false);
});
