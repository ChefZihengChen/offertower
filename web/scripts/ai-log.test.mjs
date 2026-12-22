// The AI log as a log one can look things up in (src/lib/guard/core.ts step / listRuns / changesOf / exportLog, log-read.ts, log-export.ts,
// components/log-text.ts, changes-text.ts): steps, how long, who started it, filters, search, before and after, the export. On a real embedded
// Postgres with the real SQL files. Everyone and everything here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { askAi, readUsed } from "../src/lib/ai-cli.ts";
import { FIELDS, firstBreak, link } from "../src/lib/guard/chain.ts";
import { createGuard } from "../src/lib/guard/core.ts";
import { exportFile } from "../src/lib/guard/log-export.ts";
import * as R from "../src/lib/guard/log-read.ts";
import { hasCjk } from "../src/components/guard-text.ts";
import * as L from "../src/components/log-text.ts";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const parts = fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort();
const zh = (a) => a, en = (_a, b) => b;
const dirs = [];
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "oj-ai-log-")); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

const U = "00000000-0000-4000-8000-0000000000c1", U2 = "00000000-0000-4000-8000-0000000000c2";
/** A database of its own with one user, one job (card 1) and its materials, and a guard on it. `fail(re)`: the next statements that match it fail. */
async function world() {
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  for (const f of ["local_auth.sql", "schema.sql", ...parts.map((p) => `parts/${p}`)]) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
  const als = new AsyncLocalStorage();
  let failing = null, clock = null;
  const db = {
    q: async (sql, p = []) => { if (failing?.(sql, p)) throw new Error("disk full"); return (await (als.getStore() ?? pg).query(sql, p)).rows; },
    tx: (fn) => (als.getStore() ? fn() : pg.transaction((t) => als.run(t, fn))),
  };
  for (const [u, mail] of [[U, "x@localhost"], [U2, "y@localhost"]]) await pg.query("insert into auth.users (id, email) values ($1, $2)", [u, mail]);
  await pg.query("insert into profiles (user_id, display_name, school) values ($1, 'Mira Quill', 'Fictional State') on conflict (user_id) do update set display_name = 'Mira Quill', school = 'Fictional State'", [U]);
  const card = (await db.q("insert into cards (user_id, source, custom, decision) values ($1, 'paste', $2::jsonb, 'want') returning id::int as id", [U, JSON.stringify({ company: "Quillstone Software", title: "Product Analyst" })]))[0].id;
  const dir = mk(), guard = createGuard({ db, dir, mailDirs: [], appendOnlyFlag: false, now: () => clock ?? new Date() });
  return { pg, db, dir, card, guard, fail: (f) => { failing = f; }, at: (d) => { clock = d; }, rows: () => db.q("select * from ai_log order by seq") };
}
const resume = (text) => JSON.stringify({ education: [], experience: [{ org: "Harbor Analytics", title: "Intern", location: null, start: "2025-05", end: "2025-08", bullets: [{ text, facts: [1] }] }], projects: [], skills: [] });

