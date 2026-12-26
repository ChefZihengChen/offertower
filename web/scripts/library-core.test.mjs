// lib/library-core.ts, the pure part of the job library: the address, the order, the direction part of the score, the
// pages, the snapshot key and the snapshot cache. No database. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { loadMatch } from "./match-load.mjs";

const { M, L } = await loadMatch(async () => []);
const C = await import("../src/lib/library-core.ts");

const q = (s) => C.readLibraryQuery(new URLSearchParams(s));

test("an empty address is the default list; every value outside its set goes back to the default", () => {
  const dflt = { filters: C.NO_FILTERS, sort: "match", page: 0, view: "list", snap: "" };
  assert.deepEqual(q(""), dflt);
  assert.deepEqual(q("sponsor=maybe&fn=astronaut&level=senior&view=everything&sort=oldest&p=-3&s=NOT%20AN%20ID"), dflt);
  // an old search link: the empty conditions are the profile's
  assert.deepEqual(q("q=&place=&sponsor=&fn=&level=&p=0"), dflt);
  assert.equal(q("p=abc").page, 0);
  assert.equal(q("p=1.5").page, 0);
  assert.equal(q("p=7").page, 7);
  assert.equal(q("p=99999999").page, C.MAX_PAGE);
  const ok = q("q=data+analyst&company=Acme&place=NY&sponsor=opt&fn=data_analytics&level=all&view=skipped&sort=new&p=2&s=k3j9x0ab");
  assert.deepEqual(ok, { filters: { q: "data analyst", company: "Acme", place: "NY", sponsor: "opt", fn: "data_analytics", level: "all", todo: false }, sort: "new", page: 2, view: "skipped", snap: "k3j9x0ab" });
  // "any" lifts one condition
  assert.deepEqual(q("place=any&sponsor=any&fn=any&level=all").filters, { ...C.NO_FILTERS, ...C.NO_LIMITS });
  assert.equal(q("place=ANY").filters.place, "any");
  assert.equal(q("sponsor=jd_yes").filters.sponsor, "jd_yes");
  assert.equal(q("sponsor=possible_match").filters.sponsor, "possible_match");
});

test("texts keep the search page's limits and carry no control characters; a list value takes its first", () => {
  assert.equal(q(`q=${"a".repeat(200)}`).filters.q.length, 80);
  assert.equal(q(`company=${"b".repeat(200)}`).filters.company.length, 80);
  assert.equal(q(`place=${"c".repeat(200)}`).filters.place.length, 60);
  assert.equal(q("q=%0Adata%09%20%20analyst%00").filters.q, "data analyst");
  assert.equal(C.readLibraryQuery({ q: ["one", "two"], p: "1", sort: undefined }).filters.q, "one");
  assert.equal(C.readLibraryQuery({ fn: ["data_analytics"] }).filters.fn, "data_analytics");
});

test("isLimited: a search has something wider to be offered until all four conditions are lifted", () => {
  assert.equal(C.isLimited(C.NO_FILTERS), true);
  assert.equal(C.isLimited({ ...C.NO_FILTERS, ...C.NO_LIMITS }), false);
  assert.equal(C.isLimited({ ...C.NO_FILTERS, ...C.NO_LIMITS, level: "" }), true);
  assert.equal(C.isLimited({ ...C.NO_FILTERS, ...C.NO_LIMITS, q: "a", company: "b" }), false, "a word is not a condition");
});

test("the address written back is the same query, with defaults left out and one fixed order", () => {
  assert.equal(C.libraryQs(q("")), "");
  for (const s of ["q=data+analyst&place=NY", "sort=new&p=3", "company=Acme&fn=design&level=all&sponsor=ok", "place=any&fn=any&sponsor=any&level=all", "view=skipped&p=1", "q=x&s=abcdef12&p=2"]) {
    const a = q(s);
    assert.deepEqual(q(C.libraryQs(a)), a, s);
  }
  // fixed order: the same query is the same address, whatever order it came in
  assert.equal(C.libraryQs(q("s=abcdef12&p=2&sort=new&q=a&place=NY")), "q=a&place=NY&sort=new&p=2&s=abcdef12");
});

