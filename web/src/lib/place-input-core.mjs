// What a typed place means: ONE reading, used by the search page (Enter) and by the place box's suggestions, so the first
// suggestion is always the place Enter searches. Server side (it knows the city table).
import { aliasCity, bareCityOf, canonicalCity, cityKnown, normKey } from "./place-core.mjs";
import { isRegion, REGIONS, regionFromText } from "./place-region-core.mjs";
import { STATE_NAMES, stateFromText, stateLabel } from "./place-text.mjs";

// A state code that is also a short form of a city in another state: "LA" typed by hand is Los Angeles (in any capitals).
// Louisiana picked from the list is sent as "Louisiana (LA)", so the two differ in the URL (placeParam below).
const collides = (code) => { const a = aliasCity(String(code).toLowerCase()); return !!a && !a.endsWith(`, ${String(code).toUpperCase()}`); };
/** What goes in /search?place= for a place value: the value itself, except a state whose code collides ("LA" -> "Louisiana (LA)"). */
export const placeParam = (value) => (STATE_NAMES[value] && collides(value) ? stateLabel(value) : value);
/** The English name of a state whose code collides (to type into the suggestions), else the value. */
export const placeQuery = (value) => (STATE_NAMES[value] && collides(value) ? STATE_NAMES[value][0] : value);

/**
 * Read typed text. Returns { kind, value }:
 *   "any"     nothing typed (or "anywhere")
 *   "state"   value "NJ"          "nj", "New Jersey", "New Jersey (NJ)", "新泽西"
 *   "remote"  value "remote"
 *   "region"  value "bay-area"
 *   "city"    value "Chicago, IL" "chicago, il", "Chicago, Illinois", "Austin TX", "boston ma", "Newark (NJ)", a short form ("sf");
 *                                 alias: true for a short form
 *   "none"    anything else: the suggestions decide
 * "Austin TX" without a comma is read only when the city table has that city in that state; "new york" and "washington"
 * stay what they are (states).
 */
export function readPlaceText(raw) {
  const text = String(raw ?? "").trim().slice(0, 60), lq = text.toLowerCase();
  if (!text || lq === "anywhere") return { kind: "any", value: "" };
  if (STATE_NAMES[text] && !collides(text)) return { kind: "state", value: text };
  if (lq === "remote" || text === "远程") return { kind: "remote", value: "remote" };
  if (isRegion(text)) return { kind: "region", value: text };
  const region = regionFromText(text);
  if (region) return { kind: "region", value: region };
  const alias = aliasCity(text);                                       // "la" is Los Angeles, "sf" San Francisco
  // two letters that are a short form of a city in another state ("la") are the city; "dc" is the state
  if (alias && /^[A-Za-z]{2}$/.test(text) && !alias.endsWith(`, ${text.toUpperCase()}`)) return { kind: "city", value: alias, alias: true };
  const state = stateFromText(text);
  if (state) return { kind: "state", value: state };
  // a short form is a guess ("sf" -> San Francisco, CA); the city written out ("New York, NY") is not
  if (alias === "Washington, DC") return { kind: "state", value: "DC" };   // the district is a state here, however it is written
  if (alias) return { kind: "city", value: alias, alias: normKey(text) !== normKey(alias), ...(normKey(text) === normKey(alias) ? { state: alias.slice(-2) } : {}) };
  // "Bay Area, CA", "SF Bay Area, CA": the region, with its state; "Remote, CA": remote
  const tail = /^(.{1,40}?)\s*(?:,\s*|\()\s*([A-Za-z .]{2,20}?)\s*\)?$/.exec(text);
  if (tail) {
    const head = regionFromText(tail[1]);
    if (head && stateFromText(tail[2]) === REGIONS[head].state) return { kind: "region", value: head };
    if ((tail[1].toLowerCase() === "remote" || tail[1] === "远程") && stateFromText(tail[2])) return { kind: "remote", value: "remote" };
  }
  // "Chicago, IL", "chicago, illinois", "Newark (NJ)": a city and its state, written the way the jobs have it
  const m = /^(.{1,50}?)\s*(?:,\s*|\()([A-Za-z .]{2,20})\)?$/.exec(text);
  const inState = m ? stateFromText(m[2]) : null;
  if (m && inState) {
    const v = canonicalCity(m[1], inState);
    return v === "Washington, DC" ? { kind: "state", value: "DC" } : { kind: "city", value: v, state: inState };
  }
  // "Austin TX", "chicago illinois": no comma. A city the table has in that state is read; one it does not have is only
  // `loose` (the suggestions look for it among the jobs)
  const words = text.split(/\s+/);
  let loose = "";
  for (let n = 1; n <= 3 && n < words.length; n++) {
    const st = stateFromText(words.slice(-n).join(" "));
    if (!st) continue;
    const v = canonicalCity(words.slice(0, -n).join(" "), st);
    if (v === "Washington, DC") return { kind: "state", value: "DC" };
    if (cityKnown(v)) return { kind: "city", value: v, state: st };
    loose ||= v;
  }
  // a city name alone that the table knows ("san jose"): when no job is there, the page can say so
  const bare = bareCityOf(text);
  return { kind: "none", value: "", ...(loose ? { loose } : {}), ...(bare ? { bare } : {}) };
}
