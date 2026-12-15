// The part of lib/place that the browser needs: state names and placeText(). No city table here (shared/us-cities.json is
// 80 KB and only the server reads it, in place-core.mjs): a job's cities are read when the job is stored, and placeText
// shows what was stored, or the posting's own text without coordinates and zip codes.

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

// "Bay Area" in a posting's text. Other bays are taken out first ("Tampa Bay Area", "Green Bay Area", "Monterey Bay Area"),
// then what is left is read: "Bay Area", "SF Bay Area", "East Bay Area", "East Bay". The search (shared/us-regions.json
// textStrip / textMatch, the same two expressions for Postgres) and the parser (place-core.mjs) use the same words.
export const BAY_STRIP = /\b(tampa|green|monterey|galveston|chesapeake|narragansett|biscayne|sarasota|humboldt|morro|casco|penobscot)\s+bay(\s+area)?\b/gi;
export const BAY_MATCH = /\b((sf|san francisco|east|south|north)\s+)?bay area\b|\beast bay\b/i;
const BAY_PLAIN = /\bbay area\b/i;
/** Does the text name the SF Bay Area (not another bay)? */
export const bayText = (raw) => BAY_MATCH.test(String(raw ?? "").replace(BAY_STRIP, " "));

// A country or region outside the US named in a posting ("Remote - Canada"): never hidden behind "Remote" or a state.
const ABROAD = /\b(canada|canadian|uk|u\.k\.|united kingdom|england|scotland|ireland|london|emea|europe\w*|apac|latam|asia|india|germany|france|spain|italy|mexico|brazil|australia|new zealand|japan|china|singapore|poland|netherlands|israel|ontario|quebec|toronto|vancouver)\b/gi;

/** A list of ";"-separated places cut to its first two and "+N" (everything with `full`). */
function fold(text, full) {
  const parts = text.split(/\s*;\s*/).filter(Boolean);
  if (full || parts.length <= 3) return text;   // three still fit; a long list ("Remote - Poland; Remote - Romania; …") is cut
  return `${parts.slice(0, 2).join("; ")} +${parts.length - 2}`;
}

/**
 * The place of a job as the user reads it: "Chicago, IL"; "New York, NY · San Francisco, CA +3". The places are: the
 * cities stored with the job (in the order the posting wrote them), the states the posting names (also when it mixes
 * them with countries), "SF Bay Area" when the posting says so, and any country outside the US it names. "Remote" is
 * one more place when the posting or the job says remote. With no place of those: "Remote" for a remote-only posting,
 * the posting's own text (cleaned, cut to two places), or the job's states.
 *   prefer: the place the user searched for (a city "Chicago, IL", a state code "CA", "bay-area" or "remote"): it comes first.
 *   full:   list every place, no "+N".
 */
export function placeText(job, locale = "en", opts = {}) {
  const raw = job?.board_location ?? "";
  const cities = Array.isArray(job?.cities) ? job.cities : [];
  const remote = /\b(remote|work from home|telecommut\w*)\b/i.test(raw);
  const REMOTE = locale === "zh" ? "远程" : "Remote";
  const shown = cleanLocation(raw);
  const full = !!opts?.full;
  const workRemote = job?.workplace === "remote";
  const prefer = typeof opts?.prefer === "string" ? opts.prefer : "";

  // the states a text names as whole places ("New Jersey", "TX"), in the order written
  const byName = new Map(Object.entries(STATE_NAMES).map(([c, [en]]) => [en.toLowerCase(), c]));
  byName.set("district of columbia", "DC");
  // a part between ";" is a state place when all its comma parts are states or "remote" ("Texas, Remote"), not "Dover, DE"
  const named = [...new Set((shown ? shown.replace(/Washington,\s*DC/gi, "District of Columbia").split(/\s*[;/]\s*|\s+[-–—]\s+/) : []).flatMap((seg) => {
    const parts = seg.split(",").map((s) => s.replace(/\b(remote|hybrid|on-?site)\b/gi, " ").replace(/\s{2,}/g, " ").trim()).filter(Boolean);
    const codes = parts.map((s) => byName.get(s.toLowerCase()) ?? (parts.length === 1 && STATE_NAMES[s] ? s : null));
    return parts.length && codes.every(Boolean) ? codes : [];
  }))];
  const bay = bayText(raw) && ((job?.states ?? []).includes("CA") || BAY_PLAIN.test(String(raw).replace(BAY_STRIP, " ")));
  const abroad = [...new Set((shown.match(ABROAD) ?? []).map((s) => s.replace(/^./, (c) => c.toUpperCase())))];

  const code = (c) => c.slice(-2);
  const cityStates = new Set(cities.map(code));
  const stateCodes = cities.length ? (job?.states ?? []).filter((s) => !cityStates.has(s) && !(bay && s === "CA" && !named.includes("CA"))) : named;
  const items = [...cities.map((c) => ({ text: c, st: code(c) })), ...stateCodes.map((s) => ({ text: stateName(s), st: s })),
    ...(bay ? [{ text: "SF Bay Area", st: "CA", bay: true }] : []),
    ...(cities.length || stateCodes.length || bay ? abroad.map((a) => ({ text: a, st: null })) : [])];

  if (items.length) {
    if (prefer && prefer !== "remote") {
      const i = prefer === "bay-area" ? items.findIndex((x) => x.bay)
        : items.findIndex((x) => x.text === prefer) >= 0 ? items.findIndex((x) => x.text === prefer)
        : /^[A-Z]{2}$/.test(prefer) ? (items.findIndex((x) => x.st === prefer && !x.bay) >= 0 ? items.findIndex((x) => x.st === prefer && !x.bay) : items.findIndex((x) => x.st === prefer)) : -1;
      if (i > 0) items.unshift(...items.splice(i, 1));
    }
    // two places are visible, and "Remote" is one of them when the posting says remote; "+N" counts only the folded places
    const showRemote = remote || workRemote;
    const room = full ? items.length : showRemote ? 1 : 2;
    const head = items.slice(0, room).map((x) => x.text);
    const rest = items.length - head.length;
    const parts = showRemote ? (prefer === "remote" ? [REMOTE, ...head] : [...head, REMOTE]) : head;
    return parts.join(" · ") + (rest ? ` +${rest}` : "");
  }
  // a remote job with no place is "Remote", whatever way the board writes it ("Nationwide Remote", "Allwyn US- Remote")
  const leftover = shown.replace(/remote|united states|\busa?\b|u\.s\.a?\.?|anywhere|nationwide|worldwide|hybrid|work from home|[-–—,;()\s]/gi, "");
  // a country or region the job is limited to is not hidden behind "Remote" ("Remote - Canada", "United States; Mexico; Canada")
  if (abroad.length) return fold(shown, full);
  if (workRemote || (remote && !/[a-z]/i.test(leftover))) return REMOTE;
  if (/^(united states( of america)?|usa?|u\.s\.a?\.?)$/i.test(shown)) return locale === "zh" ? "美国全境" : "United States";
  if (shown) return fold(shown, full);
  return (job?.states ?? []).map((s) => stateName(s)).join(" / ");
}
