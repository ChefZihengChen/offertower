// Places in postings (lib/place-core.mjs, lib/place.ts): messy board locations become canonical cities, the table is
// small and well formed, imports and the start-up backfill fill `cities` and the states of those cities, the search
// takes "City, ST", and the place box's suggestions (lib/place-search-core.mjs). Fictional jobs only. Run with `npm test`.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { backfillCities } from "../src/lib/cities-backfill.mjs";
import { placeSuggestions } from "../src/lib/place-search-core.mjs";
import { parsePlaces } from "../src/lib/place-core.mjs";
import { placeText } from "../src/lib/place.ts";
import { loadMatch } from "./match-load.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const cities = (s) => parsePlaces(s).cities;

test("the city table is small and well formed", () => {
  const f = path.join(ROOT, "shared", "us-cities.json");
  assert.ok(fs.statSync(f).size < 300_000);
  const d = JSON.parse(fs.readFileSync(f, "utf8"));
  assert.ok(d.cities.length > 2500);
  for (const [n, st, pop] of d.cities) assert.ok(n && /^[A-Z]{2}$/.test(st) && pop >= 10000, `${n} ${st} ${pop}`);
  for (const v of [...Object.values(d.aliases), ...Object.values(d.zh)]) assert.ok(d.cities.some(([n, st]) => `${n}, ${st}` === v), v);
  assert.ok(!JSON.stringify(d).includes("�"), "no broken characters");
});

test("single cities, with and without a state", () => {
  assert.deepEqual(parsePlaces("San Francisco"), { cities: ["San Francisco, CA"], states: ["CA"], remote: false });
  assert.deepEqual(cities("New York City, NY"), ["New York, NY"]);
  assert.deepEqual(cities("Chicago, Illinois"), ["Chicago, IL"]);
  assert.deepEqual(cities("Austin, TX, USA"), ["Austin, TX"]);
  assert.deepEqual(cities("Winston-Salem, NC"), ["Winston-Salem, NC"]);
  assert.deepEqual(cities("Smallville, TX"), ["Smallville, TX"], "City, ST counts even when the city is not in the table");
  assert.deepEqual(cities("St. Louis"), ["St. Louis, MO"]);
  assert.deepEqual(cities("Saint Louis, MO"), ["St. Louis, MO"]);
  assert.deepEqual(cities("AUSTIN, TX"), ["Austin, TX"]);
});

test("aliases and modifier words", () => {
  for (const s of ["NYC", "New York Office", "HQ - NYC", "New York City", "NYC Office", "Brooklyn, NY"]) assert.deepEqual(cities(s), ["New York, NY"], s);
  assert.deepEqual(cities("SF Office; NYC Office"), ["San Francisco, CA", "New York, NY"]);
  assert.deepEqual(cities("Mountain View HQ"), ["Mountain View, CA"]);
  assert.deepEqual(cities("US - San Francisco"), ["San Francisco, CA"]);
  assert.deepEqual(cities("Washington D.C."), ["Washington, DC"]);
  assert.deepEqual(cities("Washington, DC"), ["Washington, DC"]);
  assert.deepEqual(cities("San Francisco (Hybrid)"), ["San Francisco, CA"]);
});

test("several places in one text", () => {
  assert.deepEqual(parsePlaces("Binti HQ - San Francisco, CA; Satellite Office - Seattle, WA").cities, ["San Francisco, CA", "Seattle, WA"]);
  assert.deepEqual(cities("NYC, LA, SF"), ["New York, NY", "Los Angeles, CA", "San Francisco, CA"], "LA is the city here, not Louisiana");
  assert.deepEqual(cities("San Francisco, CA, New York, NY"), ["San Francisco, CA", "New York, NY"]);
  assert.deepEqual(cities("Seattle, WA or Remote"), ["Seattle, WA"]);
  assert.equal(parsePlaces("Seattle, WA or Remote").remote, true);
  const s = parsePlaces("Missouri; California; New York");
  assert.deepEqual([s.cities, s.states], [[], ["MO", "CA", "NY"]], "state names alone are states, and New York beside them is the state");
});

