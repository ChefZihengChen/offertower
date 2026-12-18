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

test("a pack from before it was kept what it was made from: stale only when a fact was certainly changed after it was written", async () => {
  await pg.query("update cards set prep = 'ready', prep_started = now() - interval '10 minutes' where id = $1", [cardId]);
  await pg.query(`insert into packs (card_id, user_id, mode, resume, updated_at) values ($1, $2, 'agent', '{}', now() - interval '9 minutes')`, [cardId, U]);
  assert.equal(await stale(cardId), false, "no facts changed");
  const fact = (await one(`insert into facts (user_id, kind, content, updated_at) values ($1, 'skill', '{"statement":"SQL"}', now() - interval '9 minutes 30 seconds') returning id`, [U])).id;
  assert.equal(await stale(cardId), false, "a fact from before it was written");
  // the moment of some change of the profile, or of one while it was being written, is not certain enough to say so
  await pg.query("update profiles set pack_inputs_at = now() where user_id = $1", [U]);
  assert.equal(await stale(cardId), false, "something changed, nobody can tell what");
  await pg.query("update facts set updated_at = now() where id = $1", [fact]);
  assert.equal(await stale(cardId), true, "a fact was changed after it was written");
  await pg.query("update facts set user_id = $2 where id = $1", [fact, OTHER]);
  assert.equal(await stale(cardId), false, "another user's fact");
  await pg.query("delete from facts where id = $1", [fact]);
});

test("the base resume: stale while the facts are not the ones it was made from; a new phone number is no reason", async () => {
  const STALE_BASE = /export const STALE_BASE = `([^`]+)`/.exec(src("lib/base.ts"))[1];
  const old = async () => (await one(`select ${STALE_BASE} as s from base_resumes b where b.user_id = $1`, [U])).s;
  const fact = (await one(`insert into facts (user_id, kind, content) values ($1, 'skill', '{"statement":"SQL"}') returning id`, [U])).id;
  await pg.query("insert into base_resumes (user_id, version, content, made_from) select $1, 1, '{}', base_inputs($1)", [U]);
  assert.equal(await old(), false);
  await pg.query("update profiles set resume_header = '{\"phone\":\"555-0100\"}' where user_id = $1", [U]);
  await pg.query("update facts set updated_at = now(), content = content || '{\"en\":\"SQL\",\"was\":[]}' where id = $1", [fact]);
  assert.equal(await old(), false, "the header is printed as it is now; the app's own notes are no change");
  await pg.query("update facts set content = content || '{\"statement\":\"SQL and Excel\"}' where id = $1", [fact]);
  assert.equal(await old(), true);
  await pg.query("update facts set content = content || '{\"statement\":\"SQL\"}' where id = $1", [fact]);
  assert.equal(await old(), false, "put back");
  // from before it was kept: only when that is certain
  await pg.query("update base_resumes set made_from = null, created_at = now() + interval '1 minute'");
  assert.equal(await old(), false);
  await pg.query("update facts set updated_at = now() + interval '2 minutes' where id = $1", [fact]);
  assert.equal(await old(), true);
  await pg.query("delete from base_resumes");
  await pg.query("delete from facts where id = $1", [fact]);
  await pg.query("update profiles set resume_header = '{}' where user_id = $1", [U]);
});

test("a fact edited while the quote was moved to quote_before on file: its old number counts beside no fact read from those words", async () => {
  const { asCorrected } = await import("../src/lib/resume.ts");
  const ON_FILE = /const FACTS_ON_FILE = `([^`]+)`/.exec(src("lib/feed.ts"))[1];
  const words = "Northwind Foods: built a dashboard, cleaned 40,000 records";
  for (const [statement, kept, confirmed] of [["Cleaned 4,000 records", { quote_before: words }, true], ["Built a dashboard", { quote: words }, false]])
    await pg.query("insert into facts (user_id, kind, content, confirmed) values ($1, 'accomplishment', $2, $3)", [OTHER, { statement, org: "Northwind Foods", numbers: [], ...kept }, confirmed]);
  const facts = asCorrected((await rows(ON_FILE, [OTHER])).filter((f) => f.content.org === "Northwind Foods"));
  assert.equal(facts.length, 2);
  for (const f of facts) { assert.match(f.content.quote, /dashboard/); assert.doesNotMatch(f.content.quote, /40,?000/); assert.equal(f.content.quote_before, words); }
  await pg.query("delete from facts where user_id = $1 and content->>'org' = 'Northwind Foods'", [OTHER]);
});

