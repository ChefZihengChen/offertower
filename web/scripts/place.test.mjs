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
  assert.equal(placeText({ board_location: "Remote - United States" }, "zh"), "Remote");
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

test("a city followed by a country, province or abbreviation that is not a US state is not a US city", () => {
  for (const s of ["Cambridge, UK", "Cambridge, ON", "Manchester, UK", "Birmingham, England", "Glasgow, Scotland", "Reading, UK", "Hamilton, ON",
    "Victoria, BC", "Naples, Italy", "Toledo, Spain", "Sydney, NSW", "Cambridge, United Kingdom", "Richmond, Canada"])
    assert.deepEqual(parsePlaces(s), { cities: [], states: [], remote: false }, s);
  assert.deepEqual(cities("Cambridge, MA"), ["Cambridge, MA"]);
  assert.deepEqual(cities("Austin, USA"), ["Austin, TX"], "a US country tail is just dropped");
  assert.deepEqual(cities("Dallas, Houston, Austin"), ["Dallas, TX", "Houston, TX", "Austin, TX"], "a list of cities is still a list");
  assert.deepEqual(cities("Cambridge, UK; Boston, MA"), ["Boston, MA"]);
});

test("lists that mix countries with US places", () => {
  assert.deepEqual(parsePlaces("United States; New York; San Francisco; Bay Area; Canada").cities, ["San Francisco, CA", "New York, NY"], "Bay Area is not a state that turns New York into New York state");
  assert.deepEqual(parsePlaces("Remote - Georgia; Remote - Poland; Remote - Spain").states, [], "Georgia among countries is the country");
  assert.deepEqual(parsePlaces("Georgia / Alabama").states.sort(), ["AL", "GA"]);
});

test("everyday words that are also tiny towns are not cities on their own", () => {
  assert.deepEqual(parsePlaces("Indianapolis, IN; Central and Southern Indiana").cities, ["Indianapolis, IN"]);
  for (const s of ["Central", "Mobile", "Normal", "Commerce", "Enterprise", "Union", "Liberty", "Midtown"]) assert.deepEqual(cities(s), [], s);
  assert.deepEqual(cities("Mobile, AL"), ["Mobile, AL"]);
  assert.deepEqual(cities("Union, NJ"), ["Union, NJ"]);
});

test("merged city-county names are plain city names", () => {
  assert.deepEqual(cities("Augusta"), ["Augusta, GA"], "Augusta GA is over 5 times Augusta ME");
  assert.deepEqual(cities("Macon"), ["Macon, GA"]);
  assert.deepEqual(cities("Augusta, ME"), ["Augusta, ME"]);
  const d = JSON.parse(fs.readFileSync(path.join(ROOT, "shared", "us-cities.json"), "utf8"));
  assert.ok(!d.cities.some(([n]) => /County/.test(n)));
});

test("the browser module does not carry the city table", () => {
  const src = fs.readFileSync(path.join(ROOT, "web", "src", "lib", "place-text.mjs"), "utf8");
  assert.ok(!/us-cities|place-core/.test(src.replace(/\/\/.*$/gm, "")), "place-text.mjs imports neither the table nor place-core");
  assert.ok(!/place-core|us-cities/.test(fs.readFileSync(path.join(ROOT, "web", "src", "lib", "place.ts"), "utf8").replace(/\/\/.*$/gm, "")));
});

test("placeText: one city, many cities, states, stored cities", () => {
  const pt = (raw) => placeText({ board_location: raw, cities: parsePlaces(raw).cities });   // as the app does: cities are stored with the job
  assert.equal(pt("SF Office; NYC Office"), "San Francisco, CA · New York, NY");
  assert.equal(pt("NYC, LA, SF, Seattle, WA, Chicago, IL"), "New York, NY · Los Angeles, CA +3");
  assert.equal(pt("Boston, MA; Austin, TX; Denver, CO"), "Boston, MA · Austin, TX +1");
  assert.equal(pt("Missouri; California"), "Missouri · California", "no city: the states named");
  assert.equal(placeText({ board_location: "", states: ["CA"] }, "zh"), "California", "state names are English in both languages");
  assert.equal(placeText({ board_location: "Dover, DE 19901 | 39.15 | -75.51" }), "Dover, DE", "an unparsed job still never shows coordinates");
});

