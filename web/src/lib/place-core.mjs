// Places in job postings: "NYC", "HQ - New York Office", "Dover, DE 19901 | 39.15 | -75.51" -> canonical US cities
// ("New York, NY"), states and a remote flag. Plain JavaScript with no server imports: the import code (jobs-import-core.mjs,
// sample-core.mjs), the start-up backfill, and the tests all run this one function. Server side only: the browser gets place-text.mjs (no 80 KB city table).
// The city table is shared/us-cities.json (US Census Bureau, public domain; tools/build-us-cities.mjs).
import data from "../../../shared/us-cities.json" with { type: "json" };

import { cleanLocation, STATE_NAMES } from "./place-text.mjs";

export { STATE_NAMES, stateName, cleanLocation } from "./place-text.mjs";
const NAME_TO_CODE = Object.fromEntries(Object.entries(STATE_NAMES).map(([c, [n]]) => [n.toLowerCase(), c]));
NAME_TO_CODE["district of columbia"] = "DC";
delete NAME_TO_CODE["washington, dc"];

/** A written place compared loosely: lower case, no accents, no periods, "saint" as "st", single spaces. */
export function normKey(s) {
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[.'’]/g, "")
    .replace(/\bsaint\b/g, "st").replace(/[^a-z0-9]+/g, " ").trim();
}

const POP = new Map();     // "Chicago, IL" -> population
const BY_NAME = new Map(); // normKey(name) -> [{ name, st, pop }]
for (const [name, st, pop] of data.cities) {
  POP.set(`${name}, ${st}`, pop);
  const k = normKey(name);
  if (!BY_NAME.has(k)) BY_NAME.set(k, []);
  BY_NAME.get(k).push({ name, st, pop });
}
const ALIAS = new Map(Object.entries(data.aliases).map(([k, v]) => [normKey(k), v]));
/** Chinese names of big cities -> "Chicago, IL". */
export const ZH_CITIES = data.zh;
export const cityKnown = (value) => POP.has(value);

// Written names of places outside the US. A bare one is never read as a US city, even when a US town of that name is in
// the table (Vancouver WA, London KY).
const FOREIGN = new Set(["toronto", "vancouver", "london", "paris", "berlin", "munich", "hamburg", "frankfurt", "amsterdam", "rotterdam", "dublin",
  "sydney", "melbourne", "brisbane", "singapore", "bangalore", "bengaluru", "hyderabad", "mumbai", "delhi", "new delhi", "gurgaon", "gurugram", "noida",
  "pune", "chennai", "kolkata", "tokyo", "osaka", "shanghai", "beijing", "shenzhen", "guangzhou", "hangzhou", "hong kong", "seoul", "tel aviv",
  "montreal", "ottawa", "calgary", "edmonton", "waterloo", "mississauga", "mexico city", "guadalajara", "sao paulo", "buenos aires", "bogota", "lima",
  "santiago", "madrid", "barcelona", "lisbon", "zurich", "geneva", "stockholm", "copenhagen", "oslo", "helsinki", "warsaw", "krakow", "prague",
  "budapest", "vienna", "milan", "rome", "taipei", "manila", "jakarta", "bangkok", "kuala lumpur", "dubai", "istanbul", "cairo", "lagos", "nairobi",
  "cape town", "johannesburg", "auckland", "wellington", "vilnius", "tallinn", "riga", "canada", "india", "china", "japan", "korea", "germany",
  "france", "spain", "italy", "ireland", "israel", "brazil", "mexico", "australia", "netherlands", "sweden", "poland", "united kingdom", "uk",
  "england", "scotland", "wales", "northern ireland", "new zealand", "switzerland", "austria", "belgium", "denmark", "norway", "finland", "portugal",
  "argentina", "colombia", "chile", "peru", "philippines", "indonesia", "thailand", "vietnam", "malaysia", "taiwan", "saudi arabia", "uae",
  "united arab emirates", "turkey", "egypt", "nigeria", "kenya", "south africa", "russia", "ukraine", "czech republic", "romania", "greece",
  "hungary", "costa rica", "puerto rico", "nsw", "europe", "emea", "apac", "latam", "asia", "ontario", "quebec", "british columbia", "alberta", "on", "bc", "qc", "ab"]);
// Everyday words that are also small US towns: never read as a city when they stand alone.
const GENERIC = new Set(["central", "mobile", "normal", "commerce", "enterprise", "union", "liberty", "center", "midway", "industry", "home", "eastern",
  "western", "northern", "southern", "national", "american", "international", "corporate", "field", "sales", "unity", "harmony", "paradise",
  "success", "surprise", "bonus", "gold", "star", "friendship", "independence", "victory", "pleasant", "fairview", "city", "county",
  "metro", "downtown", "midtown", "east", "west", "north", "south", "bay", "valley", "beach", "lake", "mountain", "park", "hill", "hills", "plains"]);
const CANADIAN =new Set(["toronto", "vancouver", "montreal", "ottawa", "calgary", "edmonton", "waterloo", "mississauga"]);
const IGNORE = new Set(["us", "usa", "u s", "u s a", "united states", "united states of america", "america", "anywhere", "nationwide", "multiple locations",
  "multiple", "various", "global", "worldwide", "flexible", "tbd", "n a", "na", "north america", "other", "virtual", "none", "all"]);
const MODIFIERS = /\b(offices?|hq|headquarters|head\s*quarters|campus|hub|sites?|locations?|remote|hybrid|on-?site|in-?office|based|greater|satellite)\b/gi;

/** A two-letter state written in capitals ("CA", "D.C."), or a full state name; else null. */
function codeOf(t) {
  const raw = t.trim().replace(/\./g, "");
  if (/^[A-Z]{2}$/.test(raw) && STATE_NAMES[raw]) return raw;
  return NAME_TO_CODE[normKey(t)] ?? null;
}

/** "City, ST" with the city spelled as the table has it, or as the posting wrote it (a small town is still a city). */
function canonical(city, st) {
  const k = normKey(city);
  const a = ALIAS.get(k);
  if (a && a.endsWith(`, ${st}`)) return a;
  const hit = (BY_NAME.get(k) ?? []).find((c) => c.st === st);
  if (hit) return `${hit.name}, ${st}`;
  const c = city.trim();
  const shown = c === c.toUpperCase() && c.length > 3 ? c.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, p, ch) => p + ch.toUpperCase()) : c;
  // "Saint Helena", "St Helena" and "St. Helena" are one town (the table writes "St. Louis")
  return `${shown.replace(/^(saint|st)\.?\s+/i, "St. ")}, ${st}`;
}

