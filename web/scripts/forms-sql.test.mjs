// Stale packs and the answers run in the database (db/parts/60_forms.sql; QA P1-7, P1-4), on a fresh embedded
// Postgres, the one the local demo runs on. The statements are the ones the app runs: the stale test of lib/cards.ts
// and the claim of app/apply/form-pack.ts are read out of those files, so a change there is tested here.
// What this cannot show: two claims at the same moment (one connection here); the claim is a single statement, which
// Postgres runs one after the other on the same row. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const WEB = path.join(import.meta.dirname, "..");
const SQL = path.join(WEB, "..", "db");
const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
const pg = await PGlite.create({ extensions: { pg_trgm } });
const apply = async () => { for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8")); };
const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
const one = async (sql, params = []) => (await rows(sql, params))[0];

// the app's own SQL, taken from its source
const src = (f) => fs.readFileSync(path.join(WEB, "src", f), "utf8");
const STALE_PACK = /export const STALE_PACK = `([^`]+)`/.exec(src("lib/cards.ts"))[1];
const CLAIM = /export async function claimDraft[\s\S]*?`(insert into form_drafts[^`]+)`/.exec(src("app/apply/form-pack.ts"))[1];

const U = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const stamp = async (user = U) => (await one("select pack_inputs_at as at from profiles where user_id = $1", [user])).at;
const stale = async (card) => (await one(`select (${STALE_PACK}) as stale from cards c where c.id = $1`, [card])).stale;
const claim = async (card, user = U) => (await rows(CLAIM, [card, user])).length === 1;
/** Run one change and say whether it moved the stamp. The stamp is set back a minute first, so "moved" is certain. */
async function moves(sql, params = [], user = U) {
  await pg.query("update profiles set pack_inputs_at = now() - interval '1 minute' where user_id = $1", [user]);
  const before = await stamp(user);
  await pg.query(sql, params);
  return (await stamp(user)) > before;
}
let cardId;

test("the file applies twice, and a fresh profile has no stamp", async () => {
  await apply();
  await apply();
  for (const [id, mail] of [[U, "a@demo.local"], [OTHER, "b@demo.local"]]) {
    await pg.query("insert into auth.users (id, email) values ($1, $2)", [id, mail]);
    await pg.query("insert into profiles (user_id) values ($1) on conflict (user_id) do nothing", [id]);
  }
  assert.equal(await stamp(), null);
  await pg.query(`insert into jobs (job_key, group_key, company, title, url, ats, status, first_seen, jd_text)
                  values ('greenhouse:acme:1', 'g1', 'Acme', 'Analyst', 'https://example.com/1', 'greenhouse', 'open', current_date, 'We need an analyst.')`);
  cardId = (await one("select want_card($1::uuid, null, 'greenhouse:acme:1', null, null, 'search') as r", [U])).r.card_id;
  assert.ok(cardId);
});

test("a pack is stale only when the profile changed after its run began", async () => {
  await pg.query("update cards set prep = 'ready', prep_started = now() - interval '10 minutes' where id = $1", [cardId]);
  await pg.query(`insert into packs (card_id, user_id, mode, resume, updated_at) values ($1, $2, 'ai', '{}', now() - interval '9 minutes')`, [cardId, U]);
  assert.equal(await stale(cardId), false, "no change yet: not stale");
  await pg.query("update profiles set pack_inputs_at = now() - interval '1 hour' where user_id = $1", [U]);
  assert.equal(await stale(cardId), false, "a change before the pack: not stale");
  await pg.query("update profiles set pack_inputs_at = now() - interval '9 minutes 30 seconds' where user_id = $1", [U]);
  assert.equal(await stale(cardId), true, "a change while the pack was being written: stale");
  await pg.query("update profiles set pack_inputs_at = now() where user_id = $1", [U]);
  assert.equal(await stale(cardId), true, "a change after the pack: stale");
  // prepared again: the run began after the change
  await pg.query("update cards set prep_started = now() + interval '1 second' where id = $1", [cardId]);
  await pg.query("update packs set updated_at = now() + interval '2 seconds' where card_id = $1", [cardId]);
  assert.equal(await stale(cardId), false, "prepared again: no longer stale");
});

test("facts: insert, a change of content, and delete stamp the owner's profile; nothing else does", async () => {
  assert.equal(await moves(`insert into facts (user_id, kind, content) values ($1, 'experience', '{"org":"Acme","statement":"Built a report"}')`, [U]), true, "insert");
  const id = (await one("select id from facts where user_id = $1", [U])).id;
  assert.equal(await moves(`update facts set content = content || '{"statement":"Built two reports"}' where id = $1`, [id]), true, "content changed");
  assert.equal(await moves("update facts set content = content where id = $1", [id]), false, "an update that changes nothing");
  assert.equal(await moves("update facts set kind = 'project' where id = $1", [id]), true, "kind changed");
  // another user's fact does not touch this user's stamp
  assert.equal(await moves(`insert into facts (user_id, kind, content) values ($1, 'skill', '{"statement":"SQL"}')`, [OTHER]), false, "someone else's fact");
  assert.ok(await stamp(OTHER), "the other user's own stamp is set");
  assert.equal(await moves("delete from facts where id = $1", [id]), true, "delete");
});

test("profile: the resume header and the fields the form answers use stamp it; other fields do not", async () => {
  assert.equal(await moves(`update profiles set resume_header = '{"name":"Wei Chen","email":"wei@example.com"}' where user_id = $1`, [U]), true, "resume header");
  assert.equal(await moves(`update profiles set resume_header = '{"name":"Wei Chen","email":"wei@example.com"}' where user_id = $1`, [U]), false, "the same header again");
  assert.equal(await moves("update profiles set visa_status = 'f1_opt' where user_id = $1", [U]), true, "visa status");
  assert.equal(await moves("update profiles set needs_sponsor = true where user_id = $1", [U]), true, "sponsorship");
  assert.equal(await moves("update profiles set school = 'Northeastern University' where user_id = $1", [U]), true, "school");
  assert.equal(await moves("update profiles set degree = 'master', major = 'Analytics', grad_date = '2027-05-01' where user_id = $1", [U]), true, "degree, major, graduation");
  assert.equal(await moves("update profiles set timezone = 'America/Chicago', daily_limit = 5 where user_id = $1", [U]), false, "time zone, limits");
});

test("the answers run: one claim at a time, only the owner's wanted card, a dead run can be claimed again", async () => {
  assert.equal(await claim(cardId, OTHER), false, "another user's card");
  assert.equal(await claim(999999), false, "no such card");
  assert.equal(await claim(cardId), true, "first claim");
  assert.equal(await claim(cardId), false, "second claim while the first runs");
  assert.equal((await one("select state from form_drafts where card_id = $1", [cardId])).state, "running");
  await pg.query("update form_drafts set started_at = now() - interval '7 minutes' where card_id = $1", [cardId]);
  assert.equal(await claim(cardId), true, "a run older than 6 minutes was cut off: claimable");
  await pg.query(`update form_drafts set state = 'failed', error = 'timeout', answers = '[{"id":"q1","answer":"x","fact_ids":[1]}]' where card_id = $1`, [cardId]);
  assert.equal(await claim(cardId), true, "after a failure");
  const d = await one("select state, error, user_id from form_drafts where card_id = $1", [cardId]);
  assert.deepEqual({ state: d.state, error: d.error, user_id: d.user_id }, { state: "running", error: null, user_id: U });
  assert.equal(await claim(cardId, OTHER), false, "another user cannot take over the row");
  // a card no longer wanted: no claim
  await pg.query("update form_drafts set state = 'done' where card_id = $1", [cardId]);
  await pg.query("select release_card($1::uuid, $2::bigint, false)", [U, cardId]);
  assert.equal(await claim(cardId), false, "not wanted any more");
  // the row goes with its card
  await pg.query("delete from cards where id = $1", [cardId]);
  assert.equal((await rows("select 1 from form_drafts where card_id = $1", [cardId])).length, 0);
});