test("placeText: remote, the searched place first, the full list, states named alone", () => {
  const J = (raw, extra = {}) => { const p = parsePlaces(raw); return { board_location: raw, cities: p.cities, states: p.states, ...extra }; };
  const many = J("Denver, CO; San Francisco, CA; Austin, TX; Remote");
  assert.equal(placeText(many), "Denver, CO · Remote +2", "two are visible, Remote is one; +N counts only the folded places");
  assert.equal(placeText(many, "zh"), "Denver, CO · Remote +2");
  assert.equal(placeText(many, "en", { full: true }), "Denver, CO · San Francisco, CA · Austin, TX · Remote");
  assert.equal(placeText(many, "en", { prefer: "Austin, TX" }), "Austin, TX · Remote +2");
  assert.equal(placeText(many, "en", { prefer: "CA" }), "San Francisco, CA · Remote +2");
  assert.equal(placeText(many, "en", { prefer: "TX", full: true }), "Austin, TX · Denver, CO · San Francisco, CA · Remote");
  assert.equal(placeText(many, "en", { prefer: "remote" }), "Remote · Denver, CO +2");
  assert.equal(placeText(many, "en", { prefer: "Boston, MA" }), "Denver, CO · Remote +2", "a place the job does not have changes nothing");
  assert.equal(placeText(J("Chicago, IL; Minnesota; Remote"), "zh"), "Chicago, IL · Remote +1");
  for (const r of ["Nationwide Remote", "Remote - United States", "Remote"]) assert.equal(placeText({ board_location: r }), "Remote", r);
  assert.equal(placeText({ board_location: "Oklahoma", workplace: "remote" }), "Oklahoma · Remote");
  assert.equal(placeText({ board_location: "Oklahoma", workplace: "remote" }, "zh"), "Oklahoma · Remote");
  assert.equal(placeText({ board_location: "California; Alaska", workplace: "remote" }, "zh"), "California · Remote +1");
  assert.equal(placeText({ board_location: "California; Alaska", workplace: "remote" }, "zh", { full: true }), "California · Alaska · Remote");
  assert.equal(placeText({ board_location: "California; Alaska; Texas", workplace: "remote" }, "zh", { prefer: "remote" }), "Remote · California +2");
  assert.equal(placeText({ board_location: "California; Alaska; Texas" }, "zh"), "California · Alaska +1");
  assert.equal(placeText({ board_location: "California; Alaska; Texas" }, "en", { prefer: "TX", full: true }), "Texas · California · Alaska");
  assert.equal(placeText({ board_location: "United States; Mexico; Canada", workplace: "remote" }, "zh"), "United States · Remote +2", "a country limit is not hidden, and the United States stays beside it");
  assert.equal(placeText({ board_location: "United States; Mexico; Canada", workplace: "remote" }, "zh", { full: true }), "United States · Mexico · Canada · Remote");
  assert.equal(placeText({ board_location: "Remote - Canada", workplace: "remote" }), "Canada · Remote");
  assert.equal(placeText({ board_location: "Remote - EMEA", workplace: "remote" }), "EMEA · Remote");
  assert.equal(placeText({ board_location: "London", workplace: "remote" }), "London · Remote");
  assert.equal(placeText({ board_location: "Texas, Remote", workplace: "remote" }), "Texas · Remote");
  assert.equal(placeText({ board_location: "Texas, Remote", workplace: "remote" }, "zh"), "Texas · Remote");
  assert.equal(placeText({ board_location: "California, Remote" }, "zh"), "California · Remote");
  assert.equal(placeText({ board_location: "Washington, DC, Remote" }), "Washington, DC · Remote");
  assert.equal(placeText({ board_location: "Oklahoma" }, "zh"), "Oklahoma", "states are English in the Chinese interface too");
  assert.equal(placeText({ board_location: "Allwyn US- Remote", workplace: "remote" }), "Remote");
  assert.equal(placeText({ board_location: "Allwyn US- Remote", workplace: "onsite" }), "Remote", "words around Remote in the same part are not places");
  assert.equal(placeText({ board_location: "Nationwide Remote" }), "Remote");
  assert.equal(placeText({ board_location: "", workplace: "remote" }, "zh"), "Remote");
  assert.equal(placeText({ board_location: "United States" }), "United States");
  assert.equal(placeText({ board_location: "United States" }, "zh"), "美国全境");
  assert.equal(placeText({ board_location: "Campus Drive" }), "Campus Drive");
  assert.equal(placeText(J("Denver, CO; San Francisco, CA; Austin, TX")), "Denver, CO · San Francisco, CA +1", "the order of the posting");
  assert.equal(placeText(J("Seattle, WA; California")), "Seattle, WA · California", "a state named alone is an item");
  assert.equal(placeText(J("Chicago, IL; Minnesota; Remote"), "zh"), "Chicago, IL · Remote +1");
  assert.equal(placeText(J("Chicago, IL; Minnesota"), "zh", { full: true }), "Chicago, IL · Minnesota");
  assert.equal(placeText(J("Remote - San Francisco")), "San Francisco, CA · Remote");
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
  assert.deepEqual([...by["t:11"].states].sort(), ["OR", "WA"], "the states of the cities");
  const before = JSON.stringify(await rows("select job_key, cities, states from jobs order by job_key"));
  await backfillCities(db);
  assert.equal(JSON.stringify(await rows("select job_key, cities, states from jobs order by job_key")), before);
});