test("every step of a run is a row of its own: who started it, how long, tokens that add up to the total, the version it made; the chain holds and a change to any field of a step row is found", async () => {
  const w = await world(), g = w.guard;
  const b = await g.begin({ actor: "background_ai", action: "tailor", subject: `card:${w.card}`, tool: "claude", kind: "tailor", card: w.card, trigger: "button" });
  assert.ok(b.ok);
  assert.equal(await g.step(b.runId, { step: "prepare", ms: 12_000 }), true);
  assert.equal(await g.step(b.runId, { step: "write", ms: 58_000, tokens: 14_000, model: "test-model" }), true);
  assert.equal(await g.step(b.runId, { step: "review", ms: 31_000, tokens: 6_000, model: "test-model", left: 2, status: "not_passed" }), true);
  assert.equal(await g.step(b.runId, { step: "fix", ms: 40_000, tokens: 5_000, model: "test-model" }), true);
  assert.equal(await g.step(b.runId, { step: "review", round: 2, ms: 20_000, tokens: 3_000, model: "test-model" }), true);
  const watch = [{ table: "packs", where: "card_id = $1", params: [w.card] }];
  const first = await g.commit(b.runId, b.epoch, () => w.db.q("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'agent', $3::jsonb)", [w.card, U, resume("Built weekly reports in SQL")]), { watch, user: U, card: w.card, label: "materials", content: "SECRET WORDS" });
  assert.ok(first.ok);
  assert.ok(await g.end(b.runId, { status: "ok", billing: "subscription" }));
  const it = (await g.listRuns({ days: 1 })).items.find((i) => i.id === b.runId);
  assert.deepEqual([it.trigger, it.model, it.tokens, it.recorded, it.result], ["button", "test-model", 28_000, true, "ok"]);
  assert.equal(it.steps.reduce((n, s) => n + (s.tokens ?? 0), 0), it.tokens, "the steps add up to the total");
  assert.deepEqual(it.steps.map((s) => [s.step, s.round, s.left, s.ms]), [["prepare", null, null, 12_000], ["write", null, null, 58_000], ["review", null, 2, 31_000], ["fix", null, null, 40_000], ["review", 2, null, 20_000]]);
  assert.ok(it.ms !== null && it.ms >= 0);
  assert.deepEqual(it.made, { kind: "pack", id: it.made.id, from: null, to: 1 });
  assert.equal(it.seqTo - it.seq, 7, "begin, five steps, the write, the end");
  assert.equal(L.rowsText(zh, it), `#${it.seq}–#${it.seqTo}`);
  // the write of a second version says from which to which
  const b2 = await g.begin({ actor: "chat_ai", action: "task_submit", subject: `card:${w.card}`, tool: "oj", trigger: "chat", client: "codex" });
  await g.commit(b2.runId, b2.epoch, () => w.db.q("update packs set version = version + 1, resume = $2::jsonb where card_id = $1", [w.card, resume("Built weekly reports in SQL and Tableau")]), { watch, user: U, card: w.card });
  await g.end(b2.runId, {});
  const it2 = (await g.listRuns({ days: 1 })).items.find((i) => i.id === b2.runId);
  assert.deepEqual([it2.made.from, it2.made.to, it2.client, it2.trigger], [1, 2, "codex", "chat"]);
  assert.equal(L.changedText(zh, it2), "改了：简历和答案第 1 → 2 版");
  assert.equal((await g.verify()).ok, true);
  // nothing of what was written, and no name, in the table or in the backup file
  const rows = await w.rows(), file = fs.readFileSync(path.join(w.dir, "ai-log.jsonl"), "utf8");
  for (const s of [JSON.stringify(rows), file]) assert.doesNotMatch(s, /Quill|Mira|Harbor|weekly|SECRET|Fictional|localhost/i);
  for (const r of rows.filter((x) => x.event === "step")) assert.match(r.note, /^[a-z0-9_.:=,-]{1,80}$/);
  // any field of a step row changed: the check names that row
  const clean = rows.map((r) => ({ ...r, seq: Number(r.seq) })), k = clean.findIndex((r) => r.event === "step");
  assert.equal(firstBreak(clean), null);
  for (const f of FIELDS.filter((x) => x !== "seq")) {
    const bad = clean.map((r, i) => (i === k ? { ...r, [f]: typeof r[f] === "number" ? r[f] + 1 : `${r[f] ?? ""}x` } : r));
    assert.deepEqual(firstBreak(bad), { seq: clean[k].seq, kind: "changed_row" }, f);
  }
});

