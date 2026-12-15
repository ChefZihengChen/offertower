// When real jobs replace the fictional samples, today's feed swaps its undecided sample cards for real ones
// (web/src/lib/feed-sample-core.mjs): cards the user acted on stay, a feed without samples is not touched.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { replaceSampleCards } from "../src/lib/feed-sample-core.mjs";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
const pg = await PGlite.create({ extensions: { pg_trgm } });
for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
const db = { query: rows };

const U = "00000000-0000-4000-8000-0000000000a1";
const DAY = "2026-12-14";
await rows("insert into auth.users (id, email) values ($1, 'a@demo.local')", [U]);
await rows("insert into profiles (user_id) values ($1) on conflict do nothing", [U]);
const job = (key, ats) => rows(
  `insert into jobs (job_key, group_key, company, title, url, ats, first_seen, status) values ($1, $1, $2, 'Analyst', 'https://example.test/x', $3, current_date, 'open')`,
  [key, `Co ${key}`, ats]);
const feed = async () => (await rows("insert into feeds (user_id, day, n) values ($1, $2, 4) returning id::int", [U, DAY]))[0].id;
const card = (feedId, key, rank, decision = "pending") => rows(
  "insert into cards (user_id, job_key, feed_id, source, rank, decision, expires_on) values ($1, $2, $3, 'feed', $4, $5, '2026-12-21')", [U, key, feedId, rank, decision]);
const pick = (...keys) => async (need) => keys.slice(0, need).map((k) => ({ job_key: k, score: 70, score_parts: { role: 30 }, reason: { zh: "好", en: "ok" } }));
const args = (pickFn) => ({ userId: U, day: DAY, size: 4, expires: "2026-12-21", pickFn });
const keysOf = async () => (await rows("select job_key, decision from cards where user_id = $1 order by rank", [U])).map((r) => `${r.job_key}:${r.decision}`);

test("no real job in the table: nothing changes, the samples are all there is", async () => {
  for (const k of ["s1", "s2", "s3", "s4"]) await job(k, "sample");
  const f = await feed();
  for (const [i, k] of ["s1", "s2", "s3", "s4"].entries()) await card(f, k, i + 1);
  assert.deepEqual(await replaceSampleCards(db, args(pick("r1"))), { removed: 0, added: 0 });
  assert.equal((await keysOf()).length, 4);
});

test("real jobs in: undecided sample cards are replaced, the ones the user acted on stay", async () => {
  for (const k of ["r1", "r2", "r3"]) await job(k, "greenhouse");
  await rows("update cards set decision = 'want', prep = 'running' where job_key = 's1'");
  await rows("update cards set decision = 'skip' where job_key = 's2'");
  const r = await replaceSampleCards(db, args(pick("r1", "r2", "r3")));
  assert.deepEqual(r, { removed: 2, added: 2 });
  assert.deepEqual(await keysOf(), ["s1:want", "s2:skip", "r1:pending", "r2:pending"]);
  assert.equal((await rows("select n from feeds where user_id = $1", [U]))[0].n, 4);
  // the samples a card still points at stay; the two nobody points at any more are gone
  assert.deepEqual((await rows("select job_key from jobs where ats = 'sample' order by 1")).map((x) => x.job_key), ["s1", "s2"]);
  assert.deepEqual((await rows("select rank from cards where job_key in ('r1','r2') order by rank")).map((x) => x.rank), [3, 4]);
});

test("a second run changes nothing: the day's feed is stable once there is no sample card left", async () => {
  const before = await keysOf();
  assert.deepEqual(await replaceSampleCards(db, args(pick("r3"))), { removed: 0, added: 0 });
  assert.deepEqual(await keysOf(), before);
});

test("fewer real picks than places: the feed just gets shorter, and n tells the truth", async () => {
  await job("s5", "sample"); await job("s6", "sample");
  const f = (await rows("select id::int from feeds where user_id = $1", [U]))[0].id;
  await rows("delete from cards where job_key in ('r1','r2')");
  await card(f, "s5", 5); await card(f, "s6", 6);
  const r = await replaceSampleCards(db, args(pick("r3")));
  assert.deepEqual(r, { removed: 2, added: 1 });
  assert.equal((await rows("select n from feeds where user_id = $1", [U]))[0].n, 3);
});

test("cards that are not an undecided feed card stay: applied, prepared but still pending, from search; an older day's feed gets a true n", async () => {
  await rows("delete from cards where user_id = $1", [U]);
  await rows("delete from feeds where user_id = $1 and day <> $2", [U, DAY]);
  const f = (await rows("select id::int from feeds where user_id = $1", [U]))[0].id;
  for (const k of ["a1", "a2", "a3", "a4"]) await job(k, "sample");
  await card(f, "a1", 1); await rows("update cards set applied_at = now() where job_key = 'a1'");
  await card(f, "a2", 2); await rows("update cards set prep = 'ready' where job_key = 'a2'");
  await rows("insert into cards (user_id, job_key, source, decision) values ($1, 'a3', 'search', 'pending')", [U]);
  const old = (await rows("insert into feeds (user_id, day, n) values ($1, '2026-12-12', 2) returning id::int", [U]))[0].id;
  await card(old, "a4", 1);
  const r = await replaceSampleCards(db, args(pick("r3")));
  assert.equal(r.removed, 1, "only the old day's plain pending sample card goes");
  assert.deepEqual((await rows("select job_key from cards where user_id = $1 order by job_key", [U])).map((x) => x.job_key), ["a1", "a2", "a3"]);
  assert.equal((await rows("select n from feeds where id = $1", [old]))[0].n, 0);
});
