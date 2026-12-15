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
  const code = m && STATE_NAMES[m[2].toUpperCase()] ? m[2].toUpperCase() : null;
  if (code) return code;
  const lq = t.toLowerCase();
  const hit = Object.entries(STATE_NAMES).find(([c, [en, zh]]) => c.toLowerCase() === lq || en.toLowerCase() === lq || zh === t);
  return hit ? hit[0] : lq === "district of columbia" ? "DC" : null;
}

/** Text of a location with the geo tail ("| 39.15 | -75.51") and zip codes taken out: what the user reads when nothing is recognized. */
export function cleanLocation(raw) {
  return String(raw ?? "").replace(/(\s*\|\s*-?\d{1,3}\.\d+)+/g, "").replace(/\b(\d{5})(-\d{4})?\b/g, " ").replace(/\s*\|\s*/g, "; ")
    .replace(/\s+,/g, ",").replace(/\s{2,}/g, " ").replace(/^[\s;,-]+|[\s;,-]+$/g, "").replace(/;\s*;/g, ";");
}

/**
 * The place of a job as the user reads it: "Chicago, IL"; "New York, NY · San Francisco, CA +3" (the cities stored with the
 * job, in the order the posting wrote them, then states the posting names alone); "Remote" is added when the posting says
 * remote ("Denver, CO · San Francisco, CA · Remote +1"). With no city: "Remote" for a remote-only posting; else the
 * posting's own text, cleaned; else the job's states.
 *   prefer: the place the user searched for (a city "Chicago, IL", a state code "CA" or "remote"): it comes first.
 *   full:   list every place, no "+N".
 */
export function placeText(job, locale = "en", opts = {}) {
  const raw = job?.board_location ?? "";
  const cities = Array.isArray(job?.cities) ? job.cities : [];
  const remote = /\b(remote|work from home|telecommut\w*)\b/i.test(raw);
  const REMOTE = locale === "zh" ? "远程" : "Remote";
  const shown = cleanLocation(raw);
  // a text that is only state names ("Oklahoma", "California; Alaska"): the states, in the user's language
  const byName = new Map(Object.entries(STATE_NAMES).map(([c, [en]]) => [en.toLowerCase(), c]));
  byName.set("district of columbia", "DC");
  // "Texas, Remote": the word remote beside states does not stop the text being only states
  const named = shown ? shown.replace(/Washington,\s*DC/gi, "District of Columbia").split(/\s*[;/,]\s*/).filter((s) => s && !/^(remote|hybrid)$/i.test(s))
    .map((s) => byName.get(s.toLowerCase()) ?? (STATE_NAMES[s] ? s : null)) : [];
  const stateOnly = !cities.length && named.length > 0 && named.every(Boolean);
  const workRemote = job?.workplace === "remote";
  if (cities.length || stateOnly) {
    const code = (c) => c.slice(-2);
    const cityStates = new Set(cities.map(code));
    const items = stateOnly ? [...new Set(named)].map((s) => ({ text: stateName(s, locale), st: s }))
      : [...cities.map((c) => ({ text: c, st: code(c) })),
        ...(job?.states ?? []).filter((s) => !cityStates.has(s)).map((s) => ({ text: stateName(s, locale), st: s }))];
    const prefer = typeof opts?.prefer === "string" ? opts.prefer : "";
    if (prefer && prefer !== "remote") {
      const i = items.findIndex((x) => x.text === prefer) >= 0 ? items.findIndex((x) => x.text === prefer)
        : /^[A-Z]{2}$/.test(prefer) ? items.findIndex((x) => x.st === prefer) : -1;
      if (i > 0) items.unshift(...items.splice(i, 1));
    }
    // two places are visible, and "Remote" is one of them when the posting says remote; "+N" counts only the folded places
    const showRemote = remote || workRemote;
    const room = opts?.full ? items.length : showRemote ? 1 : 2;
    const head = items.slice(0, room).map((x) => x.text);
    const rest = items.length - head.length;
    const parts = showRemote ? (prefer === "remote" ? [REMOTE, ...head] : [...head, REMOTE]) : head;
    return parts.join(" · ") + (rest ? ` +${rest}` : "");
  }
  // a remote job with no city is "Remote", whatever way the board writes it ("Nationwide Remote", "United States; Mexico; Canada")
  const leftover = shown.replace(/remote|united states|\busa?\b|u\.s\.a?\.?|anywhere|nationwide|worldwide|hybrid|work from home|[-–—,;()\s]/gi, "");
  // a country or region the job is limited to is not hidden behind "Remote" ("Remote - Canada", "United States; Mexico; Canada")
  const abroad = /\b(canada|canadian|uk|u\.k\.|united kingdom|england|scotland|ireland|london|emea|europe\w*|apac|latam|asia|india|germany|france|spain|italy|mexico|brazil|australia|new zealand|japan|china|singapore|poland|netherlands|israel|ontario|quebec|toronto|vancouver)\b/i.test(shown);
  if (abroad) return shown;
  if (workRemote || (remote && !/[a-z]/i.test(leftover))) return REMOTE;
  if (/^(united states( of america)?|usa?|u\.s\.a?\.?)$/i.test(shown)) return locale === "zh" ? "美国全境" : "United States";
  if (/^((sf|san francisco) )?bay area$/i.test(shown)) return "SF Bay Area";
  if (shown) return shown;
  return (job?.states ?? []).map((s) => stateName(s, locale)).join(" / ");
}
