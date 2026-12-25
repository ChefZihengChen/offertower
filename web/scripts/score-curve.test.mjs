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
