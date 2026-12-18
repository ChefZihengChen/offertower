// A place on the resume may say less than the user wrote, never more: "Seattle" in the facts is printed "Seattle", not
// "Seattle, WA", even though everyone knows where it is. WA and Washington are the same state. The names of the states
// and the short forms of cities (NYC, SF) are the ones the job places use (place-text.mjs), the Chinese names of cities the
// ones of the city table (place-core.mjs). No other imports, so a plain Node test can load it.
import { cityKnown, ZH_CITIES } from "./place-core.mjs";
import { aliasTarget, STATE_NAMES, stateCode } from "./place-text.mjs";

const plain = (s) => String(s ?? "").normalize("NFKD").replace(/\p{M}/gu, "").replace(/[‘’]/g, "'");
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Where `name` stands in `text` as a word of its own (case does not count): the places right after it. */
function after(name, text) {
  const n = plain(name).trim();
  if (!n) return [];
  return [...text.matchAll(new RegExp(`(?<![A-Za-z0-9])${esc(n)}(?![A-Za-z0-9])`, "gi"))].map((m) => ({ at: m.index, end: m.index + m[0].length }));
}
/** The cities a text names by a short form: "NYC" is "New York, NY". One of up to three letters counts only in capitals. */
function shortForms(text) {
  const words = text.match(/[A-Za-z.']+/g) ?? [];
  const out = new Set();
  for (let i = 0; i < words.length; i++) for (let n = 1; n <= 3 && i + n <= words.length; n++) {
    const t = words.slice(i, i + n).join(" ").replace(/\.$/, "");
    const hit = t.length > 3 || t === t.toUpperCase() ? aliasTarget(t) : null;
    if (hit) out.add(hit);
  }
  return out;
}
// state codes that are also everyday words or names: written small they are the word ("Gary, in 2024", "Nice, la")
const WORDS = new Set(["IN", "OR", "ME", "HI", "OK", "OH", "ID", "LA", "DE", "PA", "MA", "AL", "CO"]);

const HAN = /\p{Script=Han}/u;
/** The Chinese names of a city the table has ("西雅图"), [] for one it does not know ("Shanghai"). */
const inChinese = (city) => { const c = plain(city).trim().toLowerCase(), short = aliasTarget(city); return Object.entries(ZH_CITIES).filter(([, v]) => v === short || v.split(", ")[0].toLowerCase() === c).map(([zh]) => zh); };
// "华盛顿大学" and "华盛顿州" do not name the city of Washington
const zhAt = (zh, raw) => [...raw.matchAll(new RegExp(`${esc(zh)}(?!州|大学|学院)`, "g"))].map((m) => ({ at: m.index, end: m.index + zh.length }));
const zhState = (code) => new RegExp(`${esc(STATE_NAMES[code][1])}(?!州?(立)?(大学|理工|学院|仪器|扑克))`);

/** Does the user say that `city` is in this state? As "City, ST" or "City, State", or in Chinese beside the city. A state
 *  named elsewhere (another city's, or "University of Washington") says nothing about this city. */
export function stateSaid(code, city, raw) {
  const text = plain(raw);
  const [en] = STATE_NAMES[code];
  const names = code === "DC" ? ["D.C.", "District of Columbia"] : [en];
  for (const { at, end } of after(city, text)) {
    const rest = text.slice(end);
    if (new RegExp(`^\\s*[,，(（]?\\s*${code.split("").join("\\.?")}(?![A-Za-z])`).test(rest)) return true;
    if (!WORDS.has(code) && new RegExp(`^\\s*[,，(（]\\s*${code}(?![A-Za-z])`, "i").test(rest)) return true;
    if (names.some((n) => new RegExp(`^\\s*[,，(（]?\\s*${esc(n)}(?![A-Za-z])`, "i").test(rest))) return true;
    const near = raw.length === text.length ? raw.slice(Math.max(0, at - 14), end + 14) : raw;
    if (zhState(code).test(near)) return true;
  }
  for (const zh of inChinese(city)) for (const { at, end } of zhAt(zh, raw))
    if (zhState(code).test(raw.slice(Math.max(0, at - 8), end + 8)) || new RegExp(`^\\s*[,，(（]?\\s*${code}(?![A-Za-z])`).test(raw.slice(end))) return true;
  return [...shortForms(text)].some((x) => x.toLowerCase() === `${plain(city).trim().toLowerCase()}, ${code.toLowerCase()}`);
}

const COUNTRY = /^(us|usa|u\.s\.|u\.s\.a\.|united states( of america)?)$/i;
const COUNTRY_SAID = /\b(US|USA|United States)\b|U\.S\.|美国/;

/** A location cut into what it says: ["Seattle", "WA"], ["Seattle", "Remote"]. */
function partsOf(loc) {
  const s = plain(loc).replace(/[()（）]/g, ",").replace(/^(.*[^\s,])\s+([A-Z]{2})\s*$/, (m, c, st) => (STATE_NAMES[st] ? `${c}, ${st}` : m));
  return s.split(/\s*[,，/|;]\s*/).map((x) => x.trim()).filter(Boolean);
}

/** A location against the user's own words (`raw`, as written). kept: the part of it they said ("Seattle" of "Seattle,
 *  WA"), or null when not even the city is theirs. extra: the parts they did not say. A city told in Chinese is looked up in the
 *  city table; one the table does not have ("Shanghai" for 上海) is kept for the reviewer, who can read both: nobody here can
 *  tell that the user did not say it. */
export function placeAsTold(loc, raw) {
  const parts = partsOf(loc);
  if (!parts.length) return { kept: null, extra: [] };
  const text = plain(raw);
  const remote = (p) => /^(remote|hybrid)$/i.test(p) && (after(p, text).length > 0 || /远程/.test(raw));
  const named = (p) => remote(p) || after(p, text).length > 0 || [...shortForms(text)].some((x) => x.split(", ")[0].toLowerCase() === p.toLowerCase())
    || inChinese(p).some((zh) => zhAt(zh, raw).length > 0) || (/^china$/i.test(p) && /中国/.test(raw));
  const city = parts[0];
  const unknown = !named(city) && HAN.test(raw) && /^[A-Z][A-Za-z.' -]+$/.test(city) && !/^(remote|hybrid)$/i.test(city) && !inChinese(city).length && !stateCode(city) && !COUNTRY.test(city);
  if (!named(city) && !unknown) return { kept: null, extra: parts };
  const said = (p, i) => {
    if (i === 0) return true;
    if (COUNTRY.test(p)) return COUNTRY_SAID.test(raw);
    const st = stateCode(p);
    return st ? stateSaid(st, parts[i - 1], raw) || (i > 1 && stateSaid(st, city, raw)) || (unknown && zhState(st).test(raw)) : named(p);
  };
  const extra = parts.filter((p, i) => !said(p, i));
  return { kept: extra.length ? parts.filter((p, i) => said(p, i)).join(", ") : String(loc).trim(), extra };
}

// What stands right behind a name in a statement ("Analyst at Acme in Seattle", "Acme, Seattle, WA", "Analyst in Seattle at Acme"), and a
// sentence that says it outright. A place anywhere else ("serving clients in Boston, MA") is mentioned, not where the work was.
const LEAD = /^\s*(?:[,(–—-]\s*)?(?:(?:based|located)\s+)?(?:(?:in|at)\s+)?/;
const OUTRIGHT = /(?:^|[.;]\s+)(?:I\s+)?(?:was\s+)?(?:worked|based|located)\s+in\s+/g;
const OVER = /^\)?\s*(?:$|[.,;:()–—-]|(?:at|with|from|since|for|during|until|in|as|and)\b|\d)/;
const behindNames = (text, names) => [...names.flatMap((n) => after(n, text)).map(({ end }) => text.slice(end).replace(LEAD, "")), ...[...text.matchAll(OUTRIGHT)].map((m) => text.slice(m.index + m[0].length))];
/** Does the statement itself call this the place of the work or the school? names: the employer or school, and the title. */
export const isWorkplace = (loc, statement, names) => { const l = plain(loc).trim(); return !!l && behindNames(plain(statement), names.filter(Boolean)).some((s) => s.startsWith(l) && OVER.test(s.slice(l.length))); };
/** The place it calls so, as "City, ST"; null when there is none. */
export function workplaceOf(statement, names) {
  for (const s of behindNames(plain(statement), names.filter(Boolean))) {
    const m = /^((?:[A-Z][A-Za-z.'-]+ ){0,2}[A-Z][A-Za-z.'-]+),\s?([A-Z]{2})(?![A-Za-z])/.exec(s);
    if (m && STATE_NAMES[m[2]] && OVER.test(s.slice(m[0].length)) && !/\b(University|College|Institute|School|Inc|Lab|Center|Department)\b/.test(m[1])) return `${m[1]}, ${m[2]}`;
  }
  return null;
}

const STATES = Object.entries(STATE_NAMES).flatMap(([code, [en]]) => (code === "DC" ? ["DC", "D\\.C\\."] : [code, esc(en)])).sort((a, b) => b.length - a.length).join("|");
const IN_TEXT = new RegExp(`\\b([A-Z][A-Za-z.'-]*(?: [A-Z][A-Za-z.'-]*){0,3}),? \\(?(${STATES})(?![A-Za-z])`, "g");
// "in Business Analytics, MS": a degree as often as a state. Only a city the user named is read as a place here.
const DEGREES = new Set(["MS", "MA", "BA", "MD"]);
/** The places in a sentence that say more than the user did: "Seattle, WA" when they wrote only "Seattle". */
export function placesBeyond(said, raw) {
  const out = [];
  for (const m of plain(said).matchAll(IN_TEXT)) {
    const code = stateCode(m[2]);
    if (!code) continue;
    // the words before the state may begin with more than the city ("Managers In Seattle")
    const words = m[1].split(" ");
    const cities = words.map((_, i) => words.slice(i).join(" "));
    if (cities.some((c) => stateSaid(code, c, raw))) continue;
    // "Excel, OR tools": the everyday word, unless there is such a city
    const rest = plain(said).slice(m.index + m[0].length);
    if (WORDS.has(m[2]) && /^\s+(?!(?:in|at|from|for|to|with|and|on|by|near|since)\b)[a-z]/.test(rest) && !cities.some((c) => cityKnown(`${c}, ${code}`))) continue;
    const city = cities.find((c) => after(c, plain(raw)).length > 0 || inChinese(c).some((zh) => zhAt(zh, raw).length > 0));
    if (!city && HAN.test(raw) && !inChinese(m[1]).length) continue;   // a city told in Chinese that the table does not have: the reviewer's
    const comma = m[0].includes(",");
    const placed = /\b(in|at|from|near|based in|across)\s+$/i.test(plain(said).slice(0, m.index));
    if (city ? comma || placed : comma && placed && !DEGREES.has(code)) out.push({ city: city ?? m[1], state: m[2], text: m[0].replace("(", "") });
  }
  return out;
}
