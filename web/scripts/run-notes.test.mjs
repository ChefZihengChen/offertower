// What is kept about an AI run that did not finish (lib/guard/fail-note.ts, core.ts end / keep, table ai_run_note) and the AI log's
// export for one run or a period (lib/guard/export-range.ts, core.ts exportLog, log-export.ts). On a real embedded Postgres with the
// real SQL files, with the real personal-information index (pii-core.mjs). Everyone and everything here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { createGuard } from "../src/lib/guard/core.ts";
import { clip, echoes, failNote, MAX_ERROR, scrub } from "../src/lib/guard/fail-note.ts";
import { parseExport } from "../src/lib/guard/export-range.ts";
import { exportFile } from "../src/lib/guard/log-export.ts";
import { buildIndex, scan } from "../src/lib/guard/pii-core.mjs";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const parts = fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort();
const dirs = [];
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "oj-run-notes-")); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

const U = "00000000-0000-4000-8000-0000000000d1";
const FACT = "Built a weekly inventory report for the Lakeside store team in a Python script";
const KNOWN = { companies: ["Quillstone Software Inc."], titles: ["Product Analyst (Rotational)"], names: ["Mira Quill", "Mira", "Quill"], content: [FACT] };
const INDEX = buildIndex({ names: ["Mira Quill"], emails: ["mira.quill@example.com"], phones: ["+1 408 555 0142"], passages: [FACT] });
const check = async (text) => scan(text, INDEX);

// ------------------------------------------------------------------------------------------------ the error words, on their own

test("scrub: keys, emails, links, paths, phone numbers, and the user's own companies, titles, names and sentences become marks", () => {
  const raw = [
    "Error 401: Bearer " + "abcdefghijklmnop1234 rejected; key sk-ant-" + "api03-abcDEF1234567890xyz", // privacy-scan: allow (made-up key, split so no scanner takes it for a real one)
    "mail mira.quill@example.com, see https://quillstone.example/jobs/42 or quillstone.io/careers",
    "at /Users/mira quill/Desktop/open-jobhunt/web/src/lib/x.ts:12 and C:\\Users\\Mira\\x.txt and ~/notes/today.md", // privacy-scan: allow (made-up paths)
    "call +1 (408) 555-0142 on 2026-12-21",
    "while tailoring for Quillstone Software Inc. (Quillstone), Product Analyst, Mira Quill wrote:",
    FACT,
  ].join("\n");
  const { text, removed } = scrub(raw, KNOWN);
  assert.deepEqual(removed, ["company", "content", "email", "key", "name", "path", "phone", "title", "url"]);
  for (const gone of ["abcdefghijklmnop1234", "sk-ant", "mira.quill", "example.com", "quillstone.io", "/Users", "C:\\Users", "~/notes", "555-0142", "Quillstone", "Product Analyst", "Mira", "Quill", "Lakeside"])
    assert.ok(!text.includes(gone), `${gone} is gone`);
  assert.match(text, /Error 401: \[\[key\]\] rejected/);
  assert.match(text, /on 2026-12-21/, "a date is not a phone number");
  // the whole name goes as one, not in halves
  assert.match(text, /\[\[name\]\] wrote/);
});

test("scrub: an ordinary error stays as it is, and a generic first word of a company is not taken for the company", () => {
  const plain = "TypeError: Cannot read properties of undefined (reading 'map') at step write, exit code 1";
  assert.deepEqual(scrub(plain, KNOWN), { text: plain, removed: [] });
  const r = scrub("The data was not valid JSON", { ...KNOWN, companies: ["Data Systems LLC"] });
  assert.equal(r.text, "The data was not valid JSON");
});

test("echoes: an error that repeats 24 characters of what was asked or answered (10 with Chinese) is seen, also through JSON escapes", () => {
  const asked = ['{"facts":"Led the spring\\nvolunteer drive for the campus food pantry"}', "我在学校的图书馆做了两年的学生助理工作"];
  assert.ok(echoes("Unexpected token near: volunteer drive for the campus food", asked));
  assert.ok(echoes("解析失败：图书馆做了两年的学生助理", asked));
  assert.ok(!echoes("Unexpected token near position 12", asked));
  assert.ok(!echoes("the campus", asked), "a short piece is not enough");
});

