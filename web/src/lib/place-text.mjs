// The part of lib/place that the browser needs: state names, the reading of a location text into places, and placeText().
// No city table here (shared/us-cities.json is 80 KB and only the server reads it, in place-core.mjs): a job's cities are
// read when the job is stored, and placeText shows what was stored.
//
// One reading of a location text is shared by the server (parsePlaces: what the job is stored with) and the browser
// (placeText: what the user reads): splitUnits() cuts the text into places in the order written. A place is a "City, ST",
// a state, the Bay Area, "New York", a short form (NYC), noise (United States), or text nobody knows: a foreign city,
// a country, a company's own name for a site. Whatever is not known is kept as written, so no place of the text is lost.
import aliasData from "../../../shared/place-aliases.json" with { type: "json" };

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

/** Name of a state, in English in both languages (cities are English, so places read the same everywhere). The second
 *  argument is kept so callers need no change; the Chinese name is stateZh(), for small grey notes only. */
export const stateName = (code) => (STATE_NAMES[code] ? STATE_NAMES[code][0] : code);
export const stateZh = (code) => (STATE_NAMES[code] ? STATE_NAMES[code][1] : "");
/** How a state is written in the place box: "New Jersey (NJ)"; Washington, DC already has its code in it. */
export const stateLabel = (code) => (code === "DC" ? "Washington, DC" : STATE_NAMES[code] ? `${STATE_NAMES[code][0]} (${code})` : code);
/** The state a written place means, from its code ("nj"), English name, "New Jersey (NJ)" or Chinese name; else null. */
export function stateFromText(text) {
  const t = String(text ?? "").trim();
  if (!t) return null;
  const m = /^(.*?)\s*\(([A-Za-z]{2})\)$/.exec(t);
  // "New Jersey (NJ)" is the state; "Newark (NJ)" is a city in it, not the state
  const code = m && STATE_NAMES[m[2].toUpperCase()] ? m[2].toUpperCase() : null;
  if (code) return STATE_NAMES[code][0].toLowerCase() === m[1].trim().toLowerCase() || STATE_NAMES[code][1] === m[1].trim() ? code : null;
  const lq = t.toLowerCase();
  const hit = Object.entries(STATE_NAMES).find(([c, [en, zh]]) => c.toLowerCase() === lq || en.toLowerCase() === lq || zh === t);
  return hit ? hit[0] : lq === "district of columbia" ? "DC" : null;
}

/** Text of a location with the geo tail ("| 39.15 | -75.51") and zip codes taken out: what the user reads when nothing is recognized. */
export function cleanLocation(raw) {
  return String(raw ?? "").replace(/(\s*\|\s*-?\d{1,3}\.\d+)+/g, "").replace(/\b(\d{5})(-\d{4})?\b/g, " ").replace(/\s*\|\s*/g, "; ")
    .replace(/\s+,/g, ",").replace(/\s{2,}/g, " ").replace(/^[\s;,-]+|[\s;,-]+$/g, "").replace(/;\s*;/g, ";");
}

