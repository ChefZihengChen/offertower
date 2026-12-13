// Real jobs from the pipeline on this computer (pipeline/run.py writes pipeline/out/jobs.v1.jsonl.gz and
// employers.v1.jsonl.gz, format shared/schema/*.v1.json) go into the job table. Plain JavaScript so the tests
// (web/scripts) run the same code. The file is read line by line, never whole, and written in batches: a full run is
// tens of thousands of jobs. Every batch is an upsert by key, so an import that stops half way is simply run again.
//
// Rules (docs: spec 2026-12-12 岗位抓取与插件, work order for the web app):
// - employers first (upsert by employer_id), their aliases into employer_aliases;
// - jobs by job_key: a new key is inserted, a known one updated; job_key never changes. Closed jobs are written too,
//   so a card still opens. Jobs in the table that the file no longer lists are left alone (the pipeline marks them
//   closed itself and keeps them in the file for 14 days).
// - once real jobs are in, the fictional sample jobs go, except those a card points at.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

export const BATCH = 500;

/**
 * Each JSON object of a gzipped JSON Lines file, read as a stream. Lines end at "\n" only: node:readline would also
 * break at U+2028 / U+2029, which JSON writers leave unescaped inside strings (job postings have them).
 */
export async function* streamJsonl(file) {
  const input = fs.createReadStream(file).pipe(zlib.createGunzip());
  input.setEncoding("utf8");
  let rest = "", n = 0;
  const parse = (line) => {
    n++;
    if (!line.trim()) return undefined;
    try {
      return JSON.parse(line);
    } catch {
      throw new Error(`line ${n} of ${path.basename(file)} is not JSON`);
    }
  };
  for await (const chunk of input) {
    rest += chunk;
    let i;
    while ((i = rest.indexOf("\n")) >= 0) {
      const v = parse(rest.slice(0, i));
      rest = rest.slice(i + 1);
      if (v !== undefined) yield v;
    }
  }
  const v = parse(rest);
  if (v !== undefined) yield v;
}

/**
 * Which file to read, from a path the caller gave relative to the repository root. Only a file inside the repository
 * whose name ends in .v1.jsonl.gz; symbolic links are followed first, so a link cannot lead outside.
 * Returns { jobs, employers } (employers: the employers file next to it, or null) or { error }.
 */
export function resolveImport(root, rel) {
  if (typeof rel !== "string" || !rel.trim() || rel.length > 400 || path.isAbsolute(rel) || rel.includes("\0"))
    return { error: "bad_path" };
  let realRoot, file;
  try {
    realRoot = fs.realpathSync(root);
    file = fs.realpathSync(path.resolve(root, rel));
  } catch {
    return { error: "no_file" };
  }
  if (!file.startsWith(realRoot + path.sep)) return { error: "outside_repo" };
  if (!/^jobs[\w.-]*\.v1\.jsonl\.gz$/.test(path.basename(file))) return { error: "bad_name" };
  if (!fs.statSync(file).isFile()) return { error: "no_file" };
  // the employers file next to it, under the same rule (a link out of the project is not followed)
  let emp = null;
  try {
    const e = fs.realpathSync(path.join(path.dirname(file), "employers.v1.jsonl.gz"));
    if (e.startsWith(realRoot + path.sep) && fs.statSync(e).isFile()) emp = e;
  } catch { /* none */ }
  return { jobs: file, employers: emp };
}

const columns = async (db, table) => new Set((await db.query(
  "select column_name from information_schema.columns where table_schema = 'public' and table_name = $1", [table])).map((r) => r.column_name));

/** Upsert rows (only the columns the table has). Returns how many rows were inserted and updated. */
async function upsert(db, table, key, rows, have, extraWhere = "") {
  if (!rows.length) return { inserted: 0, updated: 0 };
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((k) => have.has(k));
  const c = cols.map((k) => `"${k}"`).join(", ");
  const set = cols.filter((k) => k !== key).map((k) => `"${k}" = excluded."${k}"`);
  if (have.has("updated_at") && !cols.includes("updated_at")) set.push("updated_at = now()");
  // new rows are counted from the table size: "xmax = 0" is not a reliable sign of an insert (a row locked by a
  // foreign-key check has an xmax too). One connection writes, so nothing else changes the count meanwhile.
  const size = async () => Number((await db.query(`select count(*)::int as n from public.${table}`))[0].n);
  const before = await size();
  const res = await db.query(
    `insert into public.${table} (${c})
     select ${c} from jsonb_populate_recordset(null::public.${table}, $1::jsonb) r ${extraWhere}
     on conflict ("${key}") do ${set.length ? `update set ${set.join(", ")}` : "nothing"}
     returning 1 as done`, [JSON.stringify(rows)]);
  const inserted = (await size()) - before;
  return { inserted, updated: res.length - inserted };
}

