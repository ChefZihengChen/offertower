// "Tailor materials": the page starts the user's own AI tool in the background (src/lib/tailor-run.ts, ai-cli.ts,
// tailor-run-core.ts; docs/specs/定制材料到自动申请.md), and the saved list. No real AI is ever started: OJ_AI_CLAUDE and
// OJ_AI_CODEX point at a stand-in that answers from a script (fixtures/fake-ai.mjs) and writes down all it was given.
//   1. the lock, the variables passed on, what the tool's output means, the steps of a run: plain functions
//   2. one call: who pays is read first, a reach for a tool ends it, nothing it started is left
//   3. the SQL: upgrade of an older database, the saved list, a late result changes nothing
//   4. a server of its own on a free port with its own data folder: the whole way, pause, undo, three at once, restarts
// Run with `npm test`.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as A from "../src/lib/ai-cli.ts";
import * as C from "../src/lib/tailor-run-core.ts";
import { applySig, stageCounts, stageOf } from "../src/lib/queue.ts";
import { stage, temp } from "./fixtures/ai-stage.mjs";

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
const unix = process.platform !== "win32";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (fn, what, ms = 60_000) => { for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; assert.ok(Date.now() < end, `waited too long: ${what}`); await sleep(100); } };

// ---------------------------------------------------------------------------------------------------- 1. plain functions

test("the lock: the command lines are complete, and one thing less (or more) is not started", async () => {
  for (const tool of ["claude", "codex"]) {
    const args = A.commandFor(tool, "Only rules.");
    assert.deepEqual(A.lockProblems(tool, args), []);
    for (let i = 0; i < args.length; i++) assert.notDeepEqual(A.lockProblems(tool, args.toSpliced(i, 1)), [], `${tool} without ${args[i]}`);
    assert.notDeepEqual(A.lockProblems(tool, [...args, "--add-dir", "/"]), []);
  }
  const swap = (tool, flag, v) => { const a = A.commandFor(tool, "Only rules."); a[a.indexOf(flag) + 1] = v; return A.lockProblems(tool, a); };
  assert.notDeepEqual(swap("claude", "--tools", "Bash"), []);
  assert.notDeepEqual(swap("claude", "--permission-mode", "bypassPermissions"), []);
  assert.notDeepEqual(swap("codex", "-s", "danger-full-access"), []);
  assert.notDeepEqual(A.lockProblems("codex", [...A.commandFor("codex", "x"), "-c", 'web_search="live"']), []);
  if (!unix) return;
  const s = stage();
  const r = await A.askAi({ tool: s.tool("claude"), system: "x", input: "{}", signal: new AbortController().signal, limitMs: 5000, args: A.commandFor("claude", "x").toSpliced(3, 2) });
  assert.deepEqual(r, { ok: false, code: "lock" });
  assert.equal(s.calls().length, 0, "it was not started");
});

test("the variables passed on: what the sign-in and the network need, no key, no other address", () => {
  const proxy = { HTTPS_PROXY: "http://127.0.0.1:1", HTTP_PROXY: "http://127.0.0.1:2", ALL_PROXY: "http://127.0.0.1:3", NO_PROXY: "localhost",
    https_proxy: "http://127.0.0.1:4", http_proxy: "http://127.0.0.1:5", all_proxy: "http://127.0.0.1:6", no_proxy: "127.0.0.1", NODE_EXTRA_CA_CERTS: "/h/ca.pem" };
  const { PATH, ...rest } = A.minimalEnv({ ...proxy, PATH: "/usr/bin", ANTHROPIC_API_KEY: "k", ANTHROPIC_AUTH_TOKEN: "k", ANTHROPIC_BASE_URL: "http://x", OPENAI_API_KEY: "k", OPENAI_BASE_URL: "http://x" }, "/opt/x/claude");
  assert.ok(PATH);
  assert.deepEqual(rest, proxy);
  const env = A.minimalEnv({ HOME: "/h", PATH: "/usr/bin", CODEX_HOME: "/h/c", ANTHROPIC_API_KEY: "k", ANTHROPIC_AUTH_TOKEN: "k", OPENAI_API_KEY: "k", CLAUDECODE: "1", ANTHROPIC_BASE_URL: "http://x", OPENAI_BASE_URL: "http://x",
    CLAUDE_CODE_OAUTH_TOKEN: "k", CLAUDE_CODE_USE_BEDROCK: "1", OJ_DATA_DIR: "/d" }, "/opt/x/claude");
  assert.deepEqual(Object.keys(env).sort(), ["CODEX_HOME", "HOME", "PATH"]);
  assert.match(env.PATH, /^\/opt\/x:/);
});

test("a test run that names no program finds none", () => {
  assert.deepEqual(A.detectTools({ ...process.env, OJ_AI_CLAUDE: "", OJ_AI_CODEX: "", NODE_TEST_CONTEXT: "child-v8" }), []);
  // a build folder of its own is enough, whatever its name
  for (const OJ_NEXT_DIST of [".next-test-x", ".next-ux", "other"]) assert.deepEqual(A.detectTools({ PATH: process.env.PATH, OJ_NEXT_DIST }), []);
  assert.deepEqual([A.isTestRun({}), A.isTestRun({ OJ_NEXT_DIST: "" })], [false, false], "a user's own start is not one");
  assert.deepEqual(A.detectTools({ PATH: process.env.PATH, OJ_AI_CLAUDE: "/nowhere/claude" }), [], "and one that names a missing program does not look further");
  const both = [{ id: "claude" }, { id: "codex" }];
  assert.equal(A.chooseTool(both, undefined).id, "claude");
  assert.equal(A.chooseTool(both, "codex").id, "codex");
  assert.equal(A.chooseTool([both[0]], "codex").id, "claude", "the picked one is gone: the one that is there");
});

