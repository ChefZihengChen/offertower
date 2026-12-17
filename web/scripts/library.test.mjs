// lib/library.ts against a real embedded Postgres, on 4,000 made-up jobs (scripts/library-fixtures.mjs): the list is the
// set the daily feed's candidates() finds, every score is the one match.ts gives (the snapshot's and the page's), the
// filters find what the old search page finds, the order holds while the user pages and says "not for me", and a
// change of profile or of the job table gives a new snapshot. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { addUser, loadPool, openDb } from "./library-fixtures.mjs";
import { loadMatch } from "./match-load.mjs";

const NOW = new Date("2026-12-12T12:00:00Z");
const { rows: sql, db } = await openDb();
const { M } = await loadMatch(sql);
const { libraryPage, forgetLibrary, filterWhere } = await import("../src/lib/library.ts");
const C = await import("../src/lib/library-core.ts");
await loadPool(db, 4000, NOW, 600);

const SKILLS = ["Built dashboards in SQL, Python and Tableau for a class project.", "Modeled churn in R and Excel for a retail club.", "Wrote Java services with Docker and Git."];
const A = await addUser(sql, { email: "a@demo.local", facts: SKILLS });
const B = await addUser(sql, { email: "b@demo.local", facts: [] });
const D = await addUser(sql, { email: "d@demo.local", facts: SKILLS, profile: { needs_sponsor: false, target_places: ["NY", "remote"], seeking: "internship", degree: "bachelor", grad_date: "2027-12-01", target_roles: ["data_analytics"] } });

/** The whole list of a user: every page, through the page size the page itself uses. */
async function everything(userId, filters = {}, o = {}) {
  const out = [];
  let r;
  for (let page = 0; ; page++) {
    r = await libraryPage({ userId, filters, page, now: NOW, ...o });
    out.push(...r.rows);
    if (!r.more) break;
  }
  return { rows: out, last: r };
}
const profileOf = async (id) => (await sql(`select user_id::text, needs_sponsor, show_no_sponsor, degree, major, grad_date::text, target_roles, target_places, seeking, timezone from profiles where user_id = $1`, [id]))[0];
const keys = (rs) => rs.map((r) => r.job_key);
const sameSet = (a, b, msg) => assert.deepEqual([...a].sort(), [...b].sort(), msg);
const NO_FB = { companies: new Set(), functions: new Map(), states: new Map(), tooSenior: 0, sponsorUnclear: 0 };

test("the default list is the set candidates() finds for the user, with the score score() gives, best first", async () => {
  for (const u of [A, D]) {
    const p = await profileOf(u);
    const facts = await sql("select kind, content from facts where user_id = $1", [u]);
    const me = M.meOf(p, facts, NOW);
    const cands = await M.candidates(p, me, NOW, 100000);
    const { rows, last } = await everything(u);
    assert.ok(cands.length > 20, "a list worth testing");
    assert.equal(last.total, cands.length);
    sameSet(keys(rows), keys(cands), "the same jobs");
    const byKey = new Map(cands.map((j) => [j.job_key, j]));
    for (const r of rows) {
      const s = M.score(byKey.get(r.job_key), p, me, NO_FB, NOW);
      assert.equal(r.score, s.score, `${r.job_key} score`);
      assert.deepEqual(r.score_parts, s.parts, `${r.job_key} parts`);
      assert.deepEqual(r.reason, s.reason, `${r.job_key} reason`);
      assert.equal(r.insufficient, false);
    }
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      const at = (x) => C.listedAt(x);
      assert.ok(a.score > b.score || (a.score === b.score && (at(a) > at(b) || (at(a) === at(b) && a.job_key < b.job_key))), `order at ${i}: ${a.score}/${at(a)}/${a.job_key} then ${b.score}/${at(b)}/${b.job_key}`);
    }
    assert.ok(new Set(rows.map((r) => r.score)).size > 3, "the scores tell jobs apart");
  }
});

