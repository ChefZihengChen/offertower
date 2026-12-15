// What the browser needs about places: state names and placeText. No database and no city table (place-text.mjs): the city
// table and the parser are server-side, in place-core.mjs; the SQL side (suggestions, start-up backfill) is in
// place-search-core.mjs and cities-backfill.mjs; regions (the Bay Area) are in place-region-core.mjs.
export { placeText, cleanLocation, stateName, stateZh, stateLabel, stateFromText, STATE_NAMES } from "./place-text.mjs";
