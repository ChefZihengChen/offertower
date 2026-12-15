// Places in job postings: "NYC", "HQ - New York Office", "Dover, DE 19901 | 39.15 | -75.51" -> canonical US cities
// ("New York, NY"), states and a remote flag. Plain JavaScript with no server imports: the import code (jobs-import-core.mjs,
// sample-core.mjs), the start-up backfill, and the tests all run this one function. Server side only: the browser gets
// place-text.mjs (no 80 KB city table). The text is cut into places by place-text.mjs splitUnits(), the same reading the
// browser shows; this file decides which of them are US cities and states, with the city table.
// The city table is shared/us-cities.json (US Census Bureau, public domain; tools/build-us-cities.mjs).
import data from "../../../shared/us-cities.json" with { type: "json" };

import { isForeignUnit, normKey, splitUnits, STATE_NAMES } from "./place-text.mjs";

export { STATE_NAMES, stateName, cleanLocation, normKey } from "./place-text.mjs";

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

/** "Chicago, IL" for a written city and state ("chicago", "il"): the spelling the table and the job rows use.
 *  "NY, NY" and "New York, NY" are the city when the state's own name is a city in it. */
export function canonicalCity(city, st) {
  const code = String(st).toUpperCase();
  const c = String(city).trim();
  const own = STATE_NAMES[code]?.[0];
  if (own && (normKey(c) === normKey(code) || normKey(c) === normKey(own)) && POP.has(`${own}, ${code}`)) return `${own}, ${code}`;
  return canonical(c, code);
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

// what the shared reader (place-text.mjs splitUnits) asks the city table: is this name a US city alone, is "City, ST" in the table,
// is this word after a comma a foreign place
const READ_OPTIONS = {
  foreignTail: (w) => FOREIGN.has(normKey(w)),
  usCity: (t) => !!bareCity(t),
  usPair: (city, st) => POP.has(canonical(city, st)),
};

/** The one US city a bare name stands for ("san jose" is "San Jose, CA"), or null. */
export const bareCityOf = (t) => bareCity(t);

/**
 * Read a job board's location text. Returns { cities: ["Chicago, IL"], states: ["IL"], remote: false }. `states` holds
 * the states of the cities and the states named alone. A city is read when written "City, ST" (any city), or alone
 * and unmistakable; foreign cities and countries are never read as US places.
 */
export function parsePlaces(raw) {
  const text = String(raw ?? "");
  const remote = /\b(remote|work from home|telecommut\w*)\b/i.test(text);
  const cities = [], states = [], bareStates = [];
  let nyBare = false;
  const addCity = (v) => { if (!cities.includes(v)) cities.push(v); const st = v.slice(-2); if (!states.includes(st)) states.push(st); };
  const addState = (c) => { if (!states.includes(c)) states.push(c); if (!bareStates.includes(c)) bareStates.push(c); };
  for (const u of splitUnits(text, READ_OPTIONS)) {
    if (u.kind === "pair") addCity(canonical(u.city, u.st));
    else if (u.kind === "state") addState(u.code);
    else if (u.kind === "newyork") nyBare = true;
    else if (u.kind === "bay") { const st = u.st ?? "CA"; if (!states.includes(st)) states.push(st); }   // the Bay Area is California
    else if (u.kind === "text") {
      if (u.st && u.noCity) { if (!states.includes(u.st)) states.push(u.st); }
      else if (u.foreign) continue;
      else if (u.alias) addCity(u.alias);
      else { const c = bareCity(u.text); if (c) addCity(c); }
    }
  }
  if (nyBare) { if (bareStates.length) addState("NY"); else addCity("New York, NY"); }
  return { cities, states, remote };
}

/** What the job table gets for a posting: its cities, and its states. When the location text names anything, the states are
 *  exactly those of its cities and the states it names (a pipeline state such as WA for "Washington D.C." is not trusted);
 *  when it names nothing, the job keeps the states it had, unless the text is plainly a list of other countries (the
 *  pipeline's GA for "Remote - Poland; Remote - Georgia"). */
export function placesForJob(boardLocation, states = []) {
  const p = parsePlaces(boardLocation);
  if (p.cities.length || p.states.length) return { cities: p.cities, states: p.states };
  // only when every part of the text is surely a place outside the US: one unknown part, a US-wide part or an
  // "(New England)" keeps the states the job came with
  const units = splitUnits(String(boardLocation ?? ""), READ_OPTIONS);
  if (units.length && units.every((u) => isForeignUnit(u, (w) => FOREIGN.has(normKey(w))))) return { cities: [], states: [] };
  return { cities: [], states: [...new Set(states ?? [])] };
}

/** The city a short written form stands for in the place box ("sf", "NYC", "la"), or null. */
export function aliasCity(typed) {
  return ALIAS.get(normKey(typed)) ?? null;
}
