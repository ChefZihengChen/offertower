// Every job's cities and states are brought in line with its board_location at start-up (jobs stored before the `cities`
// column, or before the rule "the location text decides the states when it names anything"). Safe to run again: a job
// is written only when its cities or states would change, so the second run writes nothing. Every start parses every
// job's text once (a quick pass, no write when nothing changed). `db` has query(sql, params) -> rows. Never throws:
// a failure is logged and the app starts anyway.
import { placesForJob } from "./place-core.mjs";

const PAGE = 1000;
const same = (a, b) => JSON.stringify([...(a ?? [])].sort()) === JSON.stringify([...(b ?? [])].sort());

/** Returns the number of jobs updated. */
export async function backfillCities(db, log = console.error) {
  let updated = 0;
  try {
    let after = "";
    for (;;) {
      const rows = await db.query(
        `select job_key, board_location, cities, states from public.jobs
          where board_location <> '' and job_key > $1 order by job_key limit ${PAGE}`, [after]);
      if (!rows.length) break;
      after = rows[rows.length - 1].job_key;
      const changes = [];
      for (const r of rows) {
        const w = placesForJob(r.board_location, r.states ?? []);
        if (JSON.stringify(w.cities) !== JSON.stringify(r.cities ?? []) || !same(w.states, r.states)) changes.push({ k: r.job_key, c: w.cities, s: w.states });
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