test("pages are 30 jobs, never overlap, fill the total, and say which jobs they hold", async () => {
  const first = await libraryPage({ userId: A, now: NOW });
  assert.equal(first.rows.length, 30);
  assert.deepEqual([first.from, first.to, first.page, first.more], [1, 30, 0, true]);
  assert.ok(first.total > 90);
  const { rows } = await everything(A);
  assert.equal(rows.length, first.total);
  assert.equal(new Set(keys(rows)).size, rows.length, "no job twice");
  const third = await libraryPage({ userId: A, page: 2, now: NOW });
  assert.deepEqual([third.from, third.to], [61, 90]);
  assert.deepEqual(keys(third.rows), keys(rows.slice(60, 90)));
  const past = await libraryPage({ userId: A, page: 9999, now: NOW });
  assert.equal(past.more, false);
  assert.equal(past.page, Math.ceil(first.total / 30) - 1);
  assert.equal(past.to, first.total);
  const small = await libraryPage({ userId: A, size: 7, page: 1, now: NOW });
  assert.deepEqual(keys(small.rows), keys(rows.slice(7, 14)));
});

test("the user's card is on the row; a saved or applied job stays, one turned down is gone, a closed one is gone", async () => {
  const { rows } = await everything(A);
  const [want, applied, skip, closed] = [rows[3].job_key, rows[40].job_key, rows[5].job_key, rows[60].job_key];
  await sql("insert into cards (user_id, job_key, source, decision) values ($1, $2, 'search', 'want')", [A, want]);
  await sql("insert into cards (user_id, job_key, source, decision, prep, applied_at) values ($1, $2, 'search', 'want', 'ready', now())", [A, applied]);
  await sql("insert into cards (user_id, job_key, source, decision, skip_reasons, decided_at) values ($1, $2, 'search', 'skip', '{}', now())", [A, skip]);
  const before = await libraryPage({ userId: A, now: NOW });
  const after = await libraryPage({ userId: A, now: NOW, fresh: true });
  assert.equal(after.total, before.total, "the skip is already out of the kept list; the fresh one does not count it either");
  const all = (await everything(A)).rows;
  const get = (k) => all.find((r) => r.job_key === k);
  assert.equal(get(want).decision, "want");
  assert.ok(get(want).cardId > 0);
  assert.equal(get(applied).prep, "ready");
  assert.ok(get(applied).applied_at);
  assert.equal(get(skip), undefined);
  assert.equal(all.length, rows.length - 1);
  assert.equal(all.find((r) => r.job_key === rows[10].job_key).decision, null);
  assert.equal(all.find((r) => r.job_key === rows[10].job_key).cardId, null);
  // closed: after the importer's write (it sets updated_at), the job is not in the list
  await sql("update jobs set status = 'closed', updated_at = now() where job_key = $1", [closed]);
  const now2 = (await everything(A)).rows;
  assert.equal(now2.find((r) => r.job_key === closed), undefined);
  assert.equal(now2.length, rows.length - 2);
  // another user's cards are not mine
  assert.equal((await everything(D)).rows.every((r) => r.decision === null), true);
  await sql("delete from cards where user_id = $1", [A]);
  await sql("update jobs set status = 'open', updated_at = now() where job_key = $1", [closed]);
});

