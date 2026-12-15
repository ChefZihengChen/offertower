// Jobs stored before the `cities` column existed get their cities (and the states of those cities) from board_location,
// once at start-up. Safe to run again: it only reads jobs with no cities and a location text, and writes only where
// the text yields something. A job whose text names no city is looked at again each start (a quick parse, no write).
// `db` has query(sql, params) -> rows. Never throws: a failure is logged and the app starts anyway.
import { placesForJob } from "./place-core.mjs";

const PAGE = 1000;

/** Returns the number of jobs updated. */
export async function backfillCities(db, log = console.error) {
  let updated = 0;
  try {
    let after = "";
    for (;;) {
      const rows = await db.query(
        `select job_key, board_location, states from public.jobs
          where cities = '{}' and board_location <> '' and job_key > $1 order by job_key limit ${PAGE}`, [after]);
      if (!rows.length) break;
      after = rows[rows.length - 1].job_key;
      const changes = [];
      for (const r of rows) {
        const w = placesForJob(r.board_location, r.states ?? []);
        if (w.cities.length || w.states.length !== (r.states ?? []).length) changes.push({ k: r.job_key, c: w.cities, s: w.states });
      }
      if (changes.length) {
        await db.query(
          `update public.jobs j set cities = v.c, states = v.s
             from jsonb_to_recordset($1::jsonb) as v(k text, c text[], s text[]) where j.job_key = v.k`, [JSON.stringify(changes)]);
        updated += changes.length;
      }
      if (rows.length < PAGE) break;
    }
  } catch (e) {
    log("[open-jobhunt] could not fill the cities of older jobs (they stay as they are)", e);
  }
  return updated;
}
