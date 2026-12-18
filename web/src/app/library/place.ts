import "server-only";
import { q } from "@/lib/db";
import type { Locale } from "@/lib/i18n";
import { IN_US_SQL } from "@/lib/match";
import { cityKnown } from "@/lib/place-core.mjs";
import { readPlaceText } from "@/lib/place-input-core.mjs";
import { STATE_NAMES, stateLabel } from "@/lib/place";
import { isRegion, regionLabel } from "@/lib/place-region-core.mjs";
import { placeSuggestions } from "@/lib/place-search-core.mjs";

// The place box sends a suggestion's value ("CA", "remote", "Chicago, IL", "any") or, when nothing was picked, what was typed
// ("chicago", "加州", "Chic"). Typed text is read here (as the old search page did): a state or "remote" by name, else the
// suggestion that is the same place ("chicago" is "Chicago, IL"), else the first suggestion with a note saying so, else any
// place with a note. "" is the profile's places (the library's default); "any" is anywhere.
export type Resolved = { value: string; label: string; note?: "guessed" | "unknown" | "nocity" | "nojobs"; state?: string };

// States are written in English in both languages ("New Jersey (NJ)"), like the cities.
export const placeLabel = (value: string, locale: Locale) =>
  value === "any" ? (locale === "zh" ? "不限地点" : "Anywhere")
    : value === "remote" ? (locale === "zh" ? "远程" : "Remote") : isRegion(value) ? regionLabel(value) : STATE_NAMES[value] ? stateLabel(value) : value;

export async function resolvePlace(raw: string, locale: Locale): Promise<Resolved> {
  const text = raw.trim().slice(0, 60);
  if (!text) return { value: "", label: "" };
  if (text.toLowerCase() === "any") return { value: "any", label: placeLabel("any", locale) };
  // the one reading of typed text, shared with the place box's suggestions (lib/place-input-core.mjs)
  const read = readPlaceText(text);
  if (read.kind === "any") return { value: "any", label: placeLabel("any", locale) };
  if (read.kind === "city" && !read.alias) {
    let v = read.value;
    // a city the table lacks is matched to the way the jobs write it, in any capitals ("burlington, ma" is "Burlington, MA")
    if (!cityKnown(v)) {
      const spelled = await q(`select c from jobs j, unnest(j.cities) c where j.status = 'open' and ${IN_US_SQL} and lower(c) = lower($1) limit 1`, [v]);
      if (spelled[0]) v = String(spelled[0].c);
    }
    // a city with no open job: say so, with the way out to the whole state
    const has = (await q(`select 1 from jobs j where j.status = 'open' and ${IN_US_SQL} and j.cities @> array[$1]::text[] limit 1`, [v])).length > 0;
    if (has) return { value: v, label: v };
    return { value: v, label: v, note: cityKnown(v) ? "nojobs" : "nocity", state: v.slice(-2) };
  }
  if (read.kind === "city") return { value: read.value, label: read.value, note: "guessed" };   // a short form: "sf"
  if (read.kind !== "none") return { value: read.value, label: placeLabel(read.value, locale) };
  let hits: { value: string; label: string }[] = [];
  try { hits = await placeSuggestions({ query: (s, p) => q(s, p) }, text, locale, { inUsSql: IN_US_SQL }); } catch (e) { console.error("place suggestions failed", e); }
  // the first suggestion is what the box shows first, so it is what Enter searches
  if (hits[0]) {
    const flat = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");   // "burlington ma" is "Burlington, MA"
    const same = [hits[0].value, hits[0].label, hits[0].value.split(",")[0]].some((x) => flat(x) === flat(text));
    const v = readPlaceText(hits[0].value).value || hits[0].value;   // "Louisiana (LA)" is searched as the state code
    return { value: v, label: placeLabel(v, locale), ...(same ? {} : { note: "guessed" as const }) };
  }
  // a city the table knows ("san jose", "virginia beach") with no job now: say so, not "not recognized"
  if (read.bare) return { value: read.bare, label: read.bare, note: "nojobs", state: read.bare.slice(-2) };
  // not a place: anywhere, said under the filters
  return { value: "any", label: text, note: "unknown" };
}