test("while the user pages the order holds: 'not for me' takes the job out and moves nothing else; undo puts it back; a fresh list counts the reasons", async () => {
  forgetLibrary();
  const p0 = await libraryPage({ userId: A, now: NOW, fresh: true });
  const p1 = await libraryPage({ userId: A, page: 1, now: NOW });
  assert.equal(p1.snapshot.cached, true);
  assert.equal(p1.snapshot.id, p0.snapshot.id);
  const original = [...keys(p0.rows), ...keys(p1.rows)];
  const turned = p0.rows[2];
  // the reasons are what move scores later: "not this direction", "not this company"
  await sql("insert into cards (user_id, job_key, source, decision, skip_reasons, decided_at) values ($1, $2, 'search', 'skip', '{direction,company}', now())", [A, turned.job_key]);
  const a = await libraryPage({ userId: A, now: NOW });
  const b = await libraryPage({ userId: A, page: 1, now: NOW });
  assert.equal(a.snapshot.id, p0.snapshot.id, "still the snapshot of this browse");
  assert.equal(a.total, p0.total - 1);
  const shown = [...keys(a.rows), ...keys(b.rows)];
  assert.deepEqual(shown.slice(0, 59), original.filter((k) => k !== turned.job_key), "the others did not move");
  assert.equal(shown.length, 60, "the list is filled up from the next page");
  // the scores shown are still the ones of the snapshot's feedback
  const same = a.rows.find((r) => r.job_key === p0.rows[0].job_key);
  assert.equal(same.score, p0.rows[0].score);
  // undo
  await sql("update cards set decision = 'pending', decided_at = null where user_id = $1 and job_key = $2", [A, turned.job_key]);
  const back = await libraryPage({ userId: A, now: NOW });
  assert.deepEqual(keys(back.rows), keys(p0.rows));
  // turned down again, then the list is opened anew: now the reasons count, and the company's jobs are gone from it
  await sql("update cards set decision = 'skip', decided_at = now() where user_id = $1 and job_key = $2", [A, turned.job_key]);
  const fresh = await libraryPage({ userId: A, now: NOW, fresh: true });
  assert.notEqual(fresh.snapshot.id, p0.snapshot.id);
  assert.equal(fresh.snapshot.cached, false);
  const freshAll = (await everything(A)).rows;
  assert.equal(freshAll.some((r) => r.company === turned.company), false, "a company turned down is not in the list");
  const sameFn = freshAll.find((r) => r.function === turned.function);
  assert.ok(sameFn.score_parts.penalty >= 10, "the direction reason counts in the score");
  await sql("delete from cards where user_id = $1", [A]);
  forgetLibrary();
});

test("a new snapshot when the profile changes, when the job table changes, on another day; the same one otherwise", async () => {
  forgetLibrary(A);
  const one = await libraryPage({ userId: A, now: NOW });
  const two = await libraryPage({ userId: A, now: NOW });
  assert.deepEqual([one.snapshot.cached, two.snapshot.cached, one.snapshot.id === two.snapshot.id], [false, true, true]);
  // another sort, another search: another snapshot
  const sorted = await libraryPage({ userId: A, sort: "new", now: NOW });
  assert.equal(sorted.snapshot.cached, false);
  assert.notEqual((await libraryPage({ userId: A, filters: { q: "engineer" }, now: NOW })).snapshot.id, one.snapshot.id);
  // the next day
  const next = await libraryPage({ userId: A, now: new Date(NOW.getTime() + 2 * 86400000) });
  assert.equal(next.snapshot.cached, false);
  // the profile: any field matching reads, with no update of updated_at needed
  await sql("update profiles set target_roles = '{marketing}' where user_id = $1", [A]);
  const prof = await libraryPage({ userId: A, now: NOW });
  assert.equal(prof.snapshot.cached, false);
  assert.notEqual(prof.total, one.total);
  await sql("update profiles set target_roles = '{data_analytics,finance_accounting}' where user_id = $1", [A]);
  // the facts: another skill
  const sk = await libraryPage({ userId: A, now: NOW });
  await sql("insert into facts (user_id, kind, content) values ($1, 'project', $2::jsonb)", [A, JSON.stringify({ statement: "Used Looker and dbt." })]);
  assert.equal((await libraryPage({ userId: A, now: NOW })).snapshot.cached, false);
  assert.notEqual((await libraryPage({ userId: A, now: NOW })).snapshot.id, sk.snapshot.id);
  await sql("delete from facts where user_id = $1 and content->>'statement' = 'Used Looker and dbt.'", [A]);
  // the job table: one more job
  const kept = await libraryPage({ userId: A, now: NOW });
  const [{ job_key }] = await sql("select job_key from jobs where status = 'open' limit 1");
  await sql("update jobs set updated_at = now() + interval '1 second' where job_key = $1", [job_key]);
  assert.equal((await libraryPage({ userId: A, now: NOW })).snapshot.cached, false);
  await sql("update jobs set updated_at = now() where job_key = $1", [job_key]);
  assert.notEqual(kept.snapshot.id, (await libraryPage({ userId: A, now: NOW })).snapshot.id);
});

test("two requests for the same list at once build it once", async () => {
  forgetLibrary(D);
  const [x, y] = await Promise.all([libraryPage({ userId: D, now: NOW }), libraryPage({ userId: D, now: NOW })]);
  assert.equal(x.snapshot.id, y.snapshot.id);
  assert.deepEqual(keys(x.rows), keys(y.rows));
});

