// "Tailor materials" under the shared guard (src/lib/guard, docs/specs/AI底线.md): the master switch, the log, taking back, who pays.
//   1. the real guard (core.ts) on an embedded database with the real statement that keeps a result (lib/agent.ts) and the real watch
//      list (undo-specs.ts pageTailorSpec): a result that comes in after a stop writes nothing; taking a tailoring back
//   2. a server of its own on a free port with its own data folder: stop while it writes (everything, all writing, one job), pressed
//      while stopped, nothing goes on by itself after "resume AI", Continue does not write again, the log, take-back on the page's
//      address, restart while stopped, what only the user may do, billing by use
// No real AI is ever started (fixtures/fake-ai.mjs). Everybody here is invented. Run with `npm test`.
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { createGuard } from "../src/lib/guard/core.ts";
import { writeStop } from "../src/lib/guard/stopfile.mjs";
import { pageTailorSpec } from "../src/lib/guard/undo-specs.ts";
import * as C from "../src/lib/tailor-run-core.ts";
import { stage, temp } from "./fixtures/ai-stage.mjs";
import { pageHeaders } from "./fixtures/page.mjs";

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
const unix = process.platform !== "win32";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (fn, what, ms = 60_000) => { for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; assert.ok(Date.now() < end, `waited too long: ${what}`); await sleep(100); } };

// ---------------------------------------------------------------------------------------------------- 1. the guard and the statement

const SQL = path.join(WEB, "..", "db");
const U = "00000000-0000-4000-8000-0000000000b1";
/** The statement that keeps a finished result, as lib/agent.ts has it. */
function keepSql() {
  const src = fs.readFileSync(path.join(WEB, "src", "lib", "agent.ts"), "utf8");
  const str = (name) => src.match(new RegExp(`const ${name} = "([^"]+)"`))[1];
  return src.match(/const kept = await store\(\(\) => one<\{ n: number \}>\(\s*`([\s\S]*?)`,/)[1].replaceAll("${END_AUTO}", str("END_AUTO")).replaceAll("${STILL_ITS_RUN}", str("STILL_ITS_RUN"));
}
const WROTE = { experience: [{ org: "Maple Store", bullets: [{ text: "Built a weekly stock report in SQL.", fact_ids: [1] }] }] };
const SECRET = ["Built a weekly stock report", "Maple Store", "Organized the stock sheet", "我整理了库存表", "Why us", "Your stores are the kind I know"];

async function world() {
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  for (const f of ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))]) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
  const als = new AsyncLocalStorage();
  const db = { q: async (sql, p = []) => (await (als.getStore() ?? pg).query(sql, p)).rows, tx: (fn) => (als.getStore() ? fn() : pg.transaction((t) => als.run(t, fn))) };
  const one = async (sql, p = []) => (await db.q(sql, p))[0];
  await pg.query("insert into auth.users (id, email) values ($1, 'b@demo.local')", [U]);
  await pg.query("insert into profiles (user_id) values ($1) on conflict (user_id) do nothing", [U]);
  const dir = temp("oj-tailor-guard-core-");
  /** The guard of the app as it is started (again): the same database and data folder, nothing of the last one's memory. */
  const again = () => createGuard({ db, dir, mailDirs: [], appendOnlyFlag: false });
  const g = again();
  const sql = keepSql();
  /** A job the user pressed "Tailor materials" for: its starting pack (the app's own), a fact told in Chinese, the task the page's run holds. */
  const job = async (company) => {
    const card = (await one("insert into cards (user_id, custom, source, decision, decided_at, prep) values ($1, $2::jsonb, 'custom', 'want', now(), 'ready') returning id::int", [U, JSON.stringify({ company, title: "Analyst" })])).id;
    await db.q("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'no_ai', '{\"from\": \"the facts\"}')", [card, U]);
    const fact = (await one("insert into facts (user_id, kind, content, confirmed) values ($1, 'accomplishment', $2::jsonb, true) returning id::int", [U, JSON.stringify({ org: "Maple Store", statement: "我整理了库存表" })])).id;
    const task = (await one("insert into tasks (user_id, kind, card_id, auto_state, auto_step, auto_run) values ($1, 'tailor', $2, 'running', 'review', 3) returning id::int", [U, card])).id;
    return { card, fact, task };
  };
  const begin = (card) => g.begin({ actor: "background_ai", action: "tailor", subject: `card:${card}`, tool: "claude", kind: "tailor", card, step: "正在写简历和答案" });
  /** The hand-in of the page's run, as lib/tailor-run.ts keep makes it: one commit of the guard, with the watch list of that job. */
  const handIn = (run, j) => g.commit(run.runId, run.epoch, () => one(sql, [j.task, 3, JSON.stringify([{ id: j.fact, en: "Organized the stock sheet.", of: "我整理了库存表" }]),
    JSON.stringify([{ id: "q1", question: "Why us?", answer: "Your stores are the kind I know." }]), true, JSON.stringify(WROTE), "[]", "[]", "[]", "digest", null, null]), { ...pageTailorSpec(U, j.card), content: WROTE });
  const rows = async (j) => ({
    pack: await one("select to_jsonb(p) - 'updated_at' as r from packs p where card_id = $1", [j.card]).then((x) => x?.r ?? null),
    fact: await one("select content from facts where id = $1", [j.fact]).then((x) => x.content),
    answers: await one("select to_jsonb(d) as r from form_drafts d where card_id = $1", [j.card]).then((x) => x?.r ?? null),
    card: await one("select decision, applied_at, stage from cards where id = $1", [j.card]),
  });
  const task = (j) => one("select status, auto_state, auto_run from tasks where id = $1", [j.task]);
  return { g, again, dir, db, one, job, begin, handIn, rows, task, close: () => pg.close() };
}

test("the app was killed while it wrote (kill -9, a crash): the next start gives the run it left its end, and the record stops saying it is still running", async () => {
  const w = await world();
  try {
    const j = await w.job("Left behind"), k = await w.job("Finished"), chat = await w.g.begin({ actor: "chat_ai", action: "profile_set", subject: null, tool: "oj" });
    const left = await w.begin(j.card), ended = await w.begin(k.card);
    await w.g.end(ended.runId, { status: "ok" });
    const line = async (g, id) => (await g.listRuns({ days: 3650 })).items.find((i) => i.id === id);
    assert.equal((await line(w.g, left.runId)).result, "running", "while the app that began it is there");
    // the next start: nothing of the last app's memory
    const next = w.again();
    await next.ready();
    for (const run of [left, chat]) assert.deepEqual([(await line(next, run.runId)).result, (await line(next, run.runId)).why], ["stopped", "app_closed"]);
    assert.equal((await line(next, ended.runId)).result, "ok", "a run that had its end is left as it was");
    const ends = () => w.db.q("select run_id, actor, action, subject, tool, status, note from ai_log where event = 'end' and run_id = $1", [left.runId]);
    assert.deepEqual(await ends(), [{ run_id: left.runId, actor: "background_ai", action: "tailor", subject: `card:${j.card}`, tool: "claude", status: "stopped", note: "app_closed" }]);
    // a run of its own, begun since, is not ended by anything of this; and the start after that adds nothing for the old one
    const mine = await (async () => { const b = await next.begin({ actor: "background_ai", action: "tailor", subject: `card:${j.card}`, tool: "claude", kind: "tailor", card: j.card }); return b; })();
    assert.ok(mine.ok);
    await next.end(mine.runId, { status: "ok" });
    const third = w.again();
    await third.ready();
    assert.equal((await ends()).length, 1, "once");
    assert.equal((await line(third, mine.runId)).result, "ok");
    // what the run that was cut off hands in afterwards is not written (its app is gone; the new one does not know it)
    assert.equal((await next.commit(left.runId, left.epoch, () => w.one("update packs set mode = 'agent' where card_id = $1 returning id", [j.card]), { watch: [] })).ok, false);
    assert.equal((await third.verify()).ok, true, "the record's chain holds");
    // said in words on the AI activity page
    const G = await import("../src/components/guard-text.ts");
    assert.match(G.actionText((z) => z, { action: "tailor", who: "background_ai", result: "stopped", why: "app_closed" }, "Maple Tools · Analyst"), /Open JobHunt 关掉了，没写完/);
  } finally { await w.close(); }
});

