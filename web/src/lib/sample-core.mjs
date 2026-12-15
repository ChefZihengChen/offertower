// The fictional sample jobs (shared/sample/*.v1.jsonl.gz) go into an empty database, so a new user sees cards on the
// first open. Plain JavaScript so the tests (web/scripts) can run the same code. The dates in the files are shifted so
// the newest job was first seen today. Nothing here reaches the network.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { placesForJob } from "./place-core.mjs";

/** Lines of a gzipped JSON Lines file. */
export function readJsonl(file) {
  return zlib.gunzipSync(fs.readFileSync(file)).toString("utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
}

const DAY = 86400000;
const iso = (d) => d.toISOString().slice(0, 10);
const shift = (s, days) => (typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) ? iso(new Date(Date.parse(s + "T00:00:00Z") + days * DAY)) : s);

/** Today on this computer as YYYY-MM-DD. */
export function localToday(now = new Date()) {
  const y = now.getFullYear(), m = String(now.getMonth() + 1).padStart(2, "0"), d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** The sample rows with dates moved so the newest first_seen is `today`. */
export function loadSample(dir, today = localToday()) {
  const jobs = readJsonl(path.join(dir, "jobs.v1.jsonl.gz"));
  const employers = readJsonl(path.join(dir, "employers.v1.jsonl.gz"));
  const newest = jobs.reduce((m, j) => (j.first_seen > m ? j.first_seen : m), "");
  const days = Math.round((Date.parse(today + "T00:00:00Z") - Date.parse(newest + "T00:00:00Z")) / DAY);
  for (const j of jobs) for (const k of ["first_seen", "posted", "closed_on"]) if (j[k]) j[k] = shift(j[k], days);
  return { jobs, employers, days };
}

/**
 * Import the sample when the jobs table is empty. `db` has query(sql, params) -> rows and exec(sql).
 * Returns the number of jobs imported (0 when there were jobs already or no sample files).
 */
export async function importSampleIfEmpty(db, dir, today = localToday()) {
  const [{ any }] = await db.query("select exists (select 1 from public.jobs) as any");
  if (any) return 0;
  if (!["jobs", "employers"].every((n) => fs.existsSync(path.join(dir, `${n}.v1.jsonl.gz`)))) return 0;
  const { jobs, employers } = loadSample(dir, today);
  const cols = async (table) => new Set((await db.query(
    "select column_name from information_schema.columns where table_schema = 'public' and table_name = $1", [table])).map((r) => r.column_name));
  const jobCols = await cols("jobs"), empCols = await cols("employers");
  const pick = (rows, have) => [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => have.has(k));
  const insert = async (table, rows, have) => {
    const c = pick(rows, have).map((k) => `"${k}"`).join(", ");
    await db.query(`insert into public.${table} (${c}) select ${c} from jsonb_populate_recordset(null::public.${table}, $1::jsonb)
                    on conflict do nothing`, [JSON.stringify(rows)]);
  };
  await db.exec("begin");
  try {
    await insert("employers", employers.map((e) => { const r = { ...e }; delete r.aliases; return r; }), empCols);
    const aliases = employers.flatMap((e) => (e.aliases ?? []).map((alias) => ({ alias, employer_id: e.employer_id, method: "exact" })));
    if (aliases.length) await insert("employer_aliases", aliases, new Set(["alias", "employer_id", "method"]));
    await insert("jobs", jobs.map((j) => ({ ...j, ...placesForJob(j.board_location, j.states), job_keys: j.job_keys ?? [j.job_key], function_also: j.function_also ?? [] })), jobCols);
    await db.exec("commit");
  } catch (e) {
    await db.exec("rollback");
    throw e;
  }
  return jobs.length;
}
