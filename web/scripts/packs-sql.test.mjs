// The daily limit in the database (db/parts/30_packs.sql): want_card and release_card on a fresh
// embedded Postgres, the same one the local demo runs on. Also proves every SQL file can be applied twice.
// What this cannot show: two calls at the same moment (one connection here). There the functions rely on the lock
// they take on the user's profile row. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
const pg = await PGlite.create({ extensions: { pg_trgm } });
const apply = async () => { for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8")); };
const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
const one = async (sql, params = []) => (await rows(sql, params))[0];

const U = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";
const want = async (o, user = U) => (await one("select want_card($1::uuid, $2::bigint, $3, $4::jsonb, $5, $6) as r",
  [user, o.card ?? null, o.job ?? null, o.custom ? JSON.stringify(o.custom) : null, o.hash ?? null, o.source ?? "search"])).r;
const release = async (card, closed = false, user = U) => (await one("select release_card($1::uuid, $2::bigint, $3) as r", [user, card, closed])).r;
const card = async (id) => one("select decision, prep, prep_error, decided_at from cards where id = $1", [id]);
const own = async (user = U) => (await one(
  `select count(*)::int as n from cards c where c.user_id = $1 and card_counts(c.decision, c.prep, c.prep_error)
      and c.decided_at::date = current_date`, [user])).n;
const job = (key, status = "open", text = "We need an analyst.") => pg.query(
  `insert into jobs (job_key, group_key, company, title, url, ats, status, first_seen, jd_text)
   values ($1, $1, 'Acme', 'Analyst', 'https://example.com/' || $1, 'greenhouse', $2, current_date, $3)`, [key, status, text]);
/** A clean user with a limit of 2 a day. */
async function reset() {
  await pg.exec("delete from cards; delete from jobs; delete from profiles; delete from auth.users;");
  for (const [id, mail] of [[U, "a@demo.local"], [OTHER, "b@demo.local"]]) {
    await pg.query("insert into auth.users (id, email) values ($1, $2)", [id, mail]);
    // (a trigger of schema.sql may already have made the profile row for a new account)
    await pg.query(`insert into profiles (user_id, daily_limit) values ($1, 2)
                    on conflict (user_id) do update set daily_limit = 2`, [id]);
  }
  for (const k of ["j1", "j2", "j3", "j4", "j5"]) await job(k);
}

test("every SQL file applies, and applies again", async () => {
  await apply();
  await apply();
  const fns = await rows("select proname from pg_proc where proname in ('want_card', 'release_card', 'card_counts') order by 1");
  assert.deepEqual(fns.map((r) => r.proname), ["card_counts", "release_card", "want_card"]);
});

test("the day's places, then full", async () => {
  await reset();
  const a = await want({ job: "j1" });
  assert.deepEqual({ outcome: a.outcome, start_prep: a.start_prep }, { outcome: "ok", start_prep: true });
  assert.equal((await card(a.card_id)).prep, "running");
  // the same job again: the same card, nothing counted twice, no second pack
  const again = await want({ job: "j1" });
  assert.deepEqual({ outcome: again.outcome, card_id: again.card_id, start_prep: again.start_prep }, { outcome: "already", card_id: a.card_id, start_prep: false });
  assert.equal((await want({ job: "j2" })).outcome, "ok");
  assert.equal((await want({ job: "j3" })).outcome, "full");
  assert.equal((await one("select count(*)::int as n from cards where user_id = $1", [U])).n, 2, "a refused want leaves no card");
  assert.equal(await own(), 2);
});

test("undo gives the place back, once", async () => {
  await reset();
  const [a] = [await want({ job: "j1" }), await want({ job: "j2" })];
  assert.equal((await want({ job: "j3" })).outcome, "full");
  assert.equal((await release(a.card_id)).refunded, 1);
  assert.deepEqual({ ...(await card(a.card_id)), decided_at: null }, { decision: "pending", prep: "running", prep_error: null, decided_at: null });
  assert.equal((await release(a.card_id)).refunded, 0, "undo twice: nothing more comes back");
  assert.equal(await own(), 1);
  assert.equal((await want({ job: "j3" })).outcome, "ok");
  assert.equal((await want({ job: "j4" })).outcome, "full");
});

test("yesterday does not count", async () => {
  await reset();
  const a = await want({ job: "j1" });
  await want({ job: "j2" });
  assert.equal((await want({ job: "j3" })).outcome, "full");
  await pg.query("update cards set decided_at = now() - interval '2 days' where id = $1", [a.card_id]);
  assert.equal((await want({ job: "j3" })).outcome, "ok");
  assert.equal((await want({ job: "j4" })).outcome, "full");
  // undoing a card from another day frees nothing for today
  assert.equal((await release(a.card_id)).refunded, 0);
  assert.equal((await want({ job: "j4" })).outcome, "full");
});

test("a closed job is refused and uses no place", async () => {
  await reset();
  await job("gone", "closed", null);
  await job("shut", "closed", "The text is still here.");
  for (const k of ["gone", "shut"]) assert.equal((await want({ job: k })).outcome, "closed", k);
  assert.equal((await want({ job: "nowhere" })).outcome, "not_found");
  assert.equal((await one("select count(*)::int as n from cards")).n, 0);
  // a card the feed made before the job closed: with the text gone it is refused, with the text kept it can still be prepared
  const feed = async (key) => (await one("insert into cards (user_id, job_key, source) values ($1, $2, 'feed') returning id", [U, key])).id;
  const [g, s] = [await feed("gone"), await feed("shut")];
  assert.equal((await want({ card: g, source: "feed" })).outcome, "closed");
  assert.equal((await card(g)).decision, "pending");
  assert.equal((await want({ card: s, source: "feed" })).outcome, "ok");
  // the job closes between the want and the pack: makePack gives the place back and the card says why
  const a = await want({ job: "j1" });
  assert.equal(await own(), 2);
  assert.equal((await want({ job: "j2" })).outcome, "full");
  assert.equal((await release(a.card_id, true)).refunded, 1);
  assert.deepEqual({ ...(await card(a.card_id)), decided_at: null }, { decision: "want", prep: "failed", prep_error: "job_closed", decided_at: null });
  assert.equal(await own(), 1);
  assert.equal((await want({ job: "j2" })).outcome, "ok");
});

test("the same pasted posting is one card", async () => {
  await reset();
  const custom = { company: "Acme", title: "Analyst", jd_text: "We need an analyst." };
  const a = await want({ custom, hash: "h1", source: "paste" });
  const b = await want({ custom, hash: "h1", source: "paste" });
  assert.equal(a.outcome, "ok");
  assert.deepEqual({ outcome: b.outcome, card_id: b.card_id }, { outcome: "already", card_id: a.card_id });
  assert.equal((await one("select count(*)::int as n from cards")).n, 1);
  assert.equal(await own(), 1);
  // after an undo the same text finds the same card again
  await release(a.card_id);
  assert.equal((await want({ custom, hash: "h1", source: "paste" })).card_id, a.card_id);
  // another user's paste of the same text is their own card
  const o = await want({ custom, hash: "h1", source: "paste" }, OTHER);
  assert.notEqual(o.card_id, a.card_id);
  assert.equal((await want({})).outcome, "not_found");
});

test("nobody wants or releases another user's card", async () => {
  await reset();
  const a = await want({ job: "j1" });
  assert.equal((await want({ card: a.card_id }, OTHER)).outcome, "not_found");
  assert.equal((await release(a.card_id, false, OTHER)).outcome, "not_found");
  assert.equal((await release(a.card_id, true, OTHER)).outcome, "not_found");
  assert.equal((await card(a.card_id)).decision, "want");
  assert.equal((await want({ job: "j1" }, "00000000-0000-4000-8000-00000000dead")).outcome, "not_found");
});

test("wanting a card again starts a pack only when none is alive or ready", async () => {
  await reset();
  const a = await want({ job: "j1" });
  const again = async (set) => {
    await release(a.card_id);
    await pg.query(`update cards set ${set} where id = $1`, [a.card_id]);
    return (await want({ card: a.card_id })).start_prep;
  };
  assert.equal(await again("prep = 'ready'"), false, "a ready pack is kept");
  assert.equal(await again("prep = 'running', prep_started = now()"), false, "a pack still being made is not started twice");
  assert.equal(await again("prep = 'running', prep_started = now() - interval '11 minutes'"), true, "a pack stuck for more than 10 minutes starts again");
  assert.equal(await again("prep = 'failed', prep_error = 'timeout'"), true);
  assert.equal((await card(a.card_id)).prep_error, null);
});