test("when the text names a place the states are the text's, not the pipeline's; when it names none the old states stay", async () => {
  const add = async (j) => { const cols = Object.keys(j); await rows(`insert into jobs (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")})`, cols.map((c) => j[c])); };
  await add(job(21, "Washington D.C.", { states: ["WA"] }));
  await add(job(22, "Washington Park", { states: ["WA"] }));
  await add(job(23, "Remote - United States", { states: ["TX"] }));
  await add(job(24, "Chicago, IL", { states: ["CA", "IL"], cities: ["Chicago, IL"] }));   // as the first version of the backfill left it
  assert.ok((await backfillCities(db)) >= 2);
  const by = Object.fromEntries((await rows("select job_key, cities, states from jobs where job_key = any($1)", [["t:21", "t:22", "t:23", "t:24"]])).map((r) => [r.job_key, r]));
  assert.deepEqual(by["t:21"].states, ["DC"]);
  assert.deepEqual(by["t:21"].cities, ["Washington, DC"]);
  assert.deepEqual(by["t:22"].states, ["WA"], "nothing recognized: the old state stays");
  assert.deepEqual(by["t:23"].states, ["TX"]);
  assert.deepEqual(by["t:24"].states, ["IL"]);
  assert.equal(await backfillCities(db), 0, "the second run writes nothing");
  await rows("delete from jobs where job_key = any($1)", [["t:21", "t:22", "t:23", "t:24"]]);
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
  assert.deepEqual(r[0], { value: "CA", label: "California (CA)", kind: "state", count: 1 });
  r = await s("california");
  assert.equal(r[0].value, "CA");
  r = await s("rem");
  assert.ok(r.some((x) => x.kind === "remote" && x.count === 1));
  assert.equal((await s("远", "zh")).find((x) => x.kind === "remote").label, "Remote");
  assert.deepEqual(await s("Springfield"), [], "a city with no open job is not offered");
  assert.deepEqual(await s("%"), [], "% is a letter, not a wildcard");
  assert.ok((await s("")).length <= 8);
  assert.equal((await s("new")).find((x) => x.value === "NY")?.kind, "state");
  // labels follow the language asked for
  assert.equal((await s("CA", "en"))[0].label, "California (CA)");
  assert.deepEqual((await s("CA", "zh"))[0], { value: "CA", label: "California (CA)", kind: "state", count: 1, hint: "加州" }, "English label, Chinese name as a hint");
  assert.equal((await s("CA", "en"))[0].hint, undefined);
});

test("suggestions: short forms, the order after a state code, the Bay Area", async () => {
  const add = async (j) => { const cols = Object.keys(j); await rows(`insert into jobs (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")})`, cols.map((c) => j[c])); };
  await add(job(31, "Los Angeles, CA")); await add(job(32, "Los Angeles, CA")); await add(job(33, "Lafayette, LA"));
  await add(job(34, "Cary, NC")); await add(job(35, "Cary, NC")); await add(job(36, "Cary, NC")); await add(job(37, "Cambridge, MA"));
  await backfillCities(db);
  const s = (q, l) => placeSuggestions(db, q, l);
  assert.equal((await s("sf"))[0].value, "San Francisco, CA");
  assert.equal((await s("SF"))[0].value, "San Francisco, CA");
  assert.equal((await s("nyc"))[0].value, "New York, NY");
  assert.equal((await s("New York City"))[0].value, "New York, NY");
  const la = await s("la");
  assert.equal(la[0].value, "Los Angeles, CA", "LA is Los Angeles before Louisiana");
  assert.ok(la.some((x) => x.value === "Louisiana (LA)"), "Louisiana is still offered, sent with its name");
  const ca = (await s("CA")).map((x) => x.value);
  assert.equal(ca[0], "CA");
  assert.ok(ca.indexOf("Los Angeles, CA") < ca.indexOf("Cary, NC"), "cities of California before Cary and Cambridge");
  assert.ok(ca.indexOf("San Francisco, CA") < ca.indexOf("Cambridge, MA"));
  await rows("delete from jobs where job_key = any($1)", [["t:31", "t:32", "t:33", "t:34", "t:35", "t:36", "t:37"]]);
});

