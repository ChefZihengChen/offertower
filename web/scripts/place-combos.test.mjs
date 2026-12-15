// Places: the combinations that broke one rule while another was being fixed. Everything is driven by the city table, so a
// new rule that hurts any city, separator or note shows here. Plus one fixed table of every example the reviews found.
// Fictional postings only. Run with `npm test`.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { parsePlaces, placesForJob } from "../src/lib/place-core.mjs";
import { placeText } from "../src/lib/place-text.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const TABLE = JSON.parse(fs.readFileSync(path.join(ROOT, "shared", "us-cities.json"), "utf8")).cities;
const key = (p) => JSON.stringify({ c: [...new Set(p.cities)].sort(), s: [...new Set(p.states)].sort() });
const J = (raw, extra = {}) => { const p = placesForJob(raw, extra.states ?? []); return { board_location: raw, cities: p.cities, states: p.states, ...extra }; };

// cities that are read when written alone ("Seattle"), from every state; all of Oregon
const alone = TABLE.filter(([name, st]) => parsePlaces(name).cities[0] === `${name}, ${st}`);
const byState = new Map();
for (const [name, st] of alone) (byState.get(st) ?? byState.set(st, []).get(st)).push(name);
const SAMPLE = [];
for (const [st, names] of byState) for (const n of names.slice(0, st === "OR" ? names.length : 6)) SAMPLE.push([n, st]);
const AIRPORT = { Seattle: "SEA", Chicago: "ORD", Austin: "AUS", Indianapolis: "IND", "Los Angeles": "LAX", Dallas: "DFW", Atlanta: "ATL", Philadelphia: "PHL", Denver: "DEN",
  Portland: "PDX", Phoenix: "PHX", Miami: "MIA", Orlando: "MCO", Detroit: "DTW", Minneapolis: "MSP", "San Diego": "SAN", Newark: "EWR", Nashville: "BNA", Charlotte: "CLT",
  Baltimore: "BWI", Boston: "BOS", "San Francisco": "SFO", "New Orleans": "MSY", Memphis: "MEM", Cleveland: "CLE", Pittsburgh: "PIT", Houston: "IAH", "Las Vegas": "LAS" };
const SEPS = [";", "/", " & ", " or ", " Or ", " OR ", " and ", " And ", " AND "];

test("two places with any separator and any note are the two places read apart", () => {
  const bad = [];
  assert.ok(SAMPLE.length > 250 && byState.size >= 49, `${SAMPLE.length} cities from ${byState.size} states`);
  for (const [i, [a, sa]] of SAMPLE.entries()) {
    const [b, sb] = SAMPLE[(i * 7 + 3) % SAMPLE.length];
    const forms = [[`${a}, ${sa}`, `${b}, ${sb}`], [a, b], ["Remote", `${b}, ${sb}`], [`${a}, ${sa}`, "Remote"]];
    for (const [x, y] of forms) {
      const want = key({ cities: [...parsePlaces(x).cities, ...parsePlaces(y).cities], states: [...parsePlaces(x).states, ...parsePlaces(y).states] });
      for (const sep of SEPS) {
        const joiner = sep.length === 1 && sep !== "&" ? `${sep} ` : sep;   // "A; B", "A / B"
        for (const note of ["", " (HQ)", " (ABC)", AIRPORT[b] ? ` (${AIRPORT[b]})` : " (SEA)"]) {
          const text = `${x}${joiner}${y}${note}`;
          const got = parsePlaces(text);
          if (key(got) !== want) bad.push(`${text} -> ${key(got)} want ${want}`);
        }
      }
    }
  }
  assert.deepEqual(bad.slice(0, 12), [], `${bad.length} combinations differ`);
});

