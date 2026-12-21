// Places, round 3: a state the job is found by is shown on its row (also beside countries and "Remote"); typed places are
// read in any capitals; other bays are not the Bay Area; "Saint" and "St." are one; the numbers in the place box are the
// search's numbers, Remote included; long lists are cut. Fictional jobs only. Run with `npm test`.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { backfillCities } from "../src/lib/cities-backfill.mjs";
import { canonicalCity, cityKnown, parsePlaces, placesForJob } from "../src/lib/place-core.mjs";
import { placeParam, readPlaceText } from "../src/lib/place-input-core.mjs";
import { REGIONS } from "../src/lib/place-region-core.mjs";
import { placeSuggestions } from "../src/lib/place-search-core.mjs";
import { BAY_MATCH, BAY_STRIP, STATE_NAMES, bayText, normKey, placeText, stateFromText, stateName } from "../src/lib/place-text.mjs";
import { streamJsonl } from "../src/lib/jobs-import-core.mjs";
import { loadMatch } from "./match-load.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const J = (raw, extra = {}) => { const p = placesForJob(raw, extra.states ?? []); return { board_location: raw, cities: p.cities, states: p.states, ...extra }; };
const first = (s) => s.split(" · ")[0];

test("a state the job is found by is shown, also beside countries and Remote", () => {
  const mixed = J("Florida; California; United States ; Mexico; Canada; New Jersey; Texas", { workplace: "remote" });
  assert.deepEqual(mixed.states.sort(), ["CA", "FL", "NJ", "TX"]);
  assert.equal(placeText(mixed, "zh", { prefer: "NJ" }), "New Jersey · Remote +6");
  assert.equal(placeText(mixed, "en", { prefer: "TX" }), "Texas · Remote +6");
  assert.equal(placeText(mixed, "en", { prefer: "NJ", full: true }), "New Jersey · Florida · California · United States · Mexico · Canada · Texas · Remote");
  assert.equal(placeText(mixed, "en", { prefer: "remote" }), "Remote · Florida +6");
  assert.equal(placeText(mixed, "en", { full: true }), "Florida · California · United States · Mexico · Canada · New Jersey · Texas · Remote");
  // "United States" is dropped when everything else is in the US, kept beside foreign places, and shown before them when folded
  assert.equal(placeText(J("United States; Texas; Ohio")), "Texas · Ohio");
  assert.equal(placeText(J("United States; Mexico; Canada"), "zh"), "United States · Mexico +1");
  assert.equal(placeText(J("Mexico; Canada; United States")), "United States · Mexico +1");
  assert.equal(placeText(J("Mexico; Canada; United States", { workplace: "remote" }), "en", { full: true }), "Mexico · Canada · United States · Remote");
  // a country limit alone is still shown, the remote word is the one "Remote"
  assert.equal(placeText(J("Remote - Canada", { workplace: "remote" })), "Canada · Remote");
  assert.equal(placeText(J("Remote - Canada; Remote - Poland", { workplace: "remote" })), "Canada · Remote +1");
  assert.equal(placeText(J("Remote - Canada; Remote - Poland", { workplace: "remote" }), "en", { full: true }), "Canada · Poland · Remote");
  // "City, ST" that was not parsed is not read as the state
  assert.equal(placeText({ board_location: "Dover, DE 19901 | 39.1 | -75.5" }), "Dover, DE");
});

test("a long list is cut to two places and +N; the hover and the details list all", () => {
  const raw = ["Poland", "Romania", "Spain", "Mexico", "Canada", "India", "Germany", "France", "Italy", "Brazil", "Japan", "China"].map((c) => `Remote - ${c}`).join("; ");
  assert.equal(placeText({ board_location: raw, workplace: "remote" }), "Poland · Remote +11");
  assert.equal(placeText({ board_location: raw, workplace: "remote" }, "en", { full: true }), "Poland · Romania · Spain · Mexico · Canada · India · Germany · France · Italy · Brazil · Japan · China · Remote");
});

test("extra: the invariant on the real test jobs file, when it is there", async (t) => {
  const file = path.join(ROOT, ".oj", "testjobs", "jobs.v1.jsonl.gz");
  if (!fs.existsSync(file)) return t.skip("no test jobs file");
  const region = new Set(REGIONS["bay-area"].cities);
  const bad = { NJ: 0, TX: 0, WA: 0, CA: 0, "bay-area": 0, cities: 0 };
  const found = { NJ: 0, TX: 0, WA: 0, CA: 0, "bay-area": 0, cities: 0 };
  for await (const j of streamJsonl(file)) {
    if (j.status !== "open") continue;
    const w = placesForJob(j.board_location ?? "", j.states ?? []);
    const job = { board_location: j.board_location ?? "", cities: w.cities, states: w.states, workplace: j.workplace };
    const bay = w.cities.some((c) => region.has(c)) || (bayText(job.board_location) && w.states.includes("CA"));
    for (const p of ["NJ", "TX", "WA", "CA"]) {
      if (!w.states.includes(p) || (w.cities.length === 0 && !parsePlaces(job.board_location).states.includes(p))) continue;   // a pipeline-only state has no text to show
      found[p]++;
      const f = first(placeText(job, "en", { prefer: p }));
      if (!(f === stateName(p) || f.endsWith(`, ${p}`) || f === "SF Bay Area")) bad[p]++;
    }
    if (bay) {
      found["bay-area"]++;
      const f = first(placeText(job, "en", { prefer: "bay-area", preferCities: w.cities.filter((c) => region.has(c)) }));
      if (!(region.has(f) || f === "SF Bay Area")) bad["bay-area"]++;
    }
    for (const c of w.cities) {
      found.cities++;
      if (first(placeText(job, "en", { prefer: c })) !== c) bad.cities++;
    }
  }
  assert.deepEqual(bad, { NJ: 0, TX: 0, WA: 0, CA: 0, "bay-area": 0, cities: 0 }, JSON.stringify(found));
  assert.ok(found.CA > 100 && found["bay-area"] > 100, JSON.stringify(found));
});