// ------------------------------------------------------------------ English state names, regions
import { stateFromText, stateLabel } from "../src/lib/place-text.mjs";
import { REGIONS, regionCitiesFirst, regionFromText, regionTyped } from "../src/lib/place-region-core.mjs";

test("states are written in English, in both languages, and every way of typing one is read as that state", () => {
  const cases = { NJ: ["New Jersey (NJ)", "New Jersey", "nj", "NJ", "新泽西", "New Jersey (nj)"], CA: ["California (CA)", "california", "ca", "加州"],
    TX: ["Texas (TX)", "德州"], NY: ["New York (NY)", "纽约州"], WA: ["Washington (WA)", "华盛顿州"], DC: ["Washington, DC", "华盛顿特区", "District of Columbia"],
    MA: ["Massachusetts (MA)", "麻省"], IL: ["Illinois (IL)", "伊利诺伊"] };
  for (const [code, typed] of Object.entries(cases)) for (const t of typed) assert.equal(stateFromText(t), code, t);
  assert.equal(stateLabel("NJ"), "New Jersey (NJ)");
  assert.equal(stateLabel("DC"), "Washington, DC");
  assert.equal(stateFromText("Newark"), null);
  assert.equal(stateFromText("XX (ZZ)"), null);
});

test("suggestions name states in English with the Chinese name as a hint, and read the label back", async () => {
  await rows("insert into jobs (job_key, group_key, company, title, url, ats, board_location, status, first_seen, states) values ('t:nj1','gnj1','Northwind Labs','Analyst','https://example.com/x','test','Newark, NJ','open','2026-12-01','{NJ}')");
  await backfillCities(db);
  const s = (q, l) => placeSuggestions(db, q, l);
  for (const q of ["NJ", "New Jersey", "新泽西", "New Jersey (NJ)", "nj"]) {
    const r = (await s(q, "zh")).find((x) => x.kind === "state");
    assert.deepEqual([r.value, r.label, r.hint], ["NJ", "New Jersey (NJ)", "新泽西"], q);
    const e = (await s(q, "en")).find((x) => x.kind === "state");
    assert.deepEqual([e.value, e.label, e.hint], ["NJ", "New Jersey (NJ)", undefined], q);
  }
  await rows("delete from jobs where job_key = 't:nj1'");
});

test("the Bay Area is nine counties of cities, from the Census, with the small ones", () => {
  const r = REGIONS["bay-area"];
  assert.equal(r.counties.length, 9);
  for (const c of ["Palo Alto, CA", "Sunnyvale, CA", "Oakland, CA", "San Francisco, CA", "San Jose, CA", "Brisbane, CA", "Los Altos Hills, CA", "Vallejo, CA", "Napa, CA", "Santa Rosa, CA", "San Rafael, CA"])
    assert.ok(r.cities.includes(c), c);
  for (const c of ["Los Angeles, CA", "Sacramento, CA", "Santa Cruz, CA", "Stockton, CA", "Modesto, CA"]) assert.ok(!r.cities.includes(c), c);
  assert.ok(r.cities.length > 90 && r.cities.length < 130);
  assert.ok(!r.cities.some((c) => /Balance of/.test(c)));
  assert.ok(r.cities.every((c) => parsePlaces(c).cities[0] === c), "every name reads back to itself, so a job written that way is found");
  assert.deepEqual(regionCitiesFirst("bay-area", ["Austin, TX", "Oakland, CA", "Denver, CO", "Palo Alto, CA"]), ["Oakland, CA", "Palo Alto, CA", "Austin, TX", "Denver, CO"]);
  assert.ok(!/Palo Alto/.test(fs.readFileSync(path.join(ROOT, "web", "src", "lib", "place-text.mjs"), "utf8")), "the browser module carries no city list");
});

test("typing the Bay Area, and what is only related to it", () => {
  for (const t of ["bay area", "Bay Area", "sf bay", "SF Bay Area", "san francisco bay area", "湾区", "旧金山湾区", "bay"]) assert.deepEqual(regionTyped(t), { id: "bay-area", explicit: true }, t);
  for (const t of ["sf", "SF", "san francisco", "san fran", "旧金山", "旧金"]) assert.deepEqual(regionTyped(t), { id: "bay-area", explicit: false }, t);
  for (const t of ["chicago", "ba", "san", "oakland", "la"]) assert.equal(regionTyped(t), null, t);
  for (const t of ["SF Bay Area", "bay-area", "湾区", "旧金山湾区", "Bay Area"]) assert.equal(regionFromText(t), "bay-area", t);
  assert.equal(regionFromText("Tampa Bay Area"), null);
});

