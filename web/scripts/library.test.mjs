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
    r = await libraryPage({ userId, filters, page, now: NOW, ...o, fresh: !!o.fresh && page === 0 });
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
      const old = (x) => Number(C.isOldPosting(x.posted, NOW));   // a posting over 30 days old goes after the others
      // ordered by the raw score (the shown one is its curve: two raws can round to one shown score)
      const rw = (x) => x.score_parts.raw;
      assert.ok(old(a) < old(b) || (old(a) === old(b) && (rw(a) > rw(b) || (rw(a) === rw(b) && (at(a) > at(b) || (at(a) === at(b) && a.job_key < b.job_key))))), `order at ${i}: ${rw(a)}/${at(a)}/${a.job_key} then ${rw(b)}/${at(b)}/${b.job_key}`);
      assert.ok(a.score >= b.score || old(a) < old(b), "the shown scores never go up down the list");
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

test("todo: saved, tailored, applied and 'not for me' jobs are out of the list; the total is right and paging is stable", async () => {
  const all = (await everything(A)).rows;
  const [saved, tailored, applied, skip, opened] = [all[2].job_key, all[7].job_key, all[12].job_key, all[17].job_key, all[22].job_key];
  await sql("insert into cards (user_id, job_key, source, decision) values ($1, $2, 'search', 'saved')", [A, saved]);
  await sql("insert into cards (user_id, job_key, source, decision, prep) values ($1, $2, 'search', 'pending', 'ready')", [A, tailored]);
  await sql("insert into cards (user_id, job_key, source, decision, applied_at) values ($1, $2, 'search', 'pending', now())", [A, applied]);
  await sql("insert into cards (user_id, job_key, source, decision, skip_reasons, decided_at) values ($1, $2, 'search', 'skip', '{}', now())", [A, skip]);
  await sql("insert into cards (user_id, job_key, source, decision) values ($1, $2, 'search', 'pending')", [A, opened]);
  await sql("insert into cards (user_id, job_key, source, decision) values ($1, $2, 'search', 'saved')", [D, all[30].job_key]);   // another user's card changes nothing here
  const todo = await everything(A, { todo: true }, { fresh: true });
  const got = new Set(keys(todo.rows));
  for (const k of [saved, tailored, applied, skip]) assert.equal(got.has(k), false, `${k} is handled`);
  assert.equal(got.has(opened), true, "a card that was only opened is not handled");
  assert.equal(got.has(all[30].job_key), true, "another user's card is not mine");
  assert.equal(todo.last.total, all.length - 4 , "the total counts the same jobs the pages hold");
  assert.equal(todo.rows.length, todo.last.total);
  assert.equal(new Set(keys(todo.rows)).size, todo.rows.length, "no job twice");
  // the order is the library's own order (worked out again now: a "not for me" moves scores) with those jobs taken out
  const base = (await everything(A, {}, { fresh: true })).rows;
  assert.deepEqual(keys(todo.rows), keys(base).filter((k) => ![saved, tailored, applied].includes(k)));
  // paging holds the same list: page by page with the first one's snapshot
  const p0 = await libraryPage({ userId: A, filters: { todo: true }, now: NOW, fresh: true });
  const p1 = await libraryPage({ userId: A, filters: { todo: true }, page: 1, snapshot: p0.snapshot.id, now: NOW });
  assert.equal(p1.snapshot.id, p0.snapshot.id);
  assert.deepEqual(keys(p0.rows).concat(keys(p1.rows)), keys(todo.rows.slice(0, 60)));
  // it is a filter of its own: it changes the snapshot
  const plain = await libraryPage({ userId: A, now: NOW });
  assert.notEqual(plain.snapshot.id, p0.snapshot.id);
  assert.equal(plain.total, all.length - 1, "off: only the 'not for me' one is out");
  await sql("delete from cards where user_id in ($1, $2)", [A, D]);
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
  assert.equal(a.rows.length, 29, "a page is cut from the full order, then the turned-down job leaves it");
  assert.equal(b.rows.length, 30);
  assert.deepEqual([a.from, a.to, b.from, b.to], [1, 29, 30, 59], "the ranges follow each other among the jobs now in the list");
  const shown = [...keys(a.rows), ...keys(b.rows)];
  assert.deepEqual(shown, original.filter((k) => k !== turned.job_key), "the others did not move");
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

const skipCard = (k) => sql("insert into cards (user_id, job_key, source, decision, skip_reasons, decided_at) values ($1, $2, 'search', 'skip', '{}', now()) on conflict do nothing", [A, k]);

test("a page keeps its jobs in one snapshot: turn one down on page 1, go to page 2 without reading page 1 again, nothing lost or shown twice", async () => {
  forgetLibrary();
  await sql("delete from cards where user_id = $1", [A]);
  const full = (await everything(A, {}, { fresh: true }));
  const order = keys(full.rows);
  const p0 = await libraryPage({ userId: A, now: NOW, fresh: true });
  assert.deepEqual(keys(p0.rows), order.slice(0, 30));
  const turned = p0.rows[7].job_key;
  await skipCard(turned);                                  // the browser greys the row; page 1 is not read again
  const p1 = await libraryPage({ userId: A, page: 1, snapshot: p0.snapshot.id, now: NOW });
  assert.equal(p1.snapshot.id, p0.snapshot.id);
  assert.deepEqual(keys(p1.rows), order.slice(30, 60), "job 31 is on page 2, where it was");
  assert.deepEqual([...keys(p0.rows), ...keys(p1.rows)].filter((k) => k !== turned), order.slice(0, 60).filter((k) => k !== turned), "the first 60 without the one turned down, once each");
  assert.deepEqual([p1.from, p1.to, p1.total, p1.page], [30, 59, p0.total - 1, 1]);
  // put it back (a job on page 2 turned down instead: page 1 read again keeps all 30, page 2 loses one, no repeat)
  await sql("delete from cards where user_id = $1", [A]);
  const onTwo = p1.rows[3].job_key;
  await skipCard(onTwo);
  const q0 = await libraryPage({ userId: A, snapshot: p0.snapshot.id, now: NOW });
  const q1 = await libraryPage({ userId: A, page: 1, snapshot: p0.snapshot.id, now: NOW });
  assert.deepEqual(keys(q0.rows), order.slice(0, 30));
  assert.deepEqual(keys(q1.rows), order.slice(30, 60).filter((k) => k !== onTwo));
  assert.deepEqual([q1.from, q1.to], [31, 59]);
  // undo of the first one while page 2 is shown: put back, no job twice
  await skipCard(turned);
  const r1 = await libraryPage({ userId: A, page: 1, snapshot: p0.snapshot.id, now: NOW });
  await sql("delete from cards where user_id = $1 and job_key = $2", [A, turned]);
  const r0 = await libraryPage({ userId: A, snapshot: p0.snapshot.id, now: NOW });
  const both = [...keys(r0.rows), ...keys(r1.rows)];
  assert.equal(new Set(both).size, both.length, "no job twice after a put back");
  assert.deepEqual(both.filter((k) => k !== onTwo), order.slice(0, 60).filter((k) => k !== onTwo));
  // the whole page turned down: page 1 is empty but there are more pages, and the list is not empty
  await sql("delete from cards where user_id = $1", [A]);
  for (const r of p0.rows) await skipCard(r.job_key);
  const e0 = await libraryPage({ userId: A, snapshot: p0.snapshot.id, now: NOW });
  assert.deepEqual([e0.rows.length, e0.blank, e0.more, e0.from, e0.to, e0.total], [0, true, true, 0, 0, p0.total - 30]);
  const e1 = await libraryPage({ userId: A, page: 1, snapshot: p0.snapshot.id, now: NOW });
  assert.deepEqual([keys(e1.rows), e1.from, e1.to, e1.blank], [order.slice(30, 60), 1, 30, false]);
  // the last page: the page count is the full order's, the last page's `to` is the total
  const pages = Math.ceil(order.length / 30);
  const last = await libraryPage({ userId: A, page: 9999, snapshot: p0.snapshot.id, now: NOW });
  assert.equal(last.pages, pages, "pages by the full order, not the visible count");
  assert.deepEqual([last.page, last.more, last.to, last.total], [pages - 1, false, order.length - 30, order.length - 30]);
  // nothing in the list at all is not "blank"
  assert.equal((await libraryPage({ userId: A, filters: { q: "zzzznothing" }, now: NOW, fresh: true })).blank, false);
  await sql("delete from cards where user_id = $1", [A]);
  forgetLibrary();
});

test("todo: a job saved while the user pages stays where it was in this snapshot; pages do not shift", async () => {
  forgetLibrary();
  await sql("delete from cards where user_id = $1", [A]);
  const t0 = await libraryPage({ userId: A, filters: { todo: true }, now: NOW, fresh: true });
  const t1 = await libraryPage({ userId: A, filters: { todo: true }, page: 1, snapshot: t0.snapshot.id, now: NOW });
  const saved = t0.rows[4].job_key;
  await sql("insert into cards (user_id, job_key, source, decision) values ($1, $2, 'search', 'saved')", [A, saved]);
  const t0b = await libraryPage({ userId: A, filters: { todo: true }, snapshot: t0.snapshot.id, now: NOW });
  const t1b = await libraryPage({ userId: A, filters: { todo: true }, page: 1, snapshot: t0.snapshot.id, now: NOW });
  assert.deepEqual([keys(t0b.rows), keys(t1b.rows)], [keys(t0.rows), keys(t1.rows)], "the handled row stays in place, nothing shifts");
  assert.equal(t0b.rows.find((r) => r.job_key === saved).decision, "saved");
  // a 'not for me' one does leave, and the pages around it hold
  const gone = t0.rows[9].job_key;
  await skipCard(gone);
  const t1c = await libraryPage({ userId: A, filters: { todo: true }, page: 1, snapshot: t0.snapshot.id, now: NOW });
  assert.deepEqual(keys(t1c.rows), keys(t1.rows));
  assert.equal((await libraryPage({ userId: A, filters: { todo: true }, snapshot: t0.snapshot.id, now: NOW })).rows.length, 29);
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

test("a user with no profile: no conditions at all, no scores, newest first, no error", async () => {
  const none = "00000000-0000-4000-8000-000000000001";
  const [{ n }] = await sql(`select count(*)::int as n from jobs j where j.status = 'open' and ${M.IN_US_SQL}`);
  const { rows, last } = await everything(none);
  assert.equal(last.total, n);
  assert.equal(last.insufficient, true);
  assert.equal(last.elsewhere, null);
  assert.ok(rows.every((r) => r.score === null && r.insufficient));
  for (let i = 1; i < rows.length; i++) assert.ok(C.listedAt(rows[i - 1]) >= C.listedAt(rows[i]), `newest first at ${i}`);
});

// ---------------------------------------------------------------- the filters: the old search page is the oracle
const OPTS = { kw: "", place: "", sponsor: "", fn: "", level: "all" };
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
  test(`a search, ${name}, the four conditions lifted: the jobs the old search page finds, every one scored`, async () => {
    const want = await oldSearch(old);
    const { rows, last } = await everything(A, { ...C.NO_LIMITS, ...filters });
    assert.equal(last.total, want.length);
    sameSet(keys(rows), want);
    assert.ok(rows.every((r) => typeof r.score === "number"));
    if (name === "a state") assert.ok(rows.every((r) => r.states.includes("NY")));
    if (name === "a direction") assert.ok(rows.every((r) => r.function === "design"));
  });
}

test("a job outside the user's directions: no direction points when unrelated, part of them when near; one inside keeps its 35 or 23", async () => {
  const p = await profileOf(A);
  const { rows } = await everything(A, { ...C.NO_LIMITS, fn: "design" });
  assert.ok(rows.length > 10);
  assert.ok(rows.every((r) => r.score_parts.role === 0), "design is not near data analytics or finance");
  const facts = await sql("select kind, content from facts where user_id = $1", [A]);
  const me = M.meOf(p, facts, NOW);
  for (const r of rows.slice(0, 20)) {
    const s = M.score(r, p, me, NO_FB, NOW);
    assert.equal(s.parts.role, 23, "taken as in a direction (by its second function) it would have 23");
    assert.equal(r.score_parts.role, 0);
    assert.ok(r.score_parts.raw <= s.raw - 22 || s.raw <= 23, "the 23 points are off");
    assert.equal(r.score, M.curveScore(r.score_parts.raw), "the shown score is the curve of the raw one");
  }
  // data science is close to data analytics, marketing / operations / product management overlap it, software engineering
  // and design are unrelated to both of A's directions
  const want = { data_science_ml: 21, marketing: 12, operations: 12, product_management: 12, software_engineering: 0, design: 0 };
  const mixed = (await everything(A, C.NO_LIMITS)).rows;
  const also = new Map((await sql("select job_key, function_also from jobs")).map((x) => [x.job_key, x.function_also ?? []]));
  const roles = new Set(mixed.map((r) => r.score_parts.role));
  assert.deepEqual([...roles].sort((x, y) => x - y), [0, 12, 21, 23, 35]);
  for (const r of mixed) {
    const inDir = ["data_analytics", "finance_accounting"].includes(r.function);
    const second = also.get(r.job_key).some((f) => ["data_analytics", "finance_accounting"].includes(f));
    if (inDir) assert.equal(r.score_parts.role, 35);
    else if (second) assert.equal(r.score_parts.role, 23, "a second function that is a direction");
    else assert.equal(r.score_parts.role, want[r.function], `${r.function}: ${r.score_parts.role}`);
    if (r.score_parts.role === 21) assert.match(r.reason.zh, /和你选的数据分析方向相近/);
    if (r.score_parts.role === 12) assert.match(r.reason.zh, /方向有部分重叠/);
  }
});

test("the company box finds the jobs of that company, the whole pool for a search", async () => {
  const [{ company, n }] = await sql("select company, count(*)::int as n from jobs where status = 'open' and states <> '{}' group by company order by count(*) desc, company limit 1");
  const want = await sql(`select job_key from jobs j where j.status = 'open' and ${M.IN_US_SQL} and j.company ilike $1`, [`%${company}%`]);
  const { rows, last } = await everything(A, { ...C.NO_LIMITS, company });
  assert.ok(n > 0 && want.length > 0);
  assert.equal(last.total, want.length);
  assert.ok(rows.every((r) => r.company.toLowerCase().includes(company.toLowerCase())));
  const none = await libraryPage({ userId: A, filters: { company: "Nonexistent Holdings" }, now: NOW });
  assert.deepEqual([none.total, none.rows.length], [0, 0]);
  // "%" and "_" typed in the box are letters, not wildcards; text with no letter or digit is no name at all: searched as if empty
  // (the page says so), never as a wildcard that is a company
  const plain = (await libraryPage({ userId: A, filters: {}, now: NOW })).total;
  assert.equal((await libraryPage({ userId: A, filters: { company: "%" }, now: NOW })).total, plain);
  assert.equal((await libraryPage({ userId: A, filters: { company: "a%b_c" }, now: NOW })).total, 0);
});

test("each of the four conditions is decided alone: untouched = the profile's, 'any' = lifted, a value = replaces; a word only adds a layer", async () => {
  const base = (await everything(D)).rows;
  assert.ok(base.length > 20);
  const inBase = new Set(keys(base));
  // D looks for internships in NY and remote, in data analytics: a place chosen replaces the places, the rest stays D's
  const ca = await everything(D, { place: "CA" });
  assert.ok(ca.rows.length > 0 && ca.rows.every((r) => r.states.includes("CA") && r.employment_type === "internship"), "CA internships, still D's own kind of job");
  assert.ok(ca.rows.every((r) => r.score_parts.role !== 0), "and still in D's direction");
  // a place lifted
  const anyPlace = await everything(D, { place: "any" });
  assert.ok(anyPlace.rows.length > base.length && anyPlace.rows.some((r) => !r.states.includes("NY") && r.workplace !== "remote"));
  assert.ok(anyPlace.rows.every((r) => r.employment_type === "internship"), "the kind of job was not lifted");
  // a direction lifted, a level lifted
  assert.ok((await everything(D, { fn: "any" })).rows.some((r) => r.function !== "data_analytics"));
  assert.ok((await everything(D, { level: "all" })).rows.some((r) => r.employment_type === "full_time"));
  // the keyword adds a layer: a subset of the list, nothing lifted
  const kw = await everything(D, { q: "analyst" });
  assert.ok(kw.rows.length > 0 && kw.rows.every((r) => inBase.has(r.job_key)));
  // an old search link: empty values mean the profile's
  assert.deepEqual(keys((await everything(D, C.readLibraryQuery(new URLSearchParams("q=&place=&sponsor=&fn=&level=")).filters)).rows), keys(base));
});

test("the sponsorship condition: the profile's leaves out 'JD says no' and citizens only; 'any' brings them back", async () => {
  const dflt = (await everything(A)).rows;
  assert.ok(dflt.every((r) => r.sponsor_status !== "jd_no" && r.sponsor_status !== "citizens_only"));
  const any = (await everything(A, { sponsor: "any" })).rows;
  assert.ok(any.some((r) => r.sponsor_status === "jd_no") && any.length > dflt.length);
  // a user who needs no sponsorship has no such condition: lifting it changes nothing for them
  assert.equal((await everything(D, { sponsor: "any" })).last.total, (await everything(D)).last.total);
});

test("a company the user turned down is not in the list, unless the company box names a company", async () => {
  const { rows } = await everything(A);
  const target = rows[0];
  await sql("insert into cards (user_id, job_key, source, decision, skip_reasons, decided_at) values ($1, $2, 'search', 'skip', '{company}', now())", [A, target.job_key]);
  try {
    const fresh = (await everything(A, {}, { fresh: true })).rows;
    assert.ok(fresh.every((r) => r.company !== target.company));
    const named = (await everything(A, { company: target.company }, { fresh: true })).rows;
    assert.ok(named.length > 0 && named.every((r) => r.company === target.company));
  } finally {
    await sql("delete from cards where user_id = $1", [A]);
    forgetLibrary(A);
  }
});

test("the 'not for me' list: the open jobs turned down, the latest first, with their reasons, paged; the list counts them", async () => {
  const { rows } = await everything(A);
  const [a, b, c] = [rows[1].job_key, rows[2].job_key, rows[3].job_key];
  await sql("insert into cards (user_id, job_key, source, decision, skip_reasons, decided_at) values ($1, $2, 's', 'skip', '{direction}', now() - interval '3 days')", [A, a]);
  await sql("insert into cards (user_id, job_key, source, decision, skip_reasons, decided_at) values ($1, $2, 's', 'skip', '{location,too_senior}', now() - interval '1 day')", [A, b]);
  await sql("insert into cards (user_id, job_key, source, decision, skip_reasons, decided_at) values ($1, $2, 's', 'skip', '{}', now() - interval '2 days')", [A, c]);
  try {
    const list = await libraryPage({ userId: A, now: NOW });
    assert.equal(list.skippedTotal, 3);
    const s = await libraryPage({ userId: A, view: "skipped", now: NOW });
    assert.deepEqual([s.view, s.total, s.skippedTotal, s.from, s.to, s.more], ["skipped", 3, 3, 1, 3, false]);
    assert.deepEqual(keys(s.rows), [b, c, a]);
    assert.deepEqual(s.rows.map((r) => r.skip_reasons), [["location", "too_senior"], [], ["direction"]]);
    assert.ok(s.rows.every((r) => r.decision === "skip" && r.cardId > 0 && r.decided_at && typeof r.score === "number" && r.reason.en));
    const p1 = await libraryPage({ userId: A, view: "skipped", size: 2, page: 1, now: NOW });
    assert.deepEqual([keys(p1.rows), p1.from, p1.to, p1.more], [[a], 3, 3, false]);
    // one that has since been closed is not listed
    await sql("update jobs set status = 'closed', updated_at = now() where job_key = $1", [c]);
    const after = await libraryPage({ userId: A, view: "skipped", now: NOW });
    assert.deepEqual([keys(after.rows), after.total], [[b, a], 2]);
    assert.equal((await libraryPage({ userId: A, now: NOW })).skippedTotal, 2);
    await sql("update jobs set status = 'open', updated_at = now() where job_key = $1", [c]);
  } finally {
    await sql("delete from cards where user_id = $1", [A]);
    forgetLibrary(A);
  }
  const none = await libraryPage({ userId: A, view: "skipped", now: NOW });
  assert.deepEqual([none.rows.length, none.total, none.more, none.from, none.to], [0, 0, false, 0, 0]);
});

test("elsewhere: what the same words find when the four conditions are lifted, only when the list is empty or a word is filled in", async () => {
  const oracle = async (kw) => (await oldSearch({ kw })).length;
  const searched = await libraryPage({ userId: A, filters: { q: "analyst" }, now: NOW });
  assert.equal(searched.elsewhere, await oracle("analyst"));
  assert.ok(searched.elsewhere >= searched.total);
  const empty = await libraryPage({ userId: A, filters: { q: "zzqxv" }, now: NOW });
  assert.deepEqual([empty.total, empty.elsewhere], [0, 0]);
  // an empty list without a word: the whole pool is what there is elsewhere
  const noMatch = await libraryPage({ userId: A, filters: { place: "AK" }, now: NOW });
  assert.equal(noMatch.total, 0);
  assert.equal(noMatch.elsewhere, await oracle(""));
  // not needed: a list with jobs and no word, or nothing left to lift
  assert.equal((await libraryPage({ userId: A, now: NOW })).elsewhere, null);
  assert.equal((await libraryPage({ userId: A, filters: { ...C.NO_LIMITS, q: "analyst" }, now: NOW })).elsewhere, null);
  // the company box counts too, and a job turned down is not counted
  const [{ company }] = await sql("select company from jobs where status = 'open' and states <> '{}' limit 1");
  const co = await libraryPage({ userId: A, filters: { company }, now: NOW });
  const [{ n }] = await sql(`select count(*)::int as n from jobs j where j.status = 'open' and ${M.IN_US_SQL} and j.company ilike $1`, [`%${company}%`]);
  assert.equal(co.elsewhere, n);
});

test("the back button: an address with a snapshot id gets the order it had, even after another list was opened; a stale id is built again", async () => {
  forgetLibrary(A);
  const x = await libraryPage({ userId: A, now: NOW, fresh: true });
  const y = await libraryPage({ userId: A, filters: { q: "engineer" }, now: NOW, fresh: true });
  assert.notEqual(x.snapshot.id, y.snapshot.id);
  const back = await libraryPage({ userId: A, now: NOW, snapshot: x.snapshot.id });
  assert.deepEqual([back.snapshot.id, back.snapshot.cached], [x.snapshot.id, true]);
  assert.deepEqual(keys(back.rows), keys(x.rows));
  // the id of another list, or one that was forgotten: not used for this one
  const wrong = await libraryPage({ userId: A, now: NOW, snapshot: y.snapshot.id });
  assert.notEqual(wrong.snapshot.id, y.snapshot.id);
  forgetLibrary(A);
  const gone = await libraryPage({ userId: A, now: NOW, snapshot: x.snapshot.id });
  assert.equal(gone.snapshot.cached, false);
  // an id of another user is not found
  const other = await libraryPage({ userId: D, now: NOW, snapshot: gone.snapshot.id });
  assert.notEqual(other.snapshot.id, gone.snapshot.id);
});

// What a user corrected is gone from the skills (lib/corrected.mjs asCorrected, read through lib/feed.ts getFacts). The
// correction logic lives on the tailor-flow branch; this test runs where it has been merged.
import fs from "node:fs";
import path from "node:path";
const corrects = fs.existsSync(path.join(import.meta.dirname, "..", "src", "lib", "corrected.mjs"));
test("a skill the user corrected away no longer counts, and the snapshot changes with it", { skip: corrects ? false : "lib/corrected.mjs is not on this branch yet (tailor-flow)" }, async () => {
  const u = await addUser(sql, { email: "c@demo.local", facts: [] });
  await sql("insert into facts (user_id, kind, content, confirmed) values ($1, 'project', $2::jsonb, false)", [u,
    JSON.stringify({ statement: "Built dashboards in SQL and Tableau", quote: "Built dashboards in SQL and Tableau for a club.", role: "Analyst" })]);
  const before = await libraryPage({ userId: u, now: NOW });
  assert.equal(before.insufficient, false);
  await sql(`update facts set content = $2::jsonb, confirmed = true where user_id = $1`, [u,
    JSON.stringify({ statement: "Built dashboards", quote: "Built dashboards in SQL and Tableau for a club.", role: "Analyst",
      was: [{ statement: "Built dashboards in SQL and Tableau", org: null, role: "Analyst", start: null, end: null, at: "2026-01-01T00:00:00Z" }] })]);
  const after = await libraryPage({ userId: u, now: NOW });
  assert.equal(after.snapshot.cached, false, "the skills changed: a new snapshot");
  assert.equal(after.insufficient, true, "SQL and Tableau are gone, and their sentence with them");
});

test("a sponsorship status chosen replaces the profile's sponsorship condition", async () => {
  const ask = (await everything(A, { sponsor: "jd_no" })).rows;
  assert.ok(ask.length > 0 && ask.every((r) => r.sponsor_status === "jd_no"));
});

test("filterWhere hands over its conditions and values: every $n has a value and no value is left over", async () => {
  const p = await profileOf(A);
  for (const [f, who] of [[{}, p], [{ q: "analyst data" }, p], [{ place: "NY", sponsor: "ok" }, p], [{ place: "bay-area" }, p], [{ place: "New York, NY", company: "x" }, p], [C.NO_LIMITS, p], [{}, null], [{ q: "a" }, null]]) {
    const { where, params } = filterWhere({ ...C.NO_FILTERS, ...f }, who, "full_time");
    const used = new Set([...where.join(" ").matchAll(/\$(\d+)/g)].map((m) => Number(m[1])));
    assert.deepEqual([...used].sort((a, b) => a - b), params.map((_, i) => i + 1), JSON.stringify(f));
    await sql(`select 1 from jobs j where ${where.join(" and ")} limit 1`, params);
  }
});

test("several places: a job in any one of them, nothing else; the same as the places one by one together", async () => {
  const ca = keys((await everything(D, { place: "CA" })).rows), wa = keys((await everything(D, { place: "WA" })).rows), remote = keys((await everything(D, { place: "remote" })).rows);
  assert.ok(ca.length && wa.length && remote.length);
  const both = await everything(D, { place: "CA;WA;remote" });
  sameSet(keys(both.rows), [...new Set([...ca, ...wa, ...remote])], "CA, WA and remote together");
  assert.ok(both.rows.every((r) => r.states.includes("CA") || r.states.includes("WA") || r.workplace === "remote"));
  // a city and a state; "any" among them lifts the place
  const city = keys((await everything(D, { place: "New York, NY;CA" })).rows);
  sameSet(city, [...new Set([...keys((await everything(D, { place: "New York, NY" })).rows), ...ca])]);
  assert.equal((await everything(D, { place: "CA;any" })).rows.length, (await everything(D, { place: "any" })).rows.length);
});

test("a place the page could not read finds no job (never every job)", async () => {
  const r = await libraryPage({ userId: A, filters: { place: "Nowhereville" }, now: NOW });
  assert.equal(r.total, 0);
});

test("jobs from an outside source (source set) are in the list with the score score() gives, in the right place, searchable and filterable", async () => {
  const before = (await everything(A)).rows;
  // make some of the user's own listed jobs outside-source ones: one with no posting date, one with a recent one, one found by name
  const pick = [before[0], before[5], before[40]].map((r) => r.job_key);
  await sql("update jobs set source = 'stapply', source_date = '2026-12-10', posted = null, updated_at = now() where job_key = $1", [pick[0]]);
  await sql("update jobs set source = 'stapply', source_date = '2026-12-10', posted = '2026-12-09', updated_at = now() where job_key = $1", [pick[1]]);
  await sql("update jobs set source = 'stapply', source_date = '2026-12-10', updated_at = now() where job_key = $1", [pick[2]]);
  try {
    const p = await profileOf(A);
    const facts = await sql("select kind, content from facts where user_id = $1", [A]);
    const me = M.meOf(p, facts, NOW);
    const cands = await M.candidates(p, me, NOW, 100000);
    const byKey = new Map(cands.map((j) => [j.job_key, j]));
    const { rows, last } = await everything(A, {}, { fresh: true });
    sameSet(keys(rows), keys(cands), "the same jobs as the rules find, outside-source ones included");
    for (const k of pick) assert.ok(keys(rows).includes(k), `${k} is listed`);
    for (const r of rows) {
      const s = M.score(byKey.get(r.job_key), p, me, NO_FB, NOW);
      assert.equal(r.score, s.score, `${r.job_key} score`);
    }
    // the job with no posting date is listed under the oldest date: it is not "new", and it comes after equal scores
    assert.equal(C.listedAt(rows.find((r) => r.job_key === pick[0])), "0001-01-01");
    for (let i = 1; i < rows.length; i++) {
      const a = rows[i - 1], b = rows[i];
      const at = (x) => C.listedAt(x);
      const old = (x) => Number(C.isOldPosting(x.posted, NOW));
      const rw = (x) => x.score_parts.raw;   // ordered by the raw score
      assert.ok(old(a) < old(b) || (old(a) === old(b) && (rw(a) > rw(b) || (rw(a) === rw(b) && (at(a) > at(b) || (at(a) === at(b) && a.job_key < b.job_key))))), `order at ${i}: ${a.job_key} then ${b.job_key}`);
    }
    assert.equal(last.total, rows.length);
    // searched by its title and by its company, and filtered by its direction
    const one = rows.find((r) => r.job_key === pick[1]);
    const byTitle = (await everything(A, { ...C.NO_LIMITS, q: one.title })).rows;
    assert.ok(keys(byTitle).includes(pick[1]), "found by title");
    const byCompany = (await everything(A, { ...C.NO_LIMITS, company: one.company })).rows;
    assert.ok(keys(byCompany).includes(pick[1]) && byCompany.every((r) => r.company.toLowerCase().includes(one.company.toLowerCase().split(/\s+/)[0])), "found by company");
    if (one.function) assert.ok(keys((await everything(A, { ...C.NO_LIMITS, fn: one.function })).rows).includes(pick[1]), "found by direction");
  } finally {
    for (const k of pick) await sql("update jobs set source = null, source_date = null, updated_at = now() where job_key = $1", [k]);
    forgetLibrary(A);
  }
});
