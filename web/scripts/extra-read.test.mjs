// The reader of the optional extra jobs (web/src/lib/extra-read.mjs, extra-read-main.mjs) against a fake server that
// answers like storage.stapply.ai, on small Parquet files of invented jobs: nothing goes on the internet.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test, { after } from "node:test";
import zlib from "node:zlib";
import { files, iso, NOW, parquet, server, sourcesFile, tmp, DAY } from "./extra-fixture.mjs";
import { companyOf, dayOf, libraryKey, loadSources, mergeRanges, peekExtra, plainText, readExtra, staleDay, swapStaged } from "../src/lib/extra-read.mjs";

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

const WDB = "workday:examplerobotics/wd1/Careers";
const ids = (f, b) => lines(f).filter((j) => j.board === b).map((j) => j.id).sort();
const day = (n) => ({ now: NOW + n * DAY });
const failWorkday = (fetchFn = fetch) => (u, o) => (String(u).includes("/workday/") ? Promise.resolve(new Response("", { status: 404 })) : fetchFn(u, o));

test("three days in a row: a source that fails on day 2 keeps its old rows, so on day 3 a job older than 30 days is still held", async () => {
  const t = await setup();
  const old = { ...t.f.workday[0], ats_id: "R20", title: "Data Analyst", posted_at: new Date(NOW - 29 * DAY).toISOString().slice(0, 10) + "T00:00:00", url: t.f.workday[0].url.replace(/R1$/, "R20") };
  t.s.files.workday = parquet([...t.f.workday, old]);
  assert.equal((await t.run()).status, "ok");                                   // day 1: R20 is 29 days old, taken
  assert.ok(ids(t.out, WDB).includes("R20"));
  const day1 = ids(t.out, WDB);
  t.s.generatedAt = iso(NOW + 1 * DAY - 3600e3);
  const r2 = await t.run({ ...day(1), fetchFn: failWorkday() });                // day 2: workday cannot be read
  assert.deepEqual([r2.status, r2.failed], ["ok", ["workday"]]);
  assert.deepEqual(ids(t.out, WDB), day1, "the old rows of the failed source are kept as they were");
  assert.equal(t.meta().boards[WDB], undefined, "and its companies are not 'read': nothing is closed");
  assert.deepEqual(t.meta().failed, ["workday"]);
  t.s.generatedAt = iso(NOW + 2 * DAY - 3600e3);
  const r3 = await t.run(day(2));                                               // day 3: back; R20 is now 31 days old
  assert.deepEqual([r3.status, r3.failed], ["ok", []]);
  assert.ok(ids(t.out, WDB).includes("R20"), "a job we held is kept, though it is now older than 30 days");
  assert.equal(t.meta().boards[WDB], 9);
  await t.s.close();
});

test("a source Stapply lists as stale keeps its old rows; so do a changed list, a whole-stale read and a same-date look", async () => {
  const t = await setup();
  await t.run();
  const first = ids(t.out, WDB), cloud = ids(t.out, "amazon:amazon");
  t.s.generatedAt = iso(NOW + DAY - 3600e3); t.s.stale = { workday: "old" };
  await t.run(day(1));
  assert.deepEqual(ids(t.out, WDB), first, "stale source: rows kept");
  assert.equal(t.meta().boards[WDB], undefined);
  assert.deepEqual(ids(t.out, "amazon:amazon"), cloud);
  // too old to use: only meta changes
  await t.run({ now: NOW + 9 * DAY });
  assert.deepEqual(ids(t.out, WDB), first, "whole data stale: the file is not touched");
  // a different list that still names the company: rows kept for the companies in it
  t.s.stale = {}; t.s.generatedAt = iso(NOW + 9 * DAY - 3600e3);
  await t.run({ now: NOW + 9 * DAY, sources: { skip_title: "\\b(manager)\\b" }, fetchFn: failWorkday() });
  assert.ok(first.every((id) => ids(t.out, WDB).includes(id)), "changed list and a failure: old rows still there");
  await t.s.close();
});

