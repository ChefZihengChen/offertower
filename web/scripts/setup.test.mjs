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
  assert.deepEqual(left.slice(0, 3), ["facts", "needs_sponsor", "visa_status"]);
  assert.ok(!left.includes("f1_work"), "no status yet: the CPT/OPT question does not apply");
  assert.ok(!left.includes("seeking"), "seeking has a default from the graduation date: never reminded");
  assert.equal(left.at(-1), "base_resume");
  assert.equal(left.filter((k) => k.startsWith("voluntary.")).length, 6);
  const it = setupLeft(base()).find((i) => i.key === "apply_auth");
  assert.deepEqual([it.where, it.required, it.ai], ["settings", false, false], "only the user sets it, on the page");
  assert.deepEqual(setupLeft(base()).filter((i) => i.key.startsWith("voluntary.")).map((i) => i.ai), [false, false, false, false, false, false], "the AI never asks the voluntary questions");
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