/** A written place compared loosely: lower case, no accents, no periods, "saint" as "st", single spaces. */
export function normKey(s) {
  return String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[.'’]/g, "")
    .replace(/\bsaint\b/g, "st").replace(/[^a-z0-9]+/g, " ").trim();
}

// ---------------------------------------------------------------- the Bay Area in a text
// Other bays are taken out first ("Tampa Bay Area", "Green Bay Area", "Monterey Bay Area"), then what is left is read:
// "Bay Area", "SF Bay Area", "East Bay Area", "East Bay". The search (shared/us-regions.json textStrip / textMatch, the same
// two expressions for Postgres) and this reading use the same words; a test compares them.
export const BAY_STRIP = /\b(tampa|green|monterey|galveston|chesapeake|narragansett|biscayne|sarasota|humboldt|morro|casco|penobscot)\s+bay(\s+area)?\b/gi;
export const BAY_MATCH = /\b((sf|san francisco|east|south|north)\s+)?bay area\b|\beast bay\b/i;
const BAY_PLAIN = /\bbay area\b/i;
/** Does the text name the SF Bay Area (not another bay)? */
export const bayText = (raw) => BAY_MATCH.test(String(raw ?? "").replace(BAY_STRIP, " "));

// ---------------------------------------------------------------- reading a text into places
const NAME_TO_CODE = Object.fromEntries(Object.entries(STATE_NAMES).map(([c, [n]]) => [n.toLowerCase(), c]));
NAME_TO_CODE["district of columbia"] = "DC";
delete NAME_TO_CODE["washington, dc"];
const ALIAS = new Map(Object.entries(aliasData).map(([k, v]) => [normKey(k), v]));
/** The city a short written form stands for ("NYC", "SF", "la"): "New York, NY"; else null. */
export const aliasTarget = (t) => ALIAS.get(normKey(t)) ?? null;

/** A two-letter state written in capitals ("CA", "D.C."), or a full state name; else null. */
export function stateCode(t) {
  const raw = String(t).trim().replace(/\./g, "");
  if (/^[A-Z]{2}$/.test(raw) && STATE_NAMES[raw]) return raw;
  return NAME_TO_CODE[normKey(t)] ?? null;
}

const MODIFIERS = /\b(offices?|hq|headquarters|head\s*quarters|campus|hub|sites?|locations?|remote|hybrid|on-?site|in-?office|based|greater|satellite|near|nearby|around|only)\b/gi;
const REMOTE_WORD = /\b(remote|work from home|telecommut\w*)\b/i;
const CANADIAN = new Set(["toronto", "vancouver", "montreal", "ottawa", "calgary", "edmonton", "waterloo", "mississauga"]);
/** Words that name no place: a country the job is in anyway, "anywhere", and the like. */
export const NOISE = new Set(["us", "usa", "u s", "u s a", "united states", "united states of america", "america", "anywhere", "nationwide", "multiple locations",
  "multiple", "various", "global", "worldwide", "flexible", "tbd", "n a", "na", "north america", "other", "virtual", "none", "all"]);
// Countries and regions outside the US a posting may name (for "Georgia" only: the country when it is listed with others).
export const ABROAD = /\b(canada|canadian|uk|u\.k\.|united kingdom|england|scotland|wales|ireland|london|emea|europe\w*|apac|latam|asia|india|germany|france|spain|italy|mexico|brazil|australia|new zealand|japan|china|singapore|poland|netherlands|israel|ontario|quebec|toronto|vancouver|romania|estonia|ukraine|latvia|lithuania|hungary|czech\w*|portugal|argentina|colombia|chile|costa rica|philippines|vietnam|turkey|egypt|nigeria|kenya|south africa|russia|belarus|armenia|serbia|bulgaria|slovakia|croatia|greece|sweden|norway|denmark|finland|switzerland|austria|belgium|korea|taiwan|thailand|indonesia|malaysia|pakistan|bangladesh|sri lanka|ghana|morocco|tunisia|uae)\b/i;

/**
 * Cut a location text into its places, in the order written. Each unit is one of:
 *   { kind: "pair", city, st }            "Chicago, IL", "Albuquerque, New Mexico"
 *   { kind: "state", code }               "Texas", "TX"
 *   { kind: "newyork" }                   a bare "New York": the city, unless other states are listed
 *   { kind: "bay", st? }                  "SF Bay Area", "East Bay", "Bay Area, CA"
 *   { kind: "noise", text }               "United States", "Anywhere"
 *   { kind: "text", text, raw, alias?, st?, noCity?, foreign?, remoteLeft? }   anything else; alias: the city a short form means;
 *                                         foreign: not a US place however it looks ("Cambridge, UK", the country Georgia);
 *                                         remoteLeft: leftover words of a part that says remote ("Allwyn US- Remote")
 * `foreignTail(word)` lets the server say that a word after a comma is a foreign place ("Naples, Italy").
 */
export function splitUnits(raw, { foreignTail = () => false } = {}) {
  const base = cleanLocation(raw).replace(/\([^)]*\)/g, " ");
  const georgiaIsCountry = ABROAD.test(base);   // "Remote - Georgia; Remote - Poland": the country, not the state
  const units = [];
  for (const seg of base.split(/[;\n/]|\s+&\s+|\s+and\s+|\s+or\s+/i)) {
    const parts = seg.split(/\s+[-–—]\s+|:/);
    for (const [pi, part] of parts.entries()) {
      // "Binti HQ - San Francisco, CA": the part in front is the company's name for the office, not a place; but
      // "New York Office - Remote" is a place with a note behind it
      const later = parts.slice(pi + 1).filter((x) => x.replace(MODIFIERS, "").trim());
      if (later.length && /\b(offices?|hq|headquarters|head\s*quarters|campus|hub|satellite)\b/i.test(part) && !stateCode(part.replace(MODIFIERS, " ").trim())) continue;
      const remoteIn = REMOTE_WORD.test(part);
      const tokens = part.split(",").map((x) => ({ raw: x.trim(), t: x.replace(MODIFIERS, " ").replace(/\s{2,}/g, " ").trim() })).filter((x) => x.t);
      for (let i = 0; i < tokens.length; i++) {
        const { t, raw: tr } = tokens[i], next = tokens[i + 1];
        const nt = next ? next.t : "", nc = nt ? stateCode(nt) : null, kt = normKey(t);
        // "Cambridge, UK", "Hamilton, ON", "Naples, Italy": a country, province or abbreviation after the name is not a state
        if (next && !nc && !NOISE.has(normKey(nt)) && !ALIAS.has(normKey(nt)) && (/^[A-Z]{2,3}$/.test(nt.replace(/\./g, "")) || foreignTail(nt) || ABROAD.test(nt))) {
          units.push({ kind: "text", text: `${t}, ${nt}`, raw: `${tr}, ${next.raw}`, foreign: true, remoteLeft: remoteIn });
          i++;
          continue;
        }
        // "Dover, DE" always; "Kansas City, Missouri" unless the first part is itself a state ("Missouri, California")
        let pair = nc && (/^[A-Z]{2}$/.test(nt.replace(/\./g, "")) || !stateCode(t));
        if (pair && NOISE.has(kt)) pair = false;
        // "Toronto, CA" is Canada
        if (pair && CANADIAN.has(kt) && nc === "CA") { units.push({ kind: "text", text: `${t}, ${nt}`, raw: `${tr}, ${next.raw}`, foreign: true }); i++; continue; }
        // "NYC, LA, SF" is three short forms, not "NYC in Louisiana"
        if (pair && ALIAS.has(kt) && ALIAS.has(normKey(nt)) && !ALIAS.get(kt).endsWith(`, ${nc}`)) pair = false;
        if (pair && /^[A-Z]{2}$/.test(t) && !ALIAS.has(kt)) pair = false;   // "NY, CA": two states
        if (pair) {
          i++;
          if (/\barea$/.test(kt) || /^(east|south|north|sf) bay$/.test(kt)) {   // "Bay Area, CA", "East Bay, CA": a region, not a city
            if (bayText(t)) units.push({ kind: "bay", st: nc });
            else units.push({ kind: "text", text: `${t}, ${nt}`, raw: `${tr}, ${next.raw}`, st: nc, noCity: true });
          } else units.push({ kind: "pair", city: t, st: nc });
          continue;
        }
        if (NOISE.has(kt)) { units.push({ kind: "noise", text: t }); continue; }
        if (kt === "new york") { units.push({ kind: "newyork" }); continue; }
        if (/^((sf|san francisco|east|south|north) )?bay area$/.test(kt)) { units.push({ kind: "bay" }); continue; }
        if (kt === "georgia") { units.push(georgiaIsCountry ? { kind: "text", text: t, raw: tr, foreign: true } : { kind: "state", code: "GA" }); continue; }
        if (ALIAS.has(kt)) { units.push({ kind: "text", text: t, raw: tr, alias: ALIAS.get(kt) }); continue; }
        const sc = stateCode(t);
        if (sc) { units.push({ kind: "state", code: sc }); continue; }
        units.push({ kind: "text", text: t, raw: tr, remoteLeft: remoteIn });
      }
    }
  }
  return units;
}