test("a pack that says what it was made from is stale exactly while that is not what the user has now (user test 2026-12-17)", async () => {
  const now = async () => (await one("select pack_inputs($1::uuid) as d", [U])).d;
  const fact = (await one(`insert into facts (user_id, kind, content) values ($1, 'accomplishment', '{"org":"Acme","role":"Analyst","start":"2024-06","statement":"整理了 40,000 条记录","quote":"我整理了 40,000 条记录"}') returning id::int`, [U])).id;
  const set = (more) => pg.query("update facts set content = content || $2::jsonb where id = $1", [fact, JSON.stringify(more)]);
  const written = async () => pg.query("update packs set made_from = $2 where card_id = $1", [cardId, await now()]);
  // "tailor again" claims no run, so the card's run began before every change: only the digest can tell that it is written again
  await pg.query("update cards set prep_started = now() - interval '1 day' where id = $1", [cardId]);
  assert.equal(await stale(cardId), true, "no digest on file: a fact newer than it decides");
  await written();
  assert.equal(await stale(cardId), false, "written from what is there now");
  // what the app writes by itself is no change of the user's
  await set({ en: "Cleaned 40,000 records", numbers: ["40,000"], org_orig: "艾可米", was: [{ statement: "x" }] });
  await pg.query("update facts set updated_at = now(), confirmed = true where id = $1", [fact]);
  await pg.query("update profiles set updated_at = now(), locale = 'en', onboarding = '{\"x\":1}', visa_status = 'f1_opt' where user_id = $1", [U]);
  assert.equal(await stale(cardId), false, "the English of a fact, times, settings, what the page reads live");
  // each thing a resume is made from, and back again
  for (const [what, to, back] of [["statement", { statement: "整理了 4,000 条记录" }, { statement: "整理了 40,000 条记录" }], ["employer", { org: "Globex" }, { org: "Acme" }], ["title", { role: "Intern" }, { role: "Analyst" }],
    ["start", { start: "2024-07" }, { start: "2024-06" }], ["end", { end: "2024-09" }, { end: null }]]) {
    await set(to);
    assert.equal(await stale(cardId), true, `${what} changed`);
    await set(back);
    assert.equal(await stale(cardId), false, `${what} as it was`);
  }
  for (const [col, to] of [["resume_header", '{"location":"Boston, MA"}'], ["major", "Statistics"], ["school", "Lakeview University"], ["degree", "phd"], ["grad_date", "2028-05-01"]]) {
    const was = (await one(`select ${col}::text as v from profiles where user_id = $1`, [U])).v, type = { resume_header: "jsonb", grad_date: "date" }[col] ?? "text";
    await pg.query(`update profiles set ${col} = $2::text::${type} where user_id = $1`, [U, to]);
    assert.equal(await stale(cardId), true, col);
    await pg.query(`update profiles set ${col} = $2::text::${type} where user_id = $1`, [U, was]);
    assert.equal(await stale(cardId), false, `${col} as it was`);
  }
  const more = (await one(`insert into facts (user_id, kind, content) values ($1, 'skill', '{"statement":"SQL"}') returning id`, [U])).id;
  assert.equal(await stale(cardId), true, "a new fact");
  await written();
  assert.equal(await stale(cardId), false, "written again: gone, though no run was claimed");
  await pg.query("delete from facts where id = $1", [more]);
  assert.equal(await stale(cardId), true, "a fact taken away");
  await pg.query("delete from facts where id = $1", [fact]);
  await pg.query("update packs set made_from = null where card_id = $1", [cardId]);
  await pg.query("update profiles set visa_status = null where user_id = $1", [U]);
});

test("a database from before: upgrading changes no fact, and nothing looks changed for it", async () => {
  await pg.query("alter table packs drop column made_from");
  await pg.query("alter table base_resumes drop column made_from");
  const add = async (confirmed, content) => (await one("insert into facts (user_id, kind, content, confirmed) values ($1, 'accomplishment', $2::jsonb, $3) returning id::int", [OTHER, JSON.stringify(content), confirmed])).id;
  const edited = await add(true, { statement: "Cleaned 4,000 records", quote: "I cleaned 40,000 records", org: "Acme" });
  const asRead = await add(false, { statement: "Cleaned 4,000 records", quote: "I cleaned about 4,000 records" });
  const typed = await add(true, { statement: "Built a report", quote: "Built a report" });
  await pg.query("update profiles set pack_inputs_at = now() - interval '1 day'");
  await pg.query("update cards set prep_started = now() - interval '1 hour' where id = $1", [cardId]);
  await pg.query("update packs set updated_at = now() - interval '1 hour' where card_id = $1", [cardId]);
  const at = await stamp(OTHER);
  await apply();
  await apply();
  const c = async (id) => (await one("select content as c from facts where id = $1", [id])).c;
  // what is on file stays; which of its quote still counts is worked out when facts are read (scripts/corrected.test.mjs)
  assert.deepEqual(await c(edited), { statement: "Cleaned 4,000 records", quote: "I cleaned 40,000 records", org: "Acme" });
  assert.equal((await c(asRead)).quote, "I cleaned about 4,000 records");
  assert.deepEqual(await c(typed), { statement: "Built a report", quote: "Built a report" });
  assert.deepEqual(await stamp(OTHER), at, "upgrading is no change of the user's");
  assert.equal((await one("select made_from from packs where card_id = $1", [cardId])).made_from, null);
  assert.equal(await stale(cardId), false);
  await pg.query("delete from facts where user_id = $1", [OTHER]);
});

test("facts: insert, a change of content, and delete stamp the owner's profile; nothing else does", async () => {
  assert.equal(await moves(`insert into facts (user_id, kind, content) values ($1, 'experience', '{"org":"Acme","statement":"Built a report"}')`, [U]), true, "insert");
  const id = (await one("select id from facts where user_id = $1", [U])).id;
  assert.equal(await moves(`update facts set content = content || '{"statement":"Built two reports"}' where id = $1`, [id]), true, "content changed");
  assert.equal(await moves("update facts set content = content where id = $1", [id]), false, "an update that changes nothing");
  assert.equal(await moves(`update facts set content = content || '{"en":"Built two reports"}' where id = $1`, [id]), false, "the English the app keeps beside it");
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
