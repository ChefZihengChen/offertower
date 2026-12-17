// The database scripts (db/local_auth.sql, schema.sql, parts/*.sql) on the embedded Postgres the local demo uses:
// they apply, they apply again without error (every migration re-runs all of them), and the pieces that live only in
// SQL do what the code relies on. No network, no real database.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const SQL = path.resolve(import.meta.dirname, "..", "..", "db");
const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];

async function fresh() {
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
  return pg;
}

test("every SQL file applies, and applies a second and third time", async () => {
  const pg = await fresh();
  for (let i = 0; i < 2; i++) for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
  const fk = (await pg.query(
    `select confupdtype, confdeltype from pg_constraint where contype = 'f' and conrelid = 'public.cards'::regclass and confrelid = 'public.jobs'::regclass`)).rows;
  assert.deepEqual(fk, [{ confupdtype: "c", confdeltype: "n" }], "one cards -> jobs key: follows a changed job_key, set null on delete");
  await pg.close();
});

test("a new local user gets a profile with no limit override and no commercial columns", async () => {
  const pg = await fresh();
  const id = (await pg.query(`insert into auth.users(email) values ('new@example.com') returning id`)).rows[0].id;
  await pg.query(`insert into profiles (user_id) values ($1) on conflict do nothing`, [id]);
  const p = (await pg.query(`select daily_limit, onboarded_at from profiles where user_id = $1`, [id])).rows[0];
  assert.deepEqual(p, { daily_limit: null, onboarded_at: null });
  const cols = (await pg.query(`select column_name from information_schema.columns where table_name in ('profiles', 'cards', 'feeds')
    and column_name in ('admitted_at', 'is_admin', 'bonus_left', 'used_bonus', 'email_verified_at', 'email_status', 'email_opt_out')`)).rows;
  assert.deepEqual(cols, [], "no invite, admin or email columns");
  const tables = (await pg.query(`select table_name from information_schema.tables where table_schema = 'public'
    and (table_name like '%invite%' or table_name like '%waitlist%' or table_name like '%outbox%' or table_name in ('admins', 'contracts', 'ops_log'))`)).rows;
  assert.deepEqual(tables, [], "no invite, waitlist, outbox or admin tables");
  await pg.close();
});

test("retention: closed jobs lose their text after 3 days and go after 14, unless a card needs them", async () => {
  const pg = await fresh();
  const u = (await pg.query(`insert into auth.users(email) values ('a@example.com') returning id`)).rows[0].id;
  const job = (k, status, days) => pg.query(
    `insert into jobs(job_key, group_key, company, title, url, ats, first_seen, status, closed_on, jd_text, parsed, jd_hash)
     values ($1, $1, 'Co', 'T', 'http://x', 'greenhouse', current_date - 30, $2,
             case when $3::int is null then null else current_date - $3::int end, 'text', '{"a":1}'::jsonb, 'h')`, [k, status, days]);
  const card = (k, decision, exp) => pg.query(
    `insert into cards(user_id, job_key, source, decision, expires_on)
     values ($1, $2, 'feed', $3, case when $4::int is null then null else current_date + $4::int end)`, [u, k, decision, exp]);
  await job("open", "open", null);
  await job("closed2", "closed", 2);
  await job("closed3", "closed", 3);
  await job("wanted", "closed", 5); await card("wanted", "want", null);
  await job("pending_live", "closed", 5); await card("pending_live", "pending", 2);
  await job("pending_today", "closed", 5); await card("pending_today", "pending", 0);
  await job("pending_expired", "closed", 5); await card("pending_expired", "pending", -1);
  await job("old", "closed", 20);
  await job("old_skipped", "closed", 20); await card("old_skipped", "skip", null);
  await job("dropped", "dropped", null);
  await job("saved", "closed", 20); await card("saved", "saved", null);

  const r = (await pg.query(`select public.jobs_retention() as r`)).rows[0].r;
  assert.deepEqual(r, { stripped: 4, deleted: 1 });   // "old" is emptied first, then deleted
  const rows = Object.fromEntries((await pg.query(`select job_key, jd_text is not null as text, jd_hash is not null as hash, parsed is not null as parsed from jobs`)).rows.map((x) => [x.job_key, x]));
  const full = (k) => rows[k]?.text && rows[k]?.hash && rows[k]?.parsed;
  const bare = (k) => rows[k] && !rows[k].text && !rows[k].hash && !rows[k].parsed;
  for (const k of ["open", "closed2", "wanted", "pending_live", "pending_today", "dropped", "saved"]) assert.ok(full(k), `${k} keeps everything`);
  for (const k of ["closed3", "pending_expired", "old_skipped"]) assert.ok(bare(k), `${k} is emptied`);
  assert.equal(rows.old, undefined, "closed for 20 days with no card: deleted");
  assert.deepEqual((await pg.query(`select public.jobs_retention() as r`)).rows[0].r, { stripped: 0, deleted: 0 }, "a second call changes nothing");

  await pg.query(`update jobs set job_key = 'wanted2' where job_key = 'wanted'`);
  assert.equal((await pg.query(`select job_key from cards where decision = 'want'`)).rows[0].job_key, "wanted2", "a card follows its job when the key changes");
  await pg.close();
});
