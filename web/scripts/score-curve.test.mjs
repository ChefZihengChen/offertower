// The shown match score (lib/score-curve.ts): 10 × the square root of the raw one, never changing an order, and the same
// numbers from db/parts/98_score_curve.sql, which puts the scores of cards saved before the curve on the shown scale (once).
// Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const { curveScore } = await import("../src/lib/score-curve.ts");
const W = await import("../src/lib/score-weights.ts");
const SQL = path.join(import.meta.dirname, "..", "..", "db");

test("the curve: 0 stays 0, 100 stays 100, it only goes up, and it lifts the middle", () => {
  assert.equal(curveScore(0), 0);
  assert.equal(curveScore(100), 100);
  for (let r = 1; r <= 100; r++) assert.ok(curveScore(r) >= curveScore(r - 1), `${r}`);
  for (let r = 1; r < 100; r++) assert.ok(curveScore(r) >= r && (r > 97 || curveScore(r) > r), `${r} is lifted`);
  // the table in the file's own comment
  const table = { 10: 32, 20: 45, 30: 55, 40: 63, 45: 67, 50: 71, 60: 77, 70: 84, 80: 89, 90: 95 };
  for (const [raw, shown] of Object.entries(table)) assert.equal(curveScore(Number(raw)), shown, `raw ${raw}`);
  // out of range and odd input
  assert.equal(curveScore(-5), 0);
  assert.equal(curveScore(140), 100);
  assert.equal(curveScore(Number.NaN), 0);
  // the gap between a weak and a strong job stays wide
  assert.ok(curveScore(70) - curveScore(30) >= 25);
});

test("the cards saved before the curve: put on the shown scale once, the raw score kept, the same numbers as curveScore", async () => {
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
  const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
  for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
  const [{ id: uid }] = await rows("insert into auth.users (email) values ('curve@demo.local') returning id");
  // an old card for every raw score 0-100, one with no parts, one with no score, one already on the new scale
  for (let r = 0; r <= 100; r++) await rows(`insert into cards (user_id, source, custom, score, score_parts) values ($1, 'paste', $2, $3, $4)`,
    [uid, { company: "Fictional Co", title: `Job ${r}` }, r, r % 2 ? { role: 30, skills: 10 } : null]);
  await rows(`insert into cards (user_id, source, custom, score, score_parts) values ($1, 'paste', '{"title": "no score"}', null, '{"insufficient": true}')`, [uid]);
  await rows(`insert into cards (user_id, source, custom, score, score_parts) values ($1, 'paste', '{"title": "new"}', 77, '{"raw": 60}')`, [uid]);
  await pg.exec(fs.readFileSync(path.join(SQL, "parts", "98_score_curve.sql"), "utf8"));
  const once = await rows("select custom->>'title' as t, score, score_parts from cards order by id");
  for (let r = 0; r <= 100; r++) {
    const c = once[r];
    assert.equal(c.score, curveScore(r), `raw ${r}`);
    assert.equal(c.score_parts.raw, r);
    if (r % 2) assert.equal(c.score_parts.role, 30, "the parts already there stay");
  }
  assert.deepEqual([once[101].score, once[101].score_parts], [null, { insufficient: true }]);
  assert.deepEqual([once[102].score, once[102].score_parts], [77, { raw: 60 }], "a card on the new scale is left alone");
  await pg.exec(fs.readFileSync(path.join(SQL, "parts", "98_score_curve.sql"), "utf8"));
  assert.deepEqual(await rows("select custom->>'title' as t, score, score_parts from cards order by id"), once, "run again: nothing changes");
  await pg.close();
});

test("the weights add up to 100 and skills count for less than direction and level", () => {
  assert.equal(Object.values(W.WEIGHT).reduce((a, b) => a + b, 0), 100);
  assert.ok(W.WEIGHT.skills < W.WEIGHT.level && W.WEIGHT.level < W.WEIGHT.role);
});