test("the longest step fits the note whole; an unknown trigger or tool name is not written; a tool that says no tokens leaves the total unknown, never 0", async () => {
  const w = await world(), g = w.guard;
  const b = await g.begin({ actor: "background_ai", action: "tailor", subject: `card:${w.card}`, tool: "claude", trigger: "mira@example.com", client: "evil name" });
  assert.equal((await w.rows()).at(-1).note, "trigger=unsaid");
  await g.step(b.runId, { step: "a_very_long_step_name", round: 5000, ms: 1e12, left: 99_999, tokens: 10, model: "Model-Name_That.Is:Much-Too-Long-To-Fit" });
  const n = (await w.rows()).at(-1).note;
  assert.ok(n.length <= 80, n);
  assert.match(n, /^step=a_very_long_step,try=99,ms=99999999,n=999,model=model-name_that\.is:much-$/);
  await g.step(b.runId, { step: "write", ms: 5, model: "test-model" });
  await g.step(b.runId, { step: "review", ms: 5, model: "test-model", tokens: 7 });
  await g.end(b.runId, {});
  const it = (await g.listRuns({ days: 1 })).items[0];
  assert.equal(it.tokens, null);
  assert.equal(L.missingText(zh, it), "工具没告诉我们");
});

test("a step that cannot be written ends the run: its programs are killed and nothing more is written", async () => {
  const w = await world(), g = w.guard;
  const b = await g.begin({ actor: "background_ai", action: "tailor", subject: `card:${w.card}`, tool: "claude", trigger: "button" });
  let killed = 0;
  g.child(b.runId, { kill: () => { killed++; return true; } }, { group: false });
  w.fail((sql, p) => /insert into ai_log/.test(sql) && p[2] === "step");
  assert.equal(await g.step(b.runId, { step: "write", ms: 5 }), false);
  w.fail(null);
  assert.equal(killed, 1);
  let wrote = false;
  assert.deepEqual(await g.commit(b.runId, b.epoch, async () => { wrote = true; }), { ok: false, code: "log_failed" });
  assert.equal(wrote, false);
  assert.equal(await g.step(b.runId, { step: "review", ms: 5 }), false);
  await g.end(b.runId, { status: "error", note: "other" });
  assert.equal((await g.verify()).ok, true);
  assert.equal(await g.step("no-such-run", { step: "write" }), false);
});

test("where it got stuck: the step it was at goes on its last row; after a crash the next start says the last step it had finished", async () => {
  const w = await world(), g = w.guard;
  const go = async (o) => { const b = await g.begin({ actor: "background_ai", action: "tailor", subject: `card:${w.card}`, tool: "claude", trigger: "button" }); await g.step(b.runId, { step: "prepare", ms: 5 }); g.progress(b.runId, "写简历", "write"); if (o) await g.end(b.runId, o); return b.runId; };
  const id = await go({ status: "error", note: "quota" });
  const it = (await g.listRuns({ days: 1 })).items.find((i) => i.id === id);
  assert.deepEqual([it.why, it.at_step], ["quota", "write"], "the reason is still the reason alone");
  assert.equal(L.failedText(zh, it), "卡在「写简历和答案」：Claude Code 的额度用完了。");
  assert.equal(L.failedText(en, it), 'Failed at "Write the resume and answers": Your Claude Code plan had run out.');
  assert.deepEqual(L.nextWay(zh, it, { job: true, aiStopped: false }), { href: `/apply/${w.card}`, text: "额度恢复后重新定制" });
  const fine = await go({ status: "ok" });
  assert.equal((await w.rows()).filter((r) => r.run_id === fine).at(-1).note, null, "a run that finished names no step");
  const crashed = await go(null);
  const next = createGuard({ db: w.db, dir: w.dir, mailDirs: [], appendOnlyFlag: false });
  await next.ready();
  assert.equal((await w.rows()).filter((r) => r.run_id === crashed).at(-1).note, "app_closed,after=prepare");
  const c = (await next.listRuns({ days: 1 })).items.find((i) => i.id === crashed);
  assert.deepEqual([c.why, c.after_step, R.outcomeOf(c)], ["app_closed", "prepare", "stopped"]);
  assert.match(L.failedText(zh, c), /^做完「读岗位」之后停的：/);
  assert.equal((await next.verify()).ok, true);
});