/** Last row wins when a batch names the same key twice (Postgres refuses to update one row twice in a statement). */
const lastByKey = (rows, key) => [...new Map(rows.map((r) => [r[key], r])).values()];

/**
 * Import a jobs file (and its employers file). `db` has query(sql, params) -> rows and exec(sql).
 * Returns { imported, updated, closed, skipped, employers, samples_removed }.
 */
export async function importJobs(db, { jobs: jobsFile, employers: employersFile }, { sampleDir = null } = {}) {
  const out = { imported: 0, updated: 0, closed: 0, skipped: 0, employers: 0, samples_removed: 0 };
  // employers first: jobs point at them
  if (employersFile) {
    const have = await columns(db, "employers");
    const aliasCols = new Set(["alias", "employer_id", "method"]);
    let batch = [];
    const flush = async () => {
      const rows = lastByKey(batch, "employer_id");
      const r = await upsert(db, "employers", "employer_id", rows.map((e) => { const x = { ...e }; delete x.aliases; return x; }), have);
      out.employers += r.inserted + r.updated;
      const aliases = lastByKey(rows.flatMap((e) => (Array.isArray(e.aliases) ? e.aliases : [])
        .filter((a) => typeof a === "string" && a).map((alias) => ({ alias, employer_id: e.employer_id, method: "exact" }))), "alias");
      await upsert(db, "employer_aliases", "alias", aliases, aliasCols);
      batch = [];
    };
    for await (const e of streamJsonl(employersFile)) {
      if (typeof e?.employer_id !== "string" || !e.employer_id || typeof e.display_name !== "string") continue;
      batch.push(e);
      if (batch.length >= BATCH) await flush();
    }
    if (batch.length) await flush();
  }

  const have = await columns(db, "jobs");
  const known = new Set((await db.query("select employer_id from public.employers")).map((r) => r.employer_id));
  // a row whose group is already held by another job_key would break the unique group_key: it is skipped and counted
  const sameGroupOtherKey = "where not exists (select 1 from public.jobs j where j.group_key = r.group_key and j.job_key <> r.job_key)";
  let batch = [];
  const flush = async () => {
    const rows = lastByKey(batch, "job_key");
    const groups = new Set();
    const keep = rows.filter((j) => (groups.has(j.group_key) ? false : (groups.add(j.group_key), true)));
    const r = await upsert(db, "jobs", "job_key", keep, have, sameGroupOtherKey);
    out.imported += r.inserted;
    out.updated += r.updated;
    out.skipped += batch.length - r.inserted - r.updated;
    out.closed += keep.filter((j) => j.status === "closed").length;
    batch = [];
  };
  for await (const j of streamJsonl(jobsFile)) {
    const ok = typeof j?.job_key === "string" && j.job_key && typeof j.group_key === "string" && j.group_key
      && typeof j.company === "string" && typeof j.title === "string" && typeof j.url === "string" && typeof j.ats === "string"
      && typeof j.first_seen === "string";
    if (!ok || j.ats === "sample") { out.skipped++; continue; }
    batch.push({
      ...j,
      employer_id: known.has(j.employer_id) ? j.employer_id : null,
      job_keys: Array.isArray(j.job_keys) && j.job_keys.length ? j.job_keys : [j.job_key],
      function_also: Array.isArray(j.function_also) ? j.function_also : [],
      status: j.status === "closed" ? "closed" : "open",
    });
    if (batch.length >= BATCH) await flush();
  }
  if (batch.length) await flush();

  // the fictional samples go once real jobs are in; a sample job a card points at stays
  const [{ real }] = await db.query("select exists (select 1 from public.jobs where ats <> 'sample') as real");
  if (real) {
    const gone = await db.query(`delete from public.jobs j where j.ats = 'sample'
      and not exists (select 1 from public.cards c where c.job_key = j.job_key) returning j.job_key`);
    out.samples_removed = gone.length;
    // the sample's fictional employers, once no job points at them
    if (sampleDir && fs.existsSync(path.join(sampleDir, "employers.v1.jsonl.gz"))) {
      const ids = [];
      for await (const e of streamJsonl(path.join(sampleDir, "employers.v1.jsonl.gz"))) if (e?.employer_id) ids.push(e.employer_id);
      if (ids.length) await db.query(`delete from public.employers e where e.employer_id = any($1::text[])
        and e.sources::text ilike '%fictional%'
        and not exists (select 1 from public.jobs j where j.employer_id = e.employer_id)`, [ids]);
    }
  }
  // fresh statistics after a bulk load: without them the planner guesses a few hundred rows for tens of thousands and
  // picks nested loops that make search pages take seconds
  await db.exec("analyze public.jobs; analyze public.employers");
  return out;
}