test("clip: long words keep their beginning and their end, and never pass the limit", () => {
  const long = `start ${"x".repeat(2000)} end`;
  const c = clip(long);
  assert.ok(c.length <= MAX_ERROR);
  assert.ok(c.startsWith("start ") && c.endsWith(" end"));
  assert.equal(clip("short"), "short");
});

test("failNote: nothing said, nothing checked, something personal left, an echo, and a clean error each end as they should", async () => {
  const known = async () => KNOWN;
  assert.deepEqual(await failNote("  ", { known, check }), { state: "none", error: null, removed: [] });
  assert.deepEqual(await failNote(null, { known, check }), { state: "none", error: null, removed: [] });
  // no way to check: nothing kept
  assert.equal((await failNote("rate limited", { known })).state, "unchecked");
  assert.equal((await failNote("rate limited", { known, check: async () => null })).state, "unchecked");
  // the user's words could not be read: nothing kept, nothing thrown
  assert.deepEqual(await failNote("rate limited", { known: async () => { throw new Error("db down"); }, check }), { state: "unchecked", error: null, removed: [] });
  // a name the scrub could not know (written the other way round) is still found by the index: withheld, the words are not kept
  const w = await failNote("failed for Quill Mira at step write", { known: async () => ({ ...KNOWN, names: [] }), check });
  assert.deepEqual([w.state, w.error, w.removed.includes("name")], ["withheld", null, true]);
  // repeats what it was asked
  const e = await failNote("could not parse: spring volunteer drive for the campus food pantry", { known, check, asked: ["Led the spring volunteer drive for the campus food pantry"] });
  assert.deepEqual([e.state, e.error, e.removed], ["withheld", null, ["content"]]);
  // what is left is clean: kept, with what was taken out named
  const s = await failNote("API Error: 529 overloaded (mira.quill@example.com)\u0007", { known, check });
  assert.deepEqual(s, { state: "saved", error: "API Error: 529 overloaded ([[email]])", removed: ["email"] });
  // only the last 20,000 characters are read, and the kept words are clipped
  const big = await failNote(`${"a".repeat(30_000)} tail`, { known, check });
  assert.equal(big.state, "saved");
  assert.ok(big.error.length <= MAX_ERROR && big.error.endsWith(" tail"));
});

// ------------------------------------------------------------------------------------------------ what an export asks for

test("parseExport: a run, a period, all of it; anything else is refused rather than read as everything", () => {
  assert.deepEqual(parseExport({ format: "json" }), { ok: true, format: "json", query: { names: false }, range: {} });
  const r = parseExport({ format: "csv", run: "Ab_c-1" });
  assert.deepEqual([r.ok, r.query, r.range, r.name], [true, { run: "Ab_c-1", names: false }, { run: "Ab_c-1" }, "run-Ab_c-1"]);
  const p = parseExport({ format: "json", from: "2026-12-01", to: "2026-12-21", names: true });
  assert.equal(p.ok, true);
  assert.equal(p.query.names, true);
  assert.equal(new Date(p.query.since).getTime(), new Date(2026, 11, 1).getTime());
  assert.equal(new Date(p.query.until).getTime(), new Date(2026, 11, 22).getTime(), "the last day is included");
  assert.deepEqual([p.range, p.name], [{ from: "2026-12-01", to: "2026-12-21" }, "2026-12-01_2026-12-21"]);
  assert.equal(parseExport({ format: "json", from: "2026-12-01" }).name, "2026-12-01_today");
  assert.equal(parseExport({ format: "json", to: "2026-12-01" }).name, "start_2026-12-01");
  assert.equal(parseExport({ format: "json", from: "2026-12-21", to: "2026-12-21" }).ok, true, "one day");
  for (const [body, error] of [
    [null, "bad_request"], [[], "bad_request"], ["json", "bad_request"],
    [{ format: "xml" }, "bad_format"], [{}, "bad_format"],
    [{ format: "json", where: "1=1" }, "bad_request"],
    [{ format: "json", names: "yes" }, "bad_request"],
    [{ format: "json", run: "a b" }, "bad_request"], [{ format: "json", run: "x".repeat(41) }, "bad_request"], [{ format: "json", run: 5 }, "bad_request"],
    [{ format: "json", run: "abc", from: "2026-12-01" }, "bad_request"],
    [{ format: "json", from: "2026-02-30" }, "bad_request"], [{ format: "json", from: "12/01/2026" }, "bad_request"], [{ format: "json", to: "1999-01-01" }, "bad_request"],
    [{ format: "json", from: "2026-12-22", to: "2026-12-21" }, "bad_range"],
  ]) assert.deepEqual(parseExport(body), { ok: false, error }, JSON.stringify(body));
});