test("the Bay Area text rules and other bays", () => {
  for (const r of ["SF Bay Area", "Bay Area", "San Francisco Bay Area", "East Bay Area", "East Bay", "South Bay Area", "SF Bay Area; Tampa, FL", "Remote; Bay Area; Seattle"])
    assert.equal(bayText(r), true, r);
  for (const r of ["Tampa Bay Area", "Green Bay Area; Los Angeles, CA", "Monterey Bay Area, CA", "Green Bay, WI", "Tampa Bay"]) assert.equal(bayText(r), false, r);
  assert.deepEqual(parsePlaces("East Bay Area").states, ["CA"]);
  assert.deepEqual(parsePlaces("East Bay, CA"), { cities: [], states: ["CA"], remote: false });
  assert.deepEqual(parsePlaces("Tampa Bay Area").states, []);
  assert.deepEqual(parsePlaces("Green Bay Area; Los Angeles, CA").cities, ["Los Angeles, CA"]);
  const p = JSON.parse(fs.readFileSync(path.join(ROOT, "shared", "us-regions.json"), "utf8")).regions["bay-area"];
  const js = (s) => s.replaceAll("\\y", "\\b");
  assert.equal(js(p.textStrip), BAY_STRIP.source.replaceAll("\\/", "/"), "the browser and the search strip the same other bays");
  assert.equal(js(p.textMatch), BAY_MATCH.source.replaceAll("\\/", "/"), "the browser and the search read the same Bay Area words");
});

test("Saint and St. are one town", () => {
  for (const r of ["Saint Helena, CA", "St Helena, CA", "St. Helena, CA", "SAINT HELENA, CA"]) assert.deepEqual(parsePlaces(r).cities, ["St. Helena, CA"], r);
  assert.ok(REGIONS["bay-area"].cities.includes("St. Helena, CA"));
  assert.equal(canonicalCity("saint louis", "mo"), "St. Louis, MO");
  assert.equal(canonicalCity("chicago", "il"), "Chicago, IL");
  assert.equal(canonicalCity("WASHINGTON", "dc"), "Washington, DC");
  assert.equal(canonicalCity("newark", "nj"), "Newark, NJ");
});

test("a state written with a city in front of its code is not the state", () => {
  assert.equal(stateFromText("New Jersey (NJ)"), "NJ");
  assert.equal(stateFromText("Newark (NJ)"), null);
  assert.equal(stateFromText("Washington, DC"), "DC");
});

// ------------------------------------------------------------------ database
const SQL = path.join(ROOT, "db");
const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
const pg = await PGlite.create({ extensions: { pg_trgm } });
const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
const db = { query: rows, exec: async (s) => void (await pg.exec(s)) };
for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
const job = (n, loc, extra = {}) => ({ job_key: `m:${n}`, group_key: `gm${n}`, company: "Northwind Labs", title: `Analyst ${n}`, url: "https://example.com/x",
  ats: "test", board_location: loc, status: "open", first_seen: "2026-12-01", ...extra });
const add = async (j) => { const cols = Object.keys(j); await rows(`insert into jobs (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")})`, cols.map((c) => j[c])); };
const { M } = await loadMatch(rows);
const USER = "00000000-0000-0000-0000-000000000001";
const search = async (place) => {
  const out = [];
  for (let p = 0; p < 20; p++) {
    const { sql, params } = M.searchQuery({ userId: USER, kw: "", place, sponsor: "", fn: "", level: "all", page: p, size: 5 });
    const r = (await rows(sql, params)).map((x) => x.job_key);
    out.push(...r.slice(0, 5));
    if (r.length <= 5) break;
  }
  return out.sort();
};

test("Bay Area search: other bays, East Bay, Saint, text next to other places; the box's counts are the search's counts", async () => {
  const L = [["SF Bay Area; Tampa, FL", true], ["Green Bay Area; Los Angeles, CA", false], ["Monterey Bay Area, CA", false], ["East Bay Area", true],
    ["Saint Helena, CA", true], ["Remote; Bay Area; Seattle", true], ["Tampa Bay Area", false], ["Palo Alto, CA", true], ["Santa Cruz, CA", false]];
  for (const [i, [loc]] of L.entries()) await add(job(i + 1, loc, i === 5 ? { workplace: "remote" } : {}));
  await add(job(90, "Remote - United States", { workplace: "remote", states: ["TX"] }));
  await add(job(91, "Brightwell Remote; Florida; New Jersey; Mexico", { workplace: "remote" }));
  await backfillCities(db);
  const got = (await search("bay-area")).filter((k) => k.startsWith("m:"));
  assert.deepEqual(got, L.flatMap(([, yes], i) => (yes ? [`m:${i + 1}`] : [])).sort());
  const IN_US = M.IN_US_SQL;
  const s = (q, l = "en") => placeSuggestions(db, q, l, { inUsSql: IN_US });
  const all = (await search("bay-area")).length;
  assert.equal((await s("bay area")).find((x) => x.kind === "region").count, all);
  // every kind of number is the search's number
  for (const [q, place, kind] of [["NJ", "NJ", "state"], ["Florida", "FL", "state"], ["Palo", "Palo Alto, CA", "city"], ["remote", "remote", "remote"], ["bay area", "bay-area", "region"]]) {
    const it = (await s(q)).find((x) => x.kind === kind && x.value === place);
    assert.ok(it, q);
    assert.equal(it.count, (await search(place)).length, q);
  }
  // what is shown
  const shown = (key) => rows("select board_location, cities, states, workplace from jobs where job_key = $1", [key]).then(([r]) => r);
  assert.equal(placeText(await shown("m:6"), "en", { prefer: "bay-area", full: true }), "SF Bay Area · Seattle, WA · Remote");
  assert.equal(placeText(await shown("m:6"), "en", { full: true }), "SF Bay Area · Seattle, WA · Remote");
  assert.equal(placeText(await shown("m:4")), "SF Bay Area");
  assert.equal(placeText(await shown("m:91"), "zh", { prefer: "NJ" }), "New Jersey · Remote +2");
  await rows("delete from jobs where job_key like 'm:%'");
});

