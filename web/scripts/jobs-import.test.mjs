// Importing the pipeline's jobs file (web/src/lib/jobs-import-core.mjs): batches, upsert by job_key, the same file
// twice changes nothing, cards survive, closed jobs are written, samples go except those a card points at, and only
// files inside the project with the right name are read.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { importJobs, resolveImport } from "../src/lib/jobs-import-core.mjs";
import { importSampleIfEmpty } from "../src/lib/sample-core.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const SAMPLE = path.join(ROOT, "shared", "sample");

async function freshDb() {
  const SQL = path.join(ROOT, "db");
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  for (const f of ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))])
    await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
  return { pg, db: { query: async (s, p) => (await pg.query(s, p)).rows, exec: async (s) => void (await pg.exec(s)) } };
}

// written the way the pipeline (Python json.dumps, ensure_ascii=False) writes: U+2028 / U+2029 stay raw
const gz = (file, rows) => fs.writeFileSync(file, zlib.gzipSync(rows.map((r) => JSON.stringify(r)).join("\n") + "\n"));
const job = (n, extra = {}) => ({
  job_key: `greenhouse:northwind:${n}`, group_key: `northwind|role ${n}`, company: "Northwind Labs", employer_id: "northwindlabs",
  title: `Analyst ${n}`, url: `https://boards.example.com/northwind/${n}`, ats: "greenhouse", status: "open",
  first_seen: "2026-12-10", jd_text: `Fictional posting ${n}.`, function: "data_analytics", ...extra,
});

