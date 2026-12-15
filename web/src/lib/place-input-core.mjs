// What a typed place means: ONE reading, used by the search page (Enter) and by the place box's suggestions, so the first
// suggestion is always the place Enter searches. Server side (it knows the city table).
import { aliasCity, canonicalCity, cityKnown } from "./place-core.mjs";
import { isRegion, regionFromText } from "./place-region-core.mjs";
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
  if (alias) return { kind: "city", value: alias, alias: true };
  // "Chicago, IL", "chicago, illinois", "Newark (NJ)": a city and its state, written the way the jobs have it
  const m = /^(.{1,50}?)\s*(?:,\s*|\()([A-Za-z .]{2,20})\)?$/.exec(text);
  const inState = m ? stateFromText(m[2]) : null;
  if (m && inState) return { kind: "city", value: canonicalCity(m[1], inState), state: inState };
  // "Austin TX", "chicago illinois": no comma, so only a city the table has in that state
  const words = text.split(/\s+/);
  for (let n = 1; n <= 3 && n < words.length; n++) {
    const st = stateFromText(words.slice(-n).join(" "));
    if (!st) continue;
    const v = canonicalCity(words.slice(0, -n).join(" "), st);
    if (cityKnown(v)) return { kind: "city", value: v, state: st };
  }
  return { kind: "none", value: "" };
}