test("todo=1 (only jobs not handled yet) is read, written back, drops the snapshot when changed, and is part of the snapshot key", () => {
  assert.equal(q("").filters.todo, false);
  assert.equal(q("todo=1").filters.todo, true);
  assert.equal(q("todo=0").filters.todo, false);
  assert.equal(q("todo=yes").filters.todo, false);
  assert.equal(C.libraryQs(q("todo=1&q=a&p=2&s=abcdef12")), "q=a&todo=1&p=2&s=abcdef12");
  assert.deepEqual(q(C.libraryQs(q("todo=1&sort=new"))), q("todo=1&sort=new"));
  const cur = q("q=a&p=4&s=abcdef12");
  assert.equal(C.libraryQs(cur, { filters: { todo: true } }), "q=a&todo=1");
  assert.equal(C.libraryQs(q("todo=1&q=a&p=4&s=abcdef12"), { filters: { todo: false } }), "q=a");
  assert.equal(C.libraryQs(q("todo=1&p=4&s=abcdef12"), { page: 5 }), "todo=1&p=5&s=abcdef12");
  assert.equal(C.libraryQs(q("todo=1"), { filters: C.NO_FILTERS }), "");
  const parts = (todo) => ({ userId: "u", filters: { ...C.NO_FILTERS, todo }, sort: "match", profile: null, skills: [], years: 0, library: "1/x", day: "2026-12-12" });
  assert.notEqual(C.snapshotKey(parts(true)), C.snapshotKey(parts(false)));
});

test("a change of filter, sort or view goes back to the first page and forgets the snapshot; a change of page keeps both", () => {
  const cur = q("q=a&p=4&s=abcdef12");
  assert.equal(C.libraryQs(cur, { filters: { place: "NY" } }), "q=a&place=NY");
  assert.equal(C.libraryQs(cur, { sort: "new" }), "q=a&sort=new");
  assert.equal(C.libraryQs(cur, { view: "skipped" }), "q=a&view=skipped");
  assert.equal(C.libraryQs(cur, { page: 5 }), "q=a&p=5&s=abcdef12");
  assert.equal(C.libraryQs(cur, { filters: { q: "" } }), "");
  assert.equal(C.libraryQs(cur), "q=a&p=4&s=abcdef12");
  // the first open writes the id it got into the address (the page redirects to this)
  assert.equal(C.libraryQs(q("q=a"), { snap: "zz99aa11" }), "q=a&s=zz99aa11");
  // a page link keeps the page's snapshot, so back and forward come to the same order
  assert.equal(C.libraryQs(q("s=abcdef12"), { page: 1 }), "p=1&s=abcdef12");
});

const e = (key, score, at, inDir = true) => ({ key, score, at, inDir });

test("order: score high to low, then the newer posting, then the key; sponsorship does not come first", () => {
  const list = [e("c", 50, "2026-12-01"), e("b", 80, "2026-11-01"), e("a", 80, "2026-12-01"), e("d", 80, "2026-12-01"), e("z", 10, "2026-12-10")];
  assert.deepEqual(C.orderEntries(list, "match", false).map((x) => x.key), ["a", "d", "b", "c", "z"]);
  assert.deepEqual(C.orderEntries(list, "new", false).map((x) => x.key), ["z", "a", "c", "d", "b"]);
  // the input is not changed
  assert.deepEqual(list.map((x) => x.key), ["c", "b", "a", "d", "z"]);
});

test("a posting older than 30 days goes after the newer ones in the match order; a job with no date is not old", () => {
  const today = new Date("2026-12-20T12:00:00Z");
  assert.equal(C.isOldPosting("2026-11-20", today), true);    // 30 days + half a day
  assert.equal(C.isOldPosting("2026-11-21", today), false);
  assert.equal(C.isOldPosting("2026-10-01T00:00:00Z", today), true);
  assert.equal(C.isOldPosting(null, today), false);
  assert.equal(C.isOldPosting("", today), false);
  assert.equal(C.isOldPosting("not a date", today), false);
  const list = [{ ...e("old", 95, "2026-10-01"), old: true }, e("mid", 60, "2026-12-10"), e("low", 20, "2026-12-15"), e("nodate", 70, "0001-01-01")];
  assert.deepEqual(C.orderEntries(list, "match", false).map((x) => x.key), ["nodate", "mid", "low", "old"]);
  // the score is not touched, and the "newest first" sort is by date as before
  assert.equal(list[0].score, 95);
  assert.deepEqual(C.orderEntries(list, "new", false).map((x) => x.key), ["low", "mid", "old", "nodate"]);
});