/**
 * What the posting says about a job's place, as items in the order written: { text, st, kind: "city" | "state" | "bay" |
 * "raw" }. `job` carries board_location, cities (as stored) and states. A "City, ST", a state, the Bay Area and a short
 * form become their canonical writing; everything else (a foreign city, a country, a company's name for a site) stays as
 * written, so nothing the text names is lost. "United States" and the like are left out when there is anything else.
 */
export function placeItems(job) {
  const stored = Array.isArray(job?.cities) ? job.cities : [];
  const units = splitUnits(job?.board_location ?? "");
  const items = [];
  const add = (it) => { if (it.text && !items.some((x) => x.text === it.text)) items.push(it); };
  const cityName = (c) => normKey(c.slice(0, -4));
  const city = (text) => ({ text, st: text.slice(-2), kind: "city" });
  for (const u of units) {
    if (u.kind === "noise") {
      // "United States" stays in a list that has places nobody here knows (a country, a foreign city): without it
      // "Mexico · Canada" would look like a posting that does not hire in the US
      if (/^(united states( of america)?|usa?|u s( a)?|america)$/.test(normKey(u.text))) add({ text: "United States", st: null, kind: "us" });
    } else if (u.kind === "pair") {
      const hit = stored.find((c) => c.endsWith(`, ${u.st}`) && (cityName(c) === normKey(u.city) || ALIAS.get(normKey(u.city)) === c));
      add(city(hit ?? `${u.city}, ${u.st}`));
    } else if (u.kind === "state") add({ text: stateName(u.code), st: u.code, kind: "state" });
    else if (u.kind === "newyork") add(stored.includes("New York, NY") ? city("New York, NY") : { text: "New York", st: "NY", kind: "state" });
    else if (u.kind === "bay") add({ text: "SF Bay Area", st: "CA", kind: "bay" });
    else if (u.kind === "text") {
      if (u.alias) add(city(u.alias));
      else if (u.foreign || u.noCity) { if (!u.remoteLeft) add({ text: u.raw, st: u.st ?? null, kind: "raw" }); }
      else {
        const hit = stored.find((c) => cityName(c) === normKey(u.text));
        if (hit) add(city(hit));
        else if (!u.remoteLeft) add({ text: u.raw, st: null, kind: "raw" });
      }
    }
  }
  for (const c of stored) add(city(c));   // a stored city the text does not show by name still counts
  const us = items.findIndex((x) => x.kind === "us");
  if (us >= 0 && !items.some((x) => x.kind === "raw")) items.splice(us, 1);   // everything else is in the US: it says so already
  return { items, noise: units.filter((u) => u.kind === "noise").map((u) => u.text) };
}