// ------------------------------------------------------------------------------------------------ on the database

async function world() {
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  for (const f of ["local_auth.sql", "schema.sql", ...parts.map((p) => `parts/${p}`)]) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
  const als = new AsyncLocalStorage();
  let clock = null;
  const db = { q: async (sql, p = []) => (await (als.getStore() ?? pg).query(sql, p)).rows, tx: (fn) => (als.getStore() ? fn() : pg.transaction((t) => als.run(t, fn))) };
  await pg.query("insert into auth.users (id, email) values ($1, 'x@localhost')", [U]);
  await pg.query("insert into profiles (user_id, display_name, school) values ($1, 'Mira Quill', 'Fictional State') on conflict (user_id) do update set display_name = 'Mira Quill'", [U]);
  await pg.query("insert into facts (user_id, kind, content) values ($1, 'experience', $2::jsonb)", [U, JSON.stringify({ statement: FACT, org: "Lakeside Grocers", role: "Store Assistant" })]);
  const card = (await db.q("insert into cards (user_id, source, custom, decision) values ($1, 'paste', $2::jsonb, 'want') returning id::int as id", [U, JSON.stringify({ company: "Quillstone Software", title: "Product Analyst" })]))[0].id;
  let version = "097d539+";
  const guard = createGuard({ db, dir: mk(), mailDirs: [], appendOnlyFlag: false, now: () => clock ?? new Date(), version: () => version, checkText: check });
  const run = async (o = {}) => {
    const b = await guard.begin({ actor: "background_ai", action: "tailor", subject: `card:${card}`, tool: "claude", kind: "tailor", card, trigger: "button" });
    assert.ok(b.ok);
    await guard.step(b.runId, { step: "write", ms: 5, tokens: 3, model: "test-model" });
    if (o.end !== false) await guard.end(b.runId, o);
    return b.runId;
  };
  const note = async (id) => (await db.q("select run_id, version, step, error_state, error, removed from ai_run_note where run_id = $1", [id]))[0];
  return { pg, db, card, guard, run, note, at: (d) => { clock = d; }, setVersion: (v) => { version = v; } };
}

test("a run keeps the code version it ran under; one that failed keeps the tool's words with the personal parts taken out", async () => {
  const w = await world();
  const ok = await w.run({ status: "ok", detail: "should not be kept" });
  assert.deepEqual(await w.note(ok), { run_id: ok, version: "097d539+", step: null, error_state: null, error: null, removed: null });
  const bad = await w.run({ status: "error", note: "other", detail: "Claude CLI exited 1: request for Quillstone Software (Product Analyst) by mira.quill@example.com timed out at /Users/mira/x.json", asked: ["system prompt", "input"] }); // privacy-scan: allow (made-up path)
  const n = await w.note(bad);
  assert.equal(n.version, "097d539+");
  assert.equal(n.error_state, "saved");
  assert.equal(n.error, "Claude CLI exited 1: request for [[company]] ([[title]]) by [[email]] timed out at [[path]]");
  assert.equal(n.removed, "company,email,path,title");
  // the words repeat a passage of the user's facts that the scrub did not catch (half a sentence): withheld
  const echo = await w.run({ status: "error", note: "other", detail: "bad JSON near: inventory report for the Lakeside store team in a Python", asked: [`{"facts":"${FACT}"}`] });
  assert.deepEqual([(await w.note(echo)).error_state, (await w.note(echo)).error], ["withheld", null]);
  // nothing said
  const quiet = await w.run({ status: "error", note: "timeout" });
  assert.equal((await w.note(quiet)).error_state, "none");
  // nothing in any kept text or in the log is the user's
  const all = JSON.stringify([...(await w.db.q("select * from ai_run_note")), ...(await w.db.q("select * from ai_log"))]);
  assert.doesNotMatch(all, /Quillstone|Mira|Quill|example\.com|Lakeside|Product Analyst/);
});