test("coordinates and zip codes (the BAYADA page) are gone", () => {
  const raw = "Dover, DE 19901 | 39.154775745 | -75.516464902";
  assert.deepEqual(parsePlaces(raw), { cities: ["Dover, DE"], states: ["DE"], remote: false });
  assert.equal(placeText({ board_location: raw }), "Dover, DE");
  assert.equal(placeText({ board_location: "Smalltown | 39.15 | -75.51" }), "Smalltown");
  assert.equal(placeText({ board_location: "Zzyzx Road 90210 | 1.5 | 2.5" }), "Zzyzx Road");
});

test("remote", () => {
  assert.deepEqual(parsePlaces("Remote - United States"), { cities: [], states: [], remote: true });
  assert.equal(placeText({ board_location: "Remote - United States" }, "en"), "Remote");
  assert.equal(placeText({ board_location: "Remote - United States" }, "zh"), "远程");
  assert.deepEqual(cities("Remote - San Francisco"), ["San Francisco, CA"]);
});

test("a name shared by several cities is read only when one is far the largest, or an alias", () => {
  assert.deepEqual(cities("Springfield"), [], "Springfield: MO, MA, IL ... none is 5 times the next");
  assert.deepEqual(cities("Athens"), [], "Athens GA is not 5 times Athens AL");
  assert.deepEqual(cities("Springfield, IL"), ["Springfield, IL"]);
  assert.deepEqual(cities("Portland, ME"), ["Portland, ME"]);
  assert.deepEqual(cities("Portland"), ["Portland, OR"], "Portland OR is more than 5 times Portland ME");
  assert.deepEqual(cities("Boise"), ["Boise, ID"]);
});

test("cities outside the US are not made American", () => {
  for (const s of ["Toronto", "Toronto, ON", "Toronto, CA", "Vancouver", "Vancouver, BC", "London", "London, UK", "Berlin, Germany", "Dublin", "Bangalore", "Paris"])
    assert.deepEqual(parsePlaces(s), { cities: [], states: [], remote: false }, s);
  assert.deepEqual(cities("San Francisco; Toronto; New York"), ["San Francisco, CA", "New York, NY"]);
  assert.deepEqual(cities("Dublin, CA (HQ)"), ["Dublin, CA"], "Dublin, CA is California");
  assert.deepEqual(parsePlaces("SF Bay Area").states, ["CA"]);
  assert.deepEqual(cities("Paris, TX"), ["Paris, TX"], "with a US state written it is the US town");
  assert.equal(placeText({ board_location: "Toronto, ON" }), "Toronto, ON", "unrecognized: the cleaned text");
});

test("placeText: one city, many cities, states, stored cities", () => {
  assert.equal(placeText({ board_location: "SF Office; NYC Office" }), "San Francisco, CA · New York, NY");
  assert.equal(placeText({ board_location: "NYC, LA, SF, Seattle, WA, Chicago, IL" }), "New York, NY · Los Angeles, CA +3");
  assert.equal(placeText({ board_location: "x", cities: ["Boston, MA", "Austin, TX", "Denver, CO"] }), "Boston, MA · Austin, TX +1");
  assert.equal(placeText({ board_location: "Missouri; California" }, "en"), "Missouri · California");
  assert.equal(placeText({ board_location: "" , states: ["CA"] }, "zh"), "加州");
});

test("Chinese city names are known to the table", () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, "shared", "us-cities.json"), "utf8")).zh["芝加哥"], "Chicago, IL");
});

// ------------------------------------------------------------------ database
const SQL = path.join(ROOT, "db");
const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
const pg = await PGlite.create({ extensions: { pg_trgm } });
const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
const db = { query: rows, exec: async (s) => void (await pg.exec(s)) };
for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
await pg.exec(fs.readFileSync(path.join(SQL, "schema.sql"), "utf8"));   // the schema runs at every start: twice is fine

const job = (n, loc, extra = {}) => ({ job_key: `t:${n}`, group_key: `g${n}`, company: "Northwind Labs", title: `Analyst ${n}`, url: "https://example.com/x",
  ats: "test", board_location: loc, status: "open", first_seen: "2026-12-01", ...extra });
