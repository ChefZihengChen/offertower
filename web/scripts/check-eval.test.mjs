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

test("an answer about the company may use the posting's own words", async () => {
  const { answerProblem } = await import("../src/lib/form.ts");
  const R = await import("../src/lib/resume.ts");
  const { FACTS } = await import("./check-eval.mjs");
  const tools = { numbersIn: R.numbersClaimed, claims: R.answerClaims, asks: R.answerAsks };
  const around = "Contoso Retail Data Analyst. Contoso's real-time analytics platform and automation work, with directors of store operations and a company-wide analytics team.";
  for (const a of ["Contoso's real-time analytics platform excites me.", "I'm excited about Contoso's automation work.",
    "Contoso's work with directors of store operations appeals to me.", "I'm excited to grow with Contoso Retail's company-wide analytics team."])
    assert.equal(answerProblem(a, [2], FACTS, tools, around), null, a);
  // ... but what the user says they did still rests on their facts
  assert.ok(answerProblem("I led a team of analysts at Northwind Foods.", [2], FACTS, tools, `${around} You will lead a team of analysts.`));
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