test("a jobs file goes in by job_key; the same file twice changes nothing and keeps the cards", async () => {
  const { pg, db } = await freshDb();
  assert.ok(await importSampleIfEmpty(db, SAMPLE) > 0);
  const [sample] = await db.query("select job_key from jobs where ats = 'sample' order by job_key limit 1");
  const [{ id: uid }] = await db.query("insert into auth.users (email) values ('me@demo.local') returning id");
  await db.query("insert into cards (user_id, job_key, source, decision) values ($1, $2, 'feed', 'want')", [uid, sample.job_key]);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oj-import-"));
  const rows = Array.from({ length: 1203 }, (_, i) => job(i + 1));
  rows.push(job(9999, { status: "closed", closed_on: "2026-12-11" }));
  rows.push({ ...job(5), title: "Analyst 5, later line wins" });                   // same key twice: the last line wins
  rows.push({ ...job(7777), group_key: "northwind|role 1" });                       // same group under another key: skipped
  rows[0] = { ...rows[0], jd_text: "Line one\u2028line two\u2029end." };          // raw separators inside a string
  rows.push({ job_key: "bad" });                                                     // not a job: skipped
  gz(path.join(dir, "jobs.v1.jsonl.gz"), rows);
  gz(path.join(dir, "employers.v1.jsonl.gz"), [{ employer_id: "northwindlabs", display_name: "Northwind Labs", aliases: ["northwind labs", "northwind"], sources: [] }]);
  const files = { jobs: path.join(dir, "jobs.v1.jsonl.gz"), employers: path.join(dir, "employers.v1.jsonl.gz") };

  const a = await importJobs(db, files, { sampleDir: SAMPLE });
  assert.equal(a.imported, 1204);
  assert.equal(a.closed, 1);
  assert.ok(a.skipped >= 2, "the duplicate group and the bad line");
  assert.ok(a.samples_removed > 0);
  const count = async () => (await db.query("select count(*)::int as n from jobs"))[0].n;
  const n1 = await count();
  assert.equal(n1, 1204 + 1, "the real jobs and the one sample a card points at");
  const [kept] = await db.query("select ats from jobs where job_key = $1", [sample.job_key]);
  assert.equal(kept.ats, "sample", "a sample job with a card stays");
  const [five] = await db.query("select title from jobs where job_key = 'greenhouse:northwind:5'");
  assert.equal(five.title, "Analyst 5, later line wins");
  const [one] = await db.query("select jd_text from jobs where job_key = 'greenhouse:northwind:1'");
  assert.equal(one.jd_text, "Line one\u2028line two\u2029end.");
  const [linked] = await db.query("select count(*)::int as n from jobs where employer_id = 'northwindlabs'");
  assert.equal(linked.n, 1204);
  const [alias] = await db.query("select employer_id from employer_aliases where alias = 'northwind'");
  assert.equal(alias.employer_id, "northwindlabs");
  const [gone] = await db.query("select count(*)::int as n from employers where sources::text ilike '%fictional%'");
  assert.ok(gone.n < 20, "the sample's fictional employers without jobs are gone");

  // a real card on a real job, then the same file again, with one job now closed
  await db.query("insert into cards (user_id, job_key, source, decision) values ($1, 'greenhouse:northwind:3', 'feed', 'want')", [uid]);
  rows[2] = { ...rows[2], status: "closed", closed_on: "2026-12-12" };
  gz(files.jobs, rows);
  const b = await importJobs(db, files, { sampleDir: SAMPLE });
  assert.equal(b.imported, 0);
  assert.equal(b.updated, 1205, "every job again, job 5 twice (its two lines fall in different batches)");
  assert.equal(await count(), n1, "importing again adds no rows");
  const cards = await db.query("select job_key from cards where user_id = $1 order by job_key", [uid]);
  assert.deepEqual(cards.map((c) => c.job_key).sort(), [sample.job_key, "greenhouse:northwind:3"].sort(), "the cards are still there");
  const [three] = await db.query("select status from jobs where job_key = 'greenhouse:northwind:3'");
  assert.equal(three.status, "closed", "a job the pipeline closed shows closed, its card still opens");

  // a job the file no longer lists is left alone
  gz(files.jobs, rows.slice(10));
  await importJobs(db, files, { sampleDir: SAMPLE });
  assert.equal(await count(), n1);
  await pg.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("only a jobs file inside the project can be named", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "oj-root-"));
  fs.mkdirSync(path.join(root, "pipeline", "out"), { recursive: true });
  fs.writeFileSync(path.join(root, "pipeline", "out", "jobs.v1.jsonl.gz"), "");
  fs.writeFileSync(path.join(root, "pipeline", "out", "employers.v1.jsonl.gz"), "");
  fs.writeFileSync(path.join(root, "secret.txt"), "");
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "oj-out-"));
  fs.writeFileSync(path.join(outside, "jobs.v1.jsonl.gz"), "");
  fs.symlinkSync(path.join(outside, "jobs.v1.jsonl.gz"), path.join(root, "jobs.v1.jsonl.gz"));
  const ok = resolveImport(root, "pipeline/out/jobs.v1.jsonl.gz");
  assert.ok(ok.jobs?.endsWith("jobs.v1.jsonl.gz") && ok.employers?.endsWith("employers.v1.jsonl.gz"));
  assert.equal(resolveImport(root, "secret.txt").error, "bad_name");
  assert.equal(resolveImport(root, "../" + path.basename(outside) + "/jobs.v1.jsonl.gz").error, "outside_repo");
  assert.equal(resolveImport(root, "jobs.v1.jsonl.gz").error, "outside_repo", "a link out of the project is refused");
  assert.equal(resolveImport(root, path.join(root, "pipeline/out/jobs.v1.jsonl.gz")).error, "bad_path", "absolute paths are refused");
  assert.equal(resolveImport(root, "pipeline/out/none.v1.jsonl.gz").error, "no_file");
  assert.equal(resolveImport(root, 42).error, "bad_path");
  // an employers file that is a link out of the project is not read
  fs.writeFileSync(path.join(outside, "employers.v1.jsonl.gz"), "");
  fs.mkdirSync(path.join(root, "p2"));
  fs.writeFileSync(path.join(root, "p2", "jobs.v1.jsonl.gz"), "");
  fs.symlinkSync(path.join(outside, "employers.v1.jsonl.gz"), path.join(root, "p2", "employers.v1.jsonl.gz"));
  assert.equal(resolveImport(root, "p2/jobs.v1.jsonl.gz").employers, null);
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