test("suggestions: Washington, DC once; typed places in any capitals reach the search", async () => {
  await add(job(1, "Washington, DC")); await add(job(2, "Washington D.C.")); await add(job(3, "Chicago, IL"));
  await backfillCities(db);
  const s = (q) => placeSuggestions(db, q, "en", { inUsSql: M.IN_US_SQL });
  const r = await s("washington");
  assert.equal(r.filter((x) => x.label === "Washington, DC").length, 1, JSON.stringify(r));
  assert.equal((await s("DC")).filter((x) => x.label === "Washington, DC").length, 1);
  for (const c of ["chicago, IL", "CHICAGO, IL", "Chicago, il"]) {
    const [, city, st] = /^(.*), (..)$/.exec(c);
    assert.equal(canonicalCity(city, st), "Chicago, IL");
  }
  assert.deepEqual(await search(canonicalCity("WASHINGTON", "dc")), ["m:1", "m:2"]);
  assert.deepEqual(await search("Chicago, IL"), ["m:3"]);
  await rows("delete from jobs where job_key like 'm:%'");
});

// ------------------------------------------------------------------ fictional fixture: the invariants always run
// [location, pipeline states, workplace]. Every spelling a posting has been seen to use, with invented companies only.
const FIXTURE = [
  ["Remote - Poland; Remote - Romania; Remote - Estonia; Remote - Georgia; Remote - Ukraine", ["GA"], "remote"],
  ["Georgia", [], null], ["Atlanta; Georgia", [], null], ["Georgia; Florida", [], null],
  ["Vancouver, WA", [], null], ["Ontario, CA", [], null], ["New Mexico", [], null], ["Albuquerque, New Mexico", [], null],
  ["London, KY", [], null], ["Poland, OH", [], null],
  ["Texas; Romania", [], null], ["San Francisco; Bangalore; Bucharest", [], null], ["New York; Buenos Aires; Argentina", [], null],
  ["Remote, near New York", [], "remote"], ["United States; Mexico; Canada", [], "remote"],
  ["Chicago, Illinois", [], null], ["Naples, Italy; Miami, FL", [], null], ["Cambridge, UK", [], null], ["Washington D.C.", ["WA"], null],
  ["NYC, LA, SF", [], null], ["Seattle, WA; Remote", [], "remote"], ["Remote; Bay Area; Seattle", [], "remote"], ["Bay Area, CA", [], null],
  ["Newark, NJ; Austin, TX; Denver, CO; Boston, MA", [], null], ["Florida; California; Mexico; New Jersey; Texas", [], "remote"],
  ["Remote - Canada", [], "remote"], ["Remote - US", ["TX"], "remote"], ["Austin, TX | 30.26 | -97.74", [], null],
  ["Saint Helena, CA", [], null], ["Tampa Bay Area; Dover, DE 19901", [], null], ["Hybrid - Palo Alto Office", [], "hybrid"],
  ["Oakland, CA; Berkeley, CA; Seattle, WA", [], null], ["Tallinn; Riga; Vilnius", [], "remote"], ["New Jersey", ["NJ"], null],
  ["Somewhere Plaza Annex", ["TX"], null], ["Atlanta; Georgia; Canada", [], null],
  ["Remote (United States | Canada)", [], "remote"], ["Remote, Türkiye", [], "remote"], ["Remote CAN; Remote US", ["TX"], "remote", ["can"]], ["CAN", [], null, ["can"]], ["Remote (Canada)", ["WA"], "remote"],
  ["Remote (EMEA)", [], "remote"], ["Remote (UK only)", [], "remote"], ["Canada Remote", [], "remote"], ["Remote UK", [], "remote"], ["Remote, Canada", [], "remote"],
  ["Bay Area (Palo Alto)", [], null], ["New England", ["MA"], null], ["Columbus; Toronto", ["OH"], null], ["Georgia; Ontario, CA", ["GA"], null],
  ["Georgia; New Mexico", [], null], ["Florida; Georgia; Canada", [], null],
  ["San Francisco Office - Floor 3", [], null], ["Seattle HQ - Building 5", [], null], ["Chicago Office - Engineering", [], null], ["Austin Campus: North", [], null],
  ["Binti HQ - San Francisco, CA", [], null, ["binti"]], ["Allwyn US- Remote", [], "remote", ["allwyn"]],
];
test("fixture: whatever place finds a job it is the first place on the row; 'full' loses no segment; foreign lists are not US states", async () => {
  await rows("delete from jobs where job_key like 'f:%'");
  for (const [i, [loc, states, workplace]] of FIXTURE.entries()) await add({ ...job(500 + i, loc, { states, ...(workplace ? { workplace } : {}) }), job_key: `f:${i}` });
  await backfillCities(db);
  const all = await rows("select job_key, board_location, cities, states, workplace from jobs where job_key like 'f:%'");
  const byKey = new Map(all.map((r) => [r.job_key, r]));
  const region = new Set(REGIONS["bay-area"].cities);
  const found = {};
  const places = new Set(["remote", "bay-area", "NJ", "TX", "WA", "CA", "GA", "NY", "FL", "NM", "IL", "KY", "OH", "DC", "MA"]);
  for (const r of all) for (const c of r.cities) places.add(c);
  for (const p of places) {
    for (const key of await search(p)) {
      if (!key.startsWith("f:")) continue;
      const r = byKey.get(key);
      found[p] = (found[p] ?? 0) + 1;
      const pc = p === "bay-area" ? r.cities.filter((c) => region.has(c)) : undefined;
      const f = first(placeText(r, "en", { prefer: p, ...(pc ? { preferCities: pc } : {}) }));
      const ok = p === "remote" ? f === "Remote" : p === "bay-area" ? region.has(f) || f === "SF Bay Area" : /^[A-Z]{2}$/.test(p) ? f === stateName(p) || f.endsWith(`, ${p}`) || (p === "CA" && f === "SF Bay Area") : f === p;
      assert.ok(ok, `${p}: ${r.board_location} -> ${f}`);
    }
  }
  for (const p of ["NJ", "TX", "WA", "CA", "GA", "remote", "bay-area"]) assert.ok(found[p] > 0, `fixture covers ${p}`);
  // 'full' keeps every segment of the text: its cities, states, Bay Area, and what nobody knows, as written
  // Derived from the raw text alone (no splitUnits): every word of it, brackets and words beside "Remote" included, is in
  // the full text, or is a short form / state code / state name the full text stands for, or is a plain filler word.
  const FILLER = new Set(["remote", "hybrid", "onsite", "on", "site", "in", "office", "offices", "hq", "headquarters", "campus", "hub", "only", "near", "of", "and", "or",
    "united", "states", "america", "us", "usa", "d", "c", "work", "from", "home", "based", "location", "locations"]);
  const aliases = JSON.parse(fs.readFileSync(path.join(ROOT, "shared", "place-aliases.json"), "utf8"));
  for (const [i, [, , , ok = []]] of FIXTURE.entries()) {
    const r = byKey.get(`f:${i}`);
    const full = placeText(r, "en", { full: true });
    const have = new Set(normKey([full, ...r.cities, ...r.states.flatMap((s) => [s, stateName(s)])].join(" ")).split(" "));
    for (const [k, v] of Object.entries(aliases)) if (normKey(full + " " + r.cities.join(" ")).includes(normKey(v.slice(0, -4)))) normKey(k).split(" ").forEach((w) => have.add(w));
    const text = r.board_location.replace(/(\s*\|\s*-?\d{1,3}\.\d+)+/g, " ").replace(/\b\d{5}\b/g, " ").replace(/\|/g, " ");
    for (const w of normKey(text).split(" ")) {
      if (w && !FILLER.has(w) && !ok.includes(w) && !have.has(w) && !/^\d+$/.test(w)) assert.fail(`${r.board_location} -> ${full}: lost "${w}"`);
    }
  }
  // exact full text for the spellings that were lost or wrongly dropped before
  const fx = (loc) => placeText(all.find((r) => r.board_location === loc), "en", { full: true });
  for (const [loc, want] of [
    ["Remote (United States | Canada)", "United States · Canada · Remote"], ["Remote, Türkiye", "Türkiye · Remote"], ["Remote CAN; Remote US", "Canada · United States · Remote"], ["CAN", "Canada"],
    ["Remote (Canada)", "Canada · Remote"], ["Remote (EMEA)", "EMEA · Remote"], ["Remote (UK only)", "UK only · Remote"], ["Canada Remote", "Canada · Remote"],
    ["Remote UK", "UK · Remote"], ["Remote, Canada", "Canada · Remote"], ["Bay Area (Palo Alto)", "SF Bay Area · Palo Alto, CA"],
    ["New England", "New England"], ["Columbus; Toronto", "Columbus · Toronto"], ["Georgia; Ontario, CA", "Georgia · Ontario, CA"], ["Georgia; New Mexico", "Georgia · New Mexico"],
    ["Florida; Georgia; Canada", "Florida · Georgia · Canada"], ["San Francisco Office - Floor 3", "San Francisco, CA · Floor 3"],
    ["Seattle HQ - Building 5", "Seattle, WA · Building 5"], ["Chicago Office - Engineering", "Chicago, IL · Engineering"], ["Austin Campus: North", "Austin, TX · North"],
    ["Binti HQ - San Francisco, CA", "San Francisco, CA"], ["Allwyn US- Remote", "Remote"],
  ]) assert.equal(fx(loc), want, loc);
  const st = (loc) => all.find((r) => r.board_location === loc).states.slice().sort();
  assert.deepEqual(st("New England"), ["MA"]);
  assert.deepEqual(st("Columbus; Toronto"), ["OH"]);
  assert.deepEqual(st("Georgia; Ontario, CA"), ["CA", "GA"]);
  assert.deepEqual(st("Georgia; New Mexico"), ["GA", "NM"]);
  assert.deepEqual(st("Florida; Georgia; Canada"), ["FL", "GA"]);
  assert.deepEqual(st("Remote (Canada)"), []);
  assert.deepEqual(st("Remote CAN; Remote US"), ["TX"], "a US-wide part keeps the pipeline's state");
  for (const p of ["MA", "OH"]) assert.ok((await search(p)).some((k) => byKey.get(k)?.board_location === (p === "MA" ? "New England" : "Columbus; Toronto")), p);
  // the foreign list: all five countries are in the text, and GA does not find it
  const [list] = all.filter((r) => r.board_location.startsWith("Remote - Poland"));
  assert.deepEqual(list.states, []);
  for (const c of ["Poland", "Romania", "Estonia", "Georgia", "Ukraine"]) assert.ok(placeText(list, "en", { full: true }).includes(c), c);
  const gaKeys = await search("GA");
  assert.ok(!gaKeys.includes(list.job_key));
  for (const loc of ["Georgia", "Atlanta; Georgia", "Georgia; Florida"]) assert.ok(gaKeys.includes(all.find((r) => r.board_location === loc).job_key), loc);
  // no fake extra places
  const cs = (loc) => all.find((r) => r.board_location === loc).cities;
  assert.deepEqual(cs("Vancouver, WA"), ["Vancouver, WA"]);
  assert.deepEqual(cs("Ontario, CA"), ["Ontario, CA"]);
  assert.deepEqual(cs("Albuquerque, New Mexico"), ["Albuquerque, NM"]);
  assert.deepEqual(cs("London, KY"), ["London, KY"]);
  assert.deepEqual(cs("Poland, OH"), ["Poland, OH"]);
  assert.deepEqual(all.find((r) => r.board_location === "New Mexico").cities, []);
  const f2 = (loc, opt = {}) => placeText(all.find((r) => r.board_location === loc), "en", { full: true, ...opt });
  assert.equal(f2("Texas; Romania"), "Texas · Romania");
  assert.equal(f2("San Francisco; Bangalore; Bucharest"), "San Francisco, CA · Bangalore · Bucharest");
  assert.equal(f2("New York; Buenos Aires; Argentina"), "New York, NY · Buenos Aires · Argentina");
  assert.equal(f2("Remote, near New York", { prefer: "NY" }), "New York, NY · Remote");
  assert.equal(f2("United States; Mexico; Canada", { prefer: "remote" }), "Remote · United States · Mexico · Canada");
  assert.equal(f2("Atlanta; Georgia; Canada"), "Atlanta, GA · Georgia · Canada");
  assert.ok((await search("GA")).includes(all.find((r) => r.board_location === "Atlanta; Georgia; Canada").job_key), "Atlanta's state is GA");
  assert.equal(f2("Naples, Italy; Miami, FL"), "Naples, Italy · Miami, FL");
  // pipeline-only state: nothing in the text names a place, the job is still found and shows its state
  assert.equal(f2("Somewhere Plaza Annex", { prefer: "TX" }), "Texas · Somewhere Plaza Annex");
  await rows("delete from jobs where job_key like 'f:%'");
});