const JOBS = [job(1, "San Francisco"), job(2, "NYC"), job(3, "Chicago, IL"), job(4, "Chicago, IL"), job(5, "Dover, DE 19901 | 39.15 | -75.51"),
  job(6, "Remote - United States", { workplace: "remote" }), job(7, "Springfield"), job(8, "Toronto, ON"), job(9, "HQ - NYC", { states: ["NY"] }),
  job(10, "Chicago, IL", { status: "closed" }), job(11, "Seattle, WA; Portland, OR", { states: ["WA"] })];
for (const j of JOBS) {
  const cols = Object.keys(j);
  await rows(`insert into jobs (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")})`, cols.map((c) => j[c]));
}

test("the backfill fills cities and the states of those cities, and can be run again", async () => {
  assert.equal((await rows("select count(*)::int n from jobs where cities <> '{}'"))[0].n, 0);
  const n = await backfillCities(db);
  assert.ok(n >= 8);
  const by = Object.fromEntries((await rows("select job_key, cities, states from jobs")).map((r) => [r.job_key, r]));
  assert.deepEqual(by["t:1"].cities, ["San Francisco, CA"]);
  assert.deepEqual(by["t:1"].states, ["CA"], "a city-only job gets its state");
  assert.deepEqual(by["t:5"].cities, ["Dover, DE"]);
  assert.deepEqual(by["t:7"].cities, []);
  assert.deepEqual(by["t:8"].cities, []);
  assert.deepEqual(by["t:9"].states, ["NY"]);
  assert.deepEqual([...by["t:11"].states].sort(), ["OR", "WA"], "the job's own states are kept, the cities' added");
  const before = JSON.stringify(await rows("select job_key, cities, states from jobs order by job_key"));
  await backfillCities(db);
  assert.equal(JSON.stringify(await rows("select job_key, cities, states from jobs order by job_key")), before);
});

test("a failing backfill is logged, not thrown", async () => {
  const logs = [];
  const n = await backfillCities({ query: async () => { throw new Error("boom"); } }, (...a) => logs.push(a));
  assert.equal(n, 0);
  assert.equal(logs.length, 1);
});

test("search takes a city as 'City, ST' and keeps taking states and remote", async () => {
  const { M } = await loadMatch(rows);
  const [{ id }] = await rows("select user_id as id from profiles limit 1").catch(() => [{ id: "00000000-0000-0000-0000-000000000001" }]).then((r) => (r.length ? r : [{ id: "00000000-0000-0000-0000-000000000001" }]));
  const find = async (place) => {
    const { sql, params } = M.searchQuery({ userId: id, kw: "", place, sponsor: "", fn: "", level: "all", page: 0, size: 30 });
    return (await rows(sql, params)).map((r) => r.job_key).sort();
  };
  assert.deepEqual(await find("Chicago, IL"), ["t:3", "t:4"], "open jobs only");
  assert.deepEqual(await find("New York, NY"), ["t:2", "t:9"]);
  assert.deepEqual(await find("CA"), ["t:1"], "the job that named only San Francisco has CA now");
  assert.deepEqual(await find("remote"), ["t:6"]);
  assert.deepEqual(await find("Chicago, IL'); drop table jobs; --, IL"), []);
  assert.equal((await rows("select count(*)::int n from jobs"))[0].n, JOBS.length);
});

test("suggestions: cities with jobs, states, remote, Chinese names", async () => {
  const s = (q, l) => placeSuggestions(db, q, l);
  let r = await s("Chic");
  assert.deepEqual(r[0], { value: "Chicago, IL", label: "Chicago, IL", kind: "city", count: 2 });
  assert.deepEqual((await s("芝加哥"))[0].value, "Chicago, IL");
  assert.deepEqual((await s("纽"))[0].value, "New York, NY");
  r = await s("CA");
  assert.deepEqual(r[0], { value: "CA", label: "California", kind: "state", count: 1 });
  r = await s("california");
  assert.equal(r[0].value, "CA");
  r = await s("rem");
  assert.ok(r.some((x) => x.kind === "remote" && x.count === 1));
  assert.equal((await s("远", "zh")).find((x) => x.kind === "remote").label, "远程");
  assert.deepEqual(await s("Springfield"), [], "a city with no open job is not offered");
  assert.deepEqual(await s("%"), [], "% is a letter, not a wildcard");
  assert.ok((await s("")).length <= 8);
  assert.equal((await s("new")).find((x) => x.value === "NY")?.kind, "state");
});
