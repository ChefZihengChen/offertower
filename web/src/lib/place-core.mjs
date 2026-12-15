// Places in job postings: "NYC", "HQ - New York Office", "Dover, DE 19901 | 39.15 | -75.51" -> canonical US cities
// ("New York, NY"), states and a remote flag. Plain JavaScript with no server imports: the import code (jobs-import-core.mjs,
// sample-core.mjs), the start-up backfill, the browser (TodayView) and the tests all run this one function.
// The city table is shared/us-cities.json (US Census Bureau, public domain; tools/build-us-cities.mjs).
import data from "../../../shared/us-cities.json" with { type: "json" };

export const STATE_NAMES = {
  AL: ["Alabama", "阿拉巴马"], AK: ["Alaska", "阿拉斯加"], AZ: ["Arizona", "亚利桑那"], AR: ["Arkansas", "阿肯色"], CA: ["California", "加州"],
  CO: ["Colorado", "科罗拉多"], CT: ["Connecticut", "康涅狄格"], DE: ["Delaware", "特拉华"], DC: ["Washington, DC", "华盛顿特区"],
  FL: ["Florida", "佛罗里达"], GA: ["Georgia", "佐治亚"], HI: ["Hawaii", "夏威夷"], ID: ["Idaho", "爱达荷"], IL: ["Illinois", "伊利诺伊"],
  IN: ["Indiana", "印第安纳"], IA: ["Iowa", "爱荷华"], KS: ["Kansas", "堪萨斯"], KY: ["Kentucky", "肯塔基"], LA: ["Louisiana", "路易斯安那"],
  ME: ["Maine", "缅因"], MD: ["Maryland", "马里兰"], MA: ["Massachusetts", "麻省"], MI: ["Michigan", "密歇根"], MN: ["Minnesota", "明尼苏达"],
  MS: ["Mississippi", "密西西比"], MO: ["Missouri", "密苏里"], MT: ["Montana", "蒙大拿"], NE: ["Nebraska", "内布拉斯加"], NV: ["Nevada", "内华达"],
  NH: ["New Hampshire", "新罕布什尔"], NJ: ["New Jersey", "新泽西"], NM: ["New Mexico", "新墨西哥"], NY: ["New York", "纽约州"],
  NC: ["North Carolina", "北卡"], ND: ["North Dakota", "北达科他"], OH: ["Ohio", "俄亥俄"], OK: ["Oklahoma", "俄克拉荷马"], OR: ["Oregon", "俄勒冈"],
  PA: ["Pennsylvania", "宾州"], RI: ["Rhode Island", "罗德岛"], SC: ["South Carolina", "南卡"], SD: ["South Dakota", "南达科他"],
  TN: ["Tennessee", "田纳西"], TX: ["Texas", "德州"], UT: ["Utah", "犹他"], VT: ["Vermont", "佛蒙特"], VA: ["Virginia", "弗吉尼亚"],
  WA: ["Washington", "华盛顿州"], WV: ["West Virginia", "西弗吉尼亚"], WI: ["Wisconsin", "威斯康星"], WY: ["Wyoming", "怀俄明"],
};
const NAME_TO_CODE = Object.fromEntries(Object.entries(STATE_NAMES).map(([c, [n]]) => [n.toLowerCase(), c]));
NAME_TO_CODE["district of columbia"] = "DC";
delete NAME_TO_CODE["washington, dc"];

/** Name of a state in the user's language. */
export const stateName = (code, locale) => (STATE_NAMES[code] ? STATE_NAMES[code][locale === "zh" ? 1 : 0] : code);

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
  "england", "scotland", "wales", "europe", "emea", "apac", "latam", "asia", "ontario", "quebec", "british columbia", "alberta", "on", "bc", "qc", "ab"]);
const CANADIAN = new Set(["toronto", "vancouver", "montreal", "ottawa", "calgary", "edmonton", "waterloo", "mississauga"]);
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
  return `${shown}, ${st}`;
}

/** The one US city a bare name means ("Mountain View", "NYC"), or null when it is foreign, unknown or could be several:
 *  an alias, the only town of that name, or one at least 5 times larger than every other. */
function bareCity(t) {
  const k = normKey(t);
  if (!k || FOREIGN.has(k)) return null;
  const a = ALIAS.get(k);
  if (a) return a;
  const c = (BY_NAME.get(k) ?? []).slice().sort((x, y) => y.pop - x.pop);
  if (!c.length) return null;
  if (c.length === 1 || c[0].pop >= 5 * c[1].pop) return `${c[0].name}, ${c[0].st}`;
  return null;
}

/** Text of a location with the geo tail ("| 39.15 | -75.51") and zip codes taken out: what the user reads when nothing is recognized. */
export function cleanLocation(raw) {
  return String(raw ?? "").replace(/(\s*\|\s*-?\d{1,3}\.\d+)+/g, "").replace(/\b(\d{5})(-\d{4})?\b/g, " ").replace(/\s*\|\s*/g, "; ")
    .replace(/\s+,/g, ",").replace(/\s{2,}/g, " ").replace(/^[\s;,-]+|[\s;,-]+$/g, "").replace(/;\s*;/g, ";");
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
  let nyBare = false;
  const addCity = (v) => { if (!cities.includes(v)) cities.push(v); const st = v.slice(-2); if (!states.includes(st)) states.push(st); };
  const addState = (c) => { if (!states.includes(c)) states.push(c); if (!bareStates.includes(c)) bareStates.push(c); };
  const bare = (t) => {
    const k = normKey(t);
    if (!k || IGNORE.has(k)) return;
    if (k === "new york") { nyBare = true; return; }
    if (/\b(sf|san francisco) bay area$/.test(k) || k === "bay area") return addState("CA");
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
          if (/\barea$/.test(kt)) addState(nc);   // "Bay Area, CA": a region, not a city
          else addCity(canonical(t, nc));
          continue;
        }
        bare(t);
      }
    }
  }
  if (nyBare) { if (bareStates.length) addState("NY"); else addCity("New York, NY"); }
  return { cities, states, remote };
}

/** What the job table gets for a posting: its cities, and its states (the states it had, plus those of its cities). */
export function placesForJob(boardLocation, states = []) {
  const p = parsePlaces(boardLocation);
  return { cities: p.cities, states: [...new Set([...(states ?? []), ...p.states])] };
}

/** The place of a job as the user reads it: "Chicago, IL"; "New York, NY · San Francisco, CA +3"; the states or "Remote"
 *  when no city is read; else the posting's own text without coordinates and zip codes. `job` needs board_location, and
 *  may carry cities (as stored) and states. */
export function placeText(job, locale = "en") {
  const raw = job?.board_location ?? "";
  const p = parsePlaces(raw);
  const cities = Array.isArray(job?.cities) && job.cities.length ? job.cities : p.cities;
  if (cities.length) return cities.slice(0, 2).join(" · ") + (cities.length > 2 ? ` +${cities.length - 2}` : "");
  if (p.states.length) return p.states.slice(0, 3).map((s) => stateName(s, locale)).join(" · ") + (p.states.length > 3 ? ` +${p.states.length - 3}` : "");
  const shown = cleanLocation(raw);
  if (p.remote && !/[a-z]/i.test(shown.replace(/remote|united states|usa?\b|anywhere|worldwide|hybrid|work from home/gi, ""))) return locale === "zh" ? "远程" : "Remote";
  if (shown) return shown;
  return (job?.states ?? []).map((s) => stateName(s, locale)).join(" / ");
}
