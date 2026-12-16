// The reader of the optional extra jobs (web/src/lib/extra-read.mjs, extra-read-main.mjs) against a fake server that
// answers like storage.stapply.ai, on small Parquet files of invented jobs: nothing goes on the internet.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test, { after } from "node:test";
import zlib from "node:zlib";
import { files, iso, NOW, parquet, server, sourcesFile, tmp, DAY } from "./extra-fixture.mjs";
import { companyOf, dayOf, loadSources, mergeRanges, plainText, readExtra } from "../src/lib/extra-read.mjs";

const MAIN = path.join(import.meta.dirname, "..", "src", "lib", "extra-read-main.mjs");
const lines = (f) => zlib.gunzipSync(fs.readFileSync(f)).toString().trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
const servers = [];
after(async () => { for (const s of servers) await s.close(); });   // a failed test must not leave a server holding the process
async function setup(o = {}) {
  const f = files();
  const dir = tmp("extra");
  const s = await server({ files: { workday: parquet(f.workday), amazon: parquet(f.amazon) }, generatedAt: iso(NOW - 3600e3), ...o });
  servers.push(s);
  const run = ({ sources, ...more } = {}) => readExtra({ dir: path.join(dir, "extra"), sourcesFile: sourcesFile(dir, sources), base: s.base, now: NOW, ...more });
  return { f, dir, s, run, out: path.join(dir, "extra", "jobs.jsonl.gz"), meta: () => JSON.parse(fs.readFileSync(path.join(dir, "extra", "meta.json"), "utf8")) };
}

test("a read keeps the right rows: US, not skipped titles, not stale, recent or undated, https on a listed host", async () => {
  const t = await setup();
  const r = await t.run();
  assert.equal(r.status, "ok");
  const got = lines(t.out);
  assert.deepEqual(got.map((j) => j.id), ["R1", "R2", "R7", "R11", "C1", "C3"]);
  // R3 skip_title, R4 40 days old, R5 not US, R6 stale, R8 other site, R9 other host, R10 http: none of them
  const r1 = got[0];
  assert.deepEqual(Object.keys(r1).sort(), ["board", "company", "id", "location", "posted", "text", "title", "url"]);
  assert.equal(r1.company, "Example Robotics");                       // the name of extra_sources.json
  assert.equal(r1.posted, "2026-12-13");
  assert.equal(got.find((j) => j.id === "R7").posted, null);          // no date stays no date
  assert.equal(got.find((j) => j.id === "C1").posted, null);
  assert.match(r1.text, /Fictional posting R1/);
  const m = t.meta();
  assert.equal(m.on, true);
  assert.equal(m.generated_at, iso(NOW - 3600e3));
  // boards: every row of the company in the file (https, listed host and site), whatever happened to it afterwards
  assert.deepEqual(m.boards, { "workday:examplerobotics/wd1/Careers": 8, "amazon:amazon": 3 });
  assert.equal(fs.readdirSync(path.dirname(t.out)).filter((f) => f.endsWith(".tmp")).length, 0);
  await t.s.close();
});

