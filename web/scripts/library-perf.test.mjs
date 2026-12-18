// Speed of the job library (lib/library.ts) at the size of the real pool and past it: 42,000 made-up jobs (about 37,000
// of them open, like the 37,000 open jobs of 6,700 boards), put in through the importer. The targets of the spec
// (docs/specs/岗位库和设置页.md 4): the first open of the library in 1.5 seconds at most, a turn of the page in 300 ms at
// most, with the default list (the user's own conditions) and with no conditions at all (every open job scored,
// 30,000 and more). Both are measured cold (the first request after the program started) and again, three times each,
// the median counts. The numbers are printed. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { addUser, loadPool, openDb } from "./library-fixtures.mjs";
import { loadMatch } from "./match-load.mjs";

const NOW = new Date("2026-12-12T12:00:00Z");
const FIRST_OPEN_MS = 1500, TURN_MS = 300;
const { rows: sql, db } = await openDb();
await loadMatch(sql);
const { libraryPage, forgetLibrary } = await import("../src/lib/library.ts");
const { NO_LIMITS } = await import("../src/lib/library-core.ts");
const t0 = Date.now();
const imported = await loadPool(db, 42_000, NOW, 1500);
const importMs = Date.now() - t0;
const uid = await addUser(sql, { email: "perf@demo.local", facts: ["Built dashboards in SQL, Python and Tableau.", "Modeled churn in R and Excel.", "Wrote Java services with Docker."] });
// a user with some decisions, so the read of the page's cards has something to find
await sql(`insert into cards (user_id, job_key, source, decision) select $1, job_key, 'search', 'want' from jobs order by job_key limit 40`, [uid]);
await sql(`insert into cards (user_id, job_key, source, decision, skip_reasons, decided_at) select $1, job_key, 'search', 'skip', '{direction}', now() from jobs order by job_key desc limit 60`, [uid]);

const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
async function timed(f) {
  const t = performance.now();
  const r = await f();
  return { ms: Math.round(performance.now() - t), r };
}

const LISTS = {
  "default list (the user's own conditions)": { filters: {}, min: 3000 },
  "no conditions (all four lifted: every open job)": { filters: { ...NO_LIMITS }, min: 30_000 },
  "a keyword inside the user's conditions (with its 'elsewhere' count)": { filters: { q: "analyst" }, min: 500 },
  "a keyword, no conditions": { filters: { ...NO_LIMITS, q: "analyst" }, min: 5000 },
};

test("42,000 jobs go in", () => {
  assert.equal(imported.imported, 42_000);
  console.log(`# import: ${importMs} ms`);
});

let first = true;
for (const [name, { filters, min }] of Object.entries(LISTS)) {
  test(`${name}: the first open, then three more, then the pages`, async () => {
    forgetLibrary();
    // the very first request of the process also pays for the program's own warming up: it is the cold number
    const cold = await timed(() => libraryPage({ userId: uid, filters, now: NOW }));
    const again = [];
    for (let i = 0; i < 3; i++) again.push((await timed(() => libraryPage({ userId: uid, filters, now: NOW, fresh: true }))).ms);
    const turns = [];
    for (const page of [1, 2, 3, 40, 200]) {
      const t = await timed(() => libraryPage({ userId: uid, filters, page, now: NOW }));
      assert.equal(t.r.snapshot.cached, true, `page ${page + 1} came from the kept order`);
      assert.ok(t.r.rows.length > 0 && t.r.rows.length <= 30, `${t.r.rows.length} rows (a page past the end is the last page)`);
      turns.push(t.ms);
    }
    console.log(`# ${name}: total ${cold.r.total}; first open ${cold.ms} ms${first ? " (cold process)" : ""}; opened again ${again.join(", ")} ms (median ${median(again)}); page turns ${turns.join(", ")} ms (median ${median(turns)})`);
    first = false;
    assert.ok(cold.r.total >= min, `${cold.r.total} jobs`);
    assert.ok(cold.ms <= FIRST_OPEN_MS, `first open ${cold.ms} ms`);
    assert.ok(median(again) <= FIRST_OPEN_MS, `opened again: median ${median(again)} ms`);
    assert.ok(median(turns) <= TURN_MS, `page turn: median ${median(turns)} ms`);
    assert.ok(Math.max(...turns) <= 2 * TURN_MS, `slowest page turn ${Math.max(...turns)} ms`);
  });
}

test("another sort of the same list, and another search, are each one rebuild; going back is free", async () => {
  forgetLibrary();
  const f = { ...NO_LIMITS };
  const byMatch = await timed(() => libraryPage({ userId: uid, filters: f, now: NOW }));
  const byNew = await timed(() => libraryPage({ userId: uid, filters: f, sort: "new", now: NOW }));
  const back = await timed(() => libraryPage({ userId: uid, filters: f, now: NOW }));
  console.log(`# sort: best match ${byMatch.ms} ms, newest ${byNew.ms} ms, back to best match ${back.ms} ms`);
  assert.ok(byNew.ms <= FIRST_OPEN_MS);
  assert.equal(back.r.snapshot.cached, true);
  assert.ok(back.ms <= TURN_MS);
  assert.equal(back.r.snapshot.id, byMatch.r.snapshot.id);
});

test("an empty list that offers 'N jobs outside your conditions', and the 'not for me' list", async () => {
  forgetLibrary();
  const f = { place: "AK" };
  const cold = await timed(() => libraryPage({ userId: uid, filters: f, now: NOW }));
  const turn = await timed(() => libraryPage({ userId: uid, filters: f, now: NOW, page: 1 }));
  const skipped = await timed(() => libraryPage({ userId: uid, view: "skipped", now: NOW }));
  console.log(`# empty list with elsewhere (${cold.r.elsewhere}): first ${cold.ms} ms, again ${turn.ms} ms; the 'not for me' list (${skipped.r.total}): ${skipped.ms} ms`);
  assert.equal(cold.r.total, 0);
  assert.ok(cold.r.elsewhere > 30_000);
  assert.ok(cold.ms <= FIRST_OPEN_MS && turn.ms <= TURN_MS && skipped.ms <= TURN_MS);
  assert.equal(skipped.r.rows.length, 30 > skipped.r.total ? skipped.r.total : 30);
});

test("the version check that decides whether a kept order is still good is cheap", async () => {
  const t = await timed(() => sql("select count(*)::int as n, max(updated_at)::text as v from jobs"));
  console.log(`# version of the job table: ${t.ms} ms`);
  assert.ok(t.ms <= 100, `${t.ms} ms`);
});
