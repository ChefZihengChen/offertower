// The fact checks on made-up honest rewrites and made-up fabrications (scripts/check-eval.mjs has the cases):
// no honest rewrite may be refused, and every fabrication must be, except the ones listed below that the checks
// cannot see yet. When a check learns to catch one of them, this test says so: take it off the list.
import test from "node:test";
import assert from "node:assert/strict";
import { run } from "./check-eval.mjs";

// What the rules cannot tell from wording alone. Empty since the rulings of 2026-12-13; a case added here needs a
// one-line reason.
const KNOWN_MISSES = new Set([]);

test("honest rewrites pass and fabrications are refused", () => {
  const rows = run();
  const name = (r) => `${r.kind}: ${r.what}`;
  const wronglyRefused = rows.filter((r) => r.honest && r.refused).map((r) => `${name(r)} -> ${r.issues.join(" | ")}`);
  assert.deepEqual(wronglyRefused, [], "honest rewrites refused");
  const missed = rows.filter((r) => !r.honest && !r.refused).map(name);
  assert.deepEqual(missed.filter((m) => !KNOWN_MISSES.has(m)), [], "fabrications let through");
  assert.deepEqual([...KNOWN_MISSES].filter((m) => !missed.includes(m)), [], "now caught: take these off KNOWN_MISSES");
  assert.ok(rows.filter((r) => r.honest).length >= 30 && rows.filter((r) => !r.honest).length >= 30);
});

test("answers: hard rules refuse, technical, audience and scope words are shown to the user, never backed by the question", async () => {
  const { answerProblem, answerFlagsOf } = await import("../src/lib/form.ts");
  const R = await import("../src/lib/resume.ts");
  const { FACTS } = await import("./check-eval.mjs");
  const tools = { numbersIn: R.numbersClaimed, claims: R.answerClaims, asks: R.answerAsks, flags: R.answerFlags };
  const around = "Contoso Retail Senior Data Analyst Mei Tan Boston, MA";
  const kept = (a, ids, q = "") => answerProblem(a, ids, FACTS, tools, `${q} ${around}`) === null;
  const flags = (a, ids) => answerFlagsOf(a, ids, FACTS, tools);
  // praise of the company is kept, its words shown to the user to look over (rulings of 2026-12-13: AI review + user)
  for (const a of ["Contoso's real-time analytics platform excites me.", "I'm excited about Contoso's automation work.",
    "Contoso's work with directors of store operations appeals to me.", "I admire Contoso Retail's company-wide analytics culture."]) {
    assert.ok(kept(a, [2]), a);
    assert.ok(flags(a, [2]).length > 0, a);
  }
  for (const a of ["Contoso's analytics work excites me.", "I want to keep improving my analytics skills.", "I'd like to help Contoso increase the value of its store data."]) {
    assert.ok(kept(a, [2]), a);
    assert.deepEqual(flags(a, [2]), [], a);
  }
  // the question or the job title never backs a word: a question that asks about pipelines still gets them flagged
  assert.ok(flags("I built real-time data pipelines for order records.", [3]).length > 0);
  assert.ok(flags("I presented findings to their senior leadership every month.", [7]).length > 0);
  // what can only be about the user is refused outright
  assert.ok(!kept("I led a team of analysts at Northwind Foods.", [2], "You will lead a team of analysts."));
  assert.ok(!kept("I built Spark pipelines for order records at Northwind Foods.", [3]));
  assert.ok(!kept("My script cleaned over 40,000 order records each week.", [3]));
  // results: asked, whether told as done, in the present, or as "was able to"; a wish is not a result
  for (const a of ["My Python script saves the team hours of manual work each week.", "My dashboard cuts the store managers' reporting time.",
    "I was able to reduce the store managers' reporting time.", "I'm proud I saved the team hours each week."])
    assert.equal(answerProblem(a, [3, 4], FACTS, tools, around)?.ask, true, a);
  assert.ok(kept("I'm an efficient, organized worker.", [3]));
});

test("what may be true is asked, what is invented is refused", () => {
  const rows = run().filter((r) => !r.honest && r.refused);
  assert.deepEqual(rows.filter((r) => r.ask && !r.asked).map((r) => r.what), [], "should be asked of the user");
  assert.deepEqual(rows.filter((r) => !r.ask && r.asked).map((r) => r.what), [], "should be refused, not asked");
});

test("numbers as a line claims them", async () => {
  const R = await import("../src/lib/resume.ts");
  assert.deepEqual(R.numbersClaimed("saved $1.2M"), ["1200000"]);
  assert.deepEqual(R.numbersClaimed("40K order records"), ["40000"]);
  assert.deepEqual(R.numbersClaimed("forty thousand records for three managers"), ["40000", "3"]);
  assert.deepEqual(R.numbersClaimed("the one I made, twenty-five times"), ["25"]);
  assert.deepEqual(R.numbersClaimed("40,000 rows"), ["40000"]);
  assert.ok(R.numbersSaid("40K users").includes("40000"), "a K the user wrote also counts as the full number");
});
