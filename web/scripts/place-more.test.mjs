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
import { canonicalCity, parsePlaces, placesForJob } from "../src/lib/place-core.mjs";
import { REGIONS, regionCitiesFirst } from "../src/lib/place-region-core.mjs";
import { placeSuggestions } from "../src/lib/place-search-core.mjs";
import { BAY_MATCH, BAY_STRIP, bayText, placeText, stateFromText, stateName } from "../src/lib/place-text.mjs";
import { streamJsonl } from "../src/lib/jobs-import-core.mjs";
import { loadMatch } from "./match-load.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const J = (raw, extra = {}) => { const p = placesForJob(raw, extra.states ?? []); return { board_location: raw, cities: p.cities, states: p.states, ...extra }; };
const first = (s) => s.split(" · ")[0];

test("a state the job is found by is shown, also beside countries and Remote", () => {
  const allara = J("Florida; California; United States ; Mexico; Canada; New Jersey; Texas", { workplace: "remote" });
  assert.deepEqual(allara.states.sort(), ["CA", "FL", "NJ", "TX"]);
  assert.equal(placeText(allara, "zh", { prefer: "NJ" }), "New Jersey · 远程 +5");
  assert.equal(placeText(allara, "en", { prefer: "TX" }), "Texas · Remote +5");
  assert.equal(placeText(allara, "en", { prefer: "NJ", full: true }), "New Jersey · Florida · California · Texas · Mexico · Canada · Remote");
  assert.equal(placeText(allara, "en", { prefer: "remote" }), "Remote · Florida +5");
  assert.match(placeText(allara, "en", { full: true }), /Florida · California · New Jersey · Texas/);
  // a country limit alone is still shown as written
  assert.equal(placeText(J("Remote - Canada", { workplace: "remote" })), "Remote - Canada");
  assert.equal(placeText(J("Remote - Canada; Remote - Poland", { workplace: "remote" })), "Remote - Canada; Remote - Poland");
  // "City, ST" that was not parsed is not read as the state
  assert.equal(placeText({ board_location: "Dover, DE 19901 | 39.1 | -75.5" }), "Dover, DE");
});

test("a long list is cut to two places and +N; the hover and the details list all", () => {
  const raw = ["Poland", "Romania", "Spain", "Mexico", "Canada", "India", "Germany", "France", "Italy", "Brazil", "Japan", "China"].map((c) => `Remote - ${c}`).join("; ");
  assert.equal(placeText({ board_location: raw, workplace: "remote" }), "Remote - Poland; Remote - Romania +10");
  assert.equal(placeText({ board_location: raw, workplace: "remote" }, "en", { full: true }), raw);
});

test("the invariant: whatever place finds a job, the first place on its row is that place", async (t) => {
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
      const shown = { ...job, cities: regionCitiesFirst("bay-area", w.cities) };
      const f = first(placeText(shown, "en", { prefer: "bay-area" }));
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
  await add(job(91, "Allara Remote; Florida; New Jersey; Mexico", { workplace: "remote" }));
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
  assert.equal(placeText(await shown("m:6"), "en", { full: true }), "Seattle, WA · SF Bay Area · Remote");
  assert.equal(placeText(await shown("m:4")), "SF Bay Area");
  assert.equal(placeText(await shown("m:91"), "zh", { prefer: "NJ" }), "New Jersey · 远程 +2");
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