/**
 * The place of a job as the user reads it: "Chicago, IL"; "New York, NY · San Francisco, CA +3". The places are those of
 * placeItems(); "Remote" is one more when the posting or the job says remote. Two places are visible ("Remote" is one of
 * them); "+N" counts only the places left out. With no place at all: "Remote", "United States", or the job's states.
 *   prefer: the place the user searched for (a city "Chicago, IL", a state code "CA", "bay-area" or "remote"): it comes first.
 *   preferCities: for "bay-area", the job's cities inside the region (the server knows them): they come first.
 *   full:   list every place, no "+N".
 */
export function placeText(job, locale = "en", opts = {}) {
  const raw = job?.board_location ?? "";
  const remote = REMOTE_WORD.test(raw);
  const REMOTE = locale === "zh" ? "远程" : "Remote";
  const full = !!opts?.full;
  const workRemote = job?.workplace === "remote";
  const prefer = typeof opts?.prefer === "string" ? opts.prefer : "";
  const { items, noise } = placeItems(job);

  // the bay item stands for California only when the job says California in the Bay Area's words
  const bayItem = items.find((x) => x.kind === "bay");
  if (bayItem && !(job?.states ?? []).includes("CA") && !BAY_PLAIN.test(String(raw).replace(BAY_STRIP, " "))) items.splice(items.indexOf(bayItem), 1);

  // a place the job is found by always shows, even when the text does not name it (the pipeline's own state)
  const states = job?.states ?? [];
  if (/^[A-Z]{2}$/.test(prefer) && states.includes(prefer) && !items.some((x) => x.st === prefer)) items.unshift({ text: stateName(prefer), st: prefer, kind: "state" });
  if (prefer && prefer !== "remote") {
    const pc = Array.isArray(opts?.preferCities) ? opts.preferCities : [];
    const at = (f) => items.findIndex(f);
    let i = -1;
    if (prefer === "bay-area") i = at((x) => pc.includes(x.text)) >= 0 ? at((x) => pc.includes(x.text)) : at((x) => x.kind === "bay");
    else if (/^[A-Z]{2}$/.test(prefer)) i = at((x) => x.st === prefer && x.kind !== "bay" && x.kind !== "raw") >= 0 ? at((x) => x.st === prefer && x.kind !== "bay" && x.kind !== "raw") : at((x) => x.st === prefer);
    else i = at((x) => x.text === prefer);
    if (i > 0) items.unshift(...items.splice(i, 1));
  }
  if (prefer === "bay-area" && Array.isArray(opts?.preferCities)) {
    const pc = opts.preferCities;
    items.sort((a, b) => Number(pc.includes(b.text)) - Number(pc.includes(a.text)));   // stable: the rest keep their order
  }

  // when places are folded away, "United States" is shown before the foreign ones
  const usAt = items.findIndex((x) => x.kind === "us"), rawAt = items.findIndex((x) => x.kind === "raw");
  if (!full && usAt > rawAt && rawAt >= 0) items.splice(rawAt, 0, ...items.splice(usAt, 1));

  if (items.length) {
    const showRemote = remote || workRemote;
    const room = full ? items.length : showRemote ? 1 : 2;
    const head = items.slice(0, room).map((x) => x.text);
    const rest = items.length - head.length;
    const parts = showRemote ? (prefer === "remote" ? [REMOTE, ...head] : [...head, REMOTE]) : head;
    return parts.join(" · ") + (rest ? ` +${rest}` : "");
  }
  if (remote || workRemote) return REMOTE;
  if (noise.some((n) => /^(united states( of america)?|usa?|u s( a)?)$/.test(normKey(n)))) return locale === "zh" ? "美国全境" : "United States";
  if (noise.length) return noise[0];
  return states.map((s) => stateName(s)).join(" / ");
}
