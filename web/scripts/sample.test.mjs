// Job data format v1 (shared/schema) and the fictional sample (shared/sample): the enums match the app's labels,
// every sample row follows the format, and the sample goes into an empty database once, dated so it looks fresh.
// Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { loadSample, importSampleIfEmpty, localToday } from "../src/lib/sample-core.mjs";

const ROOT = path.join(import.meta.dirname, "..", "..");
const SHARED = path.join(ROOT, "shared");
const SAMPLE = path.join(SHARED, "sample");
const enums = JSON.parse(fs.readFileSync(path.join(SHARED, "schema", "enums.v1.json"), "utf8"));
const schema = JSON.parse(fs.readFileSync(path.join(SHARED, "schema", "jobs.v1.json"), "utf8"));
const labels = fs.readFileSync(path.join(ROOT, "web", "src", "lib", "labels.ts"), "utf8");

/** Keys of `export const NAME: Record<...> = { key: ..., }` in labels.ts (top-level keys only). */
function labelKeys(name) {
  const start = labels.indexOf(`export const ${name}:`);
  assert.ok(start >= 0, `labels.ts has ${name}`);
  const open = labels.indexOf("{", labels.indexOf("=", start));
  let depth = 0, i = open;
  for (; i < labels.length; i++) { if (labels[i] === "{") depth++; else if (labels[i] === "}" && --depth === 0) break; }
  const body = labels.slice(open + 1, i);
  const keys = []; depth = 0;
  for (const line of body.split("\n")) {
    const m = depth === 0 && line.match(/^\s*([a-z0-9_]+):/);
    if (m) keys.push(m[1]);
    for (const ch of line) { if (ch === "{") depth++; else if (ch === "}") depth--; }
  }
  return keys;
}

test("the enums file and the app's labels have the same values", () => {
  for (const [name, key] of [["FUNCTION", "function"], ["SENIORITY", "seniority"], ["EMPLOYMENT", "employment_type"],
    ["WORKPLACE", "workplace"], ["DEGREE", "degree_min"], ["SPONSOR", "sponsor_status"]]) {
    assert.deepEqual(labelKeys(name).sort(), [...enums[key]].sort(), name);
  }
  const order = labels.match(/SPONSOR_ORDER = \[([^\]]+)\]/)[1].match(/"([a-z_]+)"/g).map((s) => s.slice(1, -1));
  assert.deepEqual(order.sort(), [...enums.sponsor_status].sort());
});

test("every sample job follows format v1", () => {
  const { jobs, employers } = loadSample(SAMPLE, "2026-01-15");
  assert.ok(jobs.length >= 40, "about 50 sample jobs");
  const ids = new Set(employers.map((e) => e.employer_id));
  const keys = new Set(), groups = new Set();
  for (const j of jobs) {
    for (const f of schema.required) assert.ok(j[f] !== undefined && j[f] !== null && j[f] !== "", `${j.job_key}: ${f}`);
    for (const f of Object.keys(j)) assert.ok(schema.properties[f], `${j.job_key}: ${f} is not in jobs.v1.json`);
    const host = new URL(j.url).hostname;
    assert.ok(host === "example.com" || host.endsWith(".example.com"), `${j.job_key}: url under example.com`);
    assert.equal(j.ats, "sample");
    for (const [f, p] of Object.entries(schema.properties)) {
      if (p.enum && j[f] !== undefined) assert.ok(p.enum.includes(j[f]), `${j.job_key}: ${f} = ${j[f]}`);
    }
    for (const f of j.function_also ?? []) assert.ok(enums.function.includes(f), `${j.job_key}: function_also ${f}`);
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(j.first_seen));
    if (j.employer_id) assert.ok(ids.has(j.employer_id), `${j.job_key}: employer ${j.employer_id}`);
    assert.ok(!keys.has(j.job_key) && !groups.has(j.group_key), `${j.job_key}: unique`);
    keys.add(j.job_key); groups.add(j.group_key);
    assert.match(j.jd_text, /fictional/i, `${j.job_key}: says it is fictional`);
  }
  assert.ok(jobs.some((j) => j.function === null && j.seniority === null), "a few rows test the display without parsed fields");
  for (const e of employers) for (const s of e.sources) assert.match(s.source, /fictional/i);
});

test("the sample goes into an empty database once, the newest job dated today", async () => {
  const SQL = path.join(ROOT, "db");
  const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
  const db = { query: async (s, p) => (await pg.query(s, p)).rows, exec: async (s) => void (await pg.exec(s)) };
  const today = localToday();
  const n = await importSampleIfEmpty(db, SAMPLE, today);
  assert.ok(n >= 40);
  assert.equal(await importSampleIfEmpty(db, SAMPLE, today), 0, "not again once there are jobs");
  const [r] = await db.query(`select count(*)::int as n, max(first_seen)::text as newest,
    count(*) filter (where cardinality(job_keys) = 1)::int as keyed,
    count(*) filter (where employer_id is not null)::int as linked from jobs`);
  assert.equal(r.n, n);
  assert.equal(r.newest, today);
  assert.equal(r.keyed, n);
  assert.ok(r.linked > 0);
  const [a] = await db.query("select count(*)::int as n from employer_aliases a join employers e using (employer_id)");
  assert.ok(a.n >= 20);
  // function_also is a column now (match.ts reads it, not `parsed`)
  const [f] = await db.query("select count(*)::int as n from jobs where cardinality(function_also) > 0");
  assert.ok(f.n > 0, "some sample jobs fit a second function");
  await pg.close();
});

test("an empty database with no sample files stays empty", async () => {
  const db = { query: async () => [{ any: false }], exec: async () => {} };
  assert.equal(await importSampleIfEmpty(db, path.join(ROOT, "no-such-dir")), 0);
});