test("only byte ranges are asked for, on the one host, with an honest User-Agent; a small file may be taken whole, once", async () => {
  const t = await setup();
  await t.run({ wholeBelow: 0 });            // the ranged way, as for the 719 MB file
  const asks = t.s.log.filter((l) => !l.path.endsWith("manifest.json"));
  assert.ok(asks.length >= 2);
  assert.ok(asks.every((l) => /^bytes=\d+-\d+$/.test(l.range)), "every file request names a range");
  assert.ok(t.s.log.every((l) => /^open-jobhunt\//.test(l.ua) && !/Mozilla|Chrome/.test(l.ua)), "the program says what it is");
  const t2 = await setup();
  await t2.run();                            // small files: one request each
  assert.equal(t2.s.log.filter((l) => l.path.endsWith(".parquet")).length, 2);
  await t.s.close(); await t2.s.close();
});

test("a job already held keeps its text and is not fetched again; one older than 30 days that is still in the file stays", async () => {
  const t = await setup();
  await t.run();
  // today the same job has other text in the file, and R4 (40 days old) was in the last file
  const prev = lines(t.out);
  const old = { board: "workday:examplerobotics/wd1/Careers", id: "R4", company: "Example Robotics", title: "Old Posting Engineer", url: "https://examplerobotics.wd1.myworkdayjobs.com/en-US/Careers/job/Austin-TX/R4", posted: "2026-11-05", location: "Austin, TX", text: "Kept text of R4." };
  fs.writeFileSync(t.out, zlib.gzipSync([...prev, old].map((j) => JSON.stringify(j)).join("\n") + "\n"));
  const f = files();
  f.workday[0].description = "CHANGED TEXT in the file";
  t.s.files.workday = parquet(f.workday);
  t.s.generatedAt = iso(NOW - 1800e3);                                    // the source published again
  t.s.log.length = 0;
  const said = [];
  const r = await t.run({ wholeBelow: 0, log: (s) => said.push(s) });
  assert.equal(r.status, "ok");
  const got = lines(t.out);
  assert.equal(got.find((j) => j.id === "R1").text, prev.find((j) => j.id === "R1").text, "R1 kept its text");
  assert.equal(got.find((j) => j.id === "R4").text, "Kept text of R4.");
  assert.equal(got.find((j) => j.id === "R4").posted, "2026-11-05");
  // nothing held is fetched again: the job text is asked for only for rows that are new
  assert.ok(said.some((s) => /^workday: first look done, 0 texts to fetch/.test(s)), said.join(" | "));
  assert.ok(!said.some((s) => /^workday: rows /.test(s)), "no text range was read");
  // a new job next to the held ones is the only one fetched
  const f2 = files();
  f2.workday.push({ ...f2.workday[0], ats_id: "R12", title: "Brand New Role", url: f2.workday[0].url.replace("/R1", "/R12"), description: "Fresh text of R12." });
  t.s.files.workday = parquet(f2.workday);
  t.s.generatedAt = iso(NOW - 900e3);
  const again = [];
  await t.run({ wholeBelow: 0, log: (s) => again.push(s) });
  assert.ok(again.some((s) => /^workday: first look done, 1 texts to fetch/.test(s)), again.join(" | "));
  assert.equal(lines(t.out).find((j) => j.id === "R12").text, "Fresh text of R12.");
});

test("the same data as the last read: nothing is downloaded, only the time of the look changes; other companies in the list read again", async () => {
  const t = await setup();
  await t.run();
  const before = fs.readFileSync(t.out);
  t.s.log.length = 0;
  const r = await t.run({ now: NOW + 3600e3 });
  assert.deepEqual([r.status, r.unchanged], ["ok", true]);
  assert.equal(t.s.log.filter((l) => l.path.endsWith(".parquet")).length, 0);
  assert.deepEqual(fs.readFileSync(t.out), before);
  assert.equal(t.meta().checked_at, iso(NOW + 3600e3));
  assert.deepEqual(Object.keys(t.meta().boards).length, 2);
  // a changed company list is not "the same read"
  t.s.log.length = 0;
  assert.equal((await t.run({ sources: { skip_title: "\\b(manager)\\b" } })).unchanged, undefined);
  assert.ok(t.s.log.some((l) => l.path.endsWith(".parquet")));
  await t.s.close();
});

test("data older than 3 days: no new jobs, nothing closed (meta says how old), the old jobs file stays", async () => {
  const t = await setup();
  await t.run();
  const before = fs.readFileSync(t.out);
  t.s.generatedAt = iso(NOW - 4 * DAY);
  t.s.log.length = 0;
  const r = await t.run();
  assert.equal(r.status, "stale");
  assert.equal(r.dataDate, "2026-12-11");
  assert.equal(t.s.log.filter((l) => l.path.endsWith(".parquet")).length, 0, "no file is downloaded");
  assert.deepEqual(fs.readFileSync(t.out), before);
  assert.equal(t.meta().generated_at, iso(NOW - 4 * DAY));
  assert.deepEqual(t.meta().boards, {});
  await t.s.close();
});

test("a changed format stops the read and says so: a missing column, a manifest without by_ats or a date", async () => {
  const t = await setup();
  t.s.columns = ["url", "title"];                                         // the manifest drops columns
  let r = await t.run();
  assert.deepEqual([r.status, r.code, r.format], ["failed", "columns", true]);
  assert.equal(fs.existsSync(t.out), false);
  t.s.columns = undefined;
  const f = files();
  t.s.files.workday = parquet(f.workday, { drop: ["title"] });            // the file itself lacks a column the manifest still lists
  r = await t.run();
  assert.deepEqual([r.status, r.code, r.format], ["failed", "columns", true]);
  assert.equal(fs.existsSync(t.out), false);
  t.s.files.workday = parquet(f.workday);
  for (const manifest of [() => "not json", (m) => ({ ...m, generated_at: "yesterday" }), (m) => ({ ...m, by_ats: undefined })]) {
    t.s.manifest = manifest;
    r = await t.run();
    assert.deepEqual([r.status, r.code, r.format], ["failed", "bad_manifest", true]);
  }
  t.s.manifest = (m) => ({ ...m, by_ats: { ...m.by_ats, workday: { ...m.by_ats.workday, parquet: "https://other.example.net/jobs.parquet" } } });
  r = await t.run();
  assert.equal(r.code, "bad_manifest", "a file on another host is refused");
  await t.s.close();
});

test("a redirect to another host is not followed; a server that ignores Range is not downloaded; nothing is left half written", async () => {
  const other = await server({ files: {}, generatedAt: iso(NOW) });
  servers.push(other);
  const t = await setup({ redirectTo: other.base });
  let r = await t.run();
  assert.equal(r.status, "failed");
  assert.equal(r.code, "bad_host");
  assert.equal(other.log.length, 0, "the other host never got a request");
  t.s.redirectTo = null;
  t.s.noRange = true;
  r = await t.run({ wholeBelow: 0 });
  assert.equal(r.code, "no_range");
  assert.equal(fs.existsSync(t.out), false);
  assert.deepEqual(fs.readdirSync(path.dirname(t.out)).filter((f) => f.endsWith(".tmp")), []);
  await t.s.close(); await other.close();
});

test("no connection is 'offline'; a read cut short by the time limit is 'failed' and the next one starts clean", async () => {
  const t = await setup();
  const base = t.s.base;
  await t.s.close();
  let r = await t.run({ base, timeoutMs: 5000 });
  assert.equal(r.status, "offline");
  assert.equal(r.format, false);
  const t2 = await setup({ delayMs: 400 });
  r = await t2.run({ timeoutMs: 150 });
  assert.deepEqual([r.status, r.code], ["failed", "timeout"]);
  // a read that was killed leaves temporary files; the next read removes them and goes on
  fs.writeFileSync(path.join(path.dirname(t2.out), "jobs.workday.999.tmp"), "half");
  t2.s.delayMs = 0;
  r = await t2.run();
  assert.equal(r.status, "ok");
  assert.deepEqual(fs.readdirSync(path.dirname(t2.out)).filter((f) => f.endsWith(".tmp")), []);
  await t2.s.close();
});

test("one source failing does not lose the others; its companies stay out of boards so nothing is closed", async () => {
  const t = await setup();
  t.s.files.amazon = Buffer.from("not a parquet file at all");
  t.s.manifest = (m) => ({ ...m, by_ats: { ...m.by_ats, amazon: { ...m.by_ats.amazon, parquet_size_bytes: 25 } } });
  const r = await t.run();
  assert.equal(r.status, "ok");
  assert.deepEqual(r.failed, ["amazon"]);
  assert.deepEqual(Object.keys(t.meta().boards), ["workday:examplerobotics/wd1/Careers"]);
  // a source Stapply itself lists as stale is skipped the same way
  const t2 = await setup({ stale: { amazon: "old" } });
  const r2 = await t2.run();
  assert.deepEqual(Object.keys(t2.meta().boards), ["workday:examplerobotics/wd1/Careers"]);
  assert.equal(r2.status, "ok");
  await t.s.close(); await t2.s.close();
});

test("as its own process: the answer is one line, the loopback address is the only other base accepted", async () => {
  const t = await setup();
  const out = await new Promise((ok) => {
    const c = spawn(process.execPath, [MAIN], { env: { ...process.env, OJ_EXTRA_DIR: path.join(t.dir, "extra"), OJ_EXTRA_SOURCES: sourcesFile(t.dir), OJ_EXTRA_BASE: t.s.base, OJ_EXTRA_NOW: String(NOW) } });
    let s = "";
    c.stdout.on("data", (d) => (s += d));
    c.on("close", (code) => ok({ code, s }));
  });
  assert.equal(out.code, 0);
  const res = JSON.parse(/OJ_EXTRA_RESULT (.*)$/m.exec(out.s)[1]);
  assert.equal(res.status, "ok");
  assert.ok(res.maxRssMb > 0);
  assert.equal(lines(t.out).length, 6);
  const off = await new Promise((ok) => {
    const c = spawn(process.execPath, [MAIN, "off"], { env: { ...process.env, OJ_EXTRA_DIR: path.join(t.dir, "extra"), OJ_EXTRA_SOURCES: sourcesFile(t.dir) } });
    c.on("close", ok);
  });
  assert.equal(off, 0);
  assert.deepEqual(t.meta(), { on: false });
  assert.equal(fs.existsSync(t.out), false);
  await t.s.close();
});

test("the small parts: dates, text, ranges, which company a link belongs to", () => {
  assert.equal(dayOf("2026-12-13T00:00:00"), "2026-12-13");
  assert.equal(dayOf(new Date(Date.UTC(2026, 11, 13))), "2026-12-13");
  assert.equal(dayOf("13/12/2026"), null);
  assert.equal(dayOf(null), null);
  assert.doesNotMatch(plainText("<p>Hello &amp; welcome</p><ul><li>One</li></ul><script>alert(1)</script>"), /<|alert|&amp;/);
  assert.match(plainText("<p>Hello &amp; welcome</p>"), /^Hello & welcome$/);
  assert.equal(plainText("x".repeat(20000)).length, 16000);
  assert.deepEqual(mergeRanges([1, 2, 5, 300, 301, 600]), [[1, 6], [300, 302], [600, 601]]);
  assert.deepEqual(mergeRanges([0, 200, 401]), [[0, 402]], "200 rows between two wanted rows still join");
  assert.deepEqual(mergeRanges([0, 200, 402]), [[0, 201], [402, 403]], "201 do not");
  const d = tmp("src");
  const src = loadSources(sourcesFile(d));
  const co = (s, u) => companyOf(src, s, u)?.name ?? null;
  assert.equal(co("workday", "https://ExampleRobotics.wd1.myworkdayjobs.com/en-US/Careers/job/x/1"), "Example Robotics");
  assert.equal(co("workday", "https://examplerobotics.wd1.myworkdayjobs.com/CAREERS/job/x/1"), "Example Robotics");
  assert.equal(co("workday", "https://examplerobotics.wd1.myworkdayjobs.com/en-US/Other/job/x/1"), null);
  assert.equal(co("workday", "http://examplerobotics.wd1.myworkdayjobs.com/Careers/job/x/1"), null);
  assert.equal(co("workday", "https://user:pw" + "@examplerobotics.wd1.myworkdayjobs.com/Careers/job/x/1"), null);
  assert.equal(co("amazon", "https://jobs.samplecloud.test/en/jobs/1/x"), "Sample Cloud");
  assert.equal(co("amazon", "https://jobs.samplecloud.test.evil.example/en/jobs/1/x"), null);
  assert.equal(co("google", "https://jobs.samplecloud.test/en/jobs/1/x"), null, "a host belongs to its own source");
  assert.throws(() => loadSources(path.join(d, "nope.json")), /extra_sources/);
});