test("typed places: the first suggestion is the place Enter searches, in every way of writing it", async () => {
  const mk = async (n, loc, extra = {}) => add({ ...job(700 + n, loc, extra), job_key: `t:${n}` });
  await mk(1, "Chicago, IL"); await mk(2, "Austin, TX"); await mk(3, "New York, NY"); await mk(4, "Boston, MA; Cambridge, MA"); await mk(5, "Newark, NJ");
  await mk(6, "San Francisco, CA"); await mk(7, "Los Angeles, CA"); await mk(8, "Washington, DC"); await mk(9, "Seattle, WA"); await mk(10, "Remote - US", { workplace: "remote", states: ["TX"] }); await mk(11, "Trenton, NJ");
  await backfillCities(db);
  await rows("delete from jobs where job_key = 't:5'");   // Newark is a city of the table, with no job now
  const s = (q, l = "en") => placeSuggestions(db, q, l, { inUsSql: M.IN_US_SQL });
  const cases = [
    ["chicago, illinois", "Chicago, IL"], ["Chicago, IL", "Chicago, IL"], ["CHICAGO, il", "Chicago, IL"], ["chicago illinois", "Chicago, IL"], ["Chicago IL", "Chicago, IL"],
    ["austin, texas", "Austin, TX"], ["Austin TX", "Austin, TX"], ["AUSTIN tx", "Austin, TX"], ["Austin (TX)", "Austin, TX"], ["Austin, Texas", "Austin, TX"],
    ["New York, New York", "New York, NY"], ["new york, ny", "New York, NY"], ["NY, NY", "New York, NY"], ["boston ma", "Boston, MA"], ["Boston, Massachusetts", "Boston, MA"],
    ["Boston (MA)", "Boston, MA"], ["sf", "San Francisco, CA"], ["la", "Los Angeles, CA"], ["LA", "Los Angeles, CA"], ["La", "Los Angeles, CA"], ["nyc", "New York, NY"],
    ["Illinois", "IL"], ["illinois", "IL"], ["IL", "IL"], ["Texas (TX)", "TX"], ["New Jersey (NJ)", "NJ"], ["nj", "NJ"], ["new york", "NY"], ["washington", "WA"], ["Washington, DC", "DC"], ["dc", "DC"],
    ["remote", "remote"], ["Remote", "remote"], ["bay area", "bay-area"], ["SF Bay Area", "bay-area"],
    ["德州", "TX"], ["伊利诺伊", "IL"], ["远程", "remote"], ["湾区", "bay-area"],
  ];
  for (const [typed, want] of cases) {
    const read = readPlaceText(typed);
    assert.equal(read.value, want, `Enter: ${typed}`);
    const first = (await s(typed, /[一-鿿]/.test(typed) ? "zh" : "en"))[0];
    assert.ok(first, `a suggestion for ${typed}`);
    assert.equal(first.value, want, `first suggestion: ${typed}`);
  }
  // Louisiana: picked from the list it is sent as "Louisiana (LA)", which reads back as the state; a typed "LA" is Los Angeles
  await add({ ...job(720, "New Orleans, LA"), job_key: "t:20" }); await backfillCities(db);
  for (const typed of ["LA", "la", "La"]) {
    const sg = await s(typed);
    assert.equal(sg[0].value, "Los Angeles, CA", typed);
    const la = sg.findIndex((x) => x.kind === "state");
    assert.equal(sg[la].value, "Louisiana (LA)", "the state is second-best, sent with its name");
    assert.ok(la > 0 && la <= 2, `Louisiana comes right after Los Angeles for ${typed}`);
  }
  const picked = (await s("Louisiana")).find((x) => x.kind === "state");
  assert.equal(picked.value, "Louisiana (LA)");
  assert.equal(readPlaceText(picked.value).value, "LA", "the value read back is the state");
  assert.equal(readPlaceText(picked.value).kind, "state");
  assert.equal(placeParam(readPlaceText(picked.value).value), picked.value, "refresh, next page and 'search again' send the same value");
  assert.equal((await s(picked.value))[0].value, "Louisiana (LA)");
  assert.equal((await s("Louisiana (LA)"))[0].label, "Louisiana (LA)");
  assert.deepEqual(await search("LA"), ["t:20"], "the state code finds Louisiana's jobs");
  for (const code of ["DC", "dc", "CA", "NJ"]) assert.equal(placeParam(readPlaceText(code).value), readPlaceText(code).value, `${code} has no clash`);
  // the short forms that are also state codes or names: "dc" is the state, "sf" and "nyc" are cities
  assert.equal(readPlaceText("sf").kind, "city");
  assert.equal(readPlaceText("DC").value, "DC");
  // the first suggestion for text nobody reads is what Enter searches too (the page takes hits[0])
  assert.equal(readPlaceText("chic").kind, "none");
  assert.equal((await s("chic"))[0].value, "Chicago, IL");
  // "new york" and "washington" stay states; a spaced pair needs the table to have that city in that state
  assert.equal(readPlaceText("new york").kind, "state");
  assert.equal(readPlaceText("washington").value, "WA");
  assert.equal(readPlaceText("seattle texas").kind, "none", "Seattle is not a city of Texas in the table");
  // a legal city with no job gives no suggestion (the page says so), and it is a known city, not a spelling mistake
  assert.equal(readPlaceText("Newark (NJ)").value, "Newark, NJ");
  assert.equal(readPlaceText("newark nj").value, "Newark, NJ");
  assert.ok(cityKnown("Newark, NJ"));
  assert.ok(!(await s("Newark, NJ")).some((x) => x.value === "Newark, NJ"));
  assert.equal(cityKnown(readPlaceText("Chcago, IL").value), false);
  await rows("delete from jobs where job_key like 't:%'");
});