test("the Bay Area: search, the box's number and the shown place use one definition", async () => {
  const add = async (j) => { const cols = Object.keys(j); await rows(`insert into jobs (${cols.join(", ")}) values (${cols.map((_, i) => `$${i + 1}`).join(", ")})`, cols.map((c) => j[c])); };
  const keys = [];
  const put = async (n, loc, extra = {}) => { keys.push(`t:${n}`); await add(job(n, loc, extra)); };
  await put(51, "Palo Alto, CA"); await put(52, "Sunnyvale, CA"); await put(53, "Oakland, CA"); await put(54, "Brisbane, CA"); await put(55, "Los Altos Hills, CA");
  await put(56, "Los Angeles, CA"); await put(57, "Sacramento, CA"); await put(58, "Santa Cruz, CA");
  await put(59, "Tampa Bay Area", { states: ["FL"] }); await put(60, "SF Bay Area"); await put(61, "Bay Area"); await put(62, "Austin, TX; Mountain View, CA");
  await put(63, "Palo Alto, CA", { status: "closed" }); await put(64, "Tampa Bay Area; Austin, TX");
  await backfillCities(db);
  const { M } = await loadMatch(rows);
  const [{ id }] = await rows("select user_id as id from profiles limit 1").catch(() => []).then((r) => (r.length ? r : [{ id: "00000000-0000-0000-0000-000000000001" }]));
  const search = async (place, page = 0) => {
    const { sql, params } = M.searchQuery({ userId: id, kw: "", place, sponsor: "", fn: "", level: "all", page, size: 3 });
    return (await rows(sql, params)).map((r) => r.job_key);
  };
  const all = async () => { const out = []; for (let p = 0; p < 10; p++) { const r = await search("bay-area", p); out.push(...r.slice(0, 3)); if (r.length <= 3) break; } return out.sort(); };
  const found = (await all()).filter((k) => keys.includes(k));
  assert.deepEqual(found, ["t:51", "t:52", "t:53", "t:54", "t:55", "t:60", "t:61", "t:62"], "in: cities in the list, text saying Bay Area with CA; out: LA, Sacramento, Santa Cruz, Tampa, closed");
  assert.ok((await search("bay-area", 1)).length > 0, "page 2 works (pages keep the place)");
  // the number in the box is the number of results
  const s = (q, l) => placeSuggestions(db, q, l);
  for (const q of ["bay area", "SF Bay Area", "湾区", "sf"]) {
    const r = (await s(q, "zh")).find((x) => x.kind === "region");
    assert.equal(r.count, (await all()).length, q);
    assert.deepEqual([r.value, r.label, r.hint], ["bay-area", "SF Bay Area", "旧金山湾区"], q);
  }
  assert.equal((await s("bay area", "en"))[0].kind, "region", "asked for by name: first");
  assert.equal((await s("湾区", "zh"))[0].kind, "region");
  assert.equal((await s("sf", "en"))[0].value, "San Francisco, CA", "the city stays first for 'sf'");
  assert.ok((await s("sf", "en")).some((x) => x.kind === "region"));
  assert.equal((await s("san francisco", "en"))[0].value, "San Francisco, CA");
  assert.ok(!(await s("bay area", "en")).some((x) => x.kind === "state"), "the Bay Area is no longer all of California");
  // what is shown
  const text = (await rows("select board_location, cities, states from jobs where job_key = any($1)", [["t:60", "t:61", "t:59"]]));
  const by = (loc) => text.find((r) => r.board_location === loc);
  const { placeText: pt } = await import("../src/lib/place-text.mjs");
  assert.equal(pt(by("SF Bay Area")), "SF Bay Area");
  assert.equal(pt(by("Bay Area")), "SF Bay Area");
  assert.equal(pt(by("Tampa Bay Area")), "Tampa Bay Area");
  const austinOakland = { board_location: "Austin, TX; Oakland, CA", cities: ["Austin, TX", "Oakland, CA"], states: ["TX", "CA"] };
  assert.equal(pt({ ...austinOakland, cities: regionCitiesFirst("bay-area", austinOakland.cities) }, "en", { prefer: "bay-area", preferCities: ["Oakland, CA"] }), "Oakland, CA · Austin, TX");
  // the place is a bound parameter
  assert.deepEqual(await search("bay-area'; drop table jobs; --"), await search("anything else that is no place").then(() => []).catch(() => []), "not a region: treated as a state code, finds nothing");
  assert.ok((await rows("select count(*)::int n from jobs"))[0].n > 10);
  await rows("delete from jobs where job_key = any($1)", [keys]);
});