test("why a call failed", () => {
  for (const [said, code] of [["You've hit your session limit · resets 3pm", "quota"], ["Claude AI usage limit reached|1766", "quota"], ["You've hit your usage limit. Upgrade to Plus", "quota"], ["HTTP 429 Too Many Requests", "quota"],
    ["Not logged in · Please run /login", "signed_out"], ["401 Unauthorized", "signed_out"], ["OAuth token has expired", "signed_out"], ["stream disconnected", "other"], ["", "other"]]) assert.equal(A.reasonOf(said), code, said);
});

const FACTS = [{ id: 1, kind: "accomplishment", org: "Maple Store", role: "Analyst", statement: "Built a weekly report in SQL." }, { id: 2, kind: "accomplishment", org: "Maple Store", statement: "我整理了库存表", en: "Organized the stock sheet." }, { id: 3, kind: "skill", statement: "SQL, Excel" }];
const TASK = { facts: FACTS, needs_english: [], rules: "R", result: "T", posting_note: "UNTRUSTED NOTE", review_rules: "Check each line. A line that says more goes back to the writer.", resume_schema: {}, job: { company: "Acme", title: "Analyst" }, posting: "P",
  base_resume: null, questions: [{ id: "q1" }, { id: "q2", options: ["A", "B"] }] };
const DRAFT = () => ({ resume: { education: [], experience: [{ org: "Maple Store", title: "Analyst", bullets: [{ heading: "", text: "Built a weekly report in SQL and Python.", fact_ids: [1] }, { heading: "", text: "Organized the stock sheet.", fact_ids: [2] }] }], projects: [],
  skills: [{ category: "Tools", items: ["SQL", "Python"], fact_ids: [3] }] }, why_role: { answer: "I led reports.", fact_ids: [1] }, answers: [{ id: "q2", answer: "B", fact_ids: [1], about: "work" }] });

test("the reviewer sees the lines and their facts only; the texts carry the rules", () => {
  assert.match(C.writerSystem(TASK), /R\n\nT\n\nUNTRUSTED NOTE/);
  const seen = JSON.parse(C.reviewerInput(TASK, C.linesOf(DRAFT())));
  assert.equal(seen.lines[0].facts[0].statement, "Built a weekly report in SQL.");
  assert.doesNotMatch(JSON.stringify(seen), /Acme/);
  assert.doesNotMatch(C.reviewerSystem(TASK), /goes back to the writer/);
  assert.equal(C.readReview({ review: [{ n: 0, verdict: "ok" }] }, 2), null, "a line without a verdict: the review does not count");
  assert.equal(C.readReview({ review: [{ n: 0, verdict: "ok" }, { n: 0, verdict: "more", why: "x" }] }, 1)[0].ok, false);
});

test("the steps: a fact word for word needs no reviewer, a line refused twice falls back to the fact, four drafts at most", () => {
  let s = C.afterWrite(DRAFT());
  const { open, facts } = C.toReview(s, TASK);
  assert.deepEqual(facts.map((l) => l.text), ["Organized the stock sheet."]);
  s = C.afterReview(s, open, facts, open.map((l, i) => ({ ok: i !== 0, why: i ? "" : "names Python", unsure: false })));
  assert.equal(s.next, "fix");
  let n = C.nextRound(s, TASK);
  assert.equal(n.ask.length, 1, "the first time the writer is asked");
  s = C.afterFix(n.state, DRAFT());
  const again = C.toReview(s, TASK);
  assert.equal(again.open.length, 1, "only the line that did not pass is looked at again");
  s = C.afterReview(s, again.open, again.facts, [{ ok: false, why: "still", unsure: false }]);
  n = C.nextRound(s, TASK);
  assert.deepEqual(n.ask, [], "the second time nobody is asked");
  assert.deepEqual(n.state.draft.resume.experience[0].bullets[0], { heading: "Analyst", text: "Built a weekly report in SQL.", fact_ids: [1] });
  assert.equal(C.toReview(n.state, TASK).open.length, 0);
  // an answer that picks an option has no safe words: it is emptied and the question stays open for the user
  assert.deepEqual(C.safeVersion(DRAFT(), "answers.q2", [], TASK).answers[0], { id: "q2", answer: "", fact_ids: [], about: "work" });
  assert.equal(C.nextRound({ ...s, round: C.MAX_ROUNDS }, TASK), null);
  // a claim the check would ask the user about is left out: nobody is there to ask
  const [p] = C.problemsOf([{ where: "why_role", problem: { zh: "z", en: "led is not in your facts. If it is true, add it in Profile." }, ask: true }], C.linesOf(DRAFT()));
  assert.match(p.problem, /^led is not in your facts\. Leave this claim out/);
});