test("no skills on file: no score to order by, newest first even when the best match is asked for", () => {
  const list = [e("a", null, "2026-11-01"), e("b", null, "2026-12-01"), e("c", null, "2026-12-01")];
  assert.deepEqual(C.orderEntries(list, "match", true).map((x) => x.key), ["b", "c", "a"]);
  assert.deepEqual(C.orderEntries(list, "new", true).map((x) => x.key), ["b", "c", "a"]);
});

test("listedAt: the posted date, else the date first seen, as a plain date", () => {
  assert.equal(C.listedAt({ posted: "2026-12-01", first_seen: "2026-12-05" }), "2026-12-01");
  assert.equal(C.listedAt({ posted: null, first_seen: "2026-12-05" }), "2026-12-05");
  assert.equal(C.listedAt({ posted: "2026-12-01T10:00:00Z" }), "2026-12-01");
  assert.equal(C.listedAt({}), "");
});

// ---------------------------------------------------------------- the direction part
const TODAY = new Date("2026-12-12");
const profile = (targets) => ({ user_id: "u", needs_sponsor: false, degree: "master", major: "Statistics", grad_date: "2027-05-01", target_roles: targets, target_places: ["NY"], seeking: "full_time" });
const NO_FB = { companies: new Set(), functions: new Map(), states: new Map(), tooSenior: 0, sponsorUnclear: 0 };
const job = (over = {}) => ({ job_key: "j", company: "Acme", title: "Data Analyst", function: "marketing", states: ["NY"], skills: ["SQL", "Python"], skills_preferred: [], majors: [],
  seniority: "entry", employment_type: "full_time", exp_min: null, workplace: "onsite", sponsor_status: "no_record", sponsor_detail: {}, posted: "2026-12-10", first_seen: "2026-12-10", ...over });

test("a job outside the user's directions: 0 direction points when unrelated, and the rest of the score as match.ts gives it", () => {
  const p = profile(["data_analytics"]);
  const me = M.meOf(p, [{ kind: "project", content: { statement: "SQL and Python" } }], TODAY);
  const j = job({ function: "legal_compliance" });
  const s = M.score(j, p, me, NO_FB, TODAY);
  assert.equal(s.parts.role, 23, "without the option score() gives such a job 23 (the daily feed's candidates are all in a direction, this one by its second function)");
  const out = M.score(j, p, me, NO_FB, TODAY, { inDirection: false });
  assert.equal(out.parts.role, 0);
  assert.equal(out.base, s.base - 23);
  assert.equal(out.raw, s.raw - 23);
  assert.equal(out.score, M.curveScore(out.raw));
  assert.deepEqual({ ...out.parts, role: 23, raw: s.raw }, s.parts);
  assert.equal(out.reason.en, s.reason.en);
  assert.equal(s.parts.role, 23, "the scored object is not changed");
});