test("a log from before this version: still checks out, no old row is touched, and what it never had reads as not recorded", async () => {
  const w = await world();
  const at = (s) => new Date(Date.now() - 3600_000 + s * 1000).toISOString();
  const blank = { subject: "card:1", billing: null, host: null, digest: null, note: null, epoch: 0, tokens: null };
  let prev = null;
  for (const e of [{ event: "begin", at: at(0), status: "started" }, { event: "commit", at: at(80), status: "ok", note: "no_change" }, { event: "end", at: at(125), status: "ok" }]) {
    prev = link(prev, { ...blank, run_id: "oldrun000001", actor: "background_ai", action: "tailor", tool: "claude", ...e });
    await w.db.q(`insert into ai_log (seq, at, event, run_id, actor, action, subject, tool, status, tokens, billing, host, digest, note, epoch, prev_hash, hash) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
      [...FIELDS.map((k) => prev[k]), prev.prev_hash, prev.hash]);
  }
  const before = (await w.rows()).map((r) => r.hash);
  const b = await w.guard.begin({ actor: "chat_ai", action: "facts_get", subject: "facts", tool: "oj", trigger: "chat" });
  await w.guard.step(b.runId, { step: "write", ms: 1 });
  await w.guard.end(b.runId, {});
  assert.equal((await w.guard.verify()).ok, true);
  assert.deepEqual((await w.rows()).slice(0, 3).map((r) => r.hash), before);
  const it = (await w.guard.listRuns({ days: 1 })).items.find((i) => i.id === "oldrun000001");
  assert.deepEqual([it.ms, it.model, it.tokens, it.trigger, it.recorded, it.steps.length], [125_000, null, null, null, false, 0]);
  assert.equal(L.durationText(zh, it.ms), "2 分 5 秒");
  assert.equal(L.missingText(zh, it), "没记（这条是旧记录）");
  assert.equal(L.missingText(en, it), "Not recorded (older entry)");
  assert.equal(L.missingText(zh, { ...it, recorded: true }), "没记", "a new run nobody told the steps of is not called an older entry");
});

test("the filters and the search: result, tool, jobs by number, a record number, a run id; steps do not use up the list; the sum is of the whole list", async () => {
  const w = await world(), g = w.guard;
  const ids = {};
  const run = async (name, o, end, steps = 0) => { const b = await g.begin(o); for (let i = 0; i < steps; i++) await g.step(b.runId, { step: "write", ms: 1, tokens: 10, model: "test-model" }); await g.end(b.runId, end); ids[name] = b.runId; };
  const tailor = (card, tool) => ({ actor: "background_ai", action: "tailor", subject: `card:${card}`, tool, trigger: "button" });
  await run("good", tailor(w.card, "claude"), { status: "ok" }, 3);
  await run("quota", tailor(77, "codex"), { status: "error", note: "quota" });
  await run("check", tailor(77, "claude"), { status: "refused", note: "check_failed" });
  await run("cut", tailor(78, "claude"), { status: "stopped", note: "cut_all" });
  await run("api", tailor(78, "claude"), { status: "refused", note: "api_cap" });
  await run("look", { actor: "chat_ai", action: "facts_get", subject: "facts", tool: "oj", trigger: "chat", client: "claude" }, { status: "ok" });
  await g.note({ event: "handoff", actor: "extension", action: "handoff", subject: "card:77" });
  const got = async (o) => (await g.listRuns({ days: 1, ...o })).items.map((i) => Object.keys(ids).find((k) => ids[k] === i.id) ?? i.action).sort();
  assert.deepEqual(await got({ outcome: "failed" }), ["check", "quota"]);
  assert.deepEqual(await got({ outcome: "stopped" }), ["cut"]);
  assert.deepEqual(await got({ outcome: "refused" }), ["api"]);
  assert.deepEqual(await got({ tool: "codex" }), ["quota"]);
  assert.deepEqual(await got({ tool: "claude", outcome: "done" }), ["good", "look"], "a chat command counts under the tool it says it is from");
  assert.deepEqual(await got({ jobs: [77] }), ["check", "handoff", "quota"]);
  assert.deepEqual(await got({ jobs: [] }), [], "no job of that name: nothing, not everything");
  assert.deepEqual(await got({ job: 78, who: "background_ai" }), ["api", "cut"]);
  assert.deepEqual(await got({ run: ids.cut }), ["cut"]);
  const step = (await w.rows()).find((r) => r.event === "step"), hand = (await w.rows()).find((r) => r.event === "handoff");
  assert.deepEqual(await got({ entry: Number(step.seq) }), ["good"], "the number of a step finds its run");
  assert.deepEqual(await got({ entry: Number(hand.seq) }), ["handoff"]);
  assert.deepEqual(await got({ entry: 99_999 }), []);
  const all = await g.listRuns({ days: 1, size: 2 });
  assert.equal(all.items.length, 2);
  assert.deepEqual(all.sum, { runs: 6, counted: 1, tokens: 30, done: 2, failed: 2, stopped: 1, refused: 1, running: 0 });
  assert.equal(all.capped, false);
  assert.equal(L.sumText(zh, all.sum), "这个范围：6 次运行 · 2 次完成 · 2 次没做成 · 1 次停下 · 1 次没让它做 · 有用量记录的 1 次共 30 token");
  // (hostile text in a filter is a value, never SQL)
  assert.deepEqual(await got({ run: "x' or '1'='1" }), []);
});

test("before and after: read from the user's data and the kept old values; changed later, gone, taken back and cleared are each said; another user's are not given", async () => {
  const w = await world(), g = w.guard;
  const { blocksOf } = await import("../src/components/changes-text.ts").catch((e) => ({ blocksOf: null, e }));
  const b = await g.begin({ actor: "chat_ai", action: "profile_set", subject: "profile", tool: "oj", trigger: "chat" });
  await g.commit(b.runId, b.epoch, async () => {
    await w.db.q("update profiles set school = 'Invented College', major = 'Statistics' where user_id = $1", [U]);
    await w.db.q("insert into facts (user_id, kind, content) values ($1, 'experience', $2::jsonb)", [U, JSON.stringify({ statement: "Ran the weekly report", org: "Harbor Analytics" })]);
  }, { watch: [{ table: "profiles", where: "user_id = $1", params: [U] }, { table: "facts", where: "user_id = $1", params: [U] }], user: U });
  await g.end(b.runId, {});
  assert.deepEqual(await g.changesOf(b.runId, U2), [], "only the user's own");
  const cells = async () => Object.fromEntries((await g.changesOf(b.runId, U))[0].changes.flatMap((c) => c.cells.map((x) => [`${c.table}.${x.column}`, x])));
  let c = await cells();
  assert.deepEqual(c["profiles.school"], { column: "school", before: "Fictional State", after: "Invented College", state: "same" });
  assert.deepEqual([c["facts.content"].before, c["facts.content"].after.statement, c["facts.content"].state], [null, "Ran the weekly report", "same"]);
  if (blocksOf) {
    const d = blocksOf(zh, "zh", (await g.changesOf(b.runId, U))[0].changes);
    const school = d.blocks.flatMap((x) => x.pairs).find((p) => p.name === "学校");
    assert.deepEqual([school.before, school.after], [[{ text: "Fictional State", mark: "gone" }], [{ text: "Invented College", mark: "new" }]]);
  }
  await w.db.q("update profiles set school = 'Third Place' where user_id = $1", [U]);
  await w.db.q("delete from facts where user_id = $1", [U]);
  c = await cells();
  assert.deepEqual([c["profiles.school"].after, c["profiles.school"].state, c["profiles.major"].state], ["Third Place", "later", "same"]);
  await g.undoRun(b.runId, {});
  assert.equal((await g.changesOf(b.runId, U))[0].undone, true);
  // after the thirty days
  await w.db.q("update ai_undo set created_at = now() - interval '31 days'");
  await g.purgeUndo(true);
  const old = (await g.changesOf(b.runId, U))[0];
  assert.deepEqual([old.purged, old.changes.length], [true, 0]);
  assert.deepEqual(old.summary.tables.find((x) => x.table === "profiles").columns, ["major", "school"], "what was changed is still listed");
});

test("the export: a row of the log itself, codes only, and where the check first failed", async () => {
  const w = await world(), g = w.guard;
  const b = await g.begin({ actor: "background_ai", action: "tailor", subject: `card:${w.card}`, tool: "claude", trigger: "button" });
  await g.step(b.runId, { step: "write", ms: 5, tokens: 3, model: "test-model" });
  await g.end(b.runId, {});
  const log = await g.exportLog("csv");
  assert.deepEqual([log.ok, log.from, log.rows.at(-1).event, log.rows.at(-1).actor, log.rows.at(-1).note], [true, null, "export", "user", "format=csv"]);
  const csv = exportFile("csv", log, new Date()), json = JSON.parse(exportFile("json", log, new Date()));
  assert.equal(csv.trim().split("\r\n").length, log.rows.length + 1);
  assert.match(csv.split("\r\n")[0], /^seq,at,event,run_id,.*,prev_hash,hash,check$/);
  assert.ok(csv.trim().split("\r\n").slice(1).every((l) => l.endsWith(",ok")));
  assert.deepEqual([json.check.ok, json.rows.length], [true, log.rows.length]);
  for (const s of [csv, JSON.stringify(json)]) assert.doesNotMatch(s, /Quill|Mira|Fictional|localhost/i);
  const bad = { ...log, ok: false, from: 2, why: "changed_row" };
  assert.deepEqual(exportFile("csv", bad, new Date()).trim().split("\r\n").slice(1).map((l) => l.split(",").at(-1)).slice(0, 3), ["ok", "mismatch", "mismatch"]);
  assert.equal(JSON.parse(exportFile("json", bad, new Date())).check.mismatch_from, 2);
  // a cell that would start a formula in a spreadsheet is text (a run id may begin with "-")
  assert.match(exportFile("csv", { ...log, rows: [{ ...log.rows[0], run_id: "-1abc" }] }, new Date()), /,'-1abc,/);
  // no row, no file
  w.fail((sql) => /insert into ai_log/.test(sql));
  assert.equal(await g.exportLog("json"), null);
  w.fail(null);
});

test("every reason a run did not work has words and a way on, in both languages, and never shows its code", async () => {
  const { FAIL_CODES } = await import("node:fs").then(() => ({ FAIL_CODES: [...fs.readFileSync(path.join(import.meta.dirname, "../src/lib/tailor-run-core.ts"), "utf8").matchAll(/FAIL_CODES = \[([^\]]+)\]/g)][0][1].match(/[a-z_]+/g) }));
  assert.ok(FAIL_CODES.includes("quota") && FAIL_CODES.length >= 11);
  const item = (o) => ({ id: "abc", seq: 1, seqTo: 4, rows: [1, 4], at: "2026-12-20T10:00:00Z", who: "background_ai", action: "tailor", jobId: 7, tokens: null, billing: null, domain: null, result: "error", undo: "no", undoWhy: null, blockedKind: null,
    tool: "claude", ms: 1000, model: null, recorded: true, client: null, at_step: "write", after_step: null, made: null, steps: [], trigger: "button", ...o });
  for (const code of [...FAIL_CODES, "cut_all", "cut_kind", "cut_job", "ended_here", "app_closed", "something_new"]) for (const t of [zh, en]) {
    const result = /^cut_|ended|closed/.test(code) ? "stopped" : ["check_failed", "not_subscription", "api_cap"].includes(code) ? "refused" : "error";
    const i = item({ why: code, result }), said = L.failedText(t, i), way = L.nextWay(t, i, { job: true, aiStopped: false });
    assert.ok(said.length > 10, code);
    assert.ok(way?.href, `${code}: something to press`);
    for (const s of [said, way.text]) { assert.doesNotMatch(s, /[a-z]+_[a-z]+/, s); if (t === en) assert.equal(hasCjk(s), false, s); }
  }
  assert.equal(L.nextWay(zh, item({ why: "check_failed", result: "refused" }), { job: true, aiStopped: false }).text, "看是哪几处");
  assert.equal(L.nextWay(zh, item({ why: "no_tool" }), { job: true, aiStopped: false }).href, "/settings#ai");
  assert.match(L.nextWay(zh, item({ why: "cut_all", result: "stopped" }), { job: true, aiStopped: true }).text, /恢复 AI/);
  assert.equal(L.nextWay(zh, item({ why: "other" }), { job: false, aiStopped: false }).href, "/library", "the job is gone: not a dead link");
  assert.equal(L.nextWay(zh, item({ result: "ok" }), { job: true, aiStopped: false }), null);
  assert.equal(L.nextWay(zh, item({ who: "mail", action: "mail_check", why: "timeout" }), { job: false, aiStopped: false }).href, "/track#mail");
  assert.equal(L.toolText(zh, item({ tool: "oj", client: "codex" })), "Codex（工具自己说的） · 你的 AI 通过 oj.mjs");
  assert.deepEqual([0, 900, 12_000, 161_000, 3_720_000].map((n) => L.durationText(en, n)), ["under 1 s", "under 1 s", "12 s", "2 min 41 s", "1 h 2 min"]);
  assert.equal(L.durationText(zh, null), "");
});

test("looks in a row fold into one line and none is lost; a look that hands out contact details, a write or a failure stands alone", () => {
  const r = (action, o = {}) => ({ who: "chat_ai", action, result: "ok", undo: "no", ...o });
  const rows = [r("profile_get"), r("facts_get"), r("task_get"), r("profile_reveal"), r("facts_get"), r("facts_add", { detail: {} }), r("facts_get", { result: "refused" }), r("facts_get"), r("facts_get")];
  const f = R.foldLooks(rows);
  assert.deepEqual(f.map((g) => g.length), [3, 1, 1, 1, 1, 2]);
  assert.deepEqual(f.flat(), rows);
});

test("the model and the tokens come from the tool's own words; nothing said is null, not 0", async () => {
  assert.deepEqual(readUsed("claude", JSON.stringify({ type: "system", subtype: "init", model: "test-model-1" })), { model: "test-model-1" });
  assert.deepEqual(readUsed("claude", JSON.stringify({ type: "result", usage: { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 3, cache_read_input_tokens: 2 } })), { tokens: 20 });
  assert.deepEqual(readUsed("codex", JSON.stringify({ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 8, output_tokens: 5 } })), { tokens: 15 }, "the cached ones are part of what went in");
  for (const x of ["not json", "null", JSON.stringify({ type: "result" }), JSON.stringify({ type: "result", usage: { input_tokens: "7" } })]) assert.deepEqual(readUsed("claude", x), {});
  // through a program that behaves like the tool: told once for the question, also when it fails
  const tool = (scenario) => {
    const dir = mk(), f = path.join(dir, "claude");
    fs.writeFileSync(path.join(dir, "scenario.json"), JSON.stringify({ model: "test-model-1", ...scenario }));
    fs.writeFileSync(f, `#!/bin/sh\nexec "${process.execPath}" "${path.join(import.meta.dirname, "fixtures", "fake-ai.mjs")}" "${dir}" claude "$@"\n`, { mode: 0o755 });
    return { id: "claude", name: "Claude Code", path: f };
  };
  const ask = async (t) => { const used = []; const a = await askAi({ tool: t, system: "s", input: "i", signal: new AbortController().signal, limitMs: 20_000, guard: { apiAllowed: false, child: () => {}, billing: async () => ({ ok: true }), used: (u) => used.push(u) } }); return { a, used }; };
  const good = await ask(tool({ writer: ["notjson"], usage: { input_tokens: 4, output_tokens: 6 } }));
  assert.deepEqual([good.a.ok, good.used], [true, [{ model: "test-model-1", tokens: 10 }]]);
  const silent = await ask(tool({ writer: ["quota"] }));
  assert.deepEqual([silent.a.code, silent.used], ["quota", [{ model: "test-model-1", tokens: null }]]);
});