test("no skills on file: no score, 'insufficient', newest first", async () => {
  const { rows, last } = await everything(B);
  assert.ok(rows.length > 100);
  assert.equal(last.insufficient, true);
  assert.ok(rows.every((r) => r.score === null && r.insufficient === true && r.score_parts.insufficient === true));
  for (let i = 1; i < rows.length; i++) {
    const a = C.listedAt(rows[i - 1]), b = C.listedAt(rows[i]);
    assert.ok(a > b || (a === b && rows[i - 1].job_key < rows[i].job_key), `newest first at ${i}`);
  }
  // asking for the best match gives the same
  const m = await libraryPage({ userId: B, sort: "match", now: NOW });
  const n = await libraryPage({ userId: B, sort: "new", now: NOW });
  assert.deepEqual(keys(m.rows), keys(n.rows));
});

test("a user with no profile row gets an empty list", async () => {
  const r = await libraryPage({ userId: "00000000-0000-4000-8000-000000000001", now: NOW });
  assert.deepEqual([r.rows.length, r.total, r.more, r.from, r.to], [0, 0, false, 0, 0]);
});

// ---------------------------------------------------------------- the filters: the old search page is the oracle
const OPTS = { kw: "", place: "", sponsor: "", fn: "", level: "" };
async function oldSearch(o) {
  const { sql: s, params } = M.searchQuery({ userId: A, ...OPTS, ...o, page: 0, size: 100000 });
  return keys(await sql(s, params));
}
const FILTERS = [
  ["a keyword", { q: "analyst" }, { kw: "analyst" }],
  ["two words", { q: "data analyst" }, { kw: "data analyst" }],
  ["a Chinese keyword", { q: "金融实习" }, { kw: "金融实习" }],
  ["a state", { place: "NY" }, { place: "NY" }],
  ["remote", { place: "remote" }, { place: "remote" }],
  ["a city", { place: "New York, NY" }, { place: "New York, NY" }],
  ["a region", { place: "bay-area" }, { place: "bay-area" }],
  ["sponsorship ok", { sponsor: "ok" }, { sponsor: "ok" }],
  ["OPT welcome", { sponsor: "opt" }, { sponsor: "opt" }],
  ["a sponsorship status", { sponsor: "history_strong" }, { sponsor: "history_strong" }],
  ["a direction", { fn: "design" }, { fn: "design" }],
  ["all levels", { level: "all" }, { level: "all" }],
  ["everything at once", { q: "analyst", place: "CA", sponsor: "ok", fn: "data_analytics", level: "all" }, { kw: "analyst", place: "CA", sponsor: "ok", fn: "data_analytics", level: "all" }],
];
for (const [name, filters, old] of FILTERS) {
  test(`a search, ${name}: the jobs the old search page finds, every one scored`, async () => {
    const want = await oldSearch(old);
    const { rows, last } = await everything(A, filters);
    assert.equal(last.view, "all");
    assert.equal(last.total, want.length);
    sameSet(keys(rows), want);
    assert.ok(rows.every((r) => typeof r.score === "number"));
    if (name === "a state") assert.ok(rows.every((r) => r.states.includes("NY")));
    if (name === "a direction") assert.ok(rows.every((r) => r.function === "design"));
  });
}

test("a job outside the user's directions has no direction points; one inside keeps its 30 or 12", async () => {
  const p = await profileOf(A);
  const { rows } = await everything(A, { fn: "design" });
  assert.ok(rows.length > 10);
  assert.ok(rows.every((r) => r.score_parts.role === 0), "design is not a direction of this user");
  const facts = await sql("select kind, content from facts where user_id = $1", [A]);
  const me = M.meOf(p, facts, NOW);
  for (const r of rows.slice(0, 20)) {
    const s = M.score(r, p, me, NO_FB, NOW);
    assert.equal(s.parts.role, 12);
    assert.equal(r.score_parts.role, 0);
    assert.ok(r.score <= s.score - 11 || s.score <= 12, "the 12 points are off");
  }
  const mixed = (await everything(A, { level: "all", view: "all" })).rows;
  const roles = new Set(mixed.map((r) => r.score_parts.role));
  assert.deepEqual([...roles].sort((x, y) => x - y), [0, 12, 30]);
  for (const r of mixed) {
    const inDir = ["data_analytics", "finance_accounting"].includes(r.function);
    if (inDir) assert.equal(r.score_parts.role, 30);
    else assert.ok(r.score_parts.role === 0 || r.score_parts.role === 12, "12 only for a second function that is a direction");
  }
});