test("is_stale means 'not refreshed this time', not 'closed': a company with only stale rows is not read; a stale row we hold stays, a new one is not taken", async () => {
  const t = await setup();
  await t.run();
  const first = ids(t.out, WDB);
  // some rows stale: they still count as present; those we hold are kept, and a stale new one is not taken
  const some = t.f.workday.map((r) => (r.ats_id === "R1" ? { ...r, is_stale: true } : r));
  some.push({ ...t.f.workday[0], ats_id: "R30", title: "Brand New Analyst", is_stale: true, url: t.f.workday[0].url.replace(/R1$/, "R30") });
  t.s.files.workday = parquet(some);
  t.s.generatedAt = iso(NOW + DAY - 3600e3);
  await t.run(day(1));
  assert.deepEqual(ids(t.out, WDB), first, "R1 (stale, held) stays; R30 (stale, new) is not taken");
  assert.equal(t.meta().boards[WDB], 9, "stale rows count as present, so a job missing from the file would be closed");
  // every row stale: the company counts as not read
  t.s.files.workday = parquet(t.f.workday.map((r) => ({ ...r, is_stale: true })));
  t.s.generatedAt = iso(NOW + 2 * DAY - 3600e3);
  await t.run(day(2));
  assert.equal(t.meta().boards[WDB], undefined, "all stale: not in boards, so run.py closes nothing");
  assert.deepEqual(ids(t.out, WDB), first, "and its old rows stay as they were");
  assert.deepEqual(Object.keys(t.meta().boards), ["amazon:amazon"]);
  await t.s.close();
});

test("one bad link does not sink a source; a cut connection in the middle of an answer is tried again; the odd are refused early", async () => {
  const t = await setup();
  t.s.files.workday = parquet([...t.f.workday, { ...t.f.workday[0], ats_id: "R77", url: "https://examplerobotics.wd1.myworkdayjobs.com/%ZZ/job/x/R77" }]);
  const r = await t.run();
  assert.deepEqual([r.status, r.failed], ["ok", []]);
  assert.equal(r.badUrls, 1);
  assert.equal(t.meta().boards[WDB], 8, "the bad row is not counted");
  // the connection is cut in the middle of the first answer for the file: the second try works
  const t2 = await setup();
  let n = 0;
  const cut = async (u, o) => {
    const res = await fetch(u, o);
    if (String(u).includes("/workday/") && n++ === 0) return new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(10)); c.error(new TypeError("terminated")); } }), { status: 206, headers: res.headers });
    return res;
  };
  const r2 = await t2.run({ fetchFn: cut });
  assert.deepEqual([r2.status, r2.failed], ["ok", []]);
  assert.equal(n, 2);
  // always cut: bounded tries, then a failed source (not a hang)
  const t3 = await setup();
  let m = 0;
  const always = async (u, o) => {
    const res = await fetch(u, o);
    if (String(u).includes("/workday/")) { m++; return new Response(new ReadableStream({ start(c) { c.error(new TypeError("terminated")); } }), { status: 206, headers: res.headers }); }
    return res;
  };
  const r3 = await t3.run({ fetchFn: always });
  assert.deepEqual(r3.failed, ["workday"]);
  assert.ok(m <= 6, `bounded tries (${m})`);
  // the data's date more than a day ahead of this computer is not used (as pipeline/extra.py), a few hours ahead is
  const t4 = await setup({ generatedAt: iso(NOW + 5 * DAY) });
  assert.equal((await t4.run()).code, "future");
  const t5 = await setup({ generatedAt: iso(NOW + 3 * 3600e3) });
  assert.equal((await t5.run()).status, "ok");
  // a link with a port other than 443 is not the company's
  const src = loadSources(sourcesFile(t.dir));
  assert.equal(companyOf(src, "workday", "https://examplerobotics.wd1.myworkdayjobs.com:8443/Careers/job/1"), null);
  assert.equal(companyOf(src, "workday", "https://examplerobotics.wd1.myworkdayjobs.com:443/Careers/job/1")?.name, "Example Robotics");
  for (const x of [t, t2, t3, t4, t5]) await x.s.close();
});