test("which stop ended a run: the one the guard named, or, ended another way while a stop covers the job (the marker file alone), that stop; the user's own pause stays the user's (user test, 2026-12-17)", () => {
  const byAi = { level: "all", by: "ai" }, kind = { level: "kind", by: "web" };
  // the marker was written without the app being told: a write the guard refused, or the queue pausing it, ended the run before the guard did
  assert.deepEqual(C.stopThatEnded(null, true, byAi), byAi, "logged as that stop, not as \"you paused it at the job\"");
  assert.deepEqual(C.stopThatEnded(null, true, { level: "job", by: "web" }), { level: "job", by: "web" });
  // the guard's own word comes first; who pays is not a stop
  assert.deepEqual(C.stopThatEnded(kind, true, byAi), kind);
  assert.equal(C.stopThatEnded("billing", true, byAi), "billing");
  // no stop covers the job: Pause, Undo, Not a fit at the job
  assert.equal(C.stopThatEnded(null, true, null), null);
  // a run that failed by itself is a failure, stopped or not
  assert.equal(C.stopThatEnded(null, false, byAi), null);
  assert.match(fs.readFileSync(path.join(WEB, "src/lib/tailor-run.ts"), "utf8"), /const s = C\.stopThatEnded\(cut as C\.Cut, e instanceof Stopped \|\| stop\.signal\.aborted, stopOf\(t\.card_id\)\);/);
});

test("a command the hook turned away for calling this app's own web address: from the hook's line to the record's sentence, nothing about personal information (user test, 2026-12-17)", async () => {
  const w = await world();
  try {
    // the lines as tools/ai-guard-hook.mjs `queue` writes them (kinds is always there, empty unless personal information was found)
    const at = new Date().toISOString();
    fs.writeFileSync(path.join(w.dir, "ai-denied.queue"), [{ at, tool: "Bash", why: "app_web", kinds: [] }, { at, tool: "Bash", why: "data_and_network", kinds: [] }, { at, tool: "Bash", why: "files_unreadable", kinds: [] },
      { at, tool: "WebFetch", why: "personal_info", kinds: ["email"] }].map((o) => JSON.stringify(o)).join("\n") + "\n");
    const g = w.again();
    await g.ready();
    const G = await import("../src/components/guard-text.ts"), zh = (z) => z, en = (_z, e) => e;
    const rows = (await g.listRuns({ days: 3650 })).items.filter((i) => i.action === "hook").sort((a, b) => a.seq - b.seq);
    assert.equal(rows.length, 4);
    assert.deepEqual(rows.map((r) => [r.result, r.blockedKind]), [["blocked", null], ["blocked", null], ["blocked", null], ["blocked", "email"]]);
    const said = rows.map((r) => [G.actionText(zh, r, ""), G.actionText(en, r, ""), G.rowResult(zh, r), G.reasonDetail(zh, r), G.undoStateText(zh, r), G.isLeakBlock(r)]);
    assert.equal(said[0][0], "拦下了：对话里的 AI 想用命令直接操作本应用的网页");
    assert.equal(said[0][1], "Blocked: the AI in your chat tried to use this app's web pages straight from a command");
    assert.equal(said[1][0], "拦下了：对话里的 AI 的一条命令既读你的资料又要联网");
    assert.equal(said[2][0], "拦下了：对话里的 AI 的一条命令点名的文件读不了，没法检查");
    for (const s of said.slice(0, 3)) {
      assert.equal(s[5], false);
      assert.doesNotMatch(s.slice(0, 5).join(" "), /想把你的|tried to send your|要发出去的内容里有|没有发出去|app_web|data_and_network|files_unreadable|found=/, s.join(" | "));
      assert.ok(s[3], "why, in a sentence");
    }
    // the one that did hold personal information still says so
    assert.equal(said[3][5], true);
    assert.equal(said[3][0], "拦下了：对话里的 AI 想把你的邮箱发到别处");
    assert.equal(said[3][4], "没有发出去");
  } finally { await w.close(); }
});

test("a result that comes in after a stop is not written: everything, all writing, that job; nor after AI was resumed", async () => {
  const w = await world();
  try {
    for (const [what, scope] of [["everything", {}], ["all writing", { kind: "tailor" }], ["that job", null]]) {
      const j = await w.job(`Stopped ${what}`), before = await w.rows(j);
      const run = await w.begin(j.card);
      assert.ok(run.ok, what);
      await w.g.stop("user", scope ?? { card: j.card });
      assert.deepEqual(await w.handIn(run, j), { ok: false, code: "stopped" }, what);
      assert.deepEqual(await w.rows(j), before, `${what}: nothing of it is there`);
      assert.deepEqual(await w.task(j), { status: "open", auto_state: "running", auto_run: 3 }, `${what}: the task is as it was`);
      // the user lets AI work again: the run that was stopped stays stopped (a new one begins when they press Continue)
      assert.ok(await w.g.resume(scope ?? { card: j.card }));
      assert.deepEqual(await w.handIn(run, j), { ok: false, code: "stopped" }, `${what}, after the resume`);
      assert.deepEqual(await w.rows(j), before);
      await w.g.end(run.runId, { status: "stopped", note: "stopped" });
      assert.equal((await w.handIn(run, j)).ok, false, "and a run that has ended writes nothing");
      // a run begun after the resume writes
      const next = await w.begin(j.card);
      assert.equal((await w.handIn(next, j)).ok, true, `${what}: a new run`);
      assert.equal((await w.rows(j)).pack.mode, "agent");
      await w.g.end(next.runId);
    }
    // a stop of something else is none of its business: another job, the form filling
    const j = await w.job("Not stopped"), other = await w.job("The other one");
    const run = await w.begin(j.card);
    await w.g.stop("user", { card: other.card });
    await w.g.stop("user", { kind: "fill" });
    assert.equal((await w.handIn(run, j)).ok, true);
    assert.equal((await w.begin(other.card)).ok, false, "the stopped job does not begin");
  } finally { await w.close(); }
});