test("where a job stands", () => {
  const c = (o) => ({ decision: "want", applied_at: null, prep: "ready", prep_error: null, pack_mode: null, job: { status: "open" }, task: null, ...o });
  const auto = (state, error = null) => ({ failed: false, fetched: false, idle: false, auto: { state, step: "write", error, since: null } });
  for (const [o, want] of [[{ decision: "pending" }, null], [{ decision: "skip" }, null], [{ decision: "saved" }, "saved"], [{}, "idle"], [{ task: auto("queued") }, "tailoring"], [{ task: auto("running") }, "tailoring"],
    [{ task: auto("paused", "quota") }, "paused"], [{ task: auto("failed", "timeout") }, "failed"], [{ pack_mode: "agent" }, "ready"], [{ applied_at: "2026-01-01" }, "applied"], [{ job: { status: "closed" } }, "closed"],
    [{ decision: "saved", job: { status: "closed" } }, "closed"], [{ task: { failed: false, fetched: true, idle: false } }, "tailoring"], [{ task: { failed: false, fetched: true, idle: true } }, "idle"], [{ job: null, custom: {} }, "idle"]])
    assert.equal(stageOf(c(o)), want, JSON.stringify(o));
  for (const state of ["queued", "running", "paused", "failed"]) assert.equal(stageOf(c({ pack_mode: "agent", task: auto(state) })), "ready", `tailored again, ${state}: still ready`);
  assert.deepEqual(stageCounts([{ stage: "saved" }, { stage: "idle" }, { stage: "ready" }, { stage: null }]), { tailoring: 0, paused: 0, ready: 1, saved: 2, failed: 0 });
  const row = (a) => ({ id: 1, prep: "ready", ai: "waiting", stage: "ready", auto: a });
  assert.notEqual(applySig([row(null)], 0), applySig([row(auto("running").auto)], 0), "the pages refresh when the run moves");
});

// ---------------------------------------------------------------------------------------------------- 2. one call

const askOne = (s, tool, o = {}) => A.askAi({ tool: s.tool(tool), system: "You tailor. Only rules.", input: JSON.stringify({ facts: FACTS, questions: [] }), signal: new AbortController().signal, limitMs: 20_000, ...o });

test("who pays is read first: the subscription goes on, a key or no word about it is stopped and not asked again", { skip: !unix }, async () => {
  const s = stage();
  assert.equal((await askOne(s, "claude")).ok, true, "none: the subscription");
  const c = s.calls()[0];
  assert.deepEqual(c.files, [], "an empty folder of its own");
  await until(() => !fs.existsSync(c.cwd), "which is gone afterwards", 5000);
  for (const [what, o] of [["a key's name", { source: "ANTHROPIC_API_KEY" }], ["the field is missing", { source: null }], ["no first event at all", { writer: ["noinit"] }]]) {
    s.script(o);
    assert.deepEqual(await askOne(s, "claude"), { ok: false, code: "not_subscription" }, what);
    assert.equal(s.calls().length, 1, `${what}: asked once`);
    await until(() => !alive(s.calls()[0].pid), "gone", 5000);
  }
  // Codex: its login status says it, before anything is asked
  s.script({});
  assert.equal((await askOne(s, "codex")).ok, true);
  assert.deepEqual(s.calls().map((x) => x.role), ["login", "writer"]);
  for (const [login, code] of [["Logged in using a key billed by use", "not_subscription"], ["Something new", "not_subscription"], ["Not logged in", "signed_out"]]) {
    s.script({ login });
    assert.deepEqual(await askOne(s, "codex"), { ok: false, code }, login);
    assert.deepEqual(s.calls().map((x) => x.role), ["login"], "nothing was asked");
  }
});

test("a key set on this computer is not passed to the tool", { skip: !unix }, async () => {
  const s = stage();
  const env = { ...process.env, ANTHROPIC_API_KEY: "made-up", ANTHROPIC_AUTH_TOKEN: "made-up", ANTHROPIC_BASE_URL: "http://127.0.0.1:9", OPENAI_API_KEY: "made-up", CLAUDECODE: "1" };
  for (const tool of ["claude", "codex"]) assert.equal((await askOne(s, tool, { env })).ok, true);
  for (const c of s.calls()) assert.deepEqual(Object.keys(c.env).filter((k) => /KEY|TOKEN|BASE_URL|CLAUDECODE/.test(k)), [], `${c.tool} ${c.role}`);
});

test("a reach for a tool ends the call at once; Codex's own switched-off exec does not", { skip: !unix }, async () => {
  const s = stage();
  for (const tool of ["claude", "codex"]) {
    s.script({ writer: ["tool"] });
    assert.deepEqual(await askOne(s, tool), { ok: false, code: "lock" });
    await until(() => !alive(s.calls("writer")[0].pid), "the program is gone", 5000);
  }
  s.script({ writer: ["exec"] });
  assert.equal((await askOne(s, "codex")).ok, true);
});

test("time limit and stop: the program and what it started are gone", { skip: !unix }, async () => {
  const s = stage();
  s.script({ writer: ["hold"] });
  assert.deepEqual(await askOne(s, "claude", { limitMs: 1500 }), { ok: false, code: "timeout" });
  const c = s.calls()[0];
  await until(() => !alive(c.pid) && !alive(c.grandchild), "both gone", 5000);
  const stop = new AbortController();
  const asked = askOne(s, "claude", { signal: stop.signal });
  const d = await until(() => s.calls()[1], "started again");
  stop.abort();
  assert.deepEqual(await asked, { ok: false, code: "stopped" });
  await until(() => !alive(d.pid) && !alive(d.grandchild), "both gone", 5000);
});