test("a job outside the user's directions but near one gets part of the direction points, and the reason says so", () => {
  const me = (p) => M.meOf(p, [{ kind: "project", content: { statement: "SQL and Python, Figma, PRDs" } }], TODAY);
  const at = (fn, targets) => { const p = profile(targets); return M.score(job({ function: fn }), p, me(p), NO_FB, TODAY, { inDirection: false }); };
  // a product designer for a user who chose product management: close; for one who chose data analytics: unrelated
  const close = at("design", ["product_management"]);
  assert.equal(close.parts.role, 21);
  assert.match(close.reason.zh, /和你选的产品经理方向相近/);
  assert.match(close.reason.en, /Close to product management, a direction you chose/);
  assert.equal(at("design", ["data_analytics"]).parts.role, 0);
  // marketing overlaps data analytics; the nearest of several directions counts (close before overlap)
  const overlap = at("marketing", ["data_analytics"]);
  assert.equal(overlap.parts.role, 12);
  assert.match(overlap.reason.zh, /和你选的数据分析方向有部分重叠/);
  assert.equal(at("marketing", ["data_analytics", "communications_content"]).parts.role, 21);
  // both ways round
  assert.equal(at("product_management", ["design"]).parts.role, 21);
  // no direction read from the posting: a little; "other": unrelated
  assert.equal(at(null, ["data_analytics"]).parts.role, 6);
  assert.equal(at("other", ["data_analytics"]).parts.role, 0);
  // unrelated, near, close, second, same: in that order
  const p = profile(["product_management"]);
  const pts = ["legal_compliance", "marketing", "design"].map((fn) => at(fn, ["product_management"]).raw);
  pts.push(M.score(job({ function: "legal_compliance" }), p, me(p), NO_FB, TODAY).raw, M.score(job({ function: "product_management" }), p, me(p), NO_FB, TODAY).raw);
  for (let i = 1; i < pts.length; i++) assert.ok(pts[i] > pts[i - 1], `${pts}`);
});

test("every pair of near directions names directions that exist", () => {
  const fns = Object.keys(L.FUNCTION).filter((f) => f !== "other");
  for (const a of fns) for (const b of fns) assert.equal(L.directionNear(a, b), L.directionNear(b, a), `${a} / ${b} both ways`);
  const src = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "lib", "labels.ts"), "utf8");
  const table = src.slice(src.indexOf("const NEAR:"), src.indexOf("const NEAR_MAP"));
  const named = [...table.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).filter((x) => x !== "close" && x !== "overlap");
  assert.ok(named.length > 80);
  for (const n of named) assert.ok(fns.includes(n), `${n} is a direction`);
});

test("a job in a direction, or a user who chose none, keeps the score match.ts gives", () => {
  const me = (p) => M.meOf(p, [{ kind: "project", content: { statement: "SQL" } }], TODAY);
  const p = profile(["data_analytics"]);
  const first = M.score(job({ function: "data_analytics" }), p, me(p), NO_FB, TODAY);
  assert.equal(first.parts.role, 35);
  assert.deepEqual(M.score(job({ function: "data_analytics" }), p, me(p), NO_FB, TODAY, { inDirection: false }), first, "its own function: 35 either way");
  // the job's second function: in the direction (the SQL says so), 23
  const second = M.score(job(), p, me(p), NO_FB, TODAY);
  assert.deepEqual(M.score(job(), p, me(p), NO_FB, TODAY, { inDirection: true }), second);
  const none = profile([]);
  const free = M.score(job(), none, me(none), NO_FB, TODAY);
  assert.equal(free.parts.role, 18);
  assert.deepEqual(M.score(job(), none, me(none), NO_FB, TODAY, { inDirection: false }), free, "no direction chosen: 18 whatever the option says");
});

test("the score never goes below 0 or above 100 and the age points still come off", () => {
  const p = profile(["data_analytics"]);
  const me = M.meOf(p, [], TODAY);
  const fb = { ...NO_FB, functions: new Map([["marketing", 30]]) };
  const out = M.score(job({ posted: "2026-04-01", first_seen: "2026-04-01" }), p, me, fb, TODAY, { inDirection: false });
  assert.ok(out.score >= 0 && out.score <= 100 && out.base >= 0 && out.base <= 100);
  assert.equal(out.raw, Math.max(0, out.base - out.parts.age));
  assert.equal(out.parts.raw, out.raw);
  assert.equal(out.score, M.curveScore(out.raw));
});

// ---------------------------------------------------------------- pages
const many = (n) => Array.from({ length: n }, (_, i) => ({ key: `k${i}` }));