test("taking a tailoring back: the pack, the answers and the English of the fact as before it; what the user changed since stays; the log holds no content", async () => {
  const w = await world();
  try {
    // 1. nobody touched it
    const a = await w.job("Taken back"), before = await w.rows(a);
    let run = await w.begin(a.card);
    assert.equal((await w.handIn(run, a)).ok, true);
    await w.g.end(run.runId, { status: "ok" });
    const made = await w.rows(a);
    assert.deepEqual([made.pack.mode, made.pack.version, made.pack.made_from, made.fact.en, made.answers.state], ["agent", before.pack.version + 1, "digest", "Organized the stock sheet.", "done"]);
    let line = (await w.g.listRuns({ days: 3650 })).items.find((i) => i.id === run.runId);
    assert.deepEqual([line.who, line.action, line.jobId, line.result, line.tool, line.undo], ["background_ai", "tailor", a.card, "ok", "claude", "can"]);
    const back = await w.g.undoRun(run.runId);
    assert.ok(back.done >= 3 && back.partial.length === 0, JSON.stringify(back));
    assert.deepEqual(await w.rows(a), before, "the pack, the fact, the answers, the job: as before the tailoring");
    assert.equal((await w.task(a)).status, "done", "the task is not opened again: nothing is handed to an AI by a take-back");
    line = (await w.g.listRuns({ days: 3650 })).items.find((i) => i.id === run.runId);
    assert.equal(line.undo, "done");
    // 2. the user changed a line of the resume after it (api/cards/[id]/resume: a new version): that stays, the rest goes back
    const b = await w.job("Edited since"), start = await w.rows(b);
    run = await w.begin(b.card);
    assert.equal((await w.handIn(run, b)).ok, true);
    await w.g.end(run.runId);
    await w.db.q("update packs set resume = $2::jsonb, version = version + 1 where card_id = $1", [b.card, JSON.stringify({ mine: "my own words" })]);
    const part = await w.g.undoRun(run.runId);
    assert.ok(part.partial.some((p) => p.table === "packs" && p.why === "changed_since"), JSON.stringify(part.partial));
    const now = await w.rows(b);
    assert.deepEqual(now.pack.resume, { mine: "my own words" }, "the user's words stay");
    assert.deepEqual([now.fact, now.answers], [start.fact, start.answers], "what they did not touch goes back");
    // ...and what says whose resume that is stays with it (user test, 2026-12-17: the page said "not tailored yet, the base resume" over a
    // PDF that printed the AI's lines with the user's changes): the resume, how it was made, what it was made from, its version and its notes
    // go back together or not at all
    assert.deepEqual([now.pack.mode, now.pack.made_from, now.pack.version], ["agent", "digest", start.pack.version + 2], "the page and the PDF speak of the same resume");
    assert.equal(part.partial.filter((p) => p.table === "packs").length, 1, "one place, said once");
    // 3. tailored a second time: taking the second back leaves the first
    const c = await w.job("Twice");
    run = await w.begin(c.card);
    await w.handIn(run, c); await w.g.end(run.runId);
    const first = await w.rows(c);
    await w.db.q("update tasks set status = 'open', auto_state = 'running', auto_run = 3 where id = $1", [c.task]);
    run = await w.begin(c.card);
    assert.equal((await w.g.commit(run.runId, run.epoch, () => w.one(keepSql(), [c.task, 3, "[]", "[]", false, JSON.stringify({ second: true }), "[]", "[]", "[]", "digest2", null, null]), pageTailorSpec(U, c.card))).ok, true);
    await w.g.end(run.runId);
    assert.deepEqual((await w.rows(c)).pack.resume, { second: true });
    await w.g.undoRun(run.runId);
    assert.deepEqual(await w.rows(c), first, "the first tailoring is what is there");
    // the log and the records of what can be taken back: numbers and codes. (The record keeps the old values to put them back, in the
    // database only: docs/specs/AI底线.md; the log, and the file the user can read, never do.)
    const log = JSON.stringify(await w.db.q("select * from ai_log"));
    for (const word of SECRET) assert.equal(log.includes(word), false, `the log says: ${word}`);
    assert.match(log, /"action":"tailor"/);
    assert.equal(JSON.stringify((await w.g.listRuns({ days: 3650 })).items).includes("stock"), false);
  } finally { await w.close(); }
});