test("the cards saved with the old weights: scored again from their parts, once, as match.ts gives them now", async () => {
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
  const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
  for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
  const [{ id: uid }] = await rows("insert into auth.users (email) values ('weights@demo.local') returning id");
  const R = W.ROLE_POINTS;
  // every direction and level value the old weights could give, with what the new ones give (a level that asks for a year or more: 3 off before, 4 now)
  const role = [[30, R.same], [20, R.second], [18, R.close], [15, R.any], [10, R.overlap], [5, R.unknown], [0, 0]];
  const level = [[20, 25], [17, 21], [14, 18], [11, 14], [8, 10], [6, 8], [5, 6], [4, 5], [3, 4], [1, 1], [0, 0]];
  const skills = [[30, 20], [27, 18], [10, W.SKILLS_UNLISTED], [0, 0]];
  const want = [];
  for (const [r0, r1] of role) for (const [l0, l1] of level) for (const [s0, s1] of skills) {
    const penalty = r0 === 18 ? 30 : 0, age = l0 === 8 ? 6 : 0;
    const add = (r, l, s) => Math.max(0, Math.max(0, Math.min(100, r + l + s + 10 + 5 - penalty)) - age);
    const old = add(r0, l0, s0), raw = add(r1, l1, s1);
    want.push({ score: curveScore(raw), raw, role: r1, level: l1, skills: s1 });
    // half of them from before the shown scale: `score` is still the raw one and there is no raw in the parts
    const before = want.length % 2 === 0;
    await rows("insert into cards (user_id, source, custom, score, score_parts) values ($1, 'paste', $2, $3, $4)", [uid, { title: "x" }, before ? old : curveScore(old),
      { role: r0, skills: s0, level: l0, place: 10, major: 5, penalty, age, matched_skills: ["SQL"], ...(before ? {} : { raw: old }) }]);
  }
  // an odd penalty or age counts as none and does not stop the app from starting
  await pg.query("insert into cards (user_id, source, custom, score, score_parts) values ($1, 'paste', '{}', 81, $2)", [uid, { role: 30, skills: 0, level: 20, place: 10, major: 5, penalty: "abc", age: {}, raw: 65 }]);
  want.push({ score: curveScore(75), raw: 75, role: 35, level: 25, skills: 0, odd: true });
  const keep = [[null, { role: 30, skills: 0, level: 20, place: 10, major: 5, penalty: 0, age: 0, raw: 65, insufficient: true }], [77, { raw: 60 }],
    [97, { role: 35, skills: 20, level: 25, place: 10, major: 5, penalty: 0, age: 0, raw: 95, v: W.SCORE_VERSION }]];
  for (const [score, parts] of keep) await rows("insert into cards (user_id, source, custom, score, score_parts) values ($1, 'paste', '{}', $2, $3)", [uid, score, parts]);
  const upgrade = async () => { for (const f of ["98_score_curve.sql", "99_score_weights.sql"]) await pg.exec(fs.readFileSync(path.join(SQL, "parts", f), "utf8")); };
  await upgrade();
  const once = await rows("select score, score_parts from cards order by id");
  want.forEach(({ odd, ...w }, i) => {
    const p = once[i].score_parts;
    assert.deepEqual({ score: once[i].score, raw: p.raw, role: p.role, level: p.level, skills: p.skills }, w, JSON.stringify(p));
    assert.equal(p.v, W.SCORE_VERSION);
    if (!odd) assert.deepEqual(p.matched_skills, ["SQL"], "the rest of the parts stays");
  });
  keep.forEach(([score, parts], i) => assert.deepEqual(once[want.length + i], { score, score_parts: parts }, "nothing to work from, no score, or already done: left alone"));
  await upgrade();
  assert.deepEqual(await rows("select score, score_parts from cards order by id"), once, "run again: nothing changes");
  await pg.close();
});