test("the company box finds the jobs of that company, the whole pool for a search", async () => {
  const [{ company, n }] = await sql("select company, count(*)::int as n from jobs where status = 'open' and states <> '{}' group by company order by count(*) desc, company limit 1");
  const want = await sql(`select job_key from jobs j where j.status = 'open' and ${M.IN_US_SQL} and ${M.STARTER_SQL} and j.company ilike $1`, [`%${company}%`]);
  const { rows, last } = await everything(A, { company });
  assert.ok(n > 0 && want.length > 0);
  assert.equal(last.total, want.length);
  assert.ok(rows.every((r) => r.company.toLowerCase().includes(company.toLowerCase())));
  const none = await libraryPage({ userId: A, filters: { company: "Nonexistent Holdings" }, now: NOW });
  assert.deepEqual([none.total, none.rows.length], [0, 0]);
  // "%" and "_" typed in the box are letters, not wildcards
  assert.equal((await libraryPage({ userId: A, filters: { company: "%" }, now: NOW })).total, 0);
});

test("a filter in the profile's own view replaces the profile's condition of its kind and adds to the rest", async () => {
  const base = (await everything(D)).rows;
  assert.ok(base.length > 20);
  // D looks for internships in NY and remote: a place filled in replaces those places
  const ca = await everything(D, { place: "CA", view: "mine" });
  assert.ok(ca.rows.length > 0 && ca.rows.every((r) => r.states.includes("CA") && r.employment_type === "internship"), "CA internships, still D's own kind of job");
  assert.equal(ca.last.view, "mine");
  // the keyword inside the profile's conditions: a subset of the list
  const kw = await everything(D, { q: "analyst", view: "mine" });
  const inBase = new Set(keys(base));
  assert.ok(kw.rows.length > 0 && kw.rows.every((r) => inBase.has(r.job_key)));
  // without "mine" the same search is on the whole pool
  const wide = await everything(D, { q: "analyst" });
  assert.equal(wide.last.view, "all");
  assert.ok(wide.rows.length > kw.rows.length);
  // all levels lifts the kind and level conditions of the profile
  const lv = await everything(D, { level: "all", view: "mine" });
  assert.ok(lv.rows.some((r) => r.employment_type === "full_time"));
});

test("not a job the user cannot take: sponsorship needed leaves out 'JD says no' and citizens only, until the user asks for them", async () => {
  const mine = (await everything(A)).rows;
  assert.ok(mine.every((r) => r.sponsor_status !== "jd_no" && r.sponsor_status !== "citizens_only"));
  const ask = (await everything(A, { sponsor: "jd_no" })).rows;
  assert.ok(ask.length > 0 && ask.every((r) => r.sponsor_status === "jd_no"));
  const [{ n }] = await sql("select count(*)::int n from profiles where user_id = $1 and show_no_sponsor", [A]);
  assert.equal(n, 0);
});

test("filterWhere hands over its conditions and values: every $n has a value and no value is left over", async () => {
  const p = await profileOf(A);
  for (const f of [{}, { q: "analyst data" }, { place: "NY", sponsor: "ok" }, { place: "bay-area" }, { place: "New York, NY", company: "x", view: "mine" }, { level: "all", view: "all" }]) {
    const { where, params } = filterWhere({ ...C.NO_FILTERS, ...f }, p, "full_time");
    const used = new Set([...where.join(" ").matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
    assert.deepEqual([...used].sort((a, b) => a - b), params.map((_, i) => i + 1), JSON.stringify(f));
    await sql(`select 1 from jobs j where ${where.join(" and ")} limit 1`, params);
  }
});

test("a place the page could not read finds no job (never every job)", async () => {
  const r = await libraryPage({ userId: A, filters: { place: "Nowhereville" }, now: NOW });
  assert.equal(r.total, 0);
});