test("damaged input: bad lines, a line too long, NUL characters, a byte order mark, bad UTF-8 are survived and counted", async () => {
  const { pg, db } = await freshDb();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oj-import-bad-"));
  const file = path.join(dir, "jobs.v1.jsonl.gz");
  const huge = JSON.stringify(job(50, { jd_text: "x".repeat(2_100_000) }));
  const lines = [
    "﻿" + JSON.stringify(job(1)),                                         // a byte order mark before the first line
    "{not json",                                                               // a broken line
    JSON.stringify(job(2, { jd_text: "before\u0000after", title: "Ana\u0000lyst 2", function_also: ["software_\u0000engineering"] })),
    huge,                                                                      // far longer than any job
    "42", "null", '"a string"',                                                // JSON, but not a job
    JSON.stringify({ ...job(3), title: 7 }),                                   // a field of the wrong type
    "",
    JSON.stringify(job(4)),
  ];
  // bytes that are not UTF-8 inside a job's text
  const body = Buffer.concat([Buffer.from(lines.join("\n") + "\n"), Buffer.from(JSON.stringify(job(5, { jd_text: "caf" })).replace('caf"', 'caf\xff"'), "latin1"), Buffer.from("\n")]);
  fs.writeFileSync(file, zlib.gzipSync(body));
  const r = await importJobs(db, { jobs: file, employers: null });
  assert.equal(r.imported, 4, "jobs 1, 2, 4 and 5");
  assert.equal(r.bad_lines, 2, "the broken line and the long one");
  assert.deepEqual(r.bad_examples, [{ line: 2, reason: "not_json" }, { line: 4, reason: "too_large" }]);
  assert.ok(r.skipped >= 4, "42, null, a string and the wrong type");
  const [two] = await db.query("select title, jd_text, function_also from jobs where job_key = 'greenhouse:northwind:2'");
  assert.deepEqual([two.title, two.jd_text, two.function_also], ["Analyst 2", "beforeafter", ["software_engineering"]]);
  const [five] = await db.query("select jd_text from jobs where job_key = 'greenhouse:northwind:5'");
  assert.equal(five.jd_text, "caf�");
  assert.equal((await db.query("select count(*)::int as n from jobs where job_key = 'greenhouse:northwind:50'"))[0].n, 0);
  await pg.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a long line with no end, a file cut short, a file that is not gzip: said plainly", async () => {
  const { pg, db } = await freshDb();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oj-import-cut-"));
  // a last line that never ends and is too long: skipped, the jobs before it are in
  const endless = path.join(dir, "jobs.v1.jsonl.gz");
  fs.writeFileSync(endless, zlib.gzipSync(JSON.stringify(job(1)) + "\n" + "y".repeat(2_500_000)));
  const r = await importJobs(db, { jobs: endless, employers: null });
  assert.equal(r.imported, 1);
  assert.deepEqual(r.bad_examples, [{ line: 2, reason: "too_large" }]);
  // the same file cut in the middle (a copy that stopped): an error that says so
  const whole = zlib.gzipSync(Array.from({ length: 300 }, (_, i) => JSON.stringify(job(i + 1))).join("\n") + "\n");
  const cut = path.join(dir, "jobs-cut.v1.jsonl.gz");
  fs.writeFileSync(cut, whole.subarray(0, Math.floor(whole.length / 2)));
  await assert.rejects(importJobs(db, { jobs: cut, employers: null }), /ends half way/);
  // not gzip at all
  const plain = path.join(dir, "jobs-plain.v1.jsonl.gz");
  fs.writeFileSync(plain, JSON.stringify(job(1)) + "\n");
  await assert.rejects(importJobs(db, { jobs: plain, employers: null }), /not a gzip file/);
  // the table holds only whole jobs
  const rows = await db.query("select job_key, title from jobs where ats <> 'sample'");
  assert.ok(rows.every((x) => /^Analyst \d+$/.test(x.title)));
  await pg.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test("a job reposted under a new key, while the app still has its old row, is updated, not skipped", async () => {
  // The pipeline drops a closed job from its file after 14 days; the app keeps the row while a card points at it.
  // When the company posts the same title again, the pipeline gives the group a new job_key. The import must not
  // leave the old, closed row standing and skip the open posting forever.
  const { pg, db } = await freshDb();
  const [{ id: uid }] = await db.query("insert into auth.users (email) values ('me@demo.local') returning id");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oj-repost-"));
  const files = { jobs: path.join(dir, "jobs.v1.jsonl.gz"), employers: null };
  gz(files.jobs, [job(1)]);
  await importJobs(db, files);
  await db.query("insert into cards (user_id, job_key, source, decision) values ($1, 'greenhouse:northwind:1', 'feed', 'want')", [uid]);
  gz(files.jobs, [job(1, { status: "closed", closed_on: "2026-12-01" })]);
  await importJobs(db, files);
  // weeks later: the old posting is gone from the file, the same title is posted again under a new id
  gz(files.jobs, [job(2, { group_key: "northwind|role 1", url: "https://boards.example.com/northwind/2", jd_text: "Reposted." })]);
  const r = await importJobs(db, files);
  assert.equal(r.skipped, 0, "the reposted job is not skipped");
  const rows = await db.query("select job_key, status, url, job_keys from jobs where group_key = 'northwind|role 1'");
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, "open", "the job shows open again");
  assert.equal(rows[0].url, "https://boards.example.com/northwind/2", "with the new posting's link");
  assert.equal(rows[0].job_key, "greenhouse:northwind:1", "under the key the card points at");
  assert.ok(rows[0].job_keys.includes("greenhouse:northwind:2"), "the new posting's key is listed");
  await pg.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