test("a page: jobs a-b of the total, the last page short, one past the end is the last page", () => {
  const list = many(65);
  const a = C.pageOf(list, new Set(), 0);
  assert.deepEqual([a.items.length, a.total, a.from, a.to, a.more, a.page], [30, 65, 1, 30, true, 0]);
  const b = C.pageOf(list, new Set(), 1);
  assert.deepEqual([b.items[0].key, b.from, b.to, b.more], ["k30", 31, 60, true]);
  const c = C.pageOf(list, new Set(), 2);
  assert.deepEqual([c.items.length, c.from, c.to, c.more], [5, 61, 65, false]);
  const beyond = C.pageOf(list, new Set(), 9);
  assert.deepEqual([beyond.page, beyond.from, beyond.to, beyond.more], [2, 61, 65, false]);
  assert.deepEqual(C.pageOf(list, new Set(), 0, 10).items.length, 10);
  assert.deepEqual(C.pageOf(many(30), new Set(), 0), { items: many(30), total: 30, page: 0, from: 1, to: 30, more: false, pages: 1, blank: false });
  assert.deepEqual(C.pageOf([], new Set(), 3), { items: [], total: 0, page: 0, from: 0, to: 0, more: false, pages: 1, blank: false });
});

test("jobs the user turned down leave their page, the others keep their pages, and come back in place", () => {
  const list = many(70);
  const keysOf = (hidden, pages = [0, 1, 2]) => pages.flatMap((p) => C.pageOf(list, hidden, p).items.map((x) => x.key));
  const all = keysOf(new Set());
  assert.equal(all.length, 70);
  const hidden = new Set(["k3", "k31", "k69"]);
  assert.deepEqual(keysOf(hidden), all.filter((k) => !hidden.has(k)));
  assert.equal(C.pageOf(list, hidden, 0).total, 67);
  assert.deepEqual([0, 1, 2].map((p) => C.pageOf(list, hidden, p).items.length), [29, 29, 9], "pages are cut first, the hidden ones leave their page");
  // undo: the same order as before
  assert.deepEqual(keysOf(new Set()), all);
});

test("one snapshot, no rereading: turn one down on page 1, read page 2 only: the first 60 jobs are covered once each", () => {
  const list = many(70);
  const page1 = C.pageOf(list, new Set(), 0).items.map((x) => x.key);       // read before the click
  const turned = new Set(["k7"]);
  const page2 = C.pageOf(list, turned, 1);                                     // read after, page 1 is not read again
  assert.equal(page2.items[0].key, "k30", "job 31 is on page 2");
  const seen = [...page1, ...page2.items.map((x) => x.key)].filter((k) => !turned.has(k));
  assert.deepEqual(seen, list.slice(0, 60).map((x) => x.key).filter((k) => !turned.has(k)));
  assert.equal(new Set(seen).size, seen.length);
  assert.deepEqual([page2.from, page2.to, page2.total], [30, 59, 69]);
  // the other way: one turned down on page 2, page 1 read after: nothing repeats
  const back = [...C.pageOf(list, new Set(["k33"]), 0).items, ...C.pageOf(list, new Set(["k33"]), 1).items].map((x) => x.key);
  assert.equal(new Set(back).size, back.length);
  assert.equal(back.length, 59);
  // a job put back (hidden set shrinks) while page 2 is on screen: it returns to its own page, no repeat
  const after = [...C.pageOf(list, new Set(), 0).items, ...page2.items].map((x) => x.key);
  assert.equal(new Set(after).size, after.length);
});

test("pages by the full order: the page count, the last page, a page that is all turned down, a list with nothing", () => {
  const list = many(70);
  const first30 = new Set(list.slice(0, 30).map((x) => x.key));
  const blank = C.pageOf(list, first30, 0);
  assert.deepEqual([blank.items.length, blank.total, blank.from, blank.to, blank.more, blank.blank, blank.page], [0, 40, 0, 0, true, true, 0]);
  const next = C.pageOf(list, first30, 1);
  assert.deepEqual([next.from, next.to, next.blank], [1, 30, false]);
  // the last page is the last of the full order, even when it is all turned down
  const tail = new Set(list.slice(60).map((x) => x.key));
  const lastPage = C.pageOf(list, tail, 9);
  assert.deepEqual([lastPage.pages, C.pageOf(list, first30, 0).pages, C.pageOf([], new Set(), 0).pages, C.pageOf(many(30), new Set(), 0).pages], [3, 3, 1, 1], "pages follow the full order");
  assert.deepEqual([lastPage.page, lastPage.items.length, lastPage.more, lastPage.blank, lastPage.total], [2, 0, false, true, 60]);
  const prev = C.pageOf(list, tail, 1);
  assert.deepEqual([prev.from, prev.to, prev.more], [31, 60, true], "more: a later page exists though it turns out blank");
  // everything turned down: no list, not "blank"
  const none = C.pageOf(list, new Set(list.map((x) => x.key)), 0);
  assert.deepEqual([none.total, none.blank, none.items.length], [0, false, 0]);
});