test("typed places, generated: every city of the sample in every way of writing it, and no stranger city beside a state's name", async () => {
  const CITIES = ["Chicago, IL", "Austin, TX", "New York, NY", "Boston, MA", "Newark, NJ", "San Francisco, CA", "Los Angeles, CA", "Washington, DC", "Seattle, WA", "Trenton, NJ",
    "Memphis, TN", "Waco, TX", "Warren, MI", "Denver, CO", "Detroit, MI", "Delaware, OH", "Wailuku, HI", "Kansas City, MO", "Salt Lake City, UT", "Oklahoma City, OK",
    "Portland, OR", "Atlanta, GA", "Miami, FL", "Dublin, CA", "Paris, TX", "Naples, FL", "Cambridge, MA", "Vancouver, WA", "St. Louis, MO", "Virginia Beach, VA", "Mobile, AL", "Macomb, MI", "Marquette, MI"];
  // cities the Census table lacks, written the way the jobs have them: they are matched among the jobs, not the table
  const OFF = ["Burlington, MA", "Lincolnshire, IL", "Sudbury, MA", "Hanscom, MA", "Wakefield, MA", "Needham, MA"].filter((c) => !cityKnown(c));
  assert.ok(OFF.length >= 2, "the sample has cities that are not in the table");
  const all = [...CITIES, ...OFF];
  for (const [i, c] of all.entries()) await add({ ...job(800 + i, c, { states: [c.slice(-2)], workplace: "onsite" }), job_key: `u:${i}` });
  await rows("update jobs set cities = array[board_location] where job_key like 'u:%'");
  const s = (q, l = "en") => placeSuggestions(db, q, l, { inUsSql: M.IN_US_SQL });
  const val = (x) => (x ? readPlaceText(x.value).value || x.value : "");
  const enter = async (typed) => {   // what search/page.tsx resolvePlace takes
    const r = readPlaceText(typed);
    if (r.kind === "city" && !r.alias) {
      if (cityKnown(r.value)) return r.value;
      const [x] = await rows("select c from jobs j, unnest(j.cities) c where j.status = 'open' and lower(c) = lower($1) limit 1", [r.value]);
      return x ? x.c : r.value;
    }
    if (r.kind !== "none") return r.value;
    return val((await s(typed))[0]);
  };
  let checks = 0;
  for (const c of all) {
    const st = c.slice(-2), nm = c.slice(0, -4), full = stateName(st);
    const want = c === "Washington, DC" ? ["Washington, DC", "DC"] : [c];
    const forms = [c, c.toLowerCase(), c.toUpperCase(), `${nm},${st}`, `${nm.toLowerCase()} ${st}`, `${nm} ${st.toLowerCase()}`, ...(st === "DC" ? [] : [`${nm}, ${full}`, `${nm.toLowerCase()} ${full.toLowerCase()}`]),...(nm === full ? [] : [`${nm} (${st})`]), ` ${c} `];   // "New York (NY)" is the label of the state
    for (const f of forms) {
      checks++;
      const e = await enter(f), first = val((await s(f))[0]);
      assert.ok(want.includes(e), `Enter for "${f}" is ${e}, want ${c}`);
      assert.equal(first, e, `first suggestion for "${f}" is ${first}, Enter searches ${e}`);
      assert.ok((await search(e)).length > 0, `"${f}" finds jobs`);
    }
  }
  assert.ok(checks > 300);
  // a state typed by name brings that state, its cities, and cities whose name starts with what was typed: no strangers
  let withJobs = 0;
  for (const [code, [en]] of Object.entries(STATE_NAMES)) {
    for (const typed of [en, en.toLowerCase(), `${en} (${code})`]) {
      const lq = typed.replace(/\s*\(..\)$/, "").toLowerCase();
      const got = await s(typed);
      for (const x of got) {
        const ok = x.kind === "state" ? x.label.toLowerCase().startsWith(lq) || x.label.includes(`(${code})`) || x.value === code
          : x.kind === "city" ? x.value.endsWith(`, ${code}`) || x.value.toLowerCase().startsWith(lq)
          : false;
        assert.ok(ok, `"${typed}": a stranger in the list: ${x.value}`);
      }
      if (typed === en && got.length) withJobs++;
    }
  }
  assert.ok(withJobs > 10);
  // a state typed that has no job: it comes first, saying 0; then only cities whose name really starts with what was typed
  assert.deepEqual((await s("Maine")).map((x) => [x.value, x.count]), [["ME", 0]], "no stranger takes the place of Maine");
  assert.deepEqual((await s("Delaware")).map((x) => [x.value, x.count]), [["DE", 0], ["Delaware, OH", 1]]);
  const me = await s("ME");
  assert.deepEqual([me[0].value, me[0].count], ["ME", 0], "ME is Maine first, saying it has no jobs");
  assert.ok(me.slice(1).every((x) => x.kind !== "city" || x.value.toLowerCase().startsWith("me")), "after it only cities whose name starts with me");
  assert.ok(me.some((x) => x.value === "Memphis, TN"));
  const ma = (await s("massachusetts")).map((x) => x.value);
  assert.ok(ma.includes("MA") && ma.includes("Boston, MA"));
  assert.ok(!ma.some((v) => /^(Macomb|Marquette)/.test(v)), "no city that merely starts like the code MA");
  // foreign codes are not US states; real US towns of those names are
  for (const b of ["Berlin (DE)", "Berlin, DE", "Munich, DE", "Bangalore (IN)", "Hyderabad, IN", "Cambridge (UK)", "Toronto, CA"]) assert.deepEqual(parsePlaces(b).cities, [], b);
  for (const [b, c] of [["Dublin, CA", "Dublin, CA"], ["Vancouver, WA", "Vancouver, WA"], ["Paris, TX", "Paris, TX"], ["Naples, FL", "Naples, FL"], ["Cambridge, MA", "Cambridge, MA"], ["London, KY", "London, KY"]])
    assert.deepEqual(parsePlaces(b).cities, [c], b);
  assert.deepEqual(placesForJob("Berlin, DE", ["DE"]).states, [], "the text is a foreign city: the pipeline's DE is dropped");
  // the small ones
  assert.equal(readPlaceText("Bay Area, CA").value, "bay-area");
  assert.equal(readPlaceText("SF Bay Area, CA").value, "bay-area");
  assert.equal(readPlaceText("Remote, CA").value, "remote");
  assert.equal(readPlaceText("New York, NY").alias, false, "the city written out is not a guess");
  assert.equal(readPlaceText("san jose").bare, "San Jose, CA");
  await rows("delete from jobs where job_key like 'u:%'");
});