/** "Chicago, IL" for a written city and state ("chicago", "il"): the spelling the table and the job rows use. */
export function canonicalCity(city, st) {
  return canonical(String(city).trim(), String(st).toUpperCase());
}

/** The one US city a bare name means ("Mountain View", "NYC"), or null when it is foreign, unknown or could be several:
 *  an alias, the only town of that name, or one at least 5 times larger than every other. */
function bareCity(t) {
  const k = normKey(t);
  if (!k || FOREIGN.has(k)) return null;
  const a = ALIAS.get(k);
  if (a) return a;
  if (GENERIC.has(k)) return null;   // "Central and Southern Indiana" is not Central, LA; "Mobile, AL" still is
  const c = (BY_NAME.get(k) ?? []).slice().sort((x, y) => y.pop - x.pop);
  if (!c.length) return null;
  if (c.length === 1 || c[0].pop >= 5 * c[1].pop) return `${c[0].name}, ${c[0].st}`;
  return null;
}

/**
 * Read a job board's location text. Returns { cities: ["Chicago, IL"], states: ["IL"], remote: false }. `states` holds
 * the states of the cities and the states named alone. A city is read when written "City, ST" (any city), or alone
 * and unmistakable; foreign cities and countries are never read as US places.
 */
export function parsePlaces(raw) {
  const text = String(raw ?? "");
  const remote = /\b(remote|work from home|telecommut\w*)\b/i.test(text);
  const base = cleanLocation(text).replace(/\([^)]*\)/g, " ");
  const cities = [], states = [], bareStates = [];
  let nyBare = false, georgiaBare = false, foreignSeen = false;
  const addCity = (v) => { if (!cities.includes(v)) cities.push(v); const st = v.slice(-2); if (!states.includes(st)) states.push(st); };
  const addState = (c) => { if (!states.includes(c)) states.push(c); if (!bareStates.includes(c)) bareStates.push(c); };
  const bare = (t) => {
    const k = normKey(t);
    if (!k || IGNORE.has(k)) return;
    if (k === "new york") { nyBare = true; return; }
    // the Bay Area is California (other bays, "Tampa Bay Area", are read as nothing); the search reads the same words
    if (/^((sf|san francisco|east|south|north) )?bay area$/.test(k)) { if (!states.includes("CA")) states.push("CA"); return; }
    if (FOREIGN.has(k)) foreignSeen = true;
    if (k === "georgia") { georgiaBare = true; return; }   // the state, unless the list is of countries ("Remote - Georgia; Remote - Poland")
    if (ALIAS.has(k)) return addCity(ALIAS.get(k));
    const sc = FOREIGN.has(k) ? null : codeOf(t);
    if (sc) return addState(sc);
    const c = bareCity(t);
    if (c) addCity(c);
  };
  for (const seg of base.split(/[;\n/]|\s+&\s+|\s+and\s+|\s+or\s+/i)) {
    for (const part of seg.split(/\s+[-–—]\s+|:/)) {
      const tokens = part.split(",").map((x) => x.replace(MODIFIERS, " ").replace(/\s{2,}/g, " ").trim()).filter(Boolean);
      for (let i = 0; i < tokens.length; i++) {
        const t = tokens[i], next = tokens[i + 1];
        const nc = next ? codeOf(next) : null;
        // "Cambridge, UK", "Hamilton, ON", "Naples, Italy": a country, province or other abbreviation after the name is not a
        // US state, so the pair is not a US city (and neither half is read alone)
        if (next && !nc && !IGNORE.has(normKey(next)) && !ALIAS.has(normKey(next)) &&
            (FOREIGN.has(normKey(next)) || /^[A-Z]{2,3}$/.test(next.replace(/\./g, "")))) { i++; continue; }
        // "Dover, DE" always; "Kansas City, Missouri" unless the first part is itself a state ("Missouri, California")
        const kt = normKey(t);
        let pair = nc && (/^[A-Z]{2}$/.test(next.replace(/\./g, "")) || !codeOf(t));
        if (pair && IGNORE.has(kt)) pair = false;
        // "Toronto, CA" is Canada; "NYC, LA, SF" is three aliases, not "NYC in Louisiana"
        if (pair && CANADIAN.has(kt) && nc === "CA") { i++; continue; }
        if (pair && ALIAS.has(kt) && ALIAS.has(normKey(next)) && !ALIAS.get(kt).endsWith(`, ${nc}`)) pair = false;
        if (pair && /^[A-Z]{2}$/.test(t) && !ALIAS.has(kt)) pair = false;   // "NY, CA": two states
        if (pair) {
          i++;
          if (/\barea$/.test(kt) || /^(east|south|north|sf) bay$/.test(kt)) addState(nc);   // "Bay Area, CA", "East Bay, CA": a region, not a city
          else addCity(canonical(t, nc));
          continue;
        }
        bare(t);
      }
    }
  }
  if (georgiaBare && !foreignSeen) addState("GA");
  if (nyBare) { if (bareStates.length) addState("NY"); else addCity("New York, NY"); }
  return { cities, states, remote };
}

/** What the job table gets for a posting: its cities, and its states. When the location text names anything, the states are
 *  exactly those of its cities and the states it names (a pipeline state such as WA for "Washington D.C." is not trusted);
 *  when it names nothing, the job keeps the states it had. */
export function placesForJob(boardLocation, states = []) {
  const p = parsePlaces(boardLocation);
  if (p.cities.length || p.states.length) return { cities: p.cities, states: p.states };
  return { cities: [], states: [...new Set(states ?? [])] };
}

/** The city a short written form stands for in the place box ("sf", "NYC", "la"), or null. */
export function aliasCity(typed) {
  return ALIAS.get(normKey(typed)) ?? null;
}
