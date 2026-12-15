// Regions: a named set of cities that is more than a state and less than "anywhere" (shared/us-regions.json, built from the
// Census by tools/build-us-cities.mjs; today only the SF Bay Area). Server side only: the city lists stay out of the browser.
// One SQL condition (regionWhere) is the definition of "a job in the region", used by the search and by the place box's
// counts, so the number in the box is the number the search shows.
import data from "../../../shared/us-regions.json" with { type: "json" };
import { normKey } from "./place-core.mjs";

export const REGIONS = data.regions;
export const isRegion = (v) => typeof v === "string" && Object.hasOwn(REGIONS, v);
export const regionLabel = (id) => REGIONS[id].label;
export const regionZh = (id) => REGIONS[id].zh;

/**
 * A job is in the region when any of its cities is in the list, or its own text says the region ("SF Bay Area") and
 * its states include the region's state. Other bays are taken out of the text first ("Tampa Bay Area", "Green Bay Area",
 * "Monterey Bay Area"), so "SF Bay Area; Tampa, FL" is in and "Green Bay Area; Los Angeles, CA" is not. `arg(value)` adds a bound parameter and returns its
 * placeholder; `alias` is the jobs table's alias in the query.
 */
export function regionWhere(id, alias, arg) {
  const r = REGIONS[id];
  return `(${alias}.cities && ${arg(r.cities)}::text[] or (regexp_replace(${alias}.board_location, ${arg(r.textStrip)}, ' ', 'gi') ~* ${arg(r.textMatch)}`
    + ` and ${alias}.states && array[${arg(r.state)}]::text[]))`;
}

/** The region a whole text names ("SF Bay Area", "bay-area", "湾区"), or null. */
export function regionFromText(text) {
  const t = String(text ?? "").trim(), k = normKey(t);
  if (isRegion(t)) return t;
  for (const [id, r] of Object.entries(REGIONS)) {
    if (k && (normKey(r.label) === k || r.aliases.some((a) => normKey(a) === k))) return id;
    if (t && (r.zh === t || r.zhAliases.includes(t))) return id;
  }
  return null;
}

/**
 * What the user has typed so far, read as a region: { id, explicit } or null. explicit: they are asking for the region
 * ("bay area", "sf bay", "湾区"): it goes first. Otherwise ("sf", "san francisco", "旧金山") the region is only related to
 * the city they may mean, and follows it.
 */
export function regionTyped(typed) {
  const t = String(typed ?? "").trim(), k = normKey(t);
  if (!k && !t) return null;
  for (const [id, r] of Object.entries(REGIONS)) {
    const cityLike = k === "sf" || (k.length >= 5 && "san francisco".startsWith(k)) || (t.length >= 2 && "旧金山".startsWith(t)) || t === "三藩市";
    if (cityLike) return { id, explicit: false };
    // "san", "san francisco" are the start of a city's name, not a request for the region
    if (k.length >= 3 && !"san francisco".startsWith(k) && r.aliases.some((a) => normKey(a).startsWith(k))) return { id, explicit: true };
    if (t.includes("湾") && r.zhAliases.some((z) => z.startsWith(t))) return { id, explicit: true };
  }
  return null;
}

/** The cities of a job with those in the region first (the order inside each part is kept). */
export function regionCitiesFirst(id, cities) {
  const inside = new Set(REGIONS[id].cities);
  const list = cities ?? [];
  return [...list.filter((c) => inside.has(c)), ...list.filter((c) => !inside.has(c))];
}
