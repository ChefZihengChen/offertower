// Made-up data for the extra-jobs tests: small Parquet files written with hyparquet-writer (a dev dependency), and a fake
// "storage" server on 127.0.0.1 that answers like storage.stapply.ai (manifest.json, byte ranges, an ETag). No test goes on the
// internet. Everything here (companies, jobs, hosts) is invented.
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { parquetWriteBuffer } from "hyparquet-writer";

export const COLUMNS = ["url", "apply_url", "title", "company", "location", "country_iso", "posted_at", "ats_id", "description", "is_stale"];
export const DAY = 86400_000;
export const NOW = Date.UTC(2026, 11, 15, 16, 0, 0);
export const iso = (ms) => new Date(ms).toISOString();
export const dayAgo = (n) => new Date(NOW - n * DAY).toISOString().slice(0, 10) + "T00:00:00";

/** rows: objects with the column names; `drop` lists columns to leave out of the file. */
export function parquet(rows, { drop = [], rowGroupSize = 3 } = {}) {
  const cols = COLUMNS.filter((c) => !drop.includes(c));
  const columnData = cols.map((name) => ({
    name, nullable: true, type: name === "is_stale" ? "BOOLEAN" : "STRING",
    data: rows.map((r) => (name === "is_stale" ? !!r[name] : r[name] ?? null)),
  }));
  return Buffer.from(parquetWriteBuffer({ columnData, rowGroupSize, pageSize: 400, offsetIndex: "always" }));
}

export const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `oj-${name}-`));

/** The made-up companies file (contract A). */
export function sourcesFile(dir, extra = {}) {
  const f = path.join(dir, "extra_sources.json");
  fs.writeFileSync(f, JSON.stringify({
    max_age_days: 3, new_within_days: 30, skip_title: "\\b(senior|staff|manager|driver)\\b",
    companies: [
      { name: "Example Robotics", source: "workday", board: "workday:examplerobotics/wd1/Careers", host: "examplerobotics.wd1.myworkdayjobs.com", site: "Careers" },
      { name: "Sample Cloud", source: "amazon", board: "amazon:amazon", host: "jobs.samplecloud.test" },
    ],
    ...extra,
  }));
  return f;
}

const wd = (id, title, o = {}) => ({
  url: `https://examplerobotics.wd1.myworkdayjobs.com/en-US/Careers/job/Austin-TX/${id}`, apply_url: "", title, company: "Example Robotics",
  location: "Austin, TX", country_iso: "US", posted_at: dayAgo(2), ats_id: id, description: `Fictional posting ${id}: build things.`, is_stale: false, ...o,
});
const sc = (id, title, o = {}) => ({
  url: `https://jobs.samplecloud.test/en/jobs/${id}/x`, apply_url: "", title, company: "Sample Cloud", location: "Seattle, Washington, USA",
  country_iso: "US", posted_at: null, ats_id: id, description: `Fictional cloud posting ${id}.`, is_stale: false, ...o,
});

/** The two files the tests serve. Each row is there for one reason (named in its title). */
export function files() {
  const workday = [
    wd("R1", "Software Engineer I"),
    wd("R2", "Data Analyst"),
    wd("R3", "Senior Staff Engineer"),                                   // skip_title
    wd("R4", "Old Posting Engineer", { posted_at: dayAgo(40) }),         // older than 30 days, not known: left out
    wd("R5", "Engineer in Berlin", { country_iso: "DE" }),               // not the US
    wd("R6", "Closed Role Engineer", { is_stale: true }),                // the source marks it stale
    wd("R7", "Undated Engineer", { posted_at: null }),                   // no date: kept
    wd("R8", "Other Site Engineer", { url: "https://examplerobotics.wd1.myworkdayjobs.com/en-US/Other/job/Austin-TX/R8" }),   // a site not on the list
    wd("R9", "Wrong Host Engineer", { url: "https://evil.example.net/en-US/Careers/job/Austin-TX/R9" }),                       // a host not on the list
    wd("R10", "Plain Http Engineer", { url: "http://examplerobotics.wd1.myworkdayjobs.com/Careers/job/Austin-TX/R10" }),       // not https
    wd("R11", "No Language Segment", { url: "https://examplerobotics.wd1.myworkdayjobs.com/careers/job/Austin-TX/R11" }),       // site in other case, no en-US
  ];
  const cloud = [
    sc("C1", "Cloud Engineer, New Grad"),
    sc("C2", "Support Driver"),                                          // skip_title
    sc("C3", "Dated Cloud Analyst", { posted_at: dayAgo(1) }),
  ];
  return { workday, amazon: cloud };
}

/**
 * The fake server. o.files: { source: Buffer }; o.generatedAt (ISO); o.manifest(m) may change the manifest; o.stale: stale_sources.
 * log: every request { path, range, ua }. Options that make it misbehave: o.noRange, o.redirectTo, o.delayMs.
 */
export async function server(o) {
  const log = [];
  const state = { ...o, log, bytes: 0 };
  const srv = http.createServer(async (req, res) => {
    log.push({ path: req.url, range: req.headers.range ?? null, ua: req.headers["user-agent"] ?? null });
    if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
    if (state.redirectTo) { res.writeHead(302, { Location: state.redirectTo + req.url }); return res.end(); }
    if (req.url === "/jobs/v1/manifest.json") {
      const by_ats = {};
      for (const [s, buf] of Object.entries(state.files)) by_ats[s] = { columns: state.columns ?? COLUMNS, parquet: `${state.base}/jobs/v1/${s}/jobs.parquet`, parquet_size_bytes: buf.length, rows: 1 };
      let m = { generated_at: state.generatedAt, by_ats, stale_sources: state.stale ?? {}, version: "2.0" };
      if (state.manifest) m = state.manifest(m);
      res.writeHead(200, { "Content-Type": "application/json" });
      return res.end(typeof m === "string" ? m : JSON.stringify(m));
    }
    const mt = /^\/jobs\/v1\/(\w+)\/jobs\.parquet$/.exec(req.url);
    const buf = mt && state.files[mt[1]];
    if (!buf) { res.writeHead(404); return res.end(); }
    const r = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range ?? "");
    if (!r || state.noRange) { state.bytes += buf.length; res.writeHead(200, { "Content-Length": buf.length, ETag: '"v1"' }); return res.end(buf); }
    const a = Number(r[1]), b = Math.min(Number(r[2]), buf.length - 1);
    state.bytes += b - a + 1;
    res.writeHead(206, { "Content-Range": `bytes ${a}-${b}/${buf.length}`, "Content-Length": b - a + 1, ETag: '"v1"' });
    res.end(buf.subarray(a, b + 1));
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  state.base = `http://127.0.0.1:${srv.address().port}`;
  state.close = () => new Promise((ok) => { srv.closeAllConnections?.(); srv.close(ok); });
  return state;
}
