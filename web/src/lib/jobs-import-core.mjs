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
// - rows with source = "stapply" (the public data from outside) are written unless refresh_state.extra_choice is 'off' (never
//   asked counts as on) or the user said "not today" (extra_skip_until is still ahead); it is looked at again for every batch,
//   so a switch turned off, or a "not today", while an import runs stops them at the next batch.
// - once real jobs are in, the fictional sample jobs go, except those a card points at.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { placesForJob } from "./place-core.mjs";

export const BATCH = 500;

/** A line longer than this is not a job (the pipeline caps a posting at 16,000 characters): it is skipped. */
export const MAX_LINE = 2_000_000;

/**
 * Each JSON object of a gzipped JSON Lines file, read as a stream. Lines end at "\n" only: node:readline would also
 * break at U+2028 / U+2029, which JSON writers leave unescaped inside strings (job postings have them).
 * A line that is not JSON, or longer than MAX_LINE, goes to onBad({ line, reason }) and reading goes on; without
 * onBad it stops the read. A byte order mark at the start is ignored; bytes that are not UTF-8 become U+FFFD. A file
 * that is not gzip, or that ends half way (a copy cut short), stops the read with a sentence that says so.
 */
export async function* streamJsonl(file, { onBad = null, onBytes = null } = {}) {
  const raw = fs.createReadStream(file);
  if (onBytes) { let n = 0; raw.on("data", (c) => { n += c.length; onBytes(n); }); }   // bytes of the file read so far (the compressed size)
  const input = raw.pipe(zlib.createGunzip());
  input.setEncoding("utf8");
  let rest = "", n = 0, dropping = false;
  const bad = (reason) => {
    if (!onBad) throw new Error(`line ${n} of ${path.basename(file)} ${reason === "too_large" ? "is too long to be a job" : "is not JSON"}`);
    onBad({ line: n, reason });
  };
  const parse = (line) => {
    n++;
    if (n === 1 && line.charCodeAt(0) === 0xfeff) line = line.slice(1);
    if (!line.trim()) return undefined;
    if (line.length > MAX_LINE) return void bad("too_large");
    try {
      return JSON.parse(line);
    } catch {
      return void bad("not_json");
    }
  };
  try {
    for await (const chunk of input) {
      rest += chunk;
      let i;
      while ((i = rest.indexOf("\n")) >= 0) {
        if (dropping) { dropping = false; rest = rest.slice(i + 1); continue; }   // the end of a line already skipped
        const v = parse(rest.slice(0, i));
        rest = rest.slice(i + 1);
        if (v !== undefined) yield v;
      }
      // a line with no end in sight is not kept in memory: it is skipped, up to its end
      if (!dropping && rest.length > MAX_LINE) { n++; bad("too_large"); dropping = true; rest = ""; }
      else if (dropping) rest = "";
    }
  } catch (e) {
    const code = e && e.code;
    if (code === "Z_DATA_ERROR") throw new Error(`${path.basename(file)} is not a gzip file (or is damaged)`);
    if (code === "Z_BUF_ERROR" || /unexpected end of file/i.test(String(e && e.message))) {
      throw new Error(`${path.basename(file)} ends half way (the file was cut short): run python3 pipeline/run.py again`);
    }
    throw e;
  }
  if (!dropping) {
    const v = parse(rest);
    if (v !== undefined) yield v;
  }
}