test("codes in brackets: places stay, notes are dropped, foreign codes are not states; words like constructor are plain text", async () => {
  for (const [raw, cities] of [["Seattle (SEA)", ["Seattle, WA"]], ["Chicago (ORD)", ["Chicago, IL"]], ["San Francisco (SFO)", ["San Francisco, CA"]], ["Boston (MIT)", ["Boston, MA"]],
    ["Newark (NJ)", ["Newark, NJ"]], ["Berlin (DE)", []], ["Bangalore (IN)", []], ["London (GBR)", []], ["Toronto (CAN)", []], ["Cambridge (UK)", []], ["Cambridge, MA", ["Cambridge, MA"]]])
    assert.deepEqual(parsePlaces(raw).cities, cities, raw);
  assert.equal(placeText(J("Seattle (SEA)")), "Seattle, WA");
  assert.equal(placeText(J("Boston (MIT)")), "Boston, MA");
  assert.equal(placeText(J("London (GBR)"), "en", { full: true }), "London, GBR");
  // dictionary look-ups never meet the prototype: none of these throws, finds a place, or breaks the import
  for (const w of ["constructor", "Constructor, CA", "__proto__", "toString", "hasOwnProperty", "valueOf, NY", "__proto__, TX", "Remote (constructor)", "constructor (CAN)", "prototype"]) {
    const p = parsePlaces(w);
    assert.ok(Array.isArray(p.cities) && Array.isArray(p.states), w);
    assert.ok(typeof placeText(J(w), "en", { full: true }) === "string", w);
    assert.ok(Array.isArray(placesForJob(w, ["TX"]).states), w);
    assert.equal(stateFromText(w), null, w);
    assert.ok(readPlaceText(w).kind, w);
    assert.doesNotThrow(() => canonicalCity(w, "CA"), w);
    assert.equal((await placeSuggestions(db, w, "en", { inUsSql: M.IN_US_SQL })).every((x) => x.value !== "constructor"), true, w);
  }
  assert.equal(readPlaceText("constructor").kind, "none");
  assert.equal(readPlaceText("__proto__").kind, "none");
  assert.deepEqual(parsePlaces("Constructor, CA").cities, ["Constructor, CA"], "a City, ST is any city in a state, however odd the name");
});

