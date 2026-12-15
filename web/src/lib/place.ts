// What the browser needs about places: state names and placeText. No database and no city table (place-text.mjs): the city
// table and the parser are server-side, in place-core.mjs; the SQL side (suggestions, start-up backfill) is in
// place-search-core.mjs and cities-backfill.mjs.
export { placeText, cleanLocation, stateName, STATE_NAMES } from "./place-text.mjs";