test("what the pages say: paused by a stop (whose, which, how to go on), pressed while stopped (where to resume), the lines of the AI log", async () => {
  const S = await import("../src/components/stage-text.ts"), G = await import("../src/components/guard-text.ts");
  const zh = (z) => z, en = (_z, e) => e, han = /\p{Script=Han}/u, raw = /ended_here|app_closed|check_failed|not_subscription|api_cap|cut_|stopped_|\btailor(?:_cancel)?\b|undefined|null/;
  // where to resume is where it is on the pages today (user test, 2026-12-17: three sentences pointed at a list in the header that is not
  // there): the red bar, the yellow bar's line for writing, the yellow bar's "Show which"; and the AI activity page is one press away
  const where = { all: [/所有 AI/, /点页面上方红条里的「恢复 AI」/, /all AI/, /"Resume AI" in the red bar at the top of the page/],
    kind: [/所有写材料/, /点页面上方黄条里写材料那一行的「继续」/, /all writing/, /"Resume" on the writing line of the yellow bar at the top of the page/],
    job: [/这个岗位的 AI/, /点页面上方黄条里的「看是哪几个」，再给这个岗位点「继续」/, /AI for this job/, /"Show which" in the yellow bar at the top of the page, then "Resume" for this job/] };
  const banner = fs.readFileSync(path.join(WEB, "src/components/GuardBanner.tsx"), "utf8") + fs.readFileSync(path.join(WEB, "src/components/guard-text.ts"), "utf8");
  for (const said of ["看是哪几个", "Show which"]) assert.ok(banner.includes(said), `the yellow bar says "${said}"`);
  const toLog = (t) => [{ href: "/ai-log", text: t("看 AI 记录 →", "See AI activity →"), quiet: true }];
  for (const code of C.CUT_CODES) {
    const z = S.whyNotMade(zh, code).text, e = S.whyNotMade(en, code).text, ai = code.endsWith("_ai"), [what, at, whatEn, atEn] = where[code.split("_")[1]];
    // "stop all AI" is 停下 (and its resume only lets AI work: each job is then continued here); one kind or one job is 暂停, and its 继续
    // in the yellow bar goes on writing at once (api/guard/resume)
    const all = code.startsWith("cut_all");
    assert.match(z, ai ? (all ? /^你的 AI 按你的话停下了/ : /^你的 AI 按你的话暂停了/) : (all ? /^你停下了/ : /^你暂停了/), code);
    assert.match(e, ai ? (all ? /when your AI, as you asked, stopped/ : /when your AI, as you asked, paused/) : (all ? /when you stopped/ : /when you paused/), code);
    for (const re of [what, at, all ? /再回这里点「继续」/ : /这里就会接着写/, /写到一半的不会丢/, /不会自己接着写/, /^[^，]+，这份也跟着暂停了/]) assert.match(z, re, code);
    for (const re of [whatEn, atEn, all ? /then press Resume here/ : /and it goes on writing here/, /Unfinished work is kept/, /nothing goes on by itself/]) assert.match(e, re, code);
    // two or more in line behind the same stop: said once for all of them
    assert.match(S.whyNotMade(zh, code, { count: 3 }).text, /，这 3 份也跟着暂停了/, code);
    assert.match(S.whyNotMade(en, code, { count: 3 }).text, /^These 3 were paused when/, code);
    assert.doesNotMatch(e, han, code);
    for (const s of [z, e]) assert.doesNotMatch(s, raw, code);
    for (const s of [z, e]) assert.doesNotMatch(s, /页顶的「|清单|全部恢复|the list at the top|Resume all/, code);
    assert.deepEqual(S.whyNotMade(zh, code).next, toLog(zh), "no button of its own (Resume is on the job), and the way to the AI activity page");
    assert.deepEqual(S.whyNotMade(en, code).next, toLog(en));
  }
  for (const level of ["all", "kind", "job"]) {
    const z = S.whyNotMade(zh, C.stoppedCode(level)).text, e = S.whyNotMade(en, C.stoppedCode(level)).text, [, at, , atEn] = where[level];
    for (const re of [/已(全部)?(停下|暂停)。所以没有开始。/, at, /再点一次。$/]) assert.match(z, re, level);
    for (const re of [/(stopped|paused)\. So nothing was started\. First /, atEn, /then press again\.$/]) assert.match(e, re, level);
    assert.doesNotMatch(e, han, level);
    for (const s of [z, e]) assert.doesNotMatch(s, raw, level);
    for (const s of [z, e]) assert.doesNotMatch(s, /页顶的「|清单|全部恢复|the list at the top|Resume all/, level);
    assert.deepEqual(S.whyNotMade(zh, C.stoppedCode(level)).next, toLog(zh));
  }
  // "自动申请" while AI is stopped (user test, 2026-12-17: it said "could not confirm what you allow"): which stop it is, in the stop's own
  // words, and where to resume. The app's answer is read, and the guard's state says which stop.
  const B = await import("../src/app/apply/batch-core.ts");
  assert.deepEqual(B.fillStopOf({ error: "ai_stopped" }, { stopped: true, stoppedBy: "web", stoppedItems: [] }), { level: "all", by: "web" });
  assert.deepEqual(B.fillStopOf({ error: "ai_stopped" }, { stopped: true, stoppedBy: "ai" }), { level: "all", by: "ai" });
  assert.deepEqual(B.fillStopOf({ error: "ai_stopped" }, { stopped: false, stoppedItems: [{ kind: "tailor", card: null, by: "web" }, { kind: "fill", card: null, by: "ai" }] }), { level: "kind", by: "ai" });
  assert.deepEqual(B.fillStopOf({ error: "card_stopped", card_id: 7 }, { stopped: false, stoppedItems: [{ kind: null, card: 7, by: "web" }] }), { level: "job", by: "web" });
  assert.deepEqual(B.fillStopOf({ error: "ai_stopped" }, null), { level: "any", by: "web" }, "the state could not be read: still said as a stop");
  for (const other of [null, {}, { error: "fill_not_allowed" }, { error: "header_missing" }, "ai_stopped"]) assert.equal(B.fillStopOf(other, { stopped: true }), null);
  const lead = { all: G.stoppedLead, kind: (t, by) => G.kindStoppedText(t, "fill", by, "") };
  for (const [s, at, atEn] of [[{ level: "all", by: "web" }, /点页面上方红条里的「恢复 AI」/, /"Resume AI" in the red bar/], [{ level: "all", by: "ai" }, /红条里的「恢复 AI」/, /red bar/],
    [{ level: "kind", by: "web" }, /黄条里填表那一行的「继续」/, /"Resume" on the form filling line of the yellow bar/], [{ level: "kind", by: "ai" }, /填表那一行/, /form filling line/],
    [{ level: "job", by: "web" }, /「看是哪几个」，再给这个岗位点「继续」/, /"Show which".*"Resume" for this job/], [{ level: "any", by: "web" }, /红条里的「恢复 AI」，或黄条里的「继续」/, /red bar, or "Resume" in the yellow bar/]]) {
    const z = S.fillStopped(zh, s), e = S.fillStopped(en, s);
    assert.match(z.text, at, s.level); assert.match(e.text, atEn, s.level);
    assert.match(z.text, /所以没有把资料交给插件，申请表没打开。要自动申请：先.*，再点一次。$/); assert.match(e.text, /nothing was handed to the extension and the form was not opened\. To have it filled: first .*, then press again\.$/);
    if (lead[s.level]) { assert.ok(z.text.startsWith(lead[s.level](zh, s.by, "")), `the stop's own sentence: ${z.text}`); assert.ok(e.text.startsWith(lead[s.level](en, s.by, "")), e.text); }
    for (const x of [z.text, e.text]) { assert.doesNotMatch(x, /授权|what you allow|confirm/, "not about the permission"); assert.doesNotMatch(x, raw); }
    assert.doesNotMatch(e.text, han);
    assert.deepEqual(z.next, toLog(zh));
  }
  const apply = (f) => fs.readFileSync(path.join(WEB, "src/app/apply", f), "utf8");
  assert.match(apply("batch-store.ts"), /if \(r\.status === 403\) \{ const s = await whichStop\(j, Math\.min\(2000, end - Date\.now\(\)\)\); if \(s\) return s; \}/, "asked whether filling is allowed: a stop is told apart (in the time left)");
  assert.match(apply("batch-store.ts"), /if \(r\.status === 403\) \{ const s = await whichStop\(payload\); if \(s\) return s; \}/, "handing over: a stop is told apart");
  assert.match(apply("useAutoApply.ts"), /if \(typeof x === "object"\) \{ await refreshGuard\(\); return say\("stopped", \(\) => void start\(\), x\); \}/);
  assert.match(apply("AutoApply.tsx"), /stopped: \(\) => \{\n\s+const why = fillStopped\(t, stop\?\.halt \?\? /);
  assert.match(apply("StartArea.tsx"), /if \(typeof may === "object"\) return setNote\(stoppedNote\(may, \[i\.card_id\]\)\);/);
  assert.match(apply("[id]/ApplyActions.tsx"), /if \(typeof may === "object"\) return setNote\(<>\{fillStopped\(t, may\)\.text\}/);
  // the day's number of materials paid by use
  assert.match(S.whyNotMade(zh, "api_cap").text, /到上限了，已经全部暂停/);
  assert.equal(S.whyNotMade(en, "api_cap").next[0].href, "/settings#billing");
  // the AI log: one sentence for each way a tailoring ends, and for the user's own Undo; never a code
  const line = (t, result, why, action = "tailor") => G.actionText(t, { action, who: action === "tailor" ? "background_ai" : "user", result, why }, "Maple Tools · Analyst");
  for (const [result, why, z, e] of [["ok", undefined, /^给 Maple Tools · Analyst 写了材料$/, /^Wrote materials for Maple Tools · Analyst$/], ["stopped", "stopped", /想写材料，被停下拦住/, /AI was stopped/], ["stopped", "card_stopped", /这个岗位暂停了，没让它做/, /this job was paused/],
    // the run was going when the stop came: said as cut off (not "AI was stopped at the time"), by which stop
    ["stopped", "cut_all", /被你停下所有 AI 打断，没写完/, /cut off when all AI was stopped/], ["stopped", "cut_kind", /被你暂停所有写材料打断/, /cut off when all writing was paused/], ["stopped", "cut_job", /被你暂停这个岗位打断/, /cut off when this job was paused/],
    // (the list's "Pause all", the block's and the job's own all end here: it is not said to be "at the job")
    ["stopped", "ended_here", /你暂停或撤销了，没写完/, /you paused it or took it back before it finished/], ["stopped", "app_closed", /Open JobHunt 关掉了，没写完/, /Open JobHunt was closed before it finished/], ["refused", "check_failed", /没通过检查/, /did not pass the check/], ["refused", "not_subscription", /没有允许用 API/, /API billing is not allowed/],
    ["refused", "api_cap", /今天用 API 的份数到了/, /today's number on the API/], ["error", "timeout", /出错没做成/, /went wrong/], ["error", "quota", /出错没做成/, /went wrong/]]) {
    assert.match(line(zh, result, why), z, `${result} ${why}`);
    assert.match(line(en, result, why), e, `${result} ${why}`);
    assert.doesNotMatch(line(en, result, why), han);
    for (const t of [zh, en]) { assert.doesNotMatch(line(t, result, why).replace("Maple Tools · Analyst", ""), raw); assert.ok(G.rowResult(t, { action: "tailor", result, why })); assert.doesNotMatch(G.reasonDetail(t, { action: "tailor", result, why }), raw); }
  }
  // the AI log says what the user did at the job (暂停 / 撤销); the one place where to go on is named: the job's own "继续"
  assert.match(G.reasonDetail(zh, { action: "tailor", result: "stopped", why: "ended_here" }), /你暂停、撤销或标了不合适.*写到一半的不会丢.*点「继续」/);
  assert.match(G.reasonDetail(en, { action: "tailor", result: "stopped", why: "ended_here" }), /Unfinished work is kept/);
  assert.equal(G.failKind({ action: "tailor", result: "stopped", why: "ended_here" }), "stopped");
  assert.equal(line(zh, "ok", undefined, "tailor_cancel"), "撤销了这次定制材料：Maple Tools · Analyst");
  assert.equal(line(en, "ok", undefined, "tailor_cancel"), "Took back this tailoring: Maple Tools · Analyst");
});

// ---------------------------------------------------------------------------------------------------- 2. the whole way

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });

test("the page's own AI under the master switch, end to end", { timeout: 900_000, skip: !unix }, async (t) => {
  const s = stage();
  const DATA = temp("oj-tailor-guard-");
  const LOG = path.join(s.dir, "server.log");
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  let server = null, gone = Promise.resolve();
  const start = async (env = {}) => {
    const out = fs.openSync(LOG, "a");
    // a group of its own: the app can then be taken away without a word (kill -9), as a closed window or a crash does
    server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], { cwd: WEB, detached: true, stdio: ["ignore", out, out],
      env: { ...process.env, OJ_DATA_DIR: DATA, OJ_AUTO_REFRESH: "0", OJ_DEV_TOOLS: "1", OJ_SAMPLE_TASKS: "1", OJ_NEXT_DIST: ".next-test-tailor-guard", PORT: String(port), OJ_AI_CLAUDE: s.at("claude"), OJ_AI_CODEX: s.at("codex"),
        ANTHROPIC_API_KEY: "made-up", OPENAI_API_KEY: "made-up",
        // what would send the tool to another service or make it pay another way: the app's own environment may hold them, an AI it starts never does
        ANTHROPIC_BASE_URL: "http://127.0.0.1:9/v1", OPENAI_BASE_URL: "http://127.0.0.1:9/v1", ANTHROPIC_AUTH_TOKEN: "made-up", CLAUDE_CODE_USE_BEDROCK: "1", CLAUDE_CODE_USE_VERTEX: "1", ...env } });
    const mine = server;
    gone = new Promise((ok) => mine.once("exit", ok));
    await until(() => fetch(`${base}/api/guard/state`, { headers: { connection: "close" } }).then((r) => r.ok, () => false), "the server", 150_000);
  };
  const end = async (signal) => { if (!server) return; try { process.kill(-server.pid, signal); } catch { /* gone */ } await Promise.race([gone, sleep(15_000)]); try { process.kill(-server.pid, "SIGKILL"); } catch { /* gone */ } server = null; await sleep(1000); };
  t.after(() => end("SIGTERM"));
  // connection: close: spawnSync (oj) stops this process for a while, and a connection kept from before it may be closed by then
  const ask = async (url, init) => { for (let i = 0; ; i++) { try { return await fetch(url, { ...init, headers: { connection: "close", ...init?.headers } }); } catch (e) { if (i >= 4) throw e; await sleep(1000); } } };
  let user = null;
  const send = async (p, body, headers) => { const r = await ask(`${base}${p}`, { method: "POST", headers: { origin: base, "content-type": "application/json", ...headers }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
  /** The user on the page (the cookie a page the browser opened was handed, fixtures/page.mjs). */
  const post = async (p, body = {}) => send(p, body, user ??= await pageHeaders(base));
  const read = async (p) => (await ask(`${base}${p}`)).json();
  const act = (id, action, more = {}) => post(`/api/cards/${id}`, { action, ...more });
  const add = (job_key, action, more = {}) => post("/api/cards", { job_key, action, ...more });
  const at = (id) => read(`/api/cards/${id}`);
  const reach = (id, want) => until(async () => { const c = await at(id); return c.stage === want ? c : null; }, `${want} (job ${id})`);
  const idle = (id) => until(async () => { const c = await at(id); return c.auto === null ? c : null; }, `done (job ${id})`);
  const running = () => s.calls().filter((c) => alive(c.pid));
  const oj = (...args) => { const r = spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8", timeout: 60_000 }); try { return JSON.parse(r.stdout); } catch { return { text: r.stdout + r.stderr }; } };
  const state = () => read("/api/guard/state");
  const logged = async () => (await read("/api/guard/log?days=3650")).items;
  const lines = async (card, action = "tailor") => (await logged()).filter((i) => i.action === action && i.jobId === card);
  /** The newest line that says all AI was stopped. */
  const stopRow = async () => (await logged()).find((i) => i.action === "stop" && !i.scope?.kind && !i.scope?.card);
  /** The newest line of that job's tailoring, once it says how the run ended (the end is logged a moment after the last write). */
  const ended = (card, result) => until(async () => { const l = await lines(card); return l[0]?.result === result ? l[0] : null; }, `the run of job ${card} is logged as ${result}`);
  const letAiWork = async (scope = {}) => { const { token } = await (await ask(`${base}/api/guard/token`, { headers: user ??= await pageHeaders(base) })).json(); return post("/api/guard/resume", { ...scope, token }); };

  await start();
  const html = await (await ask(`${base}/library?q=a&place=any&sponsor=any&fn=any&level=all`)).text();
  const keys = [...new Set([...html.matchAll(/data-job-key="(sample:[^"]+)"/g)].map((m) => decodeURIComponent(m[1])))];
  assert.ok(keys.length >= 8, `${keys.length} sample jobs`);
  const next = () => keys.shift();
  assert.equal((await post("/api/dev/tools", { action: "sample_profile" })).status, 200);

  let done;   // a job with finished materials, tailored again in the tests below
  await t.test("one tailoring is one line in the AI log, from its begin to its end; while it runs the list says what it is doing", async () => {
    s.script({ reviewer: ["hold", "ok"] });
    done = (await add(next(), "tailor", { force: true })).cardId;
    await until(() => s.calls("reviewer")[0], "the review");
    const on = (await state()).running;
    assert.deepEqual(on.map((r) => [r.who, r.label, r.kind, r.card, r.jobId]), [["background_ai", "tailor", "tailor", done, done]]);
    assert.ok(["正在对照你的经历检查", "Checking against your experience"].includes(on[0].step), `the step: ${on[0].step}`);
    assert.deepEqual((await lines(done)).map((l) => l.result), ["running"], "one line, while it runs");
    s.go();
    await reach(done, "ready");
    const [line, ...more] = await until(async () => { const l = await lines(done); return l[0]?.result === "ok" ? l : null; }, "the end is logged");
    assert.equal(more.length, 0, "still one line");
    assert.deepEqual([line.who, line.result, line.tool, line.billing, line.undo], ["background_ai", "ok", "claude", "subscription", "can"]);
    assert.deepEqual((await state()).running, []);
    // what the app's own environment holds of another service or another way to pay did not reach any of the programs it started
    assert.ok(s.calls().length >= 2);
    for (const c of s.calls()) assert.deepEqual(Object.keys(c.env).filter((k) => /^(?:ANTHROPIC|OPENAI)_|^CLAUDE_CODE_USE_|BASE_URL|AUTH_TOKEN/i.test(k)), [], c.role);
  });

  await t.test("what only the user does, on the page: a program that calls the page's addresses is refused, and nothing starts", async () => {
    s.script({});
    const key = keys[0], token = fs.readFileSync(path.join(DATA, "agent-token"), "utf8").trim(), cookie = (user ??= await pageHeaders(base)).cookie;
    // a script (no cookie), a script that writes a browser's headers, the user's AI with its own token (even with the page's cookie)
    for (const [who, h] of [["a script", {}], ["hand-written headers", { "sec-fetch-site": "same-origin", "sec-fetch-dest": "empty", "sec-fetch-mode": "cors" }], ["the AI's token", { "x-oj-token": token, cookie, "sec-fetch-site": "same-origin" }]]) {
      for (const [p, body] of [["/api/cards", { job_key: key, action: "tailor", force: true }], ["/api/cards", { job_key: key, action: "save" }], [`/api/cards/${done}`, { action: "tailor", force: true }], [`/api/cards/${done}`, { action: "resume" }],
        [`/api/cards/${done}`, { action: "save" }], [`/api/cards/${done}`, { action: "unsave" }], ["/api/cards/tailor-all", { force: true }], ["/api/cards/tailoring", { action: "resume_all" }],
        ["/api/add", { text: "Analyst at Maple Tools. We need an analyst who writes SQL. ".repeat(12), company: "Maple Tools", title: "Analyst", action: "tailor" }],
        ["/api/facts", { kind: "skill", statement: "Kubernetes, Rust" }], [`/api/cards/${done}/confirm`, { confirm: "x" }], ["/api/resume/confirm", { confirm: "x" }],
        // a resume line written over (the other door to "still right": QA, 2026-12-17), the base resume and the pack made again, the form's answers written again
        [`/api/cards/${done}/resume`, { edits: [{ group: "experience", g: 0, b: 0, heading: "Reporting", text: "Led and built the reporting of the whole company." }] }], ["/api/resume", {}],
        [`/api/cards/${done}`, { action: "retry" }], [`/api/cards/${done}`, { action: "answers" }]]) {
        const r = await send(p, body, h);
        assert.deepEqual([r.status, r.error], [403, "web_page_only"], `${who}: ${p} ${JSON.stringify(body).slice(0, 60)}`);
      }
      // stopping is never refused
      assert.equal((await send("/api/cards/tailoring", { action: "pause_all" }, h)).status, 200, who);
      assert.equal((await send(`/api/cards/${done}`, { action: "pause" }, h)).status, 200, who);
    }
    await sleep(1000);
    assert.equal(s.calls().length, 0, "nothing was started");
    assert.equal((await read("/api/facts")).some((f) => /Kubernetes/.test(f.content.statement)), false, "no fact was added");
    assert.equal((await read("/api/apply/status")).cards.length, 1, "no job was added");
    // looking at what a posting holds changes nothing: open to the page's own call without the cookie too
    assert.equal((await send("/api/add", { text: "Analyst at Maple Tools. We need an analyst who writes SQL. ".repeat(12), company: "Maple Tools", title: "Analyst", preview: true }, {})).kind, "text");
  });

  let x, y, z;
  await t.test("stop all AI while it writes: the programs are gone at once, every job in line is paused and says who stopped it", async () => {
    s.script({ reviewer: ["hold", "hold", "ok"] });
    [x, y, z] = [(await add(next(), "tailor", { force: true })).cardId, (await add(next(), "tailor", { force: true })).cardId, (await add(next(), "tailor", { force: true })).cardId];
    const held = await until(() => (s.calls("reviewer").length === 2 ? s.calls("reviewer") : null), "two at their review");
    assert.equal((await at(z)).auto.state, "queued", "the third waits in line");
    const r = await post("/api/guard/stop", {});
    assert.deepEqual([r.status, r.stopped], [200, true]);
    // the answer to the press comes after the jobs are paused: the page that reads next already says so
    const now = (await read("/api/apply/status")).cards.filter((c) => [x, y, z].includes(c.id));
    assert.deepEqual(now.map((c) => [c.stage, c.auto.state, c.auto.error]), [["paused", "paused", "cut_all"], ["paused", "paused", "cut_all"], ["paused", "paused", "cut_all"]]);
    await until(() => held.every((c) => !alive(c.pid) && !alive(c.grandchild)), "the programs and what they started are gone", 5000);
    const st = await state();
    assert.deepEqual([st.stopped, st.stoppedBy, st.running], [true, "web", []]);
    // writing is paused with its draft kept, so it is listed as paused (tailorPaused, with why), never as "cut short": that list would say it
    // does not go on, and it does (the job's "继续"); what the list says is one state, the tailoring's own
    assert.deepEqual((st.interrupted ?? []).filter((c) => c.kind === "tailor"), [], "writing is not in the cut-short list");
    assert.deepEqual((st.tailorPaused ?? []).map((c) => [c.card, c.error]).sort((a, b) => a[0] - b[0]), [x, y, z].sort((a, b) => a - b).map((c) => [c, "cut_all"]), "the three are listed as paused by the stop");
    for (const c of [x, y]) assert.equal((await ended(c, "stopped")).why, "cut_all", "cut off while it was going: said so, not 'AI was stopped at the time'");
    assert.equal((await lines(z)).length, 0, "the one in line never began");
  });

  await t.test("pressed while AI is stopped: not started, the answer says which stop; nothing is queued", async () => {
    const calls = s.calls().length, key = keys[0];
    const fresh = await add(key, "tailor", { force: true });
    assert.deepEqual([fresh.status, fresh.error, fresh.cardId], [409, "stopped_all", undefined]);
    for (const r of [await act(x, "resume"), await act(done, "tailor", { force: true }), await post("/api/cards/tailoring", { action: "resume_all" })]) assert.deepEqual([r.status, r.error], [409, "stopped_all"]);
    const saved = (await add(key, "save")).cardId;   // the saved list is the user's own: not AI
    assert.deepEqual([(await post("/api/cards/tailor-all", { force: true })).error, (await act(saved, "tailor", { force: true })).error], ["stopped_all", "stopped_all"]);
    assert.equal((await at(saved)).stage, "saved", "its place in the list did not change");
    assert.equal((await act(saved, "unsave")).stage, null);
    await sleep(1200);
    assert.equal(s.calls().length, calls, "no program was started");
    assert.deepEqual((await read("/api/apply/status")).cards.filter((c) => c.auto).map((c) => c.auto.state), ["paused", "paused", "paused"]);
  });

  await t.test("the app is started again while AI is stopped: it goes on with nothing", async () => {
    const calls = s.calls().length;
    await end("SIGTERM");
    await start();
    await sleep(4000);   // (the queue is looked at 1.5 s after the start)
    assert.equal(s.calls().length, calls);
    assert.equal((await state()).stopped, true);
    assert.deepEqual((await read("/api/apply/status")).cards.filter((c) => c.auto).map((c) => [c.auto.state, c.auto.error]), [["paused", "cut_all"], ["paused", "cut_all"], ["paused", "cut_all"]]);
  });

  await t.test("the user resumes AI: nothing goes on by itself; Continue goes on with the draft, the writer is not asked again", async () => {
    const writers = s.calls("writer").length, calls = s.calls().length;
    assert.equal(writers, 2);
    assert.equal((await letAiWork()).status, 200);
    assert.equal((await state()).stopped, false);
    await sleep(2500);
    assert.equal(s.calls().length, calls, "no quota is spent behind the user's back");
    const c = await at(x);
    assert.deepEqual([c.stage, c.auto.error, c.auto.step], ["paused", "cut_all", "review"], "it still says why it is paused, and where it was");
    assert.equal((await act(x, "resume")).stage, "tailoring");
    await reach(x, "ready");
    assert.equal(s.calls("writer").length, writers, "the draft was kept: not written again");
    await ended(x, "ok");
    assert.deepEqual((await lines(x)).map((l) => l.result), ["ok", "stopped"], "two runs, newest first: the one that finished and the one that was stopped");
    assert.equal(oj("tasks").tasks.some((k) => [y, z].includes(k.card)), false, "the paused ones are not offered to an AI in a chat");
    assert.equal(((await state()).interrupted ?? []).some((i) => i.card === x), false, "started again: off the guard's list of what was cut short");
    // all the others at once
    assert.equal((await post("/api/cards/tailoring", { action: "resume_all" })).changed, 2);
    await reach(y, "ready"); await reach(z, "ready");
    assert.equal(s.calls("writer").length, writers + 1, "only the one that had not been written yet");
  });

  await t.test("stop all writing (one kind): the same, and the answer names that stop", async () => {
    s.script({ writer: ["hold"] });
    assert.equal((await act(x, "tailor", { force: true })).auto.state !== null, true);
    const c = await until(() => s.calls("writer")[0], "written");
    assert.equal((await post("/api/guard/stop", { kind: "tailor" })).status, 200);
    await until(() => !alive(c.pid) && !alive(c.grandchild), "gone", 5000);
    const p = await at(x);
    assert.deepEqual([p.stage, p.auto.state, p.auto.error], ["ready", "paused", "cut_kind"], "the materials it had stay ready; the new run is paused");
    assert.deepEqual([(await act(x, "resume")).error, (await act(y, "tailor", { force: true })).error], ["stopped_kind", "stopped_kind"]);
    assert.equal((await state()).stopped, false, "not everything: only writing");
    assert.equal(s.calls().length, 1, "nothing while it is paused");
    s.script({});
    // resuming all writing is the same press as "Resume" on the job's row (one state, docs/specs/AI底线.md 4.1): the writing goes on from where it stopped
    const back = await letAiWork({ kind: "tailor" });
    assert.equal(back.status, 200);
    assert.ok(back.writing, "the answer says the writing went on");
    await idle(x);
    await ended(x, "ok");
  });

  await t.test("stop one job: that one stops, the other goes on; a late answer of the stopped one is dropped", async () => {
    s.script({ writer: ["escape", "hold"] });   // the first gets away from the kill and answers later
    await act(x, "tailor", { force: true });
    await until(() => fs.existsSync(s.at("late-pid")), "the one that got away");
    await act(y, "tailor", { force: true });
    const other = await until(() => s.calls("writer")[1], "the other one");
    assert.equal((await post("/api/guard/stop", { card: x })).status, 200);
    const p = await at(x);
    assert.deepEqual([p.auto.state, p.auto.error], ["paused", "cut_job"]);
    assert.equal(alive(other.pid), true, "the other job's program is still there");
    assert.equal((await at(y)).auto.state, "running");
    assert.deepEqual([(await act(x, "resume")).error, (await act(x, "tailor", { force: true })).error], ["stopped_job", "stopped_job"]);
    assert.equal((await ended(x, "stopped")).why, "cut_job");
    // the one that got away answers now, and the other finishes: nothing of the stopped job's answer is kept, also after it is resumed
    s.go();
    await idle(y);
    await ended(y, "ok");
    await until(() => fs.existsSync(s.at("late-done")) || !alive(Number(fs.readFileSync(s.at("late-pid"), "utf8"))), "it answered or left", 10_000);
    assert.deepEqual([(await at(x)).auto.state, (await at(x)).auto.error], ["paused", "cut_job"]);
    assert.equal(s.calls("reviewer").length, 1, "only the other job was reviewed: what the stopped one's program said went nowhere");
    assert.equal((await lines(x)).filter((l) => l.result === "ok").length, 2, "and no run of the stopped job finished after the two before it");
    // our own Undo still works on a job a stop paused, and is in the AI log
    const u = await act(x, "undo");
    assert.deepEqual([u.stage, u.auto], ["ready", null]);
    const cancel = await until(async () => (await lines(x, "tailor_cancel"))[0], "the user's undo is logged");
    assert.deepEqual([cancel.who, cancel.result], ["user", "ok"]);
    // lifting the job's pause (its "继续" in the list) with nothing left paused starts nothing
    assert.equal((await letAiWork({ card: x })).status, 200);
    await sleep(1000);
    assert.equal((await at(x)).auto, null, "nothing was started by it");
  });

  await t.test("stopped by the user's AI (node oj.mjs stop) with the app closed without a word; started again: what it left is ended, nothing goes on, and it says the AI stopped it", async () => {
    s.script({ writer: ["hold"] });
    await act(y, "tailor", { force: true });
    const c = await until(() => s.calls("writer")[0], "written");
    assert.equal((await at(y)).auto.state, "running");
    await end("SIGKILL");   // no chance to clean up: the task is still "running" in the database
    const stopped = oj("stop");
    assert.deepEqual([stopped.ok, stopped.stopped, stopped.app_told], [true, true, false], JSON.stringify(stopped));
    await start();
    await until(async () => (await at(y)).auto?.state === "paused", "paused at the start");
    assert.deepEqual([(await at(y)).auto.error, (await state()).stoppedBy], ["cut_all_ai", "ai"]);
    await until(() => !alive(c.pid) && !alive(c.grandchild), "the program the dead app left is gone", 10_000);
    await sleep(3000);
    assert.equal(s.calls().length, 1, "not started a second time");
    assert.equal((await act(y, "resume")).error, "stopped_all");
    assert.equal((await letAiWork()).status, 200);
    s.script({});
    assert.equal((await act(y, "resume")).status, 200);
    await idle(y);
    await ended(y, "ok");
  });

  await t.test("stopped by the marker file alone, the app not told (user test, 2026-12-17): the tailoring it cut off is logged as stopped, not as paused by the user at the job", async () => {
    const before = (await lines(y)).length;
    s.script({ reviewer: ["hold", "ok"] });
    await act(y, "tailor", { force: true });
    await until(() => s.calls("reviewer")[0], "the review");
    // the marker is written (as `node oj.mjs stop` does when the app does not answer) and the AI answers in the same moment: what it brings
    // is refused at the write, before the guard's own look at the file (four times a second) ends the run
    writeStop(DATA, true, { by: "ai" });
    s.go();
    await until(async () => (await at(y)).auto?.state === "paused", "paused");
    assert.equal((await at(y)).auto.error, "cut_all_ai", "paused by that stop, and whose it was");
    const l = await until(async () => { const now = await lines(y), all = now.slice(0, now.length - before); return all[0] && all[0].result !== "running" ? all[0] : null; }, "the end is logged");
    assert.deepEqual([l.result, l.why], ["stopped", "cut_all"], "the record says the stop of all AI cut it off while it was going (\"ended_here\" would read: you paused it)");
    // and its line is at the moment it was cut, not the moment it began (the list read "17:34 tried to write, AI was stopped" under "17:35 stopped all AI")
    assert.ok(Date.parse(l.at) >= Date.parse((await stopRow()).at), "not before the stop that cut it");
    assert.equal(s.calls("fixer").length, 0, "nothing went on");
    assert.equal((await letAiWork()).status, 200);
    s.script({});
    assert.equal((await act(y, "resume")).status, 200);
    await idle(y);
    await ended(y, "ok");
  });

  await t.test("not stopped: the app started again goes on by itself with what it was writing, once", async () => {
    s.script({ reviewer: ["hold", "ok"] });
    await act(y, "tailor", { force: true });
    const c = await until(() => s.calls("reviewer")[0], "the review");
    await end("SIGKILL");
    await until(() => !alive(c.pid) && !alive(c.grandchild), "gone with the app", 10_000);
    await start();
    await idle(y);
    assert.deepEqual([s.calls("writer").length, s.calls("reviewer").length], [1, 2], "the draft was kept; the review was asked once more, by one run");
    await ended(y, "ok");
    // the run the killed app left has its end now (lib/guard ready): no line of this job says "still running"
    const after = await lines(y);
    assert.ok(after.some((i) => i.result === "stopped" && i.why === "app_closed"), JSON.stringify(after.map((i) => [i.result, i.why])));
    assert.equal(after.some((i) => i.result === "running"), false);
    // who started it: the one the app went on with by itself does not say the user pressed anything; the one that was cut off was their press
    assert.deepEqual([after[0].result, after[0].trigger], ["ok", "auto"]);
    assert.equal(after.find((i) => i.why === "app_closed").trigger, "button");
    // closed the ordinary way (Ctrl+C, kill): the guard ends the programs as it does for a stop, but this is no stop and no word on who
    // pays. The job is not paused and nothing is refused; the next start goes on with it, and the log does not call it anything else
    const before = (await lines(y)).length;
    s.script({ reviewer: ["hold", "ok"] });
    await act(y, "tailor", { force: true });
    const d = await until(() => s.calls("reviewer")[0], "the review");
    await end("SIGTERM");
    await until(() => !alive(d.pid) && !alive(d.grandchild), "gone with the app", 10_000);
    await start();
    assert.notEqual((await at(y)).auto?.state, "paused", "closing the app pauses nothing");
    await idle(y);
    assert.deepEqual([s.calls("writer").length, s.calls("reviewer").length], [1, 2], "closed with Ctrl+C: the same");
    await ended(y, "ok");
    const all = await lines(y), since = all.slice(0, all.length - before);
    assert.deepEqual(since.filter((i) => !(i.result === "ok" || (i.result === "stopped" && i.why === "app_closed") || i.result === "running")).map((i) => [i.result, i.why]), []);
  });

  await t.test("the steps in the log say what happened: a review that found something did not pass, the second one is round 2, one without verdicts is no pass", async () => {
    s.script({ reviewer: ["more", "ok"], model: "test-model", usage: { input_tokens: 100, output_tokens: 10 } });
    const id = (await add(next(), "tailor", { force: true })).cardId;
    await reach(id, "ready");
    let l = await ended(id, "ok");
    assert.deepEqual(s.calls().map((c) => c.role), ["writer", "reviewer", "fixer", "reviewer"]);
    assert.deepEqual(l.steps.map((x) => [x.step, x.round, x.left, x.status]), [["write", null, null, "ok"], ["review", null, 1, "not_passed"], ["fix", null, null, "ok"], ["review", 2, null, "ok"]]);
    assert.deepEqual([l.trigger, l.model, l.tokens], ["button", "test-model", 440]);
    s.script({ reviewer: ["notjson"] });
    await act(id, "tailor", { force: true });
    l = await ended(id, "error");
    assert.deepEqual(l.steps.map((x) => [x.step, x.round, x.left, x.status]), [["write", null, null, "ok"], ["review", null, null, "unreadable"], ["review", 2, null, "unreadable"]]);
    assert.equal(l.at_step, "review");
    // an invented number the reviewer let through: the app's own check has a row of its own, so "passed" is not followed by "fix" out of nowhere
    // (another job: this one would go on with the draft it kept)
    s.script({ writer: ["invent"], model: "test-model", usage: { input_tokens: 100, output_tokens: 10 } });
    const two = (await add(next(), "tailor", { force: true })).cardId;
    await reach(two, "ready");
    l = await ended(two, "ok");
    assert.deepEqual(l.steps.map((x) => [x.step, x.round, x.status]), [["write", null, "ok"], ["review", null, "ok"], ["check", null, "not_passed"], ["fix", null, "ok"], ["review", 2, "ok"]]);
    assert.ok(l.steps[2].left >= 1);
    assert.equal(l.tokens, 440, "the check asked no AI: the total is still known");
    // refused twice at the same place: the app puts the safe wording there itself. The steps of a run that is done never end on "did not pass"
    for (const plan of [{ writer: ["invent"], fixer: ["same"] }, { writer: ["invent"], fixer: ["same"], reviewer: ["more", "ok"] }, { fixer: ["same"], reviewer: ["more"] }]) {
      s.script(plan);
      const job = (await add(next(), "tailor", { force: true })).cardId;
      await reach(job, "ready");
      l = await ended(job, "ok");
      const said = JSON.stringify(l.steps.map((x) => [x.step, x.round, x.left, x.status]));
      assert.ok(l.steps.some((x) => x.status === "not_passed"), said);
      assert.equal(l.steps.at(-1).status, "ok", said);
    }
  });

  await t.test("a step that cannot be written down ends the run, and is not called a matter of who pays", async () => {
    // the database refuses step rows from here on (a full disk, say); put in while the app is closed
    const sql = async (text) => { await end("SIGTERM"); const pg = await PGlite.create({ dataDir: path.join(DATA, "pg"), extensions: { pg_trgm } }); await pg.exec(text); await pg.close(); await start(); };
    await sql(`create function no_steps() returns trigger language plpgsql as $$ begin raise exception 'disk full'; end $$;
      create trigger no_steps before insert on ai_log for each row when (new.event = 'step') execute function no_steps();`);
    s.script({});
    const id = (await add(next(), "tailor", { force: true })).cardId;
    const l = await ended(id, "error");
    assert.equal(l.why.split(",")[0], "other");
    assert.equal(s.calls().length, 1, "nothing more was asked");
    assert.equal((await at(id)).auto.error, "other");
    await sql("drop trigger no_steps on ai_log; drop function no_steps();");
  });

  await t.test("refused by the check four times: the line in the log says so, and nothing of it is kept", async () => {
    s.script({ writer: ["employer"], fixer: ["employer"] });
    const bad = (await add(next(), "tailor", { force: true })).cardId;
    assert.equal((await reach(bad, "failed")).auto.error, "check_failed");
    const l = await ended(bad, "refused");
    assert.deepEqual([l.why, l.undo], ["check_failed", "no"]);
    assert.equal((await act(bad, "undo")).stage, null);
  });

  await t.test("take a tailoring back on the AI activity page: the materials as before it; a line the user changed since stays", async () => {
    s.script({});
    // z was tailored once: before that it had the app's own starting pack
    const run = (await lines(z)).find((l) => l.result === "ok");
    assert.equal(run.undo, "can");
    assert.equal((await ask(`${base}/api/cards/${z}/pdf`, { redirect: "manual" })).status, 200);
    // only the user, on the page
    assert.equal((await send(`/api/guard/undo/${run.id}`, {}, {})).status, 403);
    const back = await post(`/api/guard/undo/${run.id}`);
    assert.ok(back.done >= 1 && back.partial.length === 0, JSON.stringify(back));
    const c = await at(z);
    assert.deepEqual([c.stage, c.auto], ["idle", null], "wanted, with no AI materials, and nobody on it");
    await sleep(1500);
    assert.equal(s.calls().length, 0, "taking back starts nothing");
    assert.equal(oj("tasks").tasks?.some((k) => k.card === z) ?? false, false, "and hands nothing to an AI in a chat");
    assert.ok((await logged()).some((i) => i.action === "undo" && i.targetRun === run.id && i.result === "ok"));
    // tailored again from there, then a word changed by hand: the take-back leaves the user's line
    await act(z, "tailor", { force: true });
    await reach(z, "ready");
    const again = await until(async () => (await lines(z)).find((l) => l.result === "ok" && l.undo === "can"), "the second tailoring is logged");
    assert.notEqual(again.id, run.id);
    const mine = "Built weekly reports in SQL for the team.";
    const edit = await post(`/api/cards/${z}/resume`, { edits: [{ group: "experience", g: 0, b: 0, heading: "Reporting", text: mine }] });
    assert.equal(edit.status, 200, JSON.stringify(edit));
    const part = await post(`/api/guard/undo/${again.id}`);
    assert.ok(part.partial.some((p) => p.table === "packs" && p.why === "changed_since"), JSON.stringify(part));
    assert.ok((await ask(`${base}/apply/${z}`).then((r) => r.text())).includes(mine), "the user's line is still on the page");
  });

  await t.test("billing by use: refused while the user has not allowed it (as before); allowed by them on the page: it passes, with a ceiling, and the log says who paid", async () => {
    s.script({ source: "ANTHROPIC_API_KEY" });
    await act(x, "tailor", { force: true });
    await until(async () => (await at(x)).auto?.state === "paused", "paused");
    assert.equal((await at(x)).auto.error, "not_subscription");
    assert.equal(s.calls("reviewer").length, 0, "nothing it said was used");
    // the run's own line says refused and why; the guard's line of the moment it ended the program (lib/guard billingSeen) is beside it
    const told = await until(async () => { const l = await lines(x); return l.some((i) => i.result === "refused") ? l : null; }, "the refusal is logged");
    assert.equal(told.find((i) => i.result === "refused").why, "not_subscription");
    assert.match(told.find((i) => i.result === "blocked")?.why ?? "", /^not_subscription,seen=api$/);
    // the user turns it on (both ticks, a number a day, the page's own one-time token)
    const st = await state();
    assert.equal(st.api.allowed, false);
    const { token } = await (await ask(`${base}/api/guard/token`, { headers: user })).json();
    assert.equal((await post("/api/guard/api", { on: true, ackBudget: true, ackBilling: true, dailyCap: 1, docVersion: st.api.docVersion, token })).status, 200);
    s.script({ source: "ANTHROPIC_API_KEY" });
    assert.equal((await act(x, "resume")).status, 200);
    await idle(x);
    const [w, v] = s.calls();
    for (const c of [w, v]) { assert.ok(c.args.includes("--max-budget-usd"), "a ceiling for each call"); assert.deepEqual(Object.keys(c.env).filter((k) => /KEY|TOKEN|BASE_URL/.test(k)), [], "the app hands no key on"); }
    assert.equal((await ended(x, "ok")).billing, "api");
    // the day's number (1) is used up: the next one is paused with that reason
    s.script({ source: "ANTHROPIC_API_KEY" });
    await act(y, "tailor", { force: true });
    await until(async () => (await at(y)).auto?.state === "paused", "paused");
    assert.equal((await at(y)).auto.error, "api_cap");
    // turned off again: as before
    assert.equal((await post("/api/guard/api", { on: false })).status, 200);
    s.script({ source: "ANTHROPIC_API_KEY" });
    assert.equal((await act(y, "resume")).status, 200);
    await until(async () => (await at(y)).auto?.error === "not_subscription", "refused again");
    assert.equal((await act(y, "undo")).auto, null);
  });

  await t.test("the AI log, the file the user can read and the server's own output: codes and numbers, nothing of the user, the posting or the AI", async () => {
    const file = fs.readFileSync(path.join(DATA, "ai-log.jsonl"), "utf8"), items = JSON.stringify(await logged()), out = fs.readFileSync(LOG, "utf8");
    // a row of the file: [number, time, event, run, who, action, subject, tool, status, ...]
    assert.match(file, /"begin","[\w-]+","background_ai","tailor","card:\d+","claude","started"/);
    assert.match(file, /"end","[\w-]+","background_ai","tailor","card:\d+","claude","ok"/);
    assert.match(file, /"user","tailor_cancel","card:\d+"/);
    for (const [name, text] of [["the log file", file], ["the log's list", items], ["the server's output", out]])
      for (const word of ["Lin Zhou", "lin.zhou", "Lakeview", "Brightline", "Globex", "dashboard", "Tableau", "Built weekly reports", "made-up", "正在", "Checking against"]) assert.equal(text.includes(word), false, `${name}: ${word}`);
    assert.equal(running().length, 0, "no program is left");
  });
});