test("OR in capitals is Oregon after a city and a comma, a separator anywhere else", () => {
  assert.deepEqual(parsePlaces("Salem, OR OR Austin, TX").cities.sort(), ["Austin, TX", "Salem, OR"]);
  assert.deepEqual(parsePlaces("Austin, TX OR Salem, OR").cities.sort(), ["Austin, TX", "Salem, OR"]);
  assert.deepEqual(parsePlaces("Seattle, WA OR Portland, OR").cities.sort(), ["Portland, OR", "Seattle, WA"]);
  assert.deepEqual(parsePlaces("Salem, OR AND Austin, TX").cities.sort(), ["Austin, TX", "Salem, OR"]);
  assert.deepEqual(parsePlaces("Seattle AND Chicago").cities.sort(), ["Chicago, IL", "Seattle, WA"]);
  assert.deepEqual(parsePlaces("Seattle OR Chicago").cities.sort(), ["Chicago, IL", "Seattle, WA"]);
  assert.deepEqual(parsePlaces("Salem, OR - HQ").cities, ["Salem, OR"]);
});

test("a code in brackets is the state or country it says; four fixed airport-like codes are notes; time zones are not countries", () => {
  // the table cannot say what a town is called elsewhere, so the code is read as written
  for (const [raw, cities, states] of [["Lexington (MA)", ["Lexington, MA"], ["MA"]], ["Malvern (PA)", ["Malvern, PA"], ["PA"]], ["Wayne (PA)", ["Wayne, PA"], ["PA"]],
    ["Plymouth (MA)", ["Plymouth, MA"], ["MA"]], ["Hanover (MD)", ["Hanover, MD"], ["MD"]], ["Macomb (MI)", ["Macomb, MI"], ["MI"]], ["Hollywood (CA)", ["Hollywood, CA"], ["CA"]],
    ["Lincoln (RI)", ["Lincoln, RI"], ["RI"]], ["Hanover (NH)", ["Hanover, NH"], ["NH"]],
    ["Leeds (UK)", [], []], ["Reading (UK)", [], []], ["York (UK)", [], []], ["Lincoln (UK)", [], []], ["Plymouth (UK)", [], []], ["Hamilton (ON)", [], []]]) {
    const p = parsePlaces(raw);
    assert.deepEqual([p.cities, p.states], [cities, states], raw);
  }
  assert.deepEqual(parsePlaces("Los Angeles (LA)").cities, ["Los Angeles, CA"]);
  assert.deepEqual(parsePlaces("San Diego (SD)").cities, ["San Diego, CA"]);
  assert.deepEqual(parsePlaces("Austin (AUS)").cities, ["Austin, TX"]);
  assert.deepEqual(parsePlaces("Indianapolis (IND)").cities, ["Indianapolis, IN"]);
  assert.equal(placeText(J("Austin, TX (AUS)"), "en", { full: true }), "Austin, TX");
  assert.equal(placeText(J("Indianapolis, IN (IND)"), "en", { full: true }), "Indianapolis, IN");
  // time zones are not countries
  for (const z of ["EST", "CST", "PST", "MST", "EDT", "CDT", "PDT", "MDT", "ET", "PT", "CET"]) {
    assert.equal(placeText(J(`Remote (${z})`, { workplace: "remote" }), "en", { full: true }), "Remote", z);
    assert.equal(placeText(J(`Remote ${z}`, { workplace: "remote" }), "en", { full: true }), "Remote", z);
    assert.deepEqual(parsePlaces(`Denver, CO (${z})`).cities, ["Denver, CO"], z);
  }
});