// ---------------------------------------------------------------- the snapshot
const parts = (over = {}) => ({ userId: "u1", filters: C.NO_FILTERS, sort: "match", profile: ["a", ["x"]], skills: ["SQL", "Python"], years: 0, library: "100/2026-12-12", day: "2026-12-12", ...over });

test("the snapshot key changes with the user, filters, sort, profile, skills, years, library and day, and with nothing else", () => {
  const k = C.snapshotKey(parts());
  assert.equal(k, C.snapshotKey(parts()));
  assert.equal(k, C.snapshotKey(parts({ skills: ["Python", "SQL"] })), "the order of the skills does not matter");
  for (const over of [{ userId: "u2" }, { filters: { ...C.NO_FILTERS, q: "a" } }, { filters: { ...C.NO_FILTERS, place: "NY" } }, { sort: "new" },
    { profile: ["a", ["y"]] }, { skills: ["SQL"] }, { years: 1 }, { library: "101/2026-12-12" }, { library: "100/2026-12-13" }, { day: "2026-12-13" }])
    assert.notEqual(C.snapshotKey(parts(over)), k, JSON.stringify(over));
  // lifting a condition is another list than leaving it to the profile
  assert.notEqual(C.snapshotKey(parts({ filters: { ...C.NO_FILTERS, fn: "any" } })), k);
});

test("the cache: kept while used, gone after the idle time, the oldest pushed out, a user's own limit, dropped on demand", () => {
  const c = new C.SnapshotCache({ max: 4, perUser: 2, ttlMs: 1000 });
  c.set("u1", "a", 1, 0);
  assert.equal(c.get("a", 500), 1);
  assert.equal(c.get("a", 1400), 1, "using it renews it");
  assert.equal(c.get("a", 2500), undefined, "idle for longer than the limit");
  assert.equal(c.size, 0);
  c.set("u1", "a", 1, 0); c.set("u1", "b", 2, 1); c.set("u1", "c", 3, 2);
  assert.equal(c.get("a", 3), undefined, "a user keeps 2");
  assert.equal(c.get("b", 3), 2);
  c.set("u2", "d", 4, 4); c.set("u2", "e", 5, 5); c.set("u3", "f", 6, 6);
  assert.equal(c.size, 4, "4 in all");
  assert.equal(c.get("c", 7), undefined, "the one used longest ago left (b was used at 3, c was not used since 2)");
  assert.equal(c.get("b", 7), 2);
  // found by its tag, for its own user only
  c.set("u3", "g", 7, 7, "id7");
  assert.deepEqual(c.find("u3", "id7", 8), { key: "g", value: 7 });
  assert.equal(c.find("u1", "id7", 8), undefined);
  assert.equal(c.find("u3", "nope", 8), undefined);
  c.drop("u2");
  assert.equal(c.get("d", 8), undefined);
  assert.equal(c.get("f", 8), 6);
  c.drop();
  assert.equal(c.size, 0);
});

test("several places in one address: split, trimmed, repeats and empty ones left out, at most eight, 'any' alone", () => {
  assert.deepEqual(C.placeParts(""), []);
  assert.deepEqual(C.placeParts("Chicago, IL; NY ;;ny;remote"), ["Chicago, IL", "NY", "remote"]);
  assert.deepEqual(C.placeParts("CA;any;NY"), ["any"]);
  assert.equal(C.placeParts(Array.from({ length: 12 }, (_, i) => `City${i}, CA`).join(";")).length, C.MAX_PLACES);
  const q = C.readLibraryQuery(new URLSearchParams("place=Chicago%2C%20IL%3BNY%3Bremote"));
  assert.equal(q.filters.place, "Chicago, IL;NY;remote");
  assert.equal(C.readLibraryQuery(new URLSearchParams("place=ANY")).filters.place, "any");
  assert.equal(C.libraryQs(q), "place=Chicago%2C+IL%3BNY%3Bremote");
});
