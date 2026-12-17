// A place on the resume may say less than the user wrote, never more: "Seattle" in the facts is printed "Seattle", not
// "Seattle, WA", even though everyone knows where it is. WA and Washington are the same state. The names of the states
// and the short forms of cities (NYC, SF) are the ones the job places use (place-text.mjs). No other imports, so a plain
// Node test can load it.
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

/** Does the user say that `city` is in this state? As "City, ST" or "City, State", or in Chinese beside the city. A state
 *  named elsewhere (another city's, or "University of Washington") says nothing about this city. */
export function stateSaid(code, city, raw) {
  const text = plain(raw);
  const [en, zh] = STATE_NAMES[code];
  const names = code === "DC" ? ["D.C.", "District of Columbia"] : [en];
  for (const { at, end } of after(city, text)) {
    const rest = text.slice(end);
    if (new RegExp(`^\\s*[,，(（]?\\s*${code.split("").join("\\.?")}(?![A-Za-z])`).test(rest)) return true;
    if (!WORDS.has(code) && new RegExp(`^\\s*[,，(（]\\s*${code}(?![A-Za-z])`, "i").test(rest)) return true;
    if (names.some((n) => new RegExp(`^\\s*[,，(（]?\\s*${esc(n)}(?![A-Za-z])`, "i").test(rest))) return true;
    const near = raw.length === text.length ? raw.slice(Math.max(0, at - 14), end + 14) : raw;
    if (new RegExp(`${esc(zh)}(?!州?(立)?(大学|理工|学院|仪器|扑克))`).test(near)) return true;
  }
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
 *  WA"), or null when not even the city is theirs. extra: the parts they did not say. */
export function placeAsTold(loc, raw) {
  const parts = partsOf(loc);
  if (!parts.length) return { kept: null, extra: [] };
  const text = plain(raw);
  const remote = (p) => /^(remote|hybrid)$/i.test(p) && (after(p, text).length > 0 || /远程/.test(raw));
  const named = (p) => remote(p) || after(p, text).length > 0 || [...shortForms(text)].some((x) => x.split(", ")[0].toLowerCase() === p.toLowerCase());
  const city = parts[0];
  if (!named(city)) return { kept: null, extra: parts };
  const said = (p, i) => {
    if (i === 0) return true;
    if (COUNTRY.test(p)) return COUNTRY_SAID.test(raw);
    const st = stateCode(p);
    return st ? stateSaid(st, parts[i - 1], raw) || (i > 1 && stateSaid(st, city, raw)) : named(p);
  };
  const extra = parts.filter((p, i) => !said(p, i));
  return { kept: extra.length ? parts.filter((p, i) => said(p, i)).join(", ") : String(loc).trim(), extra };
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
    const city = cities.find((c) => after(c, plain(raw)).length > 0);
    const comma = m[0].includes(",");
    const placed = /\b(in|at|from|near|based in|across)\s+$/i.test(plain(said).slice(0, m.index));
    if (city ? comma || placed : comma && placed && !DEGREES.has(code)) out.push({ city: city ?? m[1], state: m[2], text: m[0].replace("(", "") });
  }
  return out;
}