// Every example the reviews found, text -> [cities, states] and what the user reads (full). One line each.
const REGRESSION = [
  // states and cities written in many ways
  ["Chicago, IL", ["Chicago, IL"], ["IL"], "Chicago, IL"], ["Chicago, Illinois", ["Chicago, IL"], ["IL"], "Chicago, IL"],
  ["Vancouver, WA", ["Vancouver, WA"], ["WA"], "Vancouver, WA"], ["Ontario, CA", ["Ontario, CA"], ["CA"], "Ontario, CA"], ["New Mexico", [], ["NM"], "New Mexico"],
  ["Albuquerque, New Mexico", ["Albuquerque, NM"], ["NM"], "Albuquerque, NM"], ["London, KY", ["London, KY"], ["KY"], "London, KY"], ["Poland, OH", ["Poland, OH"], ["OH"], "Poland, OH"],
  ["Dublin, CA", ["Dublin, CA"], ["CA"], "Dublin, CA"], ["Paris, TX", ["Paris, TX"], ["TX"], "Paris, TX"], ["Naples, FL", ["Naples, FL"], ["FL"], "Naples, FL"],
  ["Cambridge, MA", ["Cambridge, MA"], ["MA"], "Cambridge, MA"], ["Washington D.C.", ["Washington, DC"], ["DC"], "Washington, DC"], ["NYC, LA, SF", ["New York, NY", "Los Angeles, CA", "San Francisco, CA"], ["NY", "CA"], "New York, NY · Los Angeles, CA · San Francisco, CA"],
  ["Salem, OR (HQ)", ["Salem, OR"], ["OR"], "Salem, OR"], ["Dallas, OR (HQ)", ["Dallas, OR"], ["OR"], "Dallas, OR"], ["Seattle (SEA)", ["Seattle, WA"], ["WA"], "Seattle, WA"],
  ["Chicago (ORD)", ["Chicago, IL"], ["IL"], "Chicago, IL"], ["San Francisco (SFO)", ["San Francisco, CA"], ["CA"], "San Francisco, CA"], ["Boston (MIT)", ["Boston, MA"], ["MA"], "Boston, MA"],
  ["Newark (NJ)", ["Newark, NJ"], ["NJ"], "Newark, NJ"], ["Portland (ME)", ["Portland, ME"], ["ME"], "Portland, ME"], ["Los Angeles (LA)", ["Los Angeles, CA"], ["CA"], "Los Angeles, CA"],
  ["San Diego (SD)", ["San Diego, CA"], ["CA"], "San Diego, CA"], ["Philadelphia (PHL)", ["Philadelphia, PA"], ["PA"], "Philadelphia, PA"], ["Austin (AUS)", ["Austin, TX"], ["TX"], "Austin, TX"],
  ["Bay Area (Palo Alto)", ["Palo Alto, CA"], ["CA"], "SF Bay Area · Palo Alto, CA"], ["Remote (NYC)", ["New York, NY"], ["NY"], "New York, NY · Remote"], ["Hybrid (SF)", ["San Francisco, CA"], ["CA"], "San Francisco, CA · Remote"],
  // foreign places are not US states or cities, and are shown
  ["Lexington (MA)", ["Lexington, MA"], ["MA"], "Lexington, MA"], ["Malvern (PA)", ["Malvern, PA"], ["PA"], "Malvern, PA"], ["Wayne (PA)", ["Wayne, PA"], ["PA"], "Wayne, PA"],
  ["Plymouth (MA)", ["Plymouth, MA"], ["MA"], "Plymouth, MA"], ["Hanover (MD)", ["Hanover, MD"], ["MD"], "Hanover, MD"], ["Macomb (MI)", ["Macomb, MI"], ["MI"], "Macomb, MI"],
  ["Hollywood (CA)", ["Hollywood, CA"], ["CA"], "Hollywood, CA"], ["Lincoln (RI)", ["Lincoln, RI"], ["RI"], "Lincoln, RI"], ["Hanover (NH)", ["Hanover, NH"], ["NH"], "Hanover, NH"],
  ["Leeds (UK)", [], [], "Leeds, UK"], ["Reading (UK)", [], [], "Reading, UK"], ["York (UK)", [], [], "York, UK"], ["Lincoln (UK)", [], [], "Lincoln, UK"],
  ["Plymouth (UK)", [], [], "Plymouth, UK"], ["Hamilton (ON)", [], [], "Hamilton, ON"], ["Moscow (RUS)", [], [], "Moscow, RUS"],
  ["Berlin (DE)", [], [], "Berlin, DE"], ["Berlin, DE", [], [], "Berlin, DE"], ["Munich, DE", [], [], "Munich, DE"], ["Bangalore (IN)", [], [], "Bangalore, IN"],
  ["Hyderabad, IN", [], [], "Hyderabad, IN"], ["London (GBR)", [], [], "London, GBR"], ["Toronto (CAN)", [], [], "Toronto, CAN"], ["Cambridge (UK)", [], [], "Cambridge, UK"],
  ["Cambridge, UK", [], [], "Cambridge, UK"], ["Vienna (AUT)", [], [], "Vienna, AUT"], ["Naples, Italy; Miami, FL", ["Miami, FL"], ["FL"], "Naples, Italy · Miami, FL"],
  ["Remote - Poland; Remote - Romania; Remote - Estonia; Remote - Georgia; Remote - Ukraine", [], [], "Poland · Romania · Estonia · Georgia · Ukraine"],
  ["Georgia; Florida", [], ["GA", "FL"], "Georgia · Florida"], ["Atlanta; Georgia", ["Atlanta, GA"], ["GA"], "Atlanta, GA · Georgia"], ["Florida; Georgia; Canada", [], ["FL", "GA"], "Florida · Georgia · Canada"],
  ["Georgia; Ontario, CA", ["Ontario, CA"], ["GA", "CA"], "Georgia · Ontario, CA"], ["Georgia; New Mexico", [], ["GA", "NM"], "Georgia · New Mexico"],
  ["Texas; Romania", [], ["TX"], "Texas · Romania"], ["San Francisco; Bangalore; Bucharest", ["San Francisco, CA"], ["CA"], "San Francisco, CA · Bangalore · Bucharest"],
  ["New York; Buenos Aires; Argentina", ["New York, NY"], ["NY"], "New York, NY · Buenos Aires · Argentina"], ["New England", [], [], "New England"],
  ["Columbus; Toronto", [], [], "Columbus · Toronto"], ["Remote, near New York", ["New York, NY"], ["NY"], "New York, NY"],
  // limits written beside Remote or in brackets are kept
  ["Remote (United States | Canada)", [], [], "United States · Canada"], ["Remote, Türkiye", [], [], "Türkiye"], ["Remote CAN; Remote US", [], [], "Canada · United States"],
  ["Remote (Canada)", [], [], "Canada"], ["Remote (EMEA)", [], [], "EMEA"], ["Remote (UK only)", [], [], "UK only"], ["Canada Remote", [], [], "Canada"], ["Remote UK", [], [], "UK"],
  ["Remote, Canada", [], [], "Canada"], ["Remote (UAE)", [], [], "UAE"], ["Remote (EU)", [], [], "EU"], ["Allwyn US- Remote", [], [], ""], ["Remote (EST)", [], [], ""],
  // office labels
  ["San Francisco Office - Floor 3", ["San Francisco, CA"], ["CA"], "San Francisco, CA · Floor 3"], ["Seattle HQ - Building 5", ["Seattle, WA"], ["WA"], "Seattle, WA · Building 5"],
  ["Chicago Office - Engineering", ["Chicago, IL"], ["IL"], "Chicago, IL · Engineering"], ["Austin Campus: North", ["Austin, TX"], ["TX"], "Austin, TX · North"],
  ["Binti HQ - San Francisco, CA", ["San Francisco, CA"], ["CA"], "San Francisco, CA"], ["HQ - NYC", ["New York, NY"], ["NY"], "New York, NY"],
  // separators
  ["Salem, OR OR Austin, TX", ["Salem, OR", "Austin, TX"], ["OR", "TX"], "Salem, OR · Austin, TX"], ["Portland, Oregon or Seattle, Washington", ["Portland, OR", "Seattle, WA"], ["OR", "WA"], "Portland, OR · Seattle, WA"],
  // words that are dictionary keys in a careless program
  ["constructor", [], [], "constructor"], ["__proto__", [], [], "__proto__"], ["toString", [], [], "toString"], ["Constructor, CA", ["Constructor, CA"], ["CA"], "Constructor, CA"],
];
test("the fixed table of every example the reviews found", () => {
  for (const [text, cities, states, full] of REGRESSION) {
    const p = parsePlaces(text);
    assert.deepEqual([[...p.cities].sort(), [...p.states].sort()], [[...cities].sort(), [...states].sort()], text);
    const shown = placeText(J(text, { workplace: /remote/i.test(text) ? "remote" : null }), "en", { full: true }).replace(/ · Remote$/, "").replace(/^Remote$/, "");
    const want = full.replace(/ · Remote$/, "");
    assert.equal(shown, want, text);
  }
});