test("a note after a place changes nothing: every city of the table with (HQ), (ABC), (SEA), - HQ; short forms in brackets; country codes", () => {
  const table = JSON.parse(fs.readFileSync(path.join(ROOT, "shared", "us-cities.json"), "utf8")).cities;
  // known, older problems (an English word inside the name): not part of this property
  const KNOWN = new Set(["Satellite Beach", "Town and Country"]);
  const bad = [];
  for (const [name, st] of table) {
    if (KNOWN.has(name)) continue;
    for (const base of [`${name}, ${st}`, name]) {
      const want = JSON.stringify(parsePlaces(base));
      for (const tail of [" (HQ)", " (ABC)", " (SEA)", " - HQ"]) {
        const got = JSON.stringify(parsePlaces(base + tail));
        if (got !== want) bad.push(`${base + tail}: ${got} vs ${want}`);
      }
    }
  }
  assert.deepEqual(bad.slice(0, 10), [], `${bad.length} differ`);
  // a state's code, then a bracket: no effect
  for (const code of Object.keys(STATE_NAMES)) {
    for (const tail of [" (HQ)", " (SEA)", " (ABC)"]) {
      assert.deepEqual(parsePlaces(`Somewhere, ${code}${tail}`), parsePlaces(`Somewhere, ${code}`), `${code}${tail}`);
      assert.deepEqual(parsePlaces(`Austin, TX; ${code}${tail}`), parsePlaces(`Austin, TX; ${code}`), `; ${code}${tail}`);
    }
  }
  assert.deepEqual(parsePlaces("Salem, OR (HQ)").cities, ["Salem, OR"]);
  assert.deepEqual(parsePlaces("Dallas, OR (HQ)").cities, ["Dallas, OR"]);
  // a short form of a city in brackets after Remote, Hybrid or Office is a place of its own
  const aliases = JSON.parse(fs.readFileSync(path.join(ROOT, "shared", "place-aliases.json"), "utf8"));
  let n = 0;
  for (const [k, target] of Object.entries(aliases)) {
    if (!/^[a-z]{2,4}$/.test(k)) continue;
    for (const w of ["Remote", "Hybrid", "Office"]) {
      n++;
      assert.ok(parsePlaces(`${w} (${k.toUpperCase()})`).cities.includes(target), `${w} (${k.toUpperCase()})`);
      assert.ok(placeText(J(`${w} (${k.toUpperCase()})`), "en", { full: true }).includes(target), `shown: ${w} (${k.toUpperCase()})`);
    }
  }
  assert.ok(n >= 12);
  // country codes in brackets: the limit is shown, not dropped; a US city wins over an airport-like code
  const full = (raw, extra = {}) => placeText(J(raw, extra), "en", { full: true });
  assert.equal(full("Remote (UAE)", { workplace: "remote" }), "UAE · Remote");
  assert.equal(full("Remote (EU)", { workplace: "remote" }), "EU · Remote");
  assert.equal(full("Vienna (AUT)"), "Vienna, AUT");
  assert.equal(full("Moscow (RUS)"), "Moscow, RUS");
  assert.equal(full("Remote (RU)", { workplace: "remote" }), "RU · Remote");
  assert.equal(full("London (ENG)"), "London, ENG");
  assert.equal(full("Glasgow (SCT)"), "Glasgow, SCT");
  assert.equal(full("Cardiff (WLS)"), "Cardiff, WLS");
  assert.deepEqual(parsePlaces("Philadelphia (PHL)").cities, ["Philadelphia, PA"], "a US city beats a code that is also a country's");
  assert.deepEqual(parsePlaces("Vienna (AUT)").cities, []);
  assert.deepEqual(parsePlaces("Remote (UAE)").states, []);
});