test("size limits are checked as the answer streams in: a huge manifest is refused after a few MB, and text is cut before any pattern runs", async () => {
  const http = await import("node:http");
  let sent = 0;
  const srv = http.createServer((q, r) => {
    r.writeHead(200);
    const c = Buffer.alloc(1 << 20, 32);
    let i = 0;
    const go = () => { while (i++ < 300) { sent++; if (!r.write(c)) return r.once("drain", go); } r.end(); };
    go();
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const d = tmp("extra");
  const r = await readExtra({ dir: path.join(d, "x"), sourcesFile: sourcesFile(d), base: `http://127.0.0.1:${srv.address().port}`, now: NOW });
  srv.closeAllConnections(); srv.close();
  assert.equal(r.code, "bad_manifest");
  assert.ok(sent < 40, `only ${sent} MB of 300 were taken in`);
  for (const bad of ["<script>".repeat(100000), "\n\r".repeat(50000), "\n" + " ".repeat(100000), "<a".repeat(200000), "<li".repeat(100000)]) {
    const t0 = Date.now();
    const out = plainText(bad);
    assert.ok(Date.now() - t0 < 200 && out.length <= 16000);
  }
  assert.equal(plainText("<p>Hello</p><script>evil()</script><style>x{}</style><ul><li>One</li><li>Two</li></ul>"), "Hello\n\n- One\n- Two");
});

test("a source Stapply lists as stale is a partial read; all of them stale is 'stale', not a changed format; the others are not downloaded again for it", async () => {
  const t = await setup({ stale: { amazon: "old" } });
  const r = await t.run();
  assert.deepEqual([r.status, r.failed], ["ok", ["amazon"]]);
  assert.deepEqual(t.meta().failed, ["amazon"]);
  t.s.log.length = 0;
  const again = await t.run({ now: NOW + 3600e3 });
  assert.deepEqual([again.status, again.unchanged, again.failed], ["ok", true, ["amazon"]], "same data, the stale one still stale: nothing to download");
  assert.equal(t.s.log.filter((l) => l.path.endsWith(".parquet")).length, 0);
  const all = await setup({ stale: { amazon: "old", workday: "old" } });
  const ra = await all.run();
  assert.deepEqual([ra.status, ra.format], ["stale", undefined]);
  assert.equal(ra.sourceAt, null, "no date of their own: none is made up (not today's)");
  const dated = await setup({ stale: { amazon: "2026-12-02", workday: { last_updated: "2026-12-09T05:00:00Z" } } });
  assert.equal((await dated.run()).sourceAt, "2026-12-09T00:00:00.000Z", "the newest of the sources' own dates");
  await dated.s.close();
  assert.equal(staleDay("nonsense"), null);
  assert.deepEqual(all.meta().boards, {});
  await t.s.close(); await all.s.close();
});

test("four days with this program's own jobs file lost on day 2 and cut on day 3: the library still says a job is held, so one older than 30 days is never dropped", async () => {
  const t = await setup();
  const old = { ...t.f.workday[0], ats_id: "R20", title: "Data Analyst", posted_at: new Date(NOW - 29 * DAY).toISOString().slice(0, 10) + "T00:00:00", url: t.f.workday[0].url.replace(/R1$/, "R20") };
  t.s.files.workday = parquet([...t.f.workday, old]);
  const libraryFile = path.join(t.dir, "jobs.v1.jsonl.gz");
  const writeLibrary = () => fs.writeFileSync(libraryFile, zlib.gzipSync(ids(t.out, WDB).map((id) => JSON.stringify({ job_key: `${WDB}:${id}`, status: "open", source: "stapply" })).join("\n") + "\n"));
  const nextDay = (n) => { t.s.generatedAt = iso(NOW + n * DAY - 3600e3); return { ...day(n), libraryFile }; };
  assert.equal((await t.run({ libraryFile })).status, "ok");                   // day 1
  assert.ok(ids(t.out, WDB).includes("R20"));
  writeLibrary();                                                              // what run.py wrote to pipeline/out
  fs.rmSync(t.out);                                                            // day 2: the file is gone
  const r2 = await t.run(nextDay(1));
  assert.equal(r2.status, "ok");
  assert.ok(ids(t.out, WDB).includes("R20"), "day 2: still held, though 30 days old and our own file lost it");
  assert.equal(t.meta().boards[WDB], 9);
  const cut = fs.readFileSync(t.out).subarray(0, 30);                          // day 3: the file is cut
  fs.writeFileSync(t.out, cut);
  const r3 = await t.run(nextDay(2));
  assert.equal(r3.status, "ok");
  assert.ok(ids(t.out, WDB).includes("R20"), "day 3: the same with a cut file");
  const r4 = await t.run(nextDay(3));                                          // day 4: all normal again
  assert.ok(ids(t.out, WDB).includes("R20") && r4.status === "ok", "day 4: it stays");
  // without the library the same job would be dropped: that is what the library is for
  const bare = await setup();
  bare.s.files.workday = t.s.files.workday;
  await bare.run();
  fs.rmSync(bare.out);
  bare.s.generatedAt = iso(NOW + 2 * DAY - 3600e3);
  await bare.run(day(2));
  assert.ok(!ids(bare.out, WDB).includes("R20"), "no file and no library: nothing says it was held");
  await t.s.close(); await bare.s.close();
});

test("text: a <script that is never closed loses only that word, the text after it stays", () => {
  assert.equal(plainText("<p>Know HTML such as <script and CSS.</p><p>Requirements: SQL</p>"), "Know HTML such as and CSS.\nRequirements: SQL");
  assert.equal(plainText("<p>a</p><style>never closed <p>b</p>"), "a\nnever closed b");
  assert.equal(plainText("<p>x</p><script>evil()</script><p>y</p>"), "x\ny");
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

test("the library's key for a posting is the one pipeline/extra.py makes: the path as written (non-English letters stay), and every key of a joined job counts", async () => {
  assert.equal(libraryKey("workday", "workday:t/wd1/S", "R1", "https://t.wd1.myworkdayjobs.com/en-US/S/job/Austin-TX/Caf\u00e9-R20"), "workday:t/wd1/S:Caf\u00e9-R20");
  assert.equal(libraryKey("workday", "workday:t/wd1/S", "R1", "https://t.wd1.myworkdayjobs.com/S/job/Austin/Role%20X_R2?x=1#y"), "workday:t/wd1/S:Role%20X_R2");
  assert.equal(libraryKey("amazon", "amazon:amazon", "123", "https://www.amazon.jobs/en/jobs/123/x"), "amazon:amazon:123");
  const { libraryKeys } = await import("../src/lib/extra-read.mjs");
  const f = path.join(tmp("extra"), "jobs.v1.jsonl.gz");
  fs.writeFileSync(f, zlib.gzipSync([{ job_key: "workday:t/wd1/S:R20", job_keys: ["workday:t/wd1/S:R20", "workday:t/wd1/S:R21"], status: "open", source: "stapply" },
    { job_key: "workday:t/wd1/S:R30", status: "closed", source: "stapply" }, { job_key: "greenhouse:x:1", status: "open", source: null }].map((r) => JSON.stringify(r)).join("\n") + "\n"));
  assert.deepEqual([...await libraryKeys(f)].sort(), ["workday:t/wd1/S:R20", "workday:t/wd1/S:R21"]);
});

test("progress: every source is looked at first (done/total sources), then the texts are fetched with a total known before the first one; numbers never go back", async () => {
  const t = await setup();
  const notes = [];
  const r = await t.run({ wholeBelow: 0, onProgress: (n) => notes.push({ ...n }) });
  assert.equal(r.status, "ok");
  const firstJobs = notes.findIndex((n) => n.part === "jobs");
  assert.ok(firstJobs > 0 && notes.slice(0, firstJobs).every((n) => n.part === "look"), "round one (the lists) finishes before round two (the texts) starts");
  const looks = notes.filter((n) => n.part === "look");
  assert.equal(looks.at(-1).done, looks.at(-1).total);
  const jobs = notes.filter((n) => n.part === "jobs");
  assert.ok(jobs.every((n) => n.total === jobs[0].total), "the total is the same from the first note on");
  assert.equal(jobs.at(-1).done, jobs.at(-1).total);
  assert.ok(jobs.length >= 2);
  for (let i = 1; i < notes.length; i++) assert.ok(notes[i].bytes >= notes[i - 1].bytes, "bytes only grow");
  for (const part of ["look", "jobs"]) { const d = notes.filter((n) => n.part === part).map((n) => n.done); assert.deepEqual(d, [...d].sort((a, b) => a - b), `${part} never goes back`); }
  assert.equal(r.bytes, notes.at(-1).bytes, "the answer carries the bytes really fetched");
  await t.s.close();
});

test("while one source's list is being read the megabytes so far keep coming (same counts, more bytes), never fewer", async () => {
  const t = await setup();
  const notes = [];
  const r = await t.run({ wholeBelow: 0, tickMs: 0, onProgress: (n) => notes.push({ ...n }) });
  assert.equal(r.status, "ok");
  const looks = notes.filter((n) => n.part === "look");
  // more than the 1 + 2 notes of "start, source one, source two": the bytes of the reads in between were told too
  assert.ok(looks.length > 3, `only ${looks.length} look notes`);
  assert.ok(looks.some((n, i) => i > 0 && n.done === looks[i - 1].done && n.bytes > looks[i - 1].bytes), "the same source, more bytes");
  for (let i = 1; i < notes.length; i++) assert.ok(notes[i].bytes >= notes[i - 1].bytes);
  // with the usual pace (every half second) a short read is not flooded
  const quiet = [];
  const t2 = await setup();
  await t2.run({ wholeBelow: 0, onProgress: (n) => quiet.push(n) });
  assert.ok(quiet.length < notes.length, "the default pace says less than tickMs 0");
  await t.s.close(); await t2.s.close();
});

test("while a source's list is read the note says how far inside it (row groups read), 0 to 1, never back; the next source starts again from 0", async () => {
  const t = await setup();
  const notes = [];
  await t.run({ wholeBelow: 0, tickMs: 0, onProgress: (n) => notes.push({ ...n }) });
  const looks = notes.filter((n) => n.part === "look");
  assert.ok(looks.some((n) => n.frac > 0), "a fraction inside a source was told");
  assert.ok(looks.every((n) => n.frac == null || (n.frac >= 0 && n.frac <= 1)));
  // the position of the lists (done + frac) over the total never goes back, though the fraction starts again for each source
  const pos = looks.map((n) => (n.done + (n.frac ?? 0)) / n.total);
  assert.deepEqual(pos, [...pos].sort((a, b) => a - b));
  await t.s.close();
});

test("a read into a side folder leaves the folder in use untouched until swapStaged moves it; a stopped read leaves nothing there", async () => {
  const t = await setup();
  await t.run();                                            // the data in use
  const live = path.join(t.dir, "extra"), side = path.join(t.dir, "extra.next");
  const before = fs.readFileSync(path.join(live, "jobs.jsonl.gz"));
  t.s.generatedAt = iso(NOW - 1800e3);                      // the source published again
  const r = await readExtra({ dir: live, outDir: side, sourcesFile: sourcesFile(t.dir), base: t.s.base, now: NOW });
  assert.equal(r.status, "ok");
  assert.ok(fs.existsSync(path.join(side, "jobs.jsonl.gz")) && fs.existsSync(path.join(side, "meta.json")));
  assert.deepEqual(fs.readFileSync(path.join(live, "jobs.jsonl.gz")), before, "what run.py reads is not touched");
  assert.equal(JSON.parse(fs.readFileSync(path.join(live, "meta.json"), "utf8")).generated_at, iso(NOW - 3600e3));
  assert.equal(swapStaged(side, live), true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(live, "meta.json"), "utf8")).generated_at, iso(NOW - 1800e3));
  assert.ok(!fs.existsSync(path.join(side, "jobs.jsonl.gz")));
  assert.equal(swapStaged(side, live), false, "nothing staged: nothing moves");
  // unchanged data: nothing is written to the side folder
  const again = await readExtra({ dir: live, outDir: side, sourcesFile: sourcesFile(t.dir), base: t.s.base, now: NOW });
  assert.equal(again.unchanged, true);
  assert.ok(!fs.existsSync(path.join(side, "meta.json")));
  await t.s.close();
});

test("peekExtra reads only the list file: it says whether there is something to download and writes nothing", async () => {
  const t = await setup();
  const dir = path.join(t.dir, "extra");
  const first = await peekExtra({ dir, sourcesFile: sourcesFile(t.dir), base: t.s.base, now: NOW });
  assert.deepEqual([first.status, first.need, first.first, first.reason], ["ok", true, true, "new"]);
  assert.deepEqual(t.s.log.map((l) => l.path), ["/jobs/v1/manifest.json"], "only the list file was asked for");
  assert.ok(!fs.existsSync(dir) || fs.readdirSync(dir).length === 0, "nothing is written");
  await t.run();
  t.s.log.length = 0;
  const same = await peekExtra({ dir, sourcesFile: sourcesFile(t.dir), base: t.s.base, now: NOW });
  assert.deepEqual([same.need, same.first, same.reason], [false, false, "same"]);
  t.s.generatedAt = iso(NOW - 600e3);
  assert.deepEqual([(await peekExtra({ dir, sourcesFile: sourcesFile(t.dir), base: t.s.base, now: NOW })).need], [true]);
  t.s.generatedAt = iso(NOW - 10 * DAY);
  assert.equal((await peekExtra({ dir, sourcesFile: sourcesFile(t.dir), base: t.s.base, now: NOW })).reason, "stale");
  await t.s.close();
  const off = await peekExtra({ dir, sourcesFile: sourcesFile(t.dir), base: t.s.base, now: NOW, timeoutMs: 2000 });
  assert.deepEqual([off.status, off.need], ["offline", false]);
});

test("as its own process: progress lines go to the side channel and the result line stays the last", async () => {
  const t = await setup();
  const out = await new Promise((res) => {
    const c = spawn(process.execPath, [MAIN], { env: { ...process.env, OJ_EXTRA_DIR: path.join(t.dir, "extra"), OJ_EXTRA_OUT_DIR: path.join(t.dir, "extra.next"), OJ_EXTRA_SOURCES: sourcesFile(t.dir), OJ_EXTRA_BASE: t.s.base, OJ_EXTRA_NOW: String(NOW) } });
    let o = ""; c.stdout.on("data", (d) => (o += d)); c.on("close", () => res(o));
  });
  assert.match(out, /OJ_EXTRA_PROGRESS \{[^}]*"part":"look"/);
  assert.match(out.trim().split("\n").at(-1), /^OJ_EXTRA_RESULT \{/);
  await t.s.close();
});