/** Postgres text cannot hold U+0000: it is taken out of every string, wherever it sits in the row. */
export function noNul(v) {
  if (typeof v === "string") return v.includes("\u0000") ? v.replaceAll("\u0000", "") : v;
  if (Array.isArray(v)) return v.map(noNul);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, noNul(x)]));
  return v;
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
export async function importJobs(db, { jobs: jobsFile, employers: employersFile }, { sampleDir = null, onProgress = null } = {}) {
  const out = { extra_new: 0, extra_skipped: 0, extra_date: null, imported: 0, updated: 0, closed: 0, skipped: 0, employers: 0, samples_removed: 0, bad_lines: 0, bad_examples: [] };
  // a damaged line is skipped and counted; the first few are named so the user can look
  const onBad = ({ line, reason }) => { out.bad_lines++; if (out.bad_examples.length < 5) out.bad_examples.push({ line, reason }); };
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
    for await (const e of streamJsonl(employersFile, { onBad })) {
      if (typeof e?.employer_id !== "string" || !e.employer_id || typeof e.display_name !== "string") continue;
      batch.push(noNul(e));
      if (batch.length >= BATCH) await flush();
    }
    if (batch.length) await flush();
  }

  const have = await columns(db, "jobs");
  const known = new Set((await db.query("select employer_id from public.employers")).map((r) => r.employer_id));
  // a row whose group is already held by another job_key would break the unique group_key: it is skipped and counted
  const sameGroupOtherKey = "where not exists (select 1 from public.jobs j where j.group_key = r.group_key and j.job_key <> r.job_key)";
  // A group the table already held before this import, under another key: the pipeline gave the job a new key (it
  // was reposted after its old posting left the file, or the pipeline's last output was deleted). The row keeps the
  // key cards point at and takes the new data, with the new key added to job_keys. Within one file, the first key
  // a group is written under wins, as before.
  const heldBefore = new Map((await db.query("select group_key, job_key from public.jobs where ats <> 'sample'"))
    .map((r) => [r.group_key, r.job_key]));
  const writtenNow = new Map();
  const extraOn = async () => {
    try {
      const r = await db.query("select extra_choice, extra_skip_until > now() as skipped from public.refresh_state where id = 1");
      return r[0]?.extra_choice !== "off" && r[0]?.skipped !== true;
    } catch { return false; }
  };
  let allowExtra = await extraOn();
  let batch = [];
  const flush = async () => {
    allowExtra = await extraOn();
    if (!allowExtra) {
      const n = batch.length;
      batch = batch.filter((j) => j.source !== "stapply");
      out.skipped += n - batch.length;
      out.extra_skipped += n - batch.length;
      if (!batch.length) return;
    }
    const rows = lastByKey(batch.map((j) => {
      const old = heldBefore.get(j.group_key);
      if (!old || old === j.job_key || writtenNow.has(j.group_key)) return j;
      return { ...j, job_key: old, job_keys: [old, ...j.job_keys.filter((k) => k !== old)] };
    }), "job_key");
    const groups = new Set();
    const keep = rows.filter((j) => (groups.has(j.group_key) ? false : (groups.add(j.group_key), true)));
    for (const j of keep) if (!writtenNow.has(j.group_key)) writtenNow.set(j.group_key, j.job_key);
    const r = await upsert(db, "jobs", "job_key", keep, have, sameGroupOtherKey);
    out.extra_new += keep.filter((j) => j.source === "stapply" && !heldBefore.has(j.group_key)).length;
    out.imported += r.inserted;
    out.updated += r.updated;
    out.skipped += batch.length - r.inserted - r.updated;
    out.closed += keep.filter((j) => j.status === "closed").length;
    batch = [];
  };
  const size = onProgress ? fs.statSync(jobsFile).size : 0;
  let lastNote = 0;
  const onBytes = onProgress ? (n) => { const t = Date.now(); if (t - lastNote > 300) { lastNote = t; onProgress({ part: "import", done: Math.min(n, size), total: size }); } } : null;
  for await (const raw of streamJsonl(jobsFile, { onBad, onBytes })) {
    const j = noNul(raw);
    const ok = typeof j?.job_key === "string" && j.job_key && typeof j.group_key === "string" && j.group_key
      && typeof j.company === "string" && typeof j.title === "string" && typeof j.url === "string" && typeof j.ats === "string"
      && typeof j.first_seen === "string";
    if (!ok || j.ats === "sample") { out.skipped++; continue; }
    const source = j.source === "stapply" ? "stapply" : null;
    // the newest date of the outside data this file carries (rows left out count too: the file has it)
    if (source && typeof j.source_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(j.source_date) && (!out.extra_date || j.source_date > out.extra_date)) out.extra_date = j.source_date;
    if (source && !allowExtra) { out.skipped++; out.extra_skipped++; continue; }
    // the cities of the board's location text, and their states added to the job's own
    const where = placesForJob(j.board_location, Array.isArray(j.states) ? j.states : []);
    batch.push({
      ...j,
      source,
      source_date: source && typeof j.source_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(j.source_date) ? j.source_date : null,
      cities: where.cities,
      states: where.states,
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
  onProgress?.({ part: "index", done: null, total: null });
  await db.exec("analyze public.jobs; analyze public.employers");
  return out;
}