test("the version is kept with no git (a label like 0.1.0), and a note that cannot be written never stops the run or its end", async () => {
  const w = await world();
  w.setVersion(null);
  const id = await w.run({ status: "ok" });
  assert.equal((await w.note(id)).version, null);
  await w.pg.query("alter table ai_run_note rename to ai_run_note_gone");
  const lost = await w.run({ status: "error", note: "other", detail: "boom" });
  assert.ok(lost, "the run began and ended without the table");
  assert.ok((await w.db.q("select 1 from ai_log where run_id = $1 and event = 'end'", [lost])).length, "its end row is in the log");
  await w.pg.query("alter table ai_run_note_gone rename to ai_run_note");
});

test("the export: one run, or a period, codes only by default; company and title only when asked; the error words with each run", async () => {
  const w = await world(), g = w.guard;
  w.at(new Date(2026, 11, 10, 12));
  const early = await w.run({ status: "ok" });
  w.at(new Date(2026, 11, 20, 12));
  const late = await w.run({ status: "error", note: "other", detail: "Claude CLI exited 1: overloaded for Quillstone Software" });
  w.at(new Date(2026, 11, 21, 9));

  const one = await g.exportLog("json", { run: late });
  assert.ok(one.part && one.rows.length >= 3 && one.rows.every((r) => r.run_id === late));
  const file = JSON.parse(exportFile("json", { ...one, range: { run: late } }, new Date()));
  assert.deepEqual(file.range, { run: late });
  assert.match(file.note, /part of the log/);
  assert.ok(!file.fields.includes("company") && !file.fields.includes("title"));
  const last = file.rows.at(-1), before = file.rows.slice(0, -1);
  assert.deepEqual([last.version, last.error_state, last.error], ["097d539+", "saved", "Claude CLI exited 1: overloaded for [[company]]"]);
  assert.ok(before.every((r) => r.version === null && r.error === null), "a run's note stands once, on its last row");
  assert.doesNotMatch(JSON.stringify(file), /Quillstone|Product Analyst|Mira/);

  // a period, both days in it: only the late run (and not the export rows written after it)
  const span = parseExport({ format: "csv", from: "2026-12-15", to: "2026-12-20" });
  const dated = await g.exportLog("csv", span.query);
  assert.ok(dated.rows.length && dated.rows.every((r) => r.run_id === late));
  const csv = exportFile("csv", { ...dated, range: span.range }, new Date());
  assert.match(csv.split("\r\n")[0], /,version,error_state,error,prev_hash,hash,check$/);
  assert.match(csv.trim().split("\r\n").at(-1), /^# This file holds a part of the log/);
  assert.match(csv, /,097d539\+,saved,Claude CLI exited 1: overloaded for \[\[company\]\],/);

  // nothing in the period: nothing written, nothing handed out
  const seqBefore = (await w.db.q("select max(seq)::int as n from ai_log"))[0].n;
  assert.equal(await g.exportLog("json", parseExport({ format: "json", from: "2026-01-01", to: "2026-01-31" }).query), "empty");
  assert.equal(await g.exportLog("json", { run: "nosuchrun" }), "empty");
  assert.equal((await w.db.q("select max(seq)::int as n from ai_log"))[0].n, seqBefore, "no export row for an empty export");

  // the user asks for names: company and title of the job, nothing else of theirs
  const named = await g.exportLog("json", { run: early, names: true });
  const nf = JSON.parse(exportFile("json", named, new Date()));
  assert.ok(nf.fields.includes("company") && nf.fields.includes("title"));
  assert.ok(nf.rows.filter((r) => r.subject === `card:${w.card}`).every((r) => r.company === "Quillstone Software" && r.title === "Product Analyst"));
  assert.doesNotMatch(JSON.stringify(nf), /Mira|Lakeside|example\.com/);

  // every export is a row of the log, saying which part was taken
  const notes = (await w.db.q("select note from ai_log where event = 'export' order by seq")).map((r) => r.note);
  assert.deepEqual(notes, ["format=json,part=run", "format=csv,part=dates", "format=json,part=run,names=1"]);
  // all of it: no part
  const whole = await g.exportLog("json");
  assert.equal(whole.part, false);
  assert.ok(!("range" in JSON.parse(exportFile("json", whole, new Date()))));
});

test("the export reads kept error words once more: what became personal since (a new job's company) does not leave in the file", async () => {
  const w = await world(), g = w.guard;
  const id = await w.run({ status: "error", note: "other", detail: "request for Brightfield Labs failed" });
  assert.equal((await w.note(id)).error, "request for Brightfield Labs failed");
  await w.db.q("insert into cards (user_id, source, custom, decision) values ($1, 'paste', $2::jsonb, 'want')", [U, JSON.stringify({ company: "Brightfield Labs", title: "Data Analyst" })]);
  const log = await g.exportLog("json", { run: id });
  const row = JSON.parse(exportFile("json", log, new Date())).rows.at(-1);
  assert.deepEqual([row.error_state, row.error], ["saved", "request for [[company]] failed"]);
  // what is stored is not changed by the export
  assert.equal((await w.note(id)).error, "request for Brightfield Labs failed");
});

// ------------------------------------------------------------------------------------------------ what the record page says of it

test("the record page: the version, how far a run got, the error with its marks in words, and what 'Copy error details' copies", async () => {
  const L = await import("../src/components/log-text.ts");
  const zh = (a) => a, en = (_a, b) => b;
  assert.equal(L.versionText(en, { version: "097d539" }), "097d539");
  assert.equal(L.versionText(en, { version: "097d539+" }), "097d539 (changed on this computer)");
  assert.equal(L.versionText(zh, { version: "097d539+" }), "097d539（本机有改动）");
  assert.equal(L.versionText(en, { version: null }), "Not recorded");
  assert.match(L.versionText(en, {}), /older entry/);

  const steps = [{ step: "prepare", status: "ok" }, { step: "write", status: "ok" }, { step: "review", status: "quota" }];
  assert.equal(L.reachedText(en, { version: "x", at_step: null, after_step: null, steps }), 'Finished "Write the resume and answers", failed at "Check against your experience"');
  assert.equal(L.reachedText(zh, { version: "x", at_step: "prepare", after_step: null, steps: [] }), "卡在第一步「读岗位」");
  assert.equal(L.reachedText(en, { version: "x", at_step: null, after_step: "save", steps: [] }), 'Stopped after "Save"');
  assert.equal(L.reachedText(en, { version: "x", at_step: null, after_step: null, steps: [] }), "");

  const saved = { state: "saved", text: "exited 1 for [[company]] at [[path]] ([[email]])", removed: ["company", "email", "path"] };
  assert.deepEqual(L.errorText(en, { error: saved }), { code: "exited 1 for [removed: company name] at [removed: folder path] ([removed: email])",
    note: "Personal information and company names were removed before this was saved." });
  assert.equal(L.errorText(zh, { error: saved }).code, "exited 1 for ［已去掉：公司名］ at ［已去掉：文件夹路径］ (［已去掉：邮箱］)");
  assert.deepEqual(L.errorText(en, { error: { state: "saved", text: "overloaded", removed: [] } }), { code: "overloaded", note: "" });
  for (const [state, re] of [["none", /gave no error/], ["unchecked", /could not be checked/], ["withheld", /none of it was kept/]])
    assert.match(L.errorText(en, { error: { state, text: null, removed: [] } }).note, re, state);
  assert.match(L.errorText(en, {}).note, /older entry/);

  const report = L.errorReport(en, { id: "Ab12", tool: "claude", client: null, model: "test-model", version: "097d539", error: saved, at_step: "write", after_step: "prepare", steps: [] });
  assert.equal(report, ["Error message: exited 1 for [removed: company name] at [removed: folder path] ([removed: email])", 'Got as far as: Finished "Read the job", failed at "Write the resume and answers"',
    "Code version: 097d539", "Run id: Ab12", `Tool: ${L.toolText(en, { tool: "claude", client: null })}`, "Model: test-model"].join("\n"));
  assert.doesNotMatch(report, /\[\[/);

  // the export's own words: no company unless ticked, and what a period export leaves out
  assert.match(L.exportNamesNote(en, false), /only a number/);
  assert.match(L.exportNamesNote(en, true), /which companies/);
  assert.equal(L.exportedText(en, 1, false), "Exported 1 entry to your browser's downloads folder. No company names.");
  assert.match(L.exportedText(zh, 12, true), /^已导出 12 条.*有公司名和岗位名/);
  assert.match(L.exportNote(en, true), /^Exports by time only; the page's other filters are not used\. Your name/);
  assert.match(L.exportNote(en, false), /^Your name, email, phone and resume content are never in the file/);
});
