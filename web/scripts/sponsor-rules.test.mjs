// lib/sponsor.ts jdSignals (the rules that read a pasted job) against the same sentences as pipeline/sponsor.py
// (pipeline/test_sponsor_cases.json), the OPT/CPT tag of lib/labels.ts, and the search filter's SQL for it.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { loadMatch } from "./match-load.mjs";

const cases = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "pipeline", "test_sponsor_cases.json"), "utf8"));
const { M, L } = await loadMatch(async () => []);
const S = await import("../src/lib/sponsor.ts");

test("pasted jobs: the same reading of work-authorization sentences as the pipeline", () => {
  for (const c of cases) {
    const got = S.jdSignals(c.text);
    assert.equal(got.citizens_only, c.citizens ?? false, c.text);
    if (c.stance) assert.equal(got.stance, c.stance, c.text);
    assert.equal(got.opt, c.opt ?? false, c.text);
  }
});

test("the OPT/CPT tag shows only on jobs not closed to students", () => {
  assert.equal(L.optWelcome({ sponsor_status: "jd_no", sponsor_detail: { opt: true } }), true);
  assert.equal(L.optWelcome({ sponsor_status: "no_record", sponsor_detail: {} }), false);
  assert.equal(L.optWelcome({ sponsor_status: "citizens_only", sponsor_detail: { opt: true } }), false);
  assert.equal(L.optWelcome({ sponsor_status: "no_record", clearance: "required", sponsor_detail: { opt: true } }), false);
});

test("the search filter for OPT/CPT finds the same jobs", async () => {
  const pg = await PGlite.create();
  await pg.exec(`create table j (k text, sponsor_status text, citizenship_only boolean, clearance text, sponsor_detail jsonb)`);
  await pg.exec(`insert into j values ('a', 'no_record', null, null, '{"opt": true}'), ('b', 'citizens_only', null, null, '{"opt": true}'),
    ('c', 'jd_yes', null, null, '{}'), ('d', 'jd_no', false, 'required', '{"opt": true}'), ('e', null, null, null, null)`);
  const r = await pg.query(`select k from j where coalesce((j.sponsor_detail->>'opt')::boolean, false) and not ${M.CITIZENS_SQL} order by k`);
  assert.deepEqual(r.rows.map((x) => x.k), ["a"]);
});

test("recent approvals count the data's two latest years, as the pipeline does, not the employer's own", () => {
  const stopped = { "2021": { initial_approval: 25, continuing_approval: 10 } };
  assert.equal(S.recentApprovalsOf(stopped, 2023), 0, "approvals only in FY2021 are not recent when the data runs to FY2023");
  const steady = { "2021": { initial_approval: 1 }, "2022": { initial_approval: 4 }, "2023": { initial_approval: 3, continuing_approval: 5 } };
  assert.equal(S.recentApprovalsOf(steady, 2023), 12);
  assert.equal(S.recentApprovalsOf(steady, null), 0);
});