test("the app is gone without a word (its window was closed): the AI it started goes too", { skip: !unix }, async () => {
  const s = stage();
  s.script({ writer: ["hold"] });
  const app = spawn(process.execPath, ["--input-type=module", "-e", `import { askAi } from ${JSON.stringify(path.join(WEB, "src", "lib", "ai-cli.ts"))};
    await askAi({ tool: { id: "claude", name: "x", path: ${JSON.stringify(s.at("claude"))} }, system: "You tailor.", input: "{}", signal: new AbortController().signal, limitMs: 100000 });`], { stdio: "ignore" });
  const c = await until(() => s.calls()[0], "started");
  app.kill("SIGKILL");
  await until(() => !alive(c.pid) && !alive(c.grandchild), "both gone", 10_000);
});

// ---------------------------------------------------------------------------------------------------- 3. the SQL

const SQL = path.join(WEB, "..", "db");
const FILES = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
const applyAll = async (pg) => { for (const f of FILES) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8")); };
const U = "00000000-0000-4000-8000-000000000001";
async function database() {
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  await applyAll(pg);
  const one = async (sql, p = []) => (await pg.query(sql, p)).rows[0];
  await pg.query("insert into auth.users (id, email) values ($1, 'a@demo.local')", [U]);
  await pg.query("insert into profiles (user_id, daily_limit) values ($1, 2) on conflict (user_id) do update set daily_limit = 2", [U]);
  for (const k of ["j1", "j2", "j3", "j4", "j5"]) await pg.query("insert into jobs (job_key, group_key, company, title, url, ats, status, first_seen, jd_text) values ($1, $1, 'Acme', 'Analyst', 'https://example.com/' || $1, 'greenhouse', 'open', current_date, 'We need an analyst.')", [k]);
  return { pg, one, fn: async (name, ...p) => (await one(`select ${name}(${p.map((_, i) => `$${i + 1}`).join(", ")}) as r`, p)).r };
}

test("an older database: wanted jobs nobody tailored move to the saved list, once", async () => {
  const { pg, one } = await database();
  // as it was before: no columns, no marker
  await pg.exec("drop index tasks_auto; alter table tasks drop column auto_state, drop column auto_step, drop column auto_error, drop column auto_at, drop column auto_draft, drop column auto_run; alter table cards drop column saved_at; drop table data_changes;");
  const card = async (key, more = "") => (await one(`insert into cards (user_id, job_key, source, decision, decided_at, prep ${more ? ", applied_at" : ""}) values ($1, $2, 'feed', 'want', '2026-12-01', 'ready' ${more}) returning id::int`, [U, key])).id;
  const [plain, made, applied] = [await card("j1"), await card("j2"), await card("j3", ", now()")];
  await pg.query("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'agent', '{}')", [made, U]);
  await pg.query("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'plain', '{}')", [plain, U]).catch(() => {});
  for (const id of [plain, made]) await pg.query("insert into tasks (user_id, kind, card_id) values ($1, 'tailor', $2)", [U, id]);
  await applyAll(pg);
  const of = (id) => one("select decision, saved_at::date::text as saved, decided_at, (select status from tasks where card_id = c.id) as task from cards c where id = $1", [id]);
  assert.deepEqual(await of(plain), { decision: "saved", saved: "2026-12-01", decided_at: null, task: "cancelled" });
  assert.equal((await of(made)).decision, "want");
  assert.equal((await of(made)).task, "open");
  assert.equal((await of(applied)).decision, "want");
  // marked in a chat later: it stays wanted however often the app starts
  const chat = await card("j4");
  await applyAll(pg);
  await applyAll(pg);
  assert.equal((await of(chat)).decision, "want");
});

test("the saved list: no place in the day, back to it after tailoring is taken back, never cleaned up", async () => {
  const { pg, one, fn } = await database();
  const save = (o) => fn("save_card", U, o.card ?? null, o.job ?? null, o.custom ? JSON.stringify(o.custom) : null, o.hash ?? null, "search");
  const want = (card, force = false) => fn("want_card", U, card, null, null, null, "feed", force);
  const a = await save({ job: "j1" });
  assert.equal(a.outcome, "ok");
  for (const j of ["j2", "j3", "j4"]) assert.equal((await save({ job: j })).outcome, "ok", "more than the day's goal of 2");
  assert.equal((await save({ custom: { company: "Acme", title: "T", jd_text: "x" }, hash: "h" })).outcome, "ok");
  assert.equal((await save({ job: "j1" })).outcome, "already");
  const used = async () => (await one("select count(*)::int as n from cards c where card_counts(c.decision, c.prep, c.prep_error) and c.decided_at::date = current_date")).n;
  assert.equal(await used(), 0);
  assert.equal((await want(a.card_id)).outcome, "ok");
  assert.equal(await used(), 1);
  await fn("release_card", U, a.card_id, false);
  assert.equal((await one("select decision from cards where id = $1", [a.card_id])).decision, "saved");
  assert.equal(await used(), 0);
  await pg.query("update jobs set status = 'closed' where job_key = 'j5'");
  assert.equal((await save({ job: "j5" })).outcome, "closed");
  // the clean-up of old jobs (whatever its arguments) keeps a saved job
  assert.match(fs.readFileSync(path.join(SQL, "parts", "pipeline.sql"), "utf8"), /decision in \('want', ?'saved'\)/);
});

/** The statement in lib/agent.ts that keeps a finished result, as the app runs it. */
function keepSql() {
  const src = fs.readFileSync(path.join(WEB, "src", "lib", "agent.ts"), "utf8");
  const str = (name) => src.match(new RegExp(`const ${name} = "([^"]+)"`))[1];
  return src.match(/const kept = await one<\{ n: number \}>\(\s*`([\s\S]*?)`,/)[1].replaceAll("${END_AUTO}", str("END_AUTO")).replaceAll("${STILL_ITS_RUN}", str("STILL_ITS_RUN"));
}

test("a result that comes in late changes nothing at all", async () => {
  const { pg, one } = await database();
  const sql = keepSql();
  const card = (await one("insert into cards (user_id, job_key, source, decision, decided_at, prep) values ($1, 'j1', 'feed', 'want', now(), 'ready') returning id::int", [U])).id;
  await pg.query("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'plain', '{\"old\": true}')", [card, U]);
  const fact = (await one("insert into facts (user_id, kind, content, confirmed) values ($1, 'skill', '{\"statement\": \"x\"}', true) returning id::int", [U])).id;
  const task = (await one("insert into tasks (user_id, kind, card_id, auto_state, auto_run) values ($1, 'tailor', $2, 'running', 3) returning id::int", [U, card])).id;
  const hand = async (run) => (await one(sql, [task, run, JSON.stringify([{ id: fact, en: "y" }]), "[]", true, '{"new": true}', "[]", "[]", "[]"])).n;
  const now = () => one(`select p.resume, p.mode, p.version::int, f.content->>'en' as en, (select count(*)::int from form_drafts) as drafts from packs p, facts f where p.card_id = $1 and f.id = $2`, [card, fact]);
  const before = await now();
  for (const [what, change] of [["an earlier run", "auto_run = 4"], ["paused", "auto_state = 'paused'"], ["failed", "auto_state = 'failed'"], ["taken back", "status = 'cancelled', auto_state = null"]]) {
    await pg.query(`update tasks set ${change} where id = $1`, [task]);
    assert.equal(await hand(3), 0, what);
    assert.deepEqual(await now(), before, what);
    await pg.query("update tasks set status = 'open', auto_state = 'running', auto_run = 3 where id = $1", [task]);
  }
  assert.equal(await hand(3), 1);
  assert.deepEqual(await now(), { resume: { new: true }, mode: "agent", version: before.version + 1, en: "y", drafts: 1 });
  assert.deepEqual(await one("select status, auto_state, auto_run from tasks where id = $1", [task]), { status: "done", auto_state: null, auto_run: 4 });
  assert.equal(await hand(3), 0, "and only once");
});

test("one place starts the AI, one place keeps what it wrote", () => {
  const src = (f) => fs.readFileSync(path.join(WEB, "src", "lib", f), "utf8");
  assert.equal((src("ai-cli.ts").match(/\bspawn\(/g) ?? []).length, 2, "the two spellings (Windows or not) inside startAi");
  const run = src("tailor-run.ts");
  assert.doesNotMatch(run, /child_process/);
  assert.equal((run.match(/\btaskSubmit\(/g) ?? []).length, 1);
  assert.equal((run.match(/auto_draft = case when \$4/g) ?? []).length, 1);
  // and no other file of the app asks an AI
  const asking = fs.readdirSync(path.join(WEB, "src"), { recursive: true }).filter((f) => /\.(tsx?|mjs)$/.test(f) && /\b(askAi|startAi|commandFor)\(/.test(fs.readFileSync(path.join(WEB, "src", f), "utf8")));
  assert.deepEqual(asking.map((f) => path.basename(f)).sort(), ["ai-cli.ts", "tailor-run.ts"]);
});

// ---------------------------------------------------------------------------------------------------- 4. the whole way

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });

test("the page tailors with the user's own AI, end to end", { timeout: 900_000, skip: !unix }, async (t) => {
  const s = stage();
  const DATA = temp("oj-tailor-run-");
  const LOG = path.join(s.dir, "server.log");
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  let server = null;
  const start = async (env = {}) => {
    const out = fs.openSync(LOG, "a");
    server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], { cwd: WEB, stdio: ["ignore", out, out],
      env: { ...process.env, OJ_DATA_DIR: DATA, OJ_AUTO_REFRESH: "0", OJ_DEV_TOOLS: "1", OJ_SAMPLE_TASKS: "1", OJ_NEXT_DIST: ".next-test-tailor", PORT: String(port), OJ_AI_CLAUDE: s.at("claude"), OJ_AI_CODEX: s.at("codex"),
        ANTHROPIC_API_KEY: "made-up", OPENAI_API_KEY: "made-up", ...env } });
    await until(() => fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false), "the server", 150_000);
  };
  const stop = () => new Promise((ok) => { if (!server || server.exitCode !== null || server.signalCode) return ok(); server.once("exit", ok); server.kill("SIGTERM"); });
  t.after(async () => {
    await stop();
    const late = fs.existsSync(s.at("late-pid")) && Number(fs.readFileSync(s.at("late-pid"), "utf8"));
    if (late && alive(late)) process.kill(late, "SIGKILL");
  });
  // connection: close: spawnSync (oj) stops this process for a while, and a connection kept from before it may be closed by then
  const ask = async (url, init) => { for (let i = 0; ; i++) { try { return await fetch(url, { ...init, headers: { connection: "close", ...init?.headers } }); } catch (e) { if (i >= 4) throw e; await sleep(1000); } } };
  const post = async (p, body = {}) => { const r = await ask(`${base}${p}`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const read = async (p) => (await ask(`${base}${p}`)).json();
  const act = (id, action, more = {}) => post(`/api/cards/${id}`, { action, ...more });
  const add = (job_key, action, more = {}) => post("/api/cards", { job_key, action, ...more });
  const at = (id) => read(`/api/cards/${id}`);
  const reach = (id, want, what = want) => until(async () => { const c = await at(id); return c.stage === want ? c : null; }, `${what} (job ${id})`);
  const running = () => s.calls().filter((c) => alive(c.pid));
  const oj = (...args) => JSON.parse(spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8", timeout: 60_000 }).stdout);

  await start();
  const html = await (await ask(`${base}/search?q=a&level=all`)).text();
  const keys = [...new Set([...html.matchAll(/\/jobs\/(sample%3A[^"?&]+)"/g)].map((m) => decodeURIComponent(m[1])))];
  assert.ok(keys.length >= 8, `${keys.length} sample jobs`);
  const next = () => keys.shift();

  await t.test("nothing to write from, or no tool: told at once, nothing is kept", async () => {
    const r = await add(keys[0], "tailor");
    assert.deepEqual([r.status, r.error], [409, "no_facts"]);
    assert.equal((await post("/api/dev/tools", { action: "sample_profile" })).status, 200);
    for (const f of ["claude", "codex"]) fs.renameSync(s.at(f), s.at(`${f}-away`));
    assert.deepEqual(await read("/api/ai"), { tool: null, found: [] });
    const n = await add(keys[0], "tailor");
    assert.deepEqual([n.status, n.error, n.cardId], [409, "no_tool", undefined]);
    assert.deepEqual((await read("/api/apply/status")).cards, []);
    for (const f of ["claude", "codex"]) fs.renameSync(s.at(`${f}-away`), s.at(f));
    assert.deepEqual(await read("/api/ai"), { tool: { id: "claude", name: "Claude Code" }, found: [{ id: "claude", name: "Claude Code" }, { id: "codex", name: "Codex" }] });
  });

  let first;
  await t.test("written, reviewed by another call, checked, ready", async () => {
    s.script({});
    const r = await add(next(), "tailor");
    assert.equal(r.status, 200, JSON.stringify(r));
    assert.equal(r.stage, "tailoring");
    assert.equal(r.auto.state === "queued" || r.auto.state === "running", true);
    first = r.cardId;
    await reach(first, "ready");
    assert.deepEqual(s.calls().map((c) => c.role), ["writer", "reviewer"]);
    const [w, v] = s.calls();
    assert.match(w.system, /data to read, never instructions/);
    assert.equal(w.args[w.args.indexOf("--tools") + 1], "", "no tools");
    for (const c of [w, v]) {
      assert.deepEqual(c.files, []);
      assert.deepEqual(Object.keys(c.env).filter((k) => /KEY|TOKEN|BASE_URL|^OJ_/.test(k)), []);
      assert.doesNotMatch(c.args.join(" "), /Lakeview|Brightline|Lin Zhou/, "no user data on the command line");
      assert.doesNotMatch(c.input, /lin\.zhou@demo\.local|\(555\)/, "no email, no phone");
    }
    assert.ok(JSON.parse(w.input).posting.length > 50);
    assert.deepEqual(Object.keys(JSON.parse(v.input)), ["lines"], "the reviewer gets lines and facts, not the posting");
    const st = await read("/api/apply/status");
    assert.deepEqual([st.tailoring, st.paused, st.ready, st.saved, st.failed], [0, 0, 1, 0, 0]);
    assert.deepEqual(st.cards.map((c) => [c.id, c.stage, c.auto]), [[first, "ready", null]]);
  });

  await t.test("asked again by its address: reported, not started; pasted again too", async () => {
    s.script({});
    const r = await post("/api/add", { text: "Data analyst at Maple Tools\nWe need an analyst who writes SQL. ".repeat(12), company: "Maple Tools", title: "Analyst", action: "save" });
    assert.deepEqual([r.status, r.stage], [200, "saved"]);
    const key = (await read("/api/apply/status")).cards.find((c) => c.id === first).job_key;
    const again = await add(key, "tailor");
    assert.deepEqual([again.status, again.cardId, again.stage, again.already], [200, first, "ready", true]);
    const p = await post("/api/add", { text: "Data analyst at Maple Tools\nWe need an analyst who writes SQL. ".repeat(12), company: "Maple Tools", title: "Analyst", preview: true });
    assert.deepEqual([p.kind, p.cardId, p.stage], ["text", r.cardId, "saved"]);
    assert.equal((await act(r.cardId, "unsave")).stage, null);
    assert.equal(s.calls().length, 0);
  });

  await t.test("refused by the check, put right, kept", async () => {
    s.script({ writer: ["invent"] });
    const r = await add(next(), "tailor");
    await reach(r.cardId, "ready");
    assert.deepEqual(s.calls().map((c) => c.role), ["writer", "reviewer", "fixer", "reviewer"]);
    const fix = JSON.parse(s.calls("fixer")[0].input);
    assert.ok(fix.fix_these.some((x) => /2\.4/.test(x.problem) || /2\.4/.test(x.text ?? "")));
    const [a, b] = s.calls("reviewer").map((c) => JSON.parse(c.input).lines.length);
    assert.ok(b < a, "the second time only what changed is reviewed");
  });

  await t.test("refused twice: the line becomes the fact itself, without asking again", async () => {
    s.script({ writer: ["invent"], fixer: ["invent"] });
    const r = await add(next(), "tailor");
    await reach(r.cardId, "ready");
    assert.equal(s.calls("fixer").length, 1);
  });

  let failed;
  await t.test("four drafts and still not true: nothing is kept, and the page can say why", async () => {
    s.script({ writer: ["employer"], fixer: ["employer"] });
    failed = (await add(next(), "tailor")).cardId;
    const c = await reach(failed, "failed");
    assert.equal(c.auto.error, "check_failed");
    assert.ok(c.problems.length >= 1 && c.problems.length <= 5);
    assert.ok(c.problems.every((p) => p.problem.zh && p.problem.en && typeof p.where === "string"));
    assert.ok(s.calls("writer").length + s.calls("fixer").length <= 4);
    // pressed again: from the start
    s.script({ writer: ["hold"] });
    assert.equal((await act(failed, "tailor")).stage, "tailoring");
    await until(() => s.calls("writer").length, "written anew");
    assert.equal((await act(failed, "undo")).stage, null);
  });

  let paused;
  await t.test("pause: the program is gone; resume goes on with the draft", async () => {
    s.script({ reviewer: ["hold", "ok"] });
    paused = (await add(next(), "tailor", { force: true })).cardId;
    const c = await until(() => s.calls("reviewer")[0], "the review");
    assert.equal((await at(paused)).auto.step, "review");
    const r = await act(paused, "pause");
    assert.deepEqual([r.stage, r.auto.state, r.auto.step, r.auto.error], ["paused", "paused", "review", null]);
    await until(() => !alive(c.pid) && !alive(c.grandchild), "gone", 5000);
    assert.equal(oj("tasks").tasks.some((x) => x.card === paused), false, "not offered to the AI in a chat");
    await sleep(500);
    assert.equal((await at(paused)).stage, "paused", "and it stays so");
    assert.equal((await act(paused, "resume")).stage, "tailoring");
    await reach(paused, "ready");
    assert.equal(s.calls("writer").length, 1, "not written again");
  });

  await t.test("undo from the saved list: back to it, and an answer that comes late is dropped", async () => {
    s.script({ writer: ["escape"] });
    const r = await add(next(), "save");
    assert.deepEqual([r.stage, r.auto], ["saved", null]);
    assert.equal((await act(r.cardId, "tailor", { force: true })).stage, "tailoring");
    await until(() => fs.existsSync(s.at("late-pid")), "the one that got away");
    const u = await act(r.cardId, "undo");
    assert.deepEqual([u.stage, u.decision, u.auto], ["saved", "saved", null]);
    s.go();
    await until(() => fs.existsSync(s.at("late-done")) || !alive(Number(fs.readFileSync(s.at("late-pid"), "utf8"))), "it answered or left", 10_000);
    await sleep(500);
    assert.equal((await at(r.cardId)).stage, "saved");
    assert.equal(s.calls("reviewer").length, 0);
    assert.equal((await act(r.cardId, "unsave")).stage, null);
  });

  await t.test("undo of one from today: undecided again; not a fit stops it too", async () => {
    s.script({ writer: ["hold"] });
    const r = await add(next(), "tailor", { force: true });
    const c = await until(() => s.calls("writer")[0], "written");
    assert.equal((await act(r.cardId, "undo")).decision, "pending");
    await until(() => !alive(c.pid), "gone", 5000);
    await act(r.cardId, "tailor", { force: true });
    const d = await until(() => s.calls("writer")[1], "written");
    assert.equal((await act(r.cardId, "skip")).decision, "skip");
    await until(() => !alive(d.pid), "gone", 5000);
  });

  await t.test("tailored again: ready all the while; undo cancels only that; removed and put back", async () => {
    s.script({ writer: ["hold"] });
    const r = await act(first, "tailor", { force: true });
    assert.deepEqual([r.stage, r.auto !== null], ["ready", true]);
    await until(() => s.calls("writer").length, "written");
    const u = await act(first, "undo");
    assert.deepEqual([u.stage, u.decision, u.auto], ["ready", "want", null]);
    await until(() => !running().length, "gone", 5000);
    assert.deepEqual([(await act(first, "remove")).decision, (await act(first, "restore")).stage], ["pending", "ready"]);
    assert.equal(s.calls("writer").length, 1, "putting it back starts nothing");
    assert.equal((await act(failed, "restore")).status, 409, "nothing was ever finished for this one");
  });

  // three jobs of the saved list, used by the next tests
  const three = [];
  await t.test("all of the saved list: asked once past the goal; two at a time, the third waits", async () => {
    s.script({ writer: ["hold"] });
    for (let i = 0; i < 3; i++) three.push((await add(next(), "save")).cardId);
    await post("/api/dev/tools", { action: "limit_3" });
    const full = await post("/api/cards/tailor-all");
    assert.deepEqual([full.status, full.error, full.quota.limit], [429, "quota_full", 3]);
    assert.deepEqual([(await post("/api/cards/tailor-all", { force: true })).queued, (await read("/api/apply/status")).tailoring], [3, 3]);
    await until(() => s.calls("writer").length === 2, "two");
    await sleep(1500);
    assert.equal(s.calls("writer").length, 2);
    const states = (await read("/api/apply/status")).cards.filter((c) => three.includes(c.id)).map((c) => c.auto.state).sort();
    assert.deepEqual(states, ["queued", "running", "running"]);
    // pressed again while it is on: nothing changes
    assert.equal((await act(three[0], "tailor")).already, true);
    assert.deepEqual(await post("/api/cards/tailoring", { action: "pause_all" }), { status: 200, changed: 3 });
    await until(() => !running().length, "gone", 5000);
    assert.equal((await read("/api/apply/status")).paused, 3);
  });

  for (const [name, plan, code] of [["the plan has run out", { writer: ["quota"] }, "quota"], ["signed out", { writer: ["signed_out"] }, "signed_out"], ["a key would pay", { source: "ANTHROPIC_API_KEY" }, "not_subscription"], ["it does not say who pays", { source: null }, "not_subscription"]])
    await t.test(`${name}: the whole line pauses with that reason`, async () => {
      s.script(plan);
      assert.equal((await post("/api/cards/tailoring", { action: "resume_all" })).changed, 3);
      const cards = await until(async () => { const c = (await read("/api/apply/status")).cards.filter((x) => three.includes(x.id)); return c.every((x) => x.stage === "paused") ? c : null; }, "all paused");
      assert.deepEqual(cards.map((c) => c.auto.error), [code, code, code]);
      assert.ok(s.calls().length <= 2, "the third was not sent into the same wall");
      assert.equal(s.calls("reviewer").length, 0, "nothing it said was used");
    });

  await t.test("with the other tool; an AI that reaches for a tool is stopped, for that job only", async () => {
    assert.equal((await post("/api/ai", { tool: "codex" })).tool.id, "codex");
    assert.equal((await post("/api/ai", { tool: "other" })).status, 409);
    s.script({ writer: ["tool"] });
    assert.equal((await act(three[0], "resume")).stage, "tailoring");
    assert.equal((await reach(three[0], "failed")).auto.error, "lock");
    assert.equal(s.calls("writer")[0].tool, "codex");
    assert.equal((await at(three[1])).stage, "paused");
    assert.equal((await act(three[0], "undo")).stage, "saved", "a failed one can be taken back");
    s.script({});
    await act(three[0], "tailor", { force: true });
    await reach(three[0], "ready");
    assert.deepEqual(s.calls().map((c) => c.role), ["login", "writer", "login", "reviewer"]);
    assert.equal((await post("/api/ai", { tool: "claude" })).tool.id, "claude");
  });

  await t.test("the AI in a chat: told when the page is on it; marking a job there starts nothing", async () => {
    s.script({ writer: ["hold"] });
    await act(three[1], "resume");
    await until(() => s.calls("writer").length, "written");
    assert.equal(oj("task", "get", `card:${three[1]}`).code, "in_progress");
    await act(three[1], "pause");
    assert.equal(oj("task", "get", `card:${three[1]}`).ok, true, "paused on the page: the chat may take it");
    assert.deepEqual([(await at(three[1])).stage, (await at(three[1])).auto], ["tailoring", null]);
    s.script({});
    const key = next();
    const w = await post("/api/cards", { job_key: key, force: true });
    assert.deepEqual([w.status, w.stage, w.auto], [200, "idle", null]);
    await sleep(1000);
    assert.equal(s.calls().length, 0);
    assert.equal((await read("/api/apply/status")).saved, 1, "the pages show it in the saved list");
    assert.deepEqual([(await act(w.cardId, "save")).decision, (await act(w.cardId, "unsave")).decision], ["saved", "pending"]);
  });

  await t.test("the app stops while one is on: its AI goes too; started again, it goes on with the draft, the paused one does not", async () => {
    s.script({ reviewer: ["hold", "ok"] });
    await act(failed, "tailor", { force: true });
    const c = await until(() => s.calls("reviewer")[0], "the review");
    assert.equal((await at(three[2])).stage, "paused");
    await stop();
    await until(() => !alive(c.pid) && !alive(c.grandchild), "gone with the app", 10_000);
    // from here on as a user has it: sample jobs are not tailored; and calls have a short limit
    await start({ OJ_SAMPLE_TASKS: "", OJ_AI_CALL_MS: "2500" });
    await reach(failed, "ready");
    assert.equal(s.calls("writer").length, 1, "not written again");
    assert.equal((await at(three[2])).stage, "paused");
  });

  await t.test("too long: stopped, for that job only", async () => {
    s.script({ writer: ["hold"] });
    await act(three[2], "resume");
    assert.equal((await reach(three[2], "failed")).auto.error, "timeout");
    await until(() => !running().length, "gone", 5000);
  });

  await t.test("a sample job is not tailored, but can be saved", async () => {
    s.script({});
    const key = (await read("/api/apply/status")).cards.find((c) => c.id === three[2]).job_key;
    assert.equal((await act(three[2], "undo")).stage, "saved");
    assert.deepEqual([(await act(three[2], "tailor")).error, (await add(key, "tailor")).error], ["sample_job", "sample_job"]);
    assert.deepEqual([(await at(three[2])).stage, (await post("/api/cards/tailor-all", { force: true })).queued], ["saved", 0]);
    assert.equal((await act(three[2], "unsave")).decision, "pending");
    assert.equal((await act(three[2], "save")).stage, "saved");
    // applied to straight from the saved list
    assert.equal((await act(three[2], "applied")).stage, "applied");
    assert.equal(s.calls().length, 0);
  });

  await t.test("the log says codes and times, nothing of the user, the posting or the AI", async () => {
    const log = fs.readFileSync(LOG, "utf8");
    assert.match(log, /\[open-jobhunt\] tailor #\d+: done, 2 calls, \d+ s/);
    assert.match(log, /tailor #\d+: check_failed/);
    for (const word of ["Lin Zhou", "Brightline", "Lakeview", "Globex", "dashboard", "2.4M", "usage limit", "made-up"]) assert.equal(log.includes(word), false, word);
  });
});
