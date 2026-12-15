// Places in job postings, for the browser and the server alike: no database or server-only import here (TodayView uses
// placeText). The rules and the city table are in place-core.mjs; the SQL side (suggestions, start-up backfill) is in
// place-search-core.mjs and cities-backfill.mjs.
export { parsePlaces, placeText, placesForJob, cleanLocation, stateName, STATE_NAMES } from "./place-core.mjs";
export type { Parsed as ParsedPlaces } from "./place-core.mjs";