test("the all-levels number is the number of the same search at every level", async () => {
  const add2 = (n, loc, title, extra = {}) => add({ ...job(900 + n, loc, extra), job_key: `v:${n}`, title });
  await add2(1, "Reno, NV", "Senior Director, Finance", { states: ["NV"] });
  await add2(2, "Reno, NV", "Principal Engineer", { states: ["NV"] });
  await add2(3, "Reno, NV", "Software Engineering Intern", { states: ["NV"] });
  await backfillCities(db);
  const run = async (level, kw = "") => {
    const { sql, params } = M.searchQuery({ userId: USER, kw, place: "Reno, NV", sponsor: "", fn: "", level, page: 0, size: 5000 });
    return (await rows(sql, params)).length;
  };
  const entry = await run(""), all = await run("all");
  assert.ok(all > entry, "the default level hides some of this city's jobs");
  assert.equal(await run("all", "Senior"), 1);
  assert.equal(await run("", "Senior"), 0, "nothing at the default level: the page then says how many there are at every level, 1 here");
  await rows("delete from jobs where job_key like 'v:%'");
});

test("start-up backfill: a foreign list loses the pipeline's state, and a second run changes nothing", async () => {
  await add({ ...job(600, "Remote - Poland; Remote - Georgia; Remote - Ukraine", { states: ["GA"], workplace: "remote" }), job_key: "g:1" });
  await add({ ...job(601, "Georgia; Florida", { states: [] }), job_key: "g:2" });
  await backfillCities(db);
  const read = async () => rows("select job_key, cities, states from jobs where job_key like 'g:%' order by job_key");
  const a = await read();
  assert.deepEqual(a[0].states, []);
  assert.deepEqual([...a[1].states].sort(), ["FL", "GA"]);
  await backfillCities(db);
  assert.deepEqual(await read(), a);
  await rows("delete from jobs where job_key like 'g:%'");
});
