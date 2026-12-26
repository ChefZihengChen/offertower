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
import zlib from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as A from "../src/lib/ai-cli.ts";
import * as C from "../src/lib/tailor-run-core.ts";
import { aiEnv } from "../src/lib/guard/ai-launch.ts";
import { applySig, stageCounts, stageOf } from "../src/lib/queue.ts";
import { plainResume } from "../src/lib/resume.ts";
import { stage, temp } from "./fixtures/ai-stage.mjs";
import { pageHeaders } from "./fixtures/page.mjs";

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
const unix = process.platform !== "win32";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const until = async (fn, what, ms = 60_000) => { for (const end = Date.now() + ms; ;) { const v = await fn(); if (v) return v; assert.ok(Date.now() < end, `waited too long: ${what}`); await sleep(100); } };
/** What the shared guard is to one call (lib/ai-cli.ts AiGuard), answering as lib/guard/core.ts billingSeen does: the subscription
 *  passes; a key billed by use only when the user allowed it (and the day's number is not used up); no word about it never. It
 *  writes down the programs it was handed and what it was told. The real one is used in part 4 and in tailor-guard.test.mjs. */
function standIn(apiAllowed = false, capReached = false) {
  const g = { apiAllowed, kids: [], told: [], child: (p) => { g.kids.push(p.pid); },
    billing: async (seen) => { g.told.push(seen); return seen === "subscription" ? { ok: true } : seen === "api" && apiAllowed ? (capReached ? { ok: false, code: "api_cap" } : { ok: true }) : { ok: false, code: "not_subscription" }; } };
  return g;
}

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
  // Codex without a model named (the account does not have it): the same lock otherwise; another model, or two, is not started
  const bare = A.commandFor("codex", "Only rules.", false);
  assert.equal(bare.includes("-m"), false);
  assert.deepEqual(A.lockProblems("codex", bare), []);
  for (let i = 0; i < bare.length; i++) assert.notDeepEqual(A.lockProblems("codex", bare.toSpliced(i, 1)), [], `without a model and without ${bare[i]}`);
  assert.notDeepEqual(swap("codex", "-m", "another-model"), []);
  assert.notDeepEqual(A.lockProblems("codex", [...A.commandFor("codex", "x"), "-m", "another-model"]), []);
  assert.deepEqual(A.commandFor("claude", "x", false), A.commandFor("claude", "x"));
  // who may pay is part of the lock (the shared guard's words, lib/guard/ai-launch.ts). Billing by use not allowed (everybody who did
  // not turn it on): Codex is told to sign in with the ChatGPT plan only, and Claude Code gets no budget; allowed: the other way round
  const forced = 'forced_login_method="chatgpt"';
  assert.ok(A.commandFor("codex", "x").includes(forced));
  assert.notDeepEqual(A.lockProblems("codex", A.commandFor("codex", "x").filter((a) => a !== forced)), []);
  assert.notDeepEqual(A.lockProblems("codex", [...A.commandFor("codex", "x"), "-c", forced]), [], "said twice");
  assert.equal(A.commandFor("claude", "x").includes("--max-budget-usd"), false);
  assert.notDeepEqual(A.lockProblems("claude", [...A.commandFor("claude", "x"), "--max-budget-usd", "0.5"]), [], "a budget is for billing by use only");
  for (const tool of ["claude", "codex"]) {
    const paid = A.commandFor(tool, "Only rules.", true, true);
    assert.deepEqual(A.lockProblems(tool, paid, true), []);
    assert.notDeepEqual(A.lockProblems(tool, paid), [], `${tool}: the command line for billing by use is not started when that is not allowed`);
    assert.notDeepEqual(A.lockProblems(tool, A.commandFor(tool, "Only rules."), true), [], `${tool}: nor the other way round`);
    for (let i = 0; i < paid.length; i++) assert.notDeepEqual(A.lockProblems(tool, paid.toSpliced(i, 1), true), [], `${tool} paid by use, without ${paid[i]}`);
  }
  assert.ok(A.commandFor("claude", "x", true, true).includes("--max-budget-usd"));
  assert.equal(A.commandFor("codex", "x", true, true).includes(forced), false);
  if (!unix) return;
  const s = stage();
  const r = await A.askAi({ tool: s.tool("claude"), system: "x", input: "{}", signal: new AbortController().signal, limitMs: 5000, guard: standIn(), args: A.commandFor("claude", "x").toSpliced(3, 2) });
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
  // the list is the shared guard's (lib/guard/ai-launch.ts aiEnv): a value shaped like a key goes, under whatever name
  const shaped = `http://u:${"sk-"}${"a".repeat(24)}@127.0.0.1:1`;
  assert.deepEqual(Object.keys(A.minimalEnv({ PATH: "/usr/bin", HTTPS_PROXY: shaped, HOME: "/h" }, "/opt/x/claude")).sort(), ["HOME", "PATH"]);
});

test("never in the AI's environment: another address for the tool's service, a token of its own, another company's cloud (whatever else is passed on, and whoever pays)", () => {
  // each would send what the user's AI reads (the profile, the facts, the posting) somewhere the user did not sign in to, or pay another way
  const NEVER = ["ANTHROPIC_BASE_URL", "OPENAI_BASE_URL", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX"];
  const proxy = { HTTPS_PROXY: "http://127.0.0.1:1", HOME: "/h", PATH: "/usr/bin" };
  for (const value of ["1", "true", "https://example.org/v1", "plain-words"]) for (const spell of [(k) => k, (k) => k.toLowerCase()]) {
    const given = Object.fromEntries(NEVER.map((k) => [spell(k), value]));
    for (const tool of ["/opt/x/claude", "/opt/x/codex"]) {
      const got = A.minimalEnv({ ...proxy, ...given }, tool);
      assert.deepEqual(Object.keys(got).sort(), ["HOME", "HTTPS_PROXY", "PATH"], `${tool} ${value}`);
      for (const k of NEVER) assert.equal(Object.keys(got).some((x) => x.toUpperCase() === k), false, k);
    }
    assert.deepEqual(Object.keys(aiEnv({ ...proxy, ...given })).sort(), ["HOME", "HTTPS_PROXY", "PATH"], "the shared list itself");
  }
  // the list of what is passed on names none of them, and no pattern lets a whole family through
  const list = fs.readFileSync(path.join(WEB, "src", "lib", "guard", "ai-launch.ts"), "utf8").match(/const ENV_ALLOW = new Set\(\[([\s\S]*?)\]\);/)[1];
  for (const k of NEVER) assert.equal(list.includes(`"${k}"`), false, k);
  assert.doesNotMatch(list, /ANTHROPIC|OPENAI|BEDROCK|VERTEX|BASE_URL|TOKEN/);
  // and the words of the command do not carry them either, with billing by use allowed or not
  for (const allowed of [false, true]) for (const tool of ["claude", "codex"]) assert.doesNotMatch(JSON.stringify(A.commandFor(tool, "You tailor.", true, allowed)), /base[_-]?url|bedrock|vertex|auth[_-]?token/i, `${tool} ${allowed}`);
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

const FACTS = [{ id: 1, kind: "accomplishment", org: "Maple Store", role: "Analyst", statement: "Built a weekly report in SQL." }, { id: 2, kind: "accomplishment", org: "Maple Store", statement: "我整理了库存表", en: "Organized the stock sheet." }, { id: 3, kind: "skill", statement: "SQL, Excel" },
  { id: 4, kind: "accomplishment", org: "Maple Store", statement: "Counted the stock every month." }, { id: 5, kind: "experience", org: "Maple Store", role: "Analyst", start: "2024-06", end: "2024-09", statement: "Analyst at Maple Store in Seattle, Jun to Sep 2024." }];
const TASK = { facts: FACTS, needs_english: [], rules: "R", result: "T", posting_note: "UNTRUSTED NOTE", review_rules: "Check each line. A line that says more goes back to the writer.", resume_schema: {}, job: { company: "Acme", title: "Analyst" }, posting: "P",
  base_resume: null, questions: [{ id: "q1", question: "Why us?" }, { id: "q2", question: "Have you led a team?", options: ["A", "B"] }] };
const DRAFT = () => ({ resume: { education: [], experience: [{ org: "Maple Store", title: "Analyst", bullets: [{ heading: "", text: "Built a weekly report in SQL and Python.", fact_ids: [1] }, { heading: "", text: "Organized the stock sheet.", fact_ids: [2] },
    { heading: "", text: "Counted the stock every month.", fact_ids: [4] }] }], projects: [],
  skills: [{ category: "Tools", items: ["SQL", "Python"], fact_ids: [3] }] }, why_company: { answer: "Your stores are the kind I know.", fact_ids: [4] }, why_role: { answer: "I led reports.", fact_ids: [1] }, answers: [{ id: "q2", answer: "B", fact_ids: [1], about: "work" }] });

const LINES = (d, t = TASK) => C.linesOf(C.settle(d, t), t);
const OK = { ok: true, why: "", unsure: false }, MORE = { ok: false, why: "says more", unsure: false };
/** A run by these functions alone, as tailor-run.ts goes: verdict(line) is the reviewer, fix(draft) the writer asked again. */
function drive(draft, { task = TASK, verdict = () => OK, fix = (d) => d, state = C.afterWrite(draft, task) } = {}) {
  const read = [];
  for (let s = state, i = 0; i < 20; i++) {
    s = C.refresh(s, task);
    if (s.next === "submit") return { body: C.submitBody(s, task), read, state: s };
    if (s.next === "review") {
      const { open, facts, wrong } = C.toReview(s, task);
      read.push(...open.map((l) => l.text));
      s = C.afterReview(s, open, facts, open.map(verdict), wrong);
    } else {
      const n = C.nextRound(s, task);
      if (!n) return { failed: s.problems, read };
      s = n.ask.length ? C.afterFix(n.state, fix(structuredClone(n.state.draft)), task) : n.state;
    }
  }
  assert.fail("it goes round and round");
}

test("the reviewer sees the lines and their facts only; the texts carry the rules", () => {
  assert.match(C.writerSystem(TASK), /R\n\nT\n\nUNTRUSTED NOTE/);
  const seen = JSON.parse(C.reviewerInput(TASK, LINES(DRAFT())));
  assert.equal(seen.lines[0].facts[0].statement, "Built a weekly report in SQL.");
  assert.doesNotMatch(JSON.stringify(seen), /Acme/);
  assert.doesNotMatch(C.reviewerSystem(TASK), /goes back to the writer/);
  assert.equal(C.readReview({ review: [{ n: 0, verdict: "ok" }] }, 2), null, "a line without a verdict: the review does not count");
  assert.equal(C.readReview({ review: [{ n: 0, verdict: "ok" }, { n: 0, verdict: "more", why: "x" }] }, 1)[0].ok, false);
});

test("the steps: a fact word for word needs no reviewer, a line refused twice falls back to the fact, four drafts at most", () => {
  let s = C.afterWrite(DRAFT(), TASK);
  const { open, facts } = C.toReview(s, TASK);
  // the second bullet is the stored English of a Chinese fact: an AI wrote it, so it is read like any other line
  assert.deepEqual(facts.map((l) => l.text), ["Counted the stock every month.", "Analyst, Maple Store"]);
  assert.ok(open.some((l) => l.text === "Organized the stock sheet."));
  s = C.afterReview(s, open, facts, open.map((l, i) => ({ ok: i !== 0, why: i ? "" : "names Python", unsure: false })));
  assert.equal(s.next, "fix");
  let n = C.nextRound(s, TASK);
  assert.equal(n.ask.length, 1, "the first time the writer is asked");
  s = C.afterFix(n.state, DRAFT(), TASK);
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
  const [p] = C.problemsOf([{ where: "why_role", problem: { zh: "z", en: "led is not in your facts. If it is true, add it in Profile." }, ask: true }], LINES(DRAFT()));
  assert.match(p.problem, /^led is not in your facts\. Leave this claim out/);
});

test("every word that can be printed is a line, or comes from the facts; without a record nothing is handed in", () => {
  const word = (n) => `claim${n}`;
  const d = { ...DRAFT(), resume: {
    education: [{ school: word(1), degree: word(2), location: word(3), start: word(4), end: word(5), details: [word(6)], fact_ids: [5] }],
    experience: [{ org: word(7), title: word(8), location: word(9), start: word(10), end: word(11), bullets: [{ heading: word(12), text: word(13), fact_ids: [1] }, { heading: word(40), text: " ", fact_ids: [1] }] }],
    projects: [{ name: word(14), link: word(15), start: word(16), end: word(17), bullets: [{ heading: word(18), text: word(19), fact_ids: [1] }] }, { name: "Publications", bullets: [{ heading: word(20), text: word(21), fact_ids: [1] }] }],
    publications: [{ text: word(22), fact_ids: [1] }], skills: [{ category: word(23), items: [word(24)], fact_ids: [3] }], summary: word(41) },
  why_company: { answer: word(25), fact_ids: [] }, why_role: { answer: word(26), fact_ids: [1] }, answers: [{ id: "q1", answer: word(27), fact_ids: [], about: "work" }, { id: "nobody asked", answer: word(42), fact_ids: [1], about: "work" }],
  english: [{ id: 2, en: word(28) }, { id: 1, en: word(43) }], gaps: [word(29)], keywords: [{ jd: "stock", resume: word(44) }], review: [{ where: "x", text: word(45), verdict: "ok" }], note: word(46) };
  const task = { ...TASK, needs_english: [2], posting: "stock" };
  const lines = LINES(d, task), text = lines.map((l) => l.text).join("\n");
  for (let n = 1; n <= 29; n++) assert.match(text, new RegExp(`${word(n)}\\b`), `${word(n)} is a line`);
  assert.equal(lines.some((l) => l.free), false);
  const { body, read } = drive(d, { task });
  assert.equal(read.length, lines.length);
  for (let n = 40; n <= 46; n++) assert.doesNotMatch(JSON.stringify(body), new RegExp(word(n)), `${word(n)} is not used`);
  // each word of the body is one the reviewer read
  for (const w of JSON.stringify(body).match(/claim\d+/g)) assert.ok(read.join("\n").includes(w), w);
  // one line without its record: an error, not "ok" and not "more"
  const s = C.afterWrite(d, task);
  const { open } = C.toReview(s, task);
  const all = C.afterReview(s, open, [], open.map(() => OK));
  assert.equal(C.submitBody(all, task).review.length, lines.length);
  for (let i = 0; i < all.passed.length; i++) assert.throws(() => C.submitBody({ ...all, passed: all.passed.toSpliced(i, 1) }, task), C.Unreviewed);
});

test("what the PDF cannot print, marks nobody sees and wrong types do not get past the reviewer", () => {
  const d = DRAFT(), ZERO = String.fromCharCode(0x200b);
  d.resume.experience[0].bullets = [{ heading: "", text: "Did 没有 lead the team", fact_ids: [1] }, { heading: ["a"], text: { x: 1 }, fact_ids: [1] }, { heading: "", text: `Counted the${ZERO} stock every month.`, fact_ids: [4, 4, 99, "4"] }];
  d.resume.skills = [{ category: "Tools", items: ["SQL", { name: "Kubernetes" }, ["Rust"]], fact_ids: [3] }];
  d.why_role = { answer: `I led${String.fromCharCode(0x202e)} ${ZERO}reports.`, fact_ids: [1] };
  const s = C.settle(d, TASK), lines = LINES(d);
  assert.deepEqual(s.resume.experience[0].bullets.map((b) => [b.text, b.fact_ids]), [["Did 没有 lead the team", [1]], ["Counted the stock every month.", [4]]]);
  assert.deepEqual(s.resume.skills[0].items, ["SQL"]);
  assert.equal(s.why_role.answer, "I led reports.");
  assert.ok(lines.some((l) => l.text === "Did 没有 lead the team" && l.wrong && !l.free), "sent back whole: on paper the word between would be missing");
  assert.deepEqual(C.settle(s, TASK), s, "settled once is settled");
});

test("free of review: the user's own English words under their own employer, the fields of a fact, nothing else", () => {
  const free = (b, org = "Maple Store", title = "Analyst") => LINES({ resume: { education: [], skills: [], projects: [], experience: [{ org, title, bullets: [b] }] } }).find((l) => l.kind === "bullet").free === true;
  const own = "Counted the stock every month.";
  assert.equal(free({ heading: "", text: own, fact_ids: [4] }), true);
  assert.equal(free({ heading: "Analyst", text: "Built a weekly report in SQL.", fact_ids: [1] }), true);
  assert.equal(free({ heading: "Lead", text: own, fact_ids: [4] }), false);
  assert.equal(free({ heading: "", text: own, fact_ids: [4] }, "Birch Bank"), false, "done at another employer");
  assert.equal(free({ heading: "", text: "Organized the stock sheet.", fact_ids: [2] }), false, "an AI's English");
  const head = (o) => LINES({ resume: { education: [], skills: [], projects: [], experience: [{ org: "Maple Store", title: "Analyst", start: "Jun 2024", end: "Sep 2024", location: "Seattle", bullets: [], ...o }] } }).find((l) => l.kind === "heading").free === true;
  assert.equal(head({}), true);
  for (const o of [{ title: "Senior Analyst" }, { end: "Dec 2024" }, { location: "Seattle, WA" }, { location: "Seattle, promoted twice" }, { start: "Jun 2024, full time" }, { org: "Maple Stores Global" }]) assert.equal(head(o), false, JSON.stringify(o));
});

test("a fact that names no employer is read by the reviewer before it stands under one, and the app never puts it there itself (QA 2026-12-17)", () => {
  const own = "Built a price list in Excel for a relative's corner shop.";
  const task = { ...TASK, facts: [...FACTS, { id: 6, kind: "accomplishment", statement: own }, { id: 7, kind: "accomplishment", org: "Birch Bank", statement: "Sorted the mail." }] };
  const draft = (b, at = "experience") => ({ ...DRAFT(), resume: { education: [], skills: [], projects: at === "projects" ? [{ name: "Price list", bullets: [b] }] : [], experience: at === "experience" ? [{ org: "Maple Store", title: "Analyst", bullets: [b] }] : [] } });
  const line = (d) => LINES(d, task).find((l) => l.kind === "bullet");
  for (const [id, text] of [[6, own], [7, "Sorted the mail."]]) for (const at of ["experience", "projects"])
    assert.equal(line(draft({ heading: "", text, fact_ids: [id] }, at)).free, undefined, `${text} ${at}`);
  assert.equal(line(draft({ heading: "", text: "Counted the stock every month.", fact_ids: [4] })).free, true, "its own employer's");
  // the reviewer is told under which name it stands, and that this is part of what it says
  const seen = (d) => JSON.parse(C.reviewerInput(task, LINES(d, task))).lines.find((l) => l.text.includes("price list"));
  assert.deepEqual(seen(draft({ heading: "", text: own, fact_ids: [6] })).under, { employer: "Maple Store" });
  assert.deepEqual(seen(draft({ heading: "", text: own, fact_ids: [6] }, "projects")).under, { project: "Price list" });
  assert.match(C.reviewerSystem(task), /"under"[\s\S]*employer[\s\S]*"more"/);
  // from a project to an employer of the same name: another line
  const sig = (at) => { const d = draft({ heading: "", text: own, fact_ids: [6] }, at); if (at === "projects") d.resume.projects[0].name = "Maple Store"; return line(d).sig; };
  assert.notEqual(sig("experience"), sig("projects"));
  // refused for where it stands: it goes, the job does not fail, also when that comes up in the last round
  const d = draft({ heading: "Price list", text: "Built a price list in Excel.", fact_ids: [6] });
  d.resume.experience[0].bullets.push({ heading: "", text: "Counted the stock every month.", fact_ids: [4] });
  const no = (l) => (/price list/i.test(l.text) ? MORE : OK);
  for (const round of [1, 2, 3]) {
    const out = drive(d, { task, verdict: no, state: { ...C.afterWrite(d, task), round } });
    assert.ok(out.body, `round ${round}: ${JSON.stringify(out.failed)}`);
    assert.deepEqual(out.body.resume.experience[0].bullets.map((b) => b.text), ["Counted the stock every month."]);
  }
});

test("a heading is free only with a place the user calls the place of work; one they only mention is read", () => {
  const free = (statement, location, more = {}) => LINES({ resume: { education: [], skills: [], projects: [], experience: [{ org: "Maple Store", title: "Analyst", start: null, end: null, location, bullets: [] }] } },
    { ...TASK, facts: [{ id: 5, kind: "experience", org: "Maple Store", role: "Analyst", statement, ...more }] })[0].free === true;
  for (const s of ["Analyst at Maple Store in Boston, MA, Jun 2024.", "Analyst, Maple Store, Boston, MA", "Analyst at Maple Store (Boston, MA) since 2024", "Analyst in Boston, MA at Maple Store"]) assert.equal(free(s, "Boston, MA"), true, s);
  for (const s of ["Analyst at Maple Store, serving clients in Boston, MA", "Analyst at Maple Store. Reported to the office in Boston, MA.", "Analyst at Maple Store in Boston, MA client teams"]) assert.equal(free(s, "Boston, MA"), false, s);
  assert.equal(free("Analyst at Maple Store, serving clients in Boston, MA", null), true);
});

test("what the app puts right itself is put right before the review, so that the reviewer reads what is printed", () => {
  const d = DRAFT();
  d.resume.experience[0].location = null;
  const asked = [];
  const task = { ...TASK, tidy: (r, english) => { asked.push(english); return { ...r, experience: r.experience.map((e) => ({ ...e, location: "Seattle" })) }; } };
  const { body, read } = drive(d, { task });
  assert.equal(body.resume.experience[0].location, "Seattle");
  assert.ok(asked.length);
  const odd = { ...task, tidy: () => ({ ...C.settle(d, TASK).resume, experience: [{ ...C.settle(d, TASK).resume.experience[0], location: "Boston" }] }) };
  assert.ok(drive(d, { task: odd }).read.some((x) => x.includes("Maple Store, Boston")), "a place it fills in is read by the reviewer, when it is not the fact's own");
  assert.ok(!read.some((x) => x.includes("Boston")));
  // a draft without its sections is not given to it: the check says what is missing
  assert.doesNotThrow(() => C.settle({ resume: { experience: [{ org: "Maple Store" }] } }, { ...TASK, tidy: () => assert.fail("not this one") }));
});

test("the job's title in a safe answer: without its long tail, and left out when it does not look like a title", () => {
  const say = (title) => C.safeAnswers({}, "why_role", [4], { ...TASK, job: { title, company: "Acme" } })[0].answer.replace(" I counted the stock every month.", "");
  for (const [title, want] of [
    ["Business Analyst, Operations", "I am applying for the Business Analyst, Operations role at Acme."],
    ["Data Scientist I, Pricing", "I am applying for the Data Scientist I, Pricing role at Acme."],
    ["Data Analyst, Global Supply Chain Planning, Fulfillment and Customer Experience Team", "I am applying for the Data Analyst role at Acme."],
    ["Data Analyst - Summer 2027 Cohort for Recent Graduates of Quantitative Programs", "I am applying for the Data Analyst role at Acme."],
    ["Data Analyst — a hybrid position for people who enjoy numbers and stores", "I am applying for the Data Analyst role at Acme."],
    ["Senior Associate Manager of Strategic Retail Planning Analytics and Global Customer Insights Programs", "I am applying to Acme."],
    ["Analyst, I hold a doctorate and led the whole company for years and years", "I am applying to Acme."],
  ]) assert.equal(say(title), want, title);
});

test("the English of a fact: against the user's words, dropped with what rests on it when it cannot be put right", () => {
  const task = { ...TASK, needs_english: [2] }, bad = "Redesigned the stock process";
  const d = DRAFT();
  d.resume.experience[0].bullets[1].text = bad;
  d.english = [{ id: 2, en: bad }];
  const input = JSON.parse(C.reviewerInput(task, LINES(d, task)));
  const line = input.lines.find((l) => l.where === "english.2");
  assert.deepEqual([line.text, line.facts], [bad, [{ id: 2, kind: "accomplishment", org: "Maple Store", statement: FACTS[1].statement }]]);
  assert.equal(JSON.stringify(input).includes("Organized the stock sheet"), false, "no rendering speaks for a line");
  const out = drive(d, { task, verdict: (l) => (l.text.includes("Redesigned") ? MORE : OK) });
  assert.equal(JSON.stringify(out.body).includes("Redesigned"), false);
  assert.deepEqual(out.body.english, []);
  // the reviewer finds only the rendering wrong: the lines on it go too
  const only = drive(d, { task, verdict: (l) => (l.kind === "english" ? MORE : OK) });
  assert.equal(JSON.stringify(only.body).includes("Redesigned"), false);
  // a kept rendering can be the safe version only after it passed itself
  const kept = { ...TASK }, over = DRAFT();
  over.resume.experience[0].bullets[1].text = "Ran the whole store";
  const refuse = (words) => (l) => (words.some((w) => l.text.includes(w)) ? MORE : OK);
  assert.match(JSON.stringify(drive(over, { task: kept, verdict: refuse(["Ran the"]) }).body), /Organized the stock sheet/);
  assert.doesNotMatch(JSON.stringify(drive(over, { task: kept, verdict: refuse(["Ran the", "Organized"]) }).body), /Organized the stock|Ran the/);
});

test("a fact changed, or gone: the lines on it are new lines", () => {
  const s = C.afterWrite(DRAFT(), TASK), { open, facts } = C.toReview(s, TASK);
  const ready = C.afterReview(s, open, facts, open.map(() => OK));
  assert.equal(ready.next, "submit");
  assert.equal(C.refresh(ready, TASK).next, "submit", "nothing changed: nothing is read twice");
  const changed = { ...TASK, facts: FACTS.map((f) => (f.id === 1 ? { ...f, statement: "Built a monthly report." } : f)) };
  assert.throws(() => C.submitBody(ready, changed), C.Unreviewed);
  const again = C.refresh(ready, changed);
  assert.equal(again.next, "review");
  const todo = C.toReview(again, changed).open.map((l) => l.text);
  assert.ok(todo.includes("Built a weekly report in SQL and Python.") && todo.includes("I led reports."), todo.join(" | "));
  assert.equal(todo.includes("Organized the stock sheet."), false, "that fact is as it was");
  // only its English changed, or a field the reviewer is not given: not a new line
  assert.equal(C.refresh(ready, { ...TASK, facts: FACTS.map((f) => ({ ...f, quote: "x", en: "y" })) }).next, "submit");
  const less = { ...TASK, facts: FACTS.filter((f) => f.id !== 1) };
  const without = C.refresh(ready, less);
  assert.doesNotMatch(JSON.stringify(without.draft), /weekly report|I led/);
  // a late round is given back, or a change made at the end would only fail the job
  assert.equal(C.refresh({ ...ready, round: 4 }, changed).round, 2);
  assert.equal(C.refresh({ ...ready, round: 4 }, TASK).round, 4);
  // a state kept by the version before has no words of the facts in its records: read again
  assert.equal(C.refresh({ ...ready, facts: undefined, passed: ready.passed.map((p) => ({ ...p, sig: JSON.stringify(JSON.parse(p.sig).slice(0, 3)) })) }, TASK).next, "review");
});

test("an answer is read with its question; a choice with no fact, or not one of the options, is left to the user", () => {
  const d = DRAFT();
  d.answers = [{ id: "q1", answer: "I like it.", fact_ids: [], about: "work" }, { id: "q2", answer: "b", fact_ids: [1], about: "work" }];
  const line = (d) => JSON.parse(C.reviewerInput(TASK, LINES(d))).lines.filter((l) => l.where.startsWith("answers."));
  assert.deepEqual(line(d).map((l) => [l.text, l.question, l.options]), [["I like it.", "Why us?", undefined], ["B", "Have you led a team?", ["A", "B"]]]);
  for (const a of [{ answer: "B", fact_ids: [] }, { answer: "B", fact_ids: [99] }, { answer: "B, ten people", fact_ids: [1] }]) {
    d.answers[1] = { id: "q2", about: "work", ...a };
    assert.equal(line(d).length, 1, JSON.stringify(a));
    // emptied: said in so many words to be the user's (the submit refuses an empty answer that does not say so)
    assert.deepEqual(C.settle(d, TASK).answers[1], { id: "q2", answer: "", fact_ids: [], leave_to_user: true, about: "work" });
  }
  // a question the model gave no entry for is handed in as the user's too, never left out
  const none = DRAFT();
  none.answers = [{ id: "q1", answer: "I like it.", fact_ids: [], about: "work" }];
  assert.deepEqual(C.settle(none, TASK).answers.map((a) => [a.id, a.answer, a.leave_to_user]), [["q1", "I like it.", undefined], ["q2", "", true]]);
  assert.deepEqual(C.settle(C.settle(none, TASK), TASK).answers, C.settle(none, TASK).answers, "settled twice is the same");
  // a question the model declared not about the work (personal, legal, sign, unsure) stays as it was: emptied, with no leave_to_user (the page shows it as
  // "skip", not in red); the user's own-words kind (about work, or no about) is still marked
  for (const about of ["personal", "legal", "sign", "unsure"]) {
    const dd = DRAFT(); dd.answers = [{ id: "q1", answer: "Prefer not to say", fact_ids: [], about }, { id: "q2", answer: "B", fact_ids: [1], about: "work" }];
    assert.deepEqual(C.settle(dd, TASK).answers[0], { id: "q1", answer: "", fact_ids: [], about }, about);
  }
  { const dd = DRAFT(); dd.answers = [{ id: "q1", answer: "", fact_ids: [] }, { id: "q2", answer: "B", fact_ids: [1], about: "work" }];
    assert.deepEqual(C.settle(dd, TASK).answers[0], { id: "q1", answer: "", fact_ids: [], leave_to_user: true }); }
  // the form asks something else now: another line
  const sig = (t) => C.linesOf(C.settle(DRAFT(), t), t).find((l) => l.key === "answers.q2").sig;
  assert.notEqual(sig(TASK), sig({ ...TASK, questions: [{ id: "q2", question: "Have you never led a team?", options: ["A", "B"] }] }));
});

test("a written answer that failed twice: whole sentences with the job's name and the user's own words, said to be so", () => {
  const no = (l) => (l.kind === "answer" ? MORE : OK), run = (d, o) => drive(d, { verdict: no, ...o });
  const d = DRAFT();
  d.answers = [{ id: "q1", answer: "I love your mission.", fact_ids: [4], about: "work" }];
  const { body } = run(d);
  assert.deepEqual(body.why_role, { answer: "I am applying for the Analyst role at Acme. I built a weekly report in SQL.", fact_ids: [1] });
  assert.equal(body.why_company.answer, "I am applying for the Analyst role at Acme. I counted the stock every month.");
  assert.equal(body.answers[0].answer, body.why_company.answer);
  for (const where of ["why_role", "why_company", "answers.q1"]) assert.equal(body.review.find((l) => l.where === where).fallback, true, where);
  assert.ok(drive(DRAFT()).body.review.filter((l) => l.where.startsWith("why_")).every((l) => !l.fallback), "one that passed is not said to be so");
  const say = (job, statement, more = {}) => C.safeAnswers({}, "why_role", [9], { ...TASK, job, facts: [{ id: 9, kind: "accomplishment", org: "Maple Store", statement }], ...more })[0]?.answer;
  const job = { title: "Analyst", company: "Acme Inc." };
  assert.equal(say(job, "Built a report. Made a chart"), "I am applying for the Analyst role at Acme Inc. I built a report. I made a chart.");
  // not a verb, or a word that only looks like one
  for (const s of ["Advanced SQL user.", "Applied Statistics club member.", "Daily report in Excel.", "Built a report. Winner of a prize."]) assert.equal(say(job, s), `I am applying for the Analyst role at Acme Inc. From my experience: ${s}`);
  assert.equal(say(job, "I built a report."), "I am applying for the Analyst role at Acme Inc. I built a report.");
  // no company, no title, or somebody else's sentence in their place
  assert.equal(say({ title: "Analyst", company: "" }, "Built a report."), "I am applying for the Analyst role. I built a report.");
  assert.equal(say({ title: "", company: "Acme" }, "Built a report."), "I am applying to Acme. I built a report.");
  assert.equal(say({}, "Built a report."), "I built a report.");
  for (const title of ["Analyst. I hold a PhD", "Analyst I hold a PhD", "Analyst, we hired you!"]) assert.equal(say({ title, company: "枫叶商店" }, "Built a report."), "I built a report.");
  assert.equal(say({ title: "Data Scientist I, Pricing", company: "Acme" }, "Built a report."), "I am applying for the Data Scientist I, Pricing role at Acme. I built a report.");
  // a title the app's check would refuse in an answer is left out
  assert.equal(C.safeVersion({ why_role: { answer: "x", fact_ids: [1] } }, "why_role", [], { ...TASK, job: { title: "Team Lead", company: "Acme" }, fits: (s) => !/Lead/.test(s) }).why_role.answer, "I am applying to Acme. I built a weekly report in SQL.");
  // nothing usable was named, or nothing was written at all: other facts of the user, never an empty box
  const none = DRAFT();
  none.why_company = { answer: "I love it.", fact_ids: [2] };
  delete none.why_role;
  const other = run(none).body;
  for (const k of ["why_company", "why_role"]) assert.match(other[k].answer, /^I am applying for the Analyst role at Acme\. I (built|counted|organized) /);
  // a question that experience does not answer stays the user's
  assert.deepEqual(C.safeAnswers({}, "answers.q9", [], { ...TASK, questions: [{ id: "q9", question: "How did you hear about this job?" }] }), []);
  // the rules the reviewer gets say that what the posting says of the company is no claim about the user
  assert.match(fs.readFileSync(path.join(WEB, "src/lib/agent.ts"), "utf8"), /repeating what the posting says about them is \\\nnot a claim about the user/);
});

test("a line not in English, or an aside in an answer, never passes, whatever the reviewer says; the gaps may be in Chinese", () => {
  const zh = "我想加入这家公司。", d = DRAFT();
  d.gaps = ["帖子要 Kubernetes，你的事实里没有"];
  d.why_company.answer = zh;
  d.why_role.answer = "I keep stock sheets (based on the posting).";
  d.resume.skills[0].category = "技能";
  d.resume.experience[0].bullets[0] = { heading: "报表", text: "Built a weekly report in SQL 每周.", fact_ids: [1] };
  const first = [];
  const { body, read, state } = drive(d, { fix: (x) => (first.push(x), x) });
  assert.ok(read.includes(d.gaps[0]), "the notes are read and kept");
  assert.equal(read.some((x) => /我想|posting|技能|每周/.test(x)), false, read.join(" | "));
  assert.equal(first.length, 1, "the writer is asked once, then the safe version stands in");
  const { gaps, ...rest } = body;
  assert.deepEqual(gaps, d.gaps);
  assert.doesNotMatch(JSON.stringify({ resume: rest.resume, a: rest.why_company, b: rest.why_role }), /\p{Script=Han}|posting/u);
  assert.equal(body.resume.skills[0].category, "Skills");
  assert.equal(state.next, "submit");
  // a record that says it passed does not help it
  const s = { ...state, draft: { ...state.draft, why_company: { answer: zh, fact_ids: [4] } } };
  s.passed = [...s.passed, ...C.linesOf(s.draft, TASK).map((l) => ({ sig: l.sig, why: "", round: 1 }))];
  assert.throws(() => C.submitBody(s, TASK), C.Unreviewed);
  // a question asked in Chinese is answered in Chinese; one in English that only quotes a word of it is not
  const asked = (question) => { const t = { ...TASK, questions: [{ id: "q1", question }] }, x = DRAFT(); x.answers = [{ id: "q1", answer: zh, fact_ids: [4], about: "work" }]; return C.linesOf(C.settle(x, t), t).find((l) => l.key === "answers.q1"); };
  assert.equal(asked("你为什么想来我们公司？").wrong, undefined);
  assert.match(asked("Do you speak Mandarin (普通话)?").wrong.zh, /要用英文写/);
  // an employer whose name on file is in Chinese keeps it: it is not emptied, nor sent back for its language
  const t = { ...TASK, facts: FACTS.map((f) => (f.org ? { ...f, org: "枫叶商店" } : f)) }, x = DRAFT();
  x.resume.experience[0].org = "枫叶商店";
  const head = C.linesOf(C.settle(x, t), t).find((l) => l.kind === "heading");
  assert.ok(head.text.includes("枫叶商店") && !head.wrong);
  // the texts say it, to the writer and to the reviewer
  const told = fs.readFileSync(path.join(WEB, "src/lib/agent.ts"), "utf8");
  assert.match(told, /only "gaps" is in gaps_language/);
  assert.match(told, /an aside in it to the reviewer or the user/);
});

test("a reply with one bracket too many at its end is read; anything else after the object, or a piece missing, is not", () => {
  const whole = JSON.stringify({ review: [{ n: 0, verdict: "ok", why: "a } in \"words\" {" }] });
  for (const tail of ["", "}", " } }", "\n]}\n```"]) assert.deepEqual(C.extractJson(`${whole}${tail}`), JSON.parse(whole), tail);
  assert.deepEqual(C.extractJson("```json\n" + whole + "}\n```"), JSON.parse(whole));
  // a second object may say the opposite: not picked from
  assert.equal(C.extractJson(`${whole} {"review":[{"n":0,"verdict":"more"}]}`), null);
  assert.equal(C.extractJson(whole.slice(0, -1)), null);
  assert.equal(C.extractJson(`${whole}} and more words }`), null);
});

test("a rewrite that leaves parts of the resume out (a real run): they stay as they were, and are reviewed like any line", () => {
  const d = DRAFT(), s = { ...C.afterWrite(d, TASK), next: "fix", round: 2 };
  const back = { why_company: { answer: "Your stores are the kind I counted stock for.", fact_ids: [4] }, resume: { experience: structuredClone(d.resume.experience) } };
  const after = C.afterFix(s, structuredClone(back), TASK);
  assert.equal(after.next, "review");
  assert.deepEqual([after.draft.resume.skills, after.draft.resume.projects, after.draft.resume.education], [s.draft.resume.skills, s.draft.resume.projects, s.draft.resume.education]);
  assert.deepEqual([after.draft.why_role, after.draft.answers], [s.draft.why_role, s.draft.answers]);
  assert.equal(after.draft.why_company.answer, back.why_company.answer);
  assert.ok(C.toReview(after, TASK).open.some((l) => l.kind === "skills"), "kept, not passed");
  // given back empty: taken out on purpose
  assert.deepEqual(C.afterFix(s, { ...back, resume: { ...back.resume, skills: [] } }, TASK).draft.resume.skills, []);
});

test("the gaps are asked for in the user's language; a row with an empty side, or words of neither, is not kept", () => {
  assert.equal(JSON.parse(C.writerInput({ ...TASK, gaps_language: "Chinese" })).gaps_language, "Chinese");
  assert.match(C.writerSystem(TASK), /goes in "gaps", in the same language/);
  // so is the reviewer's reason, which the page shows
  assert.match(C.reviewerSystem({ ...TASK, gaps_language: "Chinese" }), /"why": "<short reason, written in Chinese[^"]*>"/);
  const open = LINES(DRAFT()), s = C.afterReview(C.afterWrite(DRAFT(), TASK), open, [], open.map((l, i) => (i ? OK : { ok: false, why: "多说了 Python", unsure: false })));
  assert.deepEqual([s.problems[0].said.zh, s.problems[0].text], ["这一行说的比你的事实多：多说了 Python", "Built a weekly report in SQL and Python."]);
  const own = "Tools: SQL, Python\nBuilt a weekly report in SQL.", posting = "We use SQL, dashboards and weekly reports.";
  const keep = (jd, resume) => C.keywordsKept([{ jd, resume }], posting, own).length;
  for (const [jd, resume, n] of [["SQL", "SQL", 1], ["weekly reports", "weekly report in SQL", 1], ["SQL dashboards", "SQL, Python", 1], ["SQL", "", 0], ["SQL", "  ", 0], ["SQL", ",", 0], ["", "SQL", 0], ["Rust", "SQL", 0], ["SQL", "expert SQL", 0], ["SQL", "SQL, Rust", 0]])
    assert.equal(keep(jd, resume), n, `${jd} -> ${resume}`);
  assert.deepEqual(C.keywordsKept([{ jd: "SQL" }, null, "x", { jd: 1, resume: 2 }], posting, own), []);
});

test("notes that say too much go, without a rewrite; only terms of the posting and the resume are matched", () => {
  const task = { ...TASK, posting: "We use SQL and Kubernetes." };
  const d = { ...DRAFT(), gaps: ["You already know Kubernetes."], keywords: [{ jd: "SQL", resume: "SQL" }, { jd: "Kubernetes", resume: "Kubernetes" }, { jd: "Rust", resume: "SQL" }] };
  let fixes = 0;
  const { body } = drive(d, { task, verdict: (l) => (l.kind === "gaps" ? MORE : OK), fix: (x) => { fixes++; return x; } });
  assert.deepEqual([body.gaps, body.keywords, fixes], [[], [{ jd: "SQL", resume: "SQL" }], 0]);
});

test("a heading that says more: back to the fact's fields; an employer no fact has stays a problem", () => {
  const d = DRAFT();
  d.resume.experience[0].title = "Head of Analytics";
  const { body } = drive(d, { verdict: (l) => (l.text.includes("Head of") ? MORE : OK) });
  assert.deepEqual([body.resume.experience[0].title, body.resume.experience[0].start, body.resume.experience[0].end], ["Analyst", "Jun 2024", "Sep 2024"]);
  const e = DRAFT();
  e.resume.experience.push({ org: "Nowhere Inc", title: "Chief", bullets: [{ heading: "", text: "Built a weekly report in SQL.", fact_ids: [1] }] });
  assert.ok(drive(e, { verdict: (l) => (l.text.includes("Nowhere") ? MORE : OK) }).failed);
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

/** The answer with the tool's own error words (`said`), which these stand-in programs fill with whatever they print. */
const askSaid = (s, tool, o = {}) => A.askAi({ tool: s.tool(tool), system: "You tailor. Only rules.", input: JSON.stringify({ facts: FACTS, questions: [] }), signal: new AbortController().signal, limitMs: 20_000, guard: standIn(), ...o });
/** The answer without them: what the tests below compare. */
const askOne = async (s, tool, o = {}) => { const a = { ...(await askSaid(s, tool, o)) }; delete a.said; return a; };

test("who pays is read first: the subscription goes on, a key or no word about it is stopped and not asked again", { skip: !unix }, async () => {
  const s = stage();
  let g = standIn();
  assert.equal((await askOne(s, "claude", { guard: g })).ok, true, "none: the subscription");
  const c = s.calls()[0];
  assert.deepEqual(c.files, [], "an empty folder of its own");
  assert.deepEqual(g.told, ["subscription"], "the guard is told who pays");
  assert.equal(g.kids.length, 1, "and was handed the program, to end it at a stop");
  assert.equal(alive(g.kids[0]), false);
  await until(() => !fs.existsSync(c.cwd), "which is gone afterwards", 5000);
  for (const [what, o, seen] of [["a key's name", { source: "ANTHROPIC_API_KEY" }, "api"], ["the field is missing", { source: null }, "unknown"], ["no first event at all", { writer: ["noinit"] }, "unknown"]]) {
    s.script(o);
    g = standIn();
    assert.deepEqual(await askOne(s, "claude", { guard: g }), { ok: false, code: "not_subscription" }, what);
    assert.equal(s.calls().length, 1, `${what}: asked once`);
    assert.deepEqual(g.told, [seen], `${what}: the guard is told, so the refusal is in the AI log`);
    await until(() => !alive(s.calls()[0].pid), "gone", 5000);
  }
  // Codex: its login status says it, before anything is asked
  s.script({});
  g = standIn();
  assert.equal((await askOne(s, "codex", { guard: g })).ok, true);
  assert.deepEqual(s.calls().map((x) => x.role), ["login", "writer"]);
  assert.equal(g.kids.length, 2, "the question about the sign-in is a program too");
  for (const [login, code] of [["Logged in using a key billed by use", "not_subscription"], ["Logged in using an API key - sk-...", "not_subscription"], ["Something new", "not_subscription"], ["Not logged in", "signed_out"]]) {
    s.script({ login });
    assert.deepEqual(await askOne(s, "codex"), { ok: false, code }, login);
    assert.deepEqual(s.calls().map((x) => x.role), ["login"], "nothing was asked");
  }
});

test("billing by use: only when the user allowed it and the shared guard says yes; its word comes before the tool's answer", { skip: !unix }, async () => {
  const s = stage();
  // allowed: a key passes, with the spending ceiling of a call on the command line
  s.script({ source: "ANTHROPIC_API_KEY" });
  let g = standIn(true);
  assert.equal((await askOne(s, "claude", { guard: g })).ok, true);
  assert.deepEqual(g.told, ["api"]);
  assert.ok(s.calls()[0].args.includes("--max-budget-usd"));
  // the day's number is used up: the answer it gave is not taken
  s.script({ source: "ANTHROPIC_API_KEY" });
  assert.deepEqual(await askOne(s, "claude", { guard: standIn(true, true) }), { ok: false, code: "api_cap" });
  // allowed says nothing about a tool that does not say who pays
  for (const o of [{ source: null }, { writer: ["noinit"] }]) {
    s.script(o);
    assert.deepEqual(await askOne(s, "claude", { guard: standIn(true) }), { ok: false, code: "not_subscription" });
  }
  // Codex signed in with a key
  s.script({ login: "Logged in using an API key - sk-..." });
  g = standIn(true);
  assert.equal((await askOne(s, "codex", { guard: g })).ok, true);
  assert.deepEqual(g.told, ["api"]);
  assert.equal(s.calls("writer")[0].args.includes('forced_login_method="chatgpt"'), false);
  s.script({ login: "Logged in using an API key - sk-..." });
  assert.deepEqual(await askOne(s, "codex", { guard: standIn(true, true) }), { ok: false, code: "api_cap" });
  assert.deepEqual(s.calls().map((x) => x.role), ["login"], "nothing was asked");
  s.script({ login: "Something new" });
  assert.deepEqual(await askOne(s, "codex", { guard: standIn(true) }), { ok: false, code: "not_subscription" });
  // a guard that says no to the subscription itself (the run is not its any more): nothing is taken
  s.script({});
  assert.deepEqual(await askOne(s, "claude", { guard: { apiAllowed: false, child() {}, billing: async () => ({ ok: false, code: "not_subscription" }) } }), { ok: false, code: "not_subscription" });
});

test("Codex: the account does not have the model named: once more without naming one, and so from then on", { skip: !unix }, async () => {
  const s = stage(), models = () => s.calls("writer").map((c) => c.args.includes("-m"));
  const fresh = () => { delete globalThis.__ojAi.noModel; };
  try {
    fresh();
    s.script({ writer: ["nomodel"] });
    assert.equal((await askOne(s, "codex")).ok, true);
    assert.deepEqual(models(), [true, false]);
    assert.equal(s.calls("login").length, 1, "who pays is asked once");
    assert.equal((await askOne(s, "codex")).ok, true);
    assert.deepEqual(models(), [true, false, false], "remembered while the app runs");
    // not for another reason, and not a second time
    for (const [writer, code] of [["quota", "quota"], ["signed_out", "signed_out"], ["broken", "other"]]) {
      fresh();
      s.script({ writer: [writer] });
      const a = await askSaid(s, "codex");
      assert.deepEqual({ ok: a.ok, code: a.code }, { ok: false, code }, writer);
      // the tool's own words go with it (lib/guard/fail-note.ts decides what of them is kept)
      assert.match(a.said ?? "", writer === "quota" ? /usage limit/ : /./, writer);
      assert.deepEqual(models(), [true], writer);
    }
    s.script({ writer: ["nomodel", "broken"] });
    assert.deepEqual(await askOne(s, "codex"), { ok: false, code: "other" });
    assert.equal(models().length, 2);
    fresh();
    s.script({ writer: ["nomodel"] });
    assert.deepEqual(await askOne(s, "claude"), { ok: false, code: "other" }, "Claude Code is not asked twice");
    assert.equal(s.calls("writer").length, 1);
  } finally { fresh(); }
  for (const said of ["The 'gpt-x' model is not supported when using Codex with a ChatGPT account.", "The model `gpt-x` does not exist or you do not have access to it.", "unknown model gpt-x", "model_not_found", "Model gpt-x is not available on your plan"]) assert.equal(A.modelMissing(said), true, said);
  for (const said of ["The model is at capacity, try again later", "stream disconnected", "You've hit your usage limit for this model", "The model is temporarily unavailable", ""]) assert.equal(A.modelMissing(said), false, said);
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
    await askAi({ tool: { id: "claude", name: "x", path: ${JSON.stringify(s.at("claude"))} }, system: "You tailor.", input: "{}", signal: new AbortController().signal, limitMs: 100000,
      guard: { apiAllowed: false, child() {}, billing: async () => ({ ok: true }) } });`], { stdio: "ignore" });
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
  const want = (card) => fn("want_card", U, card, null, null, null, "feed");
  const a = await save({ job: "j1" });
  assert.equal(a.outcome, "ok");
  for (const j of ["j2", "j3", "j4"]) assert.equal((await save({ job: j })).outcome, "ok", "saving has no count");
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
  return src.match(/const kept = await store\(\(\) => one<\{ n: number \}>\(\s*`([\s\S]*?)`,/)[1].replaceAll("${END_AUTO}", str("END_AUTO")).replaceAll("${STILL_ITS_RUN}", str("STILL_ITS_RUN"));
}

test("a result that comes in late changes nothing at all", async () => {
  const { pg, one } = await database();
  const sql = keepSql();
  const card = (await one("insert into cards (user_id, job_key, source, decision, decided_at, prep) values ($1, 'j1', 'feed', 'want', now(), 'ready') returning id::int", [U])).id;
  await pg.query("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'plain', '{\"old\": true}')", [card, U]);
  const fact = (await one("insert into facts (user_id, kind, content, confirmed) values ($1, 'skill', '{\"statement\": \"x\"}', true) returning id::int", [U])).id;
  const task = (await one("insert into tasks (user_id, kind, card_id, auto_state, auto_run) values ($1, 'tailor', $2, 'running', 3) returning id::int", [U, card])).id;
  const hand = async (run, of = "x") => (await one(sql, [task, run, JSON.stringify([{ id: fact, en: "y", of }]), "[]", true, '{"new": true}', "[]", "[]", "[]", "digest", null, null])).n;
  const now = () => one(`select p.resume, p.mode, p.version::int, p.made_from, f.content->>'en' as en, (select count(*)::int from form_drafts) as drafts from packs p, facts f where p.card_id = $1 and f.id = $2`, [card, fact]);
  const before = await now();
  for (const [what, change] of [["an earlier run", "auto_run = 4"], ["paused", "auto_state = 'paused'"], ["failed", "auto_state = 'failed'"], ["taken back", "status = 'cancelled', auto_state = null"]]) {
    await pg.query(`update tasks set ${change} where id = $1`, [task]);
    assert.equal(await hand(3), 0, what);
    assert.deepEqual(await now(), before, what);
    await pg.query("update tasks set status = 'open', auto_state = 'running', auto_run = 3 where id = $1", [task]);
  }
  assert.equal(await hand(3), 1);
  assert.deepEqual(await now(), { resume: { new: true }, mode: "agent", version: before.version + 1, made_from: "digest", en: "y", drafts: 1 });
  assert.deepEqual(await one("select status, auto_state, auto_run from tasks where id = $1", [task]), { status: "done", auto_state: null, auto_run: 4 });
  assert.equal(await hand(3), 0, "and only once");
  // the user changed the fact a moment ago: the English of what it said before is not put beside it
  await pg.query("update facts set content = '{\"statement\": \"z\"}' where id = $1", [fact]);
  await pg.query("update tasks set status = 'open', auto_state = 'running', auto_run = 3 where id = $1", [task]);
  assert.equal(await hand(3), 1);
  assert.equal((await now()).en, null);
});

test("one place starts the AI, one place keeps what it wrote", () => {
  const src = (f) => fs.readFileSync(path.join(WEB, "src", "lib", f), "utf8");
  assert.equal((src("ai-cli.ts").match(/\bspawn\(/g) ?? []).length, 2, "the two spellings (Windows or not) inside startAi");
  const run = src("tailor-run.ts");
  assert.doesNotMatch(run, /child_process/);
  assert.equal((run.match(/\btaskSubmit\(/g) ?? []).length, 1);
  assert.equal((run.match(/auto_draft = case when \$4/g) ?? []).length, 1);
  // and no other file of the app asks an AI, but for the setting-up page (lib/setup-run.ts: the same door, no process of its own)
  assert.doesNotMatch(src("setup-run.ts"), /child_process/);
  const asking = fs.readdirSync(path.join(WEB, "src"), { recursive: true }).filter((f) => /\.(tsx?|mjs)$/.test(f) && /\b(askAi|startAi|commandFor)\(/.test(fs.readFileSync(path.join(WEB, "src", f), "utf8")));
  assert.deepEqual(asking.map((f) => path.basename(f)).sort(), ["ai-cli.ts", "setup-run.ts", "tailor-run.ts"]);
});

// ---------------------------------------------------------------------------------------------------- 4. the whole way

/** The words of a PDF the app made, line by line (pdf-lib writes them as <hex> Tj in compressed streams). */
function pdfText(buf) {
  let out = "";
  for (let at = buf.indexOf("stream\n"); at >= 0; at = buf.indexOf("stream\n", at + 7)) {
    if (buf.subarray(at - 3, at).toString() === "end") continue;
    let s; try { s = zlib.inflateSync(buf.subarray(at + 7), { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString("latin1"); } catch { continue; }
    out += [...s.matchAll(/<([0-9A-Fa-f]+)>\s*Tj/g)].map((m) => Buffer.from(m[1], "hex").toString("latin1")).join("\n");
  }
  return out;
}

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
  // the user on the page: the cookie a page the browser opened was handed (fixtures/page.mjs). What a program without it is answered
  // is in tailor-guard.test.mjs
  let user = null;
  const post = async (p, body = {}) => { const r = await ask(`${base}${p}`, { method: "POST", headers: user ??= await pageHeaders(base), body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const read = async (p) => (await ask(`${base}${p}`)).json();
  const act = (id, action, more = {}) => post(`/api/cards/${id}`, { action, ...more });
  const add = (job_key, action, more = {}) => post("/api/cards", { job_key, action, ...more });
  const at = (id) => read(`/api/cards/${id}`);
  const reach = (id, want, what = want) => until(async () => { const c = await at(id); return c.stage === want ? c : null; }, `${what} (job ${id})`);
  const running = () => s.calls().filter((c) => alive(c.pid));
  const oj = (...args) => JSON.parse(spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8", timeout: 60_000 }).stdout);

  await start();
  const html = await (await ask(`${base}/library?q=a&place=any&sponsor=any&fn=any&level=all`)).text();
  const keys = [...new Set([...html.matchAll(/data-job-key="(sample:[^"]+)"/g)].map((m) => decodeURIComponent(m[1])))];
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
    // all_facts: what the notes on gaps are held against
    assert.deepEqual(Object.keys(JSON.parse(v.input)), ["lines", "all_facts"], "the reviewer gets lines and facts, not the posting");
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

  // ---- nothing is printed that the reviewer did not see against the user's own words (QA 2026-12-17)
  const view = async (id) => (await ask(`${base}/apply/${id}`)).text();
  /** Tailored again by that plan, to the end. */
  const write = async (plan, id = first) => {
    s.script(plan);
    const r = await act(id, "tailor", { force: true });
    assert.equal(r.status, 200, JSON.stringify(r));
    await done(id);
    return view(id);
  };
  const done = (id) => until(async () => { const c = await at(id); assert.ok(c.auto?.state !== "failed", `${c.auto?.error}: ${JSON.stringify(c.problems)}`); return c.auto === null; }, `job ${id} is written`);
  const seen = () => s.calls("reviewer").flatMap((c) => JSON.parse(c.input).lines);
  const factList = () => read("/api/facts");
  const put = (f, statement) => post("/api/facts", { id: f.id, kind: f.kind, org: f.content.org, role: f.content.role, start: f.content.start, end: f.content.end, statement });

  await t.test("a publication, a note, a heading with nothing under it: seen by the reviewer, or not there", async () => {
    const some = (await factList()).find((f) => f.kind === "accomplishment").content.statement.replace(/\.$/, "");
    const lines = { publication: `${some}, winner of a national award`, heading: "Praised by everyone", gap: "You already run a team like theirs", keyword: { jd: "nowhere in the posting", resume: "Worldwide renown" }, location: "Shanghai, China" };
    let html = await write({ writer: ["extra"], fixer: ["same"], lines, refuse: ["national award", "run a team"] });
    for (const words of ["national award", "Praised by everyone", "run a team", "Worldwide renown", "Shanghai, China"]) assert.equal(html.includes(words), false, words);
    for (const words of ["national award", "run a team"]) assert.ok(seen().some((l) => l.text.includes(words)), `${words}: it was read`);
    assert.equal(seen().some((l) => l.text.includes("Praised by")), false);
    // the reviewer lets it pass: then it is printed
    html = await write({ writer: ["extra"], lines });
    assert.ok(html.includes("national award"));
    assert.ok(seen().some((l) => l.text.includes("national award") && l.facts.length === 1));
  });

  await t.test("the English of a fact is itself reviewed, against the user's own words", async () => {
    const own = "帮同事整理了门店的销售数据", bad = "Redesigned the store sales process for the whole company", good = "Organized the store sales data for colleagues";
    const fact = (await post("/api/facts", { kind: "accomplishment", org: "Brightline Retail", role: "Data Analyst Intern", statement: own })).id;
    assert.ok(fact);
    const en = async (id) => (await factList()).find((f) => f.id === id)?.content.en ?? null;
    let html = await write({ writer: ["extra"], fixer: ["same"], lines: { bullet: bad, english: bad, cite: fact }, refuse: ["whole company"] });
    assert.equal(html.includes("whole company"), false);
    assert.equal(await en(fact), null, "not kept either");
    const line = seen().find((l) => l.where === `english.${fact}`);
    assert.equal(line.text, bad);
    assert.deepEqual(line.facts.map((f) => f.statement), [own]);
    // a faithful one is kept, and can be printed
    html = await write({ writer: ["extra"], lines: { bullet: good, english: good, cite: fact }, refuse: ["whole company"] });
    assert.ok(html.includes(good));
    assert.equal(await en(fact), good);
    await post("/api/facts", { id: fact, delete: true });
    // one stored before this was so: the writer may read it, nobody takes it for the user's words
    fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
    const file = path.join(fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-tailor-run-")), "facts.json");
    t.after(() => fs.rmSync(path.dirname(file), { recursive: true, force: true }));
    fs.writeFileSync(file, JSON.stringify({ source: own, facts: [{ kind: "accomplishment", org: "Brightline Retail", role: "Data Analyst Intern", statement: own, quote: own, en: bad }] }));
    assert.equal(oj("facts", "add", file).ok, true);
    const old = (await factList()).find((f) => f.content.statement === own);
    assert.equal(old.content.en, bad, "test bug: it was not stored");
    html = await write({ writer: ["extra"], fixer: ["same"], lines: { bullet: bad, cite: old.id }, refuse: ["whole company"] });
    assert.equal(html.includes("whole company"), false);
    assert.ok(JSON.parse(s.calls("writer")[0].input).facts.some((f) => f.en === bad), "the writer may read it");
    assert.equal(seen().some((l) => l.facts.some((f) => "en" in f)), false, "the reviewer is not given it");
    await post("/api/facts", { id: old.id, delete: true });
  });

  await t.test("a fact changed or taken away after its line passed: the line is looked at again, however the run goes on", async () => {
    const all = await factList();
    const some = all.filter((f) => f.kind === "accomplishment")[1], words = "next quarter", less = "Analyzed 2 years of promotion data in Python.";
    assert.ok(some.content.statement.includes(words));
    const plan = (o) => ({ reviewer: ["more", "ok"], same: true, refuse: [words], ...o });
    const passed = () => seen().some((l) => l.text.includes(words));
    const go = async (what, o, change, on) => {
      s.script(plan(o));
      assert.equal((await act(first, "tailor", { force: true })).status, 200);
      await until(() => s.calls("fixer").length, `${what}: being put right`);
      assert.ok(passed(), `${what}: the line was reviewed`);
      await change();
      await on();
      await done(first);
      const html = await view(first);
      assert.equal(html.includes(words), false, `${what}: what the user took out is not printed`);
      assert.equal(s.calls("writer").length, 1, `${what}: it went on with the draft`);
    };
    const shorter = () => put(some, less), back = () => put(some, some.content.statement);
    await go("pause and go on", { fixer: ["hold"] }, async () => { await act(first, "pause"); await shorter(); }, async () => { s.go(); await act(first, "resume"); });
    await back();
    await go("failed and pressed again", { fixer: ["broken", "same"] }, async () => { await until(async () => (await at(first)).auto?.state === "failed", "failed"); await shorter(); }, () => act(first, "tailor", { force: true }));
    await back();
    await go("the app is started again", { fixer: ["hold"] }, shorter, async () => { await stop(); s.go(); await start(); });
    await back();
    await go("while it is at work", { fixer: ["hold"] }, shorter, async () => s.go());
    await back();
    await go("the fact is gone", { fixer: ["hold"] }, async () => { await act(first, "pause"); await post("/api/facts", { id: some.id, delete: true }); }, async () => { s.go(); await act(first, "resume"); });
    assert.equal((await view(first)).includes("promotion data"), false);
    const { statement, org, role, start: from, end } = some.content;
    assert.equal((await post("/api/facts", { kind: some.kind, org, role, start: from, end, statement })).status, 200);
  });

  const scratch = () => {
    fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
    const dir = fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-tailor-run-"));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return (v) => { const f = path.join(dir, "x.json"); fs.writeFileSync(f, JSON.stringify(v)); return f; };
  };

  await t.test("\"your profile changed\" is said of a resume exactly while it is not from the facts the user has now (user test, 2026-12-17)", async () => {
    const says = async (id = first) => /Your profile changed(?: after this was written)?\./.test(await view(id));
    const some = (await factList()).find((f) => f.kind === "accomplishment"), own = some.content.statement;
    await write({});
    assert.equal(await says(), false, "just written");
    await put(some, `${own} It ran in Tableau.`);
    assert.equal(await says(), true, "a fact changed");
    assert.ok((await view(first)).includes("This one can still be used as it is"), "words added: nothing has to be done");
    // tailored again, and taken back: the old one is still the old one
    s.script({ writer: ["hold"] });
    await act(first, "tailor", { force: true });
    await until(() => s.calls("writer").length, "written");
    await act(first, "undo");
    await until(() => !running().length, "gone", 5000);
    assert.equal(await says(), true, "taken back");
    await write({});
    assert.equal(await says(), false, "tailored again: the note goes");
    await put(some, own);
    await write({});
    // the app keeps the English the AI wrote beside a fact told in Chinese: that is not the user changing it
    const zh = (await post("/api/facts", { kind: "accomplishment", org: "Brightline Retail", role: "Data Analyst Intern", statement: "帮同事整理了门店的销售数据" })).id, good = "Organized the store sales data for colleagues";
    await write({ writer: ["extra"], lines: { bullet: good, english: good, cite: zh } });
    assert.equal((await factList()).find((f) => f.id === zh).content.en, good);
    assert.equal(await says(), false, "the English was put beside it");
    // a job never tailored before, with that fact already in English
    await post("/api/facts", { id: zh, delete: true });
    const other = (await post("/api/facts", { kind: "accomplishment", org: "Brightline Retail", role: "Data Analyst Intern", statement: "帮同事整理了门店的销售数据" })).id;
    s.script({ writer: ["extra"], lines: { bullet: good, english: good, cite: other } });
    const fresh = (await add(next(), "tailor", { force: true })).cardId;
    await reach(fresh, "ready");
    assert.equal(await says(fresh), false, "the first resume of a job");
    await act(fresh, "remove");
    await post("/api/facts", { id: other, delete: true });
    // paused, a fact changed, gone on with: it is written from the new one
    s.script({ reviewer: ["hold", "ok"] });
    await act(first, "tailor", { force: true });
    await until(() => s.calls("reviewer").length, "the review");
    await act(first, "pause");
    await put(some, "Built a weekly sales dashboard in Tableau.");
    s.go();
    await act(first, "resume");
    await done(first);
    assert.equal(await says(), false, "changed while it was paused");
    await put(some, own);
    assert.equal(await says(), true);
    await write({});
  });

  await t.test("a number the user corrected does not count any more: not from the AI on the page, not from a chat, not by hand (user test, 2026-12-17)", async () => {
    const file = scratch(), said = (n) => `Cleaned ${n} order records each week in Excel.`, was = "every week I cleaned 40,000 order records in Excel";
    const quoteOf = async (id) => (await factList()).find((f) => f.id === id).content;
    for (const n of ["4,000", "42,000"]) {
      assert.equal(oj("facts", "add", file({ source: was, facts: [{ kind: "accomplishment", org: "Brightline Retail", role: "Data Analyst Intern", statement: said("40,000"), quote: was }] })).ok, true);
      const f = (await factList()).find((x) => x.content.statement === said("40,000")), old = /\b40,?000\b/;
      assert.equal(f.content.quote, was);
      // saved without a change: what it was read from still counts
      await put(f, said("40,000"));
      assert.deepEqual([(await quoteOf(f.id)).quote, (await quoteOf(f.id)).quote_before], [was, undefined]);
      await put(f, said(n));
      assert.deepEqual([(await quoteOf(f.id)).quote, (await quoteOf(f.id)).quote_before], [undefined, was]);
      const profile = (await (await ask(`${base}/profile`, { headers: { cookie: "lang=zh" } })).text()).replace(/<script[\s\S]*?<\/script>/g, "");
      assert.ok(profile.includes("原文出处（这是改之前的原文）") && profile.includes(was), "the page shows it for what it is");
      assert.doesNotMatch(JSON.stringify(oj("facts", "get").facts), old, "an AI in a chat does not see it");

      // the page's own run
      const html = await write({ writer: ["extra"], fixer: ["same"], lines: { bullet: "Cleaned 40,000 order records weekly in Excel.", cite: f.id } });
      assert.doesNotMatch(html, old, n);
      assert.match(JSON.parse(s.calls("fixer")[0].input).fix_these.map((p) => p.problem).join("\n"), old, "refused by the check");
      assert.doesNotMatch(s.calls("writer")[0].input, old);
      assert.ok(seen().every((l) => !old.test(JSON.stringify(l.facts))), "the reviewer is given only the new words");

      // a chat
      s.script({ writer: ["hold"] });
      await act(first, "tailor", { force: true });
      await until(() => s.calls("writer").length, "written");
      await act(first, "pause");
      const task = oj("task", "get", `card:${first}`);
      assert.equal(task.ok, true);
      assert.doesNotMatch(JSON.stringify([task.facts, task.base_resume]), old);
      const resume = plainResume(await factList()), g = resume.experience.findIndex((e) => e.org === "Brightline Retail");
      resume.experience[g].bullets = [{ heading: "Data Cleaning", text: "Cleaned 40,000 order records weekly in Excel.", fact_ids: [f.id] }];
      const hand = () => oj("task", "submit", String(task.task.id), file({ resume, review: [{ where: "all", text: "all", verdict: "ok", why: "x" }] }));
      const refused = hand();
      assert.equal(refused.code, "check_failed", JSON.stringify(refused));
      assert.match(JSON.stringify(refused.issues), old);
      resume.experience[g].bullets[0].text = `Cleaned ${n} order records weekly in Excel.`;
      assert.equal(hand().ok, true);

      // by hand, in the editor of the page
      const edit = (text) => post(`/api/cards/${first}/resume`, { edits: [{ group: "experience", g, b: 0, heading: "Data Cleaning", text }] });
      assert.match(JSON.stringify((await edit("Cleaned 40,000 order records weekly in Excel.")).issues), old);
      assert.deepEqual((await edit(`Cleaned ${n} order records each week in Excel.`)).issues, []);
      await post("/api/facts", { id: f.id, delete: true });
    }
    await write({});
  });

  await t.test("a number and a date put right: the old ones leave nowhere (QA, third round)", async () => {
    const file = scratch(), org = "Harborpoint Foods", role = "Data Analyst Intern", OLD = /\b40,?000\b|\bAug 2023\b|2023-08/;
    const quote = `${org}, ${role}, Jun 2023 to Aug 2023: cleaned 40,000 order records and built a stock dashboard in Excel`;
    const told = [["experience", role, `${role} at ${org}`], ["accomplishment", "Data cleaning", "Cleaned 40,000 order records"], ["accomplishment", "Dashboard", "Built a stock dashboard in Excel"]];
    assert.equal(oj("facts", "add", file({ source: quote, facts: told.map(([kind, r, statement]) => ({ kind, org, role: r, start: "2023-06", end: "2023-08", statement, quote })) })).ok, true);
    const mine = async () => (await factList()).filter((f) => f.content.org === org);
    const [job, cleaned, built] = await mine();
    // the base resume the user's AI writes, and what comes of it before anything is put right
    const all = await factList(), resume = plainResume(all), g = resume.experience.findIndex((e) => e.org === org);
    resume.experience[g].bullets = [{ heading: "Data", text: "Cleaned 40,000 order records and built a stock dashboard in Excel", fact_ids: [cleaned.id, built.id] }];
    const due = oj("tasks").tasks.find((x) => x.kind === "base"), kept = oj("task", "submit", String(due.id), file({ resume, gaps: [], english: [], review: [{ where: "all", text: "all", verdict: "ok", why: "x" }] }));
    assert.equal(kept.kept, "base_resume", JSON.stringify(kept));
    const plain = (h) => h.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!-- -->/g, "");
    const zh = async (p) => plain(await (await ask(`${base}${p}`, { headers: { cookie: "lang=zh" } })).text());
    const pdf = async (id) => { const r = await ask(`${base}/api/cards/${id}/pdf`, { headers: { cookie: "lang=zh" } }); return { status: r.status, text: r.status === 200 ? pdfText(Buffer.from(await r.arrayBuffer())) : await r.text() }; };
    const untailored = async () => { const id = (await add(next(), undefined, { force: true })).cardId; assert.ok(id); await until(async () => /data-untailored/.test(await zh(`/apply/${id}`)), "its first version"); return id; };
    const section = (h) => h.slice(h.indexOf("data-base-"), h.indexOf("data-moved-note"));
    const before = await zh("/profile");
    assert.ok(before.includes("已按你的事实检查通过") && !before.includes("data-base-stale") && before.includes("打印 / 存为 PDF"));
    const early = await untailored();
    assert.match((await pdf(early)).text, /40,000/, "test bug: it does not start from the base resume");
    await write({ writer: ["extra"], lines: { bullet: "Cleaned 40,000 order records weekly", cite: cleaned.id } });
    assert.match((await pdf(first)).text, /40,000/);

    await put(cleaned, "Cleaned 4,000 order records");
    assert.equal((await post("/api/facts", { id: job.id, kind: job.kind, org, role, start: "2023-06", end: "2023-07", statement: job.content.statement })).ok, true);

    // 1. the base resume's page: not green; every old line is red and named; 2. it does not print
    const profile = await zh("/profile"), part = section(profile);
    assert.ok(part.includes("档案改过了，这份底稿是按改之前写的") && part.includes("你的档案改过了，下面这些地方和现在的事实对不上（标红），所以不能打印：") && !part.includes("如果属实"), "said, with what to do");
    assert.equal(profile.includes("已按你的事实检查通过"), false);
    const reds = [...part.matchAll(/<(li|div|p|span)[^>]*data-wrong-line[^>]*>[\s\S]*?<\/\1>(?:<\/div>)?/g)].map((m) => m[0]).join("\n");
    assert.match(reds, /40,000/);
    assert.equal(profile.includes("打印 / 存为 PDF"), false, "no button");
    assert.match(part, /hidden print:block[^>]*>这份简历有几处和你现在的事实对不上，所以不能打印/);
    assert.match(part, /print:ring-0 print:hidden/, "nor by the browser's own menu");
    assert.ok(profile.includes(`日期和你最后改的 #${job.id} 不一样`), "the other facts about it still have the old date, and it says so");

    // 3. a job not tailored: one laid out before does not leave, a new one starts from the facts
    const held = await pdf(early);
    assert.equal(held.status, 409);
    assert.ok(held.text.includes("点【定制材料】"));
    assert.ok((await zh(`/apply/${early}`)).includes("下载 PDF（先解决下面的问题）"));
    const late = await untailored(), fresh = await pdf(late);
    assert.equal(fresh.status, 200);
    assert.match(fresh.text, /4,000/);
    assert.match(fresh.text, /Jul 2023/);
    assert.doesNotMatch(fresh.text, OLD);

    // 4. what an AI in a chat is given
    const task = oj("task", "get", `card:${late}`);
    assert.equal(task.ok, true, JSON.stringify(task).slice(0, 300));
    for (const [what, v] of [["facts", task.facts], ["base_resume", task.base_resume], ["facts get", oj("facts", "get").facts], ["the facts' own address", await mine()]]) assert.doesNotMatch(JSON.stringify(what === "the facts' own address" ? v.map((f) => ({ ...f.content, quote_before: 0, dates_told: 0 })) : v), OLD, what);

    // 5. the page's own run, with an AI that remembers the old ones. The earlier version, meanwhile, says it on its row and does not leave either
    assert.match(await zh("/apply"), new RegExp(`data-ready-row="${first}"[\\s\\S]*?href="/apply/${first}#wrong-first"[^>]*>简历有 \\d+ 处对不上`));
    assert.equal((await pdf(first)).status, 409);
    // a number that is certainly another one is not the user's to call right
    const shownNow = await zh(`/apply/${first}`);
    assert.ok(shownNow.includes("现在的事实：「Cleaned 4,000 order records」") && !/data-still-right="experience-\d+-\d+:/.test(shownNow));
    const html = plain(await write({ writer: ["extra"], fixer: ["same"], lines: { bullet: "Cleaned 40,000 order records by Aug 2023", cite: cleaned.id } }));
    assert.doesNotMatch(s.calls("writer")[0].input, OLD);
    assert.ok(seen().every((l) => !OLD.test(JSON.stringify(l.facts))));
    assert.doesNotMatch(html, OLD);
    assert.doesNotMatch((await pdf(first)).text, OLD);

    // 6. by hand
    const shown = await at(first); assert.equal(shown.stage, "ready");
    const edits = (text) => post(`/api/cards/${late}/resume`, { edits: [{ group: "experience", g: plainResume(all).experience.findIndex((e) => e.org === org), b: 0, heading: "Data", text }] });
    for (const bad of ["Cleaned 40,000 order records", "Cleaned order records until Aug 2023"]) assert.equal((await edits(bad)).issues.length > 0, true, bad);
    assert.equal((await pdf(late)).status, 409);
    assert.deepEqual((await edits("Cleaned 4,000 order records")).issues, []);

    // the ways to bring the base up to date: laid out again, and the AI has it on its list
    assert.ok(oj("tasks").tasks.some((x) => x.kind === "base"));
    assert.equal((await post("/api/resume")).status, 200);
    const again = await zh("/profile");
    assert.equal(/data-base-(stale|wrong)/.test(again), false);
    assert.ok(again.includes("打印 / 存为 PDF"));
    for (const f of await mine()) await post("/api/facts", { id: f.id, delete: true });
    for (const id of [early, late]) await act(id, "skip");
    await write({});
  });

  const zh = async (p) => (await (await ask(`${base}${p}`, { headers: { cookie: "lang=zh" } })).text()).replace(/<script[\s\S]*?<\/script>/g, "").replace(/<!-- -->/g, "");
  const pdfOf = (id) => ask(`${base}/api/cards/${id}/pdf`, { headers: { cookie: "lang=zh" } });
  const rowOf = async (id) => { const h = await zh("/apply"), from = h.indexOf(`data-ready-row="${id}"`), to = h.indexOf("data-ready-row", from + 20); return h.slice(from, to < 0 ? undefined : to); };
  const FITS = "这份还能用，不用重做；想把新内容写进去，再重新定制。", LOOK = "这条经历你改过，看看这句还对不对";
  const marks = (h) => [...new Set([...h.matchAll(/data-still-right="([^"]+)"/g)].map((m) => m[1]))];

  await t.test("materials written earlier: a typo put right or an experience added leaves them as they are, a verb changed or a fact taken away does not; by hand it comes back (user test, 2026-12-17)", async () => {
    const org = "Harborpoint Foods", role = "Data Analyst Intern", pdf = () => pdfOf(first), row = () => rowOf(first);
    const tell = async (kind, r, statement) => (await post("/api/facts", { kind, org, role: r, start: "2023-06", end: "2023-08", statement })).id;
    const ids = [await tell("experience", role, `${role} at ${org}`), await tell("accomplishment", "Team", "Led a team of analysts on a priceing review"), await tell("accomplishment", "Orders", "Sorted the incoming order forms")];
    const fact = async (id) => (await factList()).find((f) => f.id === id);
    await write({});
    assert.equal((await post("/api/resume")).status, 200);
    const holds = async (what) => {
      assert.equal((await pdf()).status, 200, what);
      const line = await row(), page = await zh(`/apply/${first}`), profile = await zh("/profile");
      assert.ok(line.includes(FITS) && page.includes(FITS) && !line.includes("data-wrong-tag"), what);
      assert.ok(profile.includes('data-base-stale="fits"') && profile.includes("这份还能用，不用重做；想把新内容写进去，再重新生成。") && !profile.includes("要更新") && profile.includes("打印 / 存为 PDF"), what);
    };
    await put(await fact(ids[1]), "Led a team of analysts on a pricing review");
    await holds("a typo");
    const more = (await post("/api/facts", { kind: "experience", org: "Juniper Books", role: "Cashier", start: "2022-01", end: "2022-05", statement: "Cashier at Juniper Books" })).id;
    await holds("an experience added");

    // materials and a base resume from before "Expected" was asked for and before it was kept what they were made from
    await stop();
    const pg = await PGlite.create(path.join(DATA, "pg"), { extensions: { pg_trgm } });
    const edu = (await pg.query("select id::int, content from facts where content->>'org' = 'Lakeview University' and kind = 'education'")).rows[0];
    await pg.query("update facts set content = content || $2::jsonb where id = $1", [edu.id, JSON.stringify({ statement: "M.S. in Business Analytics at Lakeview University, expected graduation May 2027", quote: "M.S. in Business Analytics at Lakeview University, expected graduation May 2027" })]);
    const older = `jsonb_set(%, '{education}', (select jsonb_agg(case when e->>'school' = 'Lakeview University' then e || '{"end":"May 2027"}' else e end) from jsonb_array_elements(%->'education') e))`;
    await pg.query(`update packs set made_from = null, resume = ${older.replaceAll("%", "resume")}`);
    await pg.query(`update base_resumes set made_from = null, content = ${older.replaceAll("%", "content")}`);
    await pg.close();
    await start();
    await holds("older materials, an experience added");
    for (const p of [`/apply/${first}`, "/profile"]) assert.match(await zh(p), /Expected May 2027/, p);
    assert.match(pdfText(Buffer.from(await (await pdf()).arrayBuffer())), /Expected May 2027/);

    // what the user takes out of a fact goes with the line that says it, and with nothing else
    await put(await fact(ids[1]), "Helped a team of analysts on a pricing review");
    const wrong = async (what, why) => {
      assert.equal((await pdf()).status, 409, what);
      const line = await row(), page = await zh(`/apply/${first}`), profile = await zh("/profile");
      assert.ok(/简历有 \d 处(对不上|要核对)/.test(line) && line.includes("你的档案改过了，这份是按改之前写的。") && !line.includes(FITS), what);
      assert.match(page, why, what);
      assert.match(profile, why, what);
      assert.ok(profile.includes('data-base-stale="wrong"') && !profile.includes("打印 / 存为 PDF"), what);
    };
    const told = /现在的事实：「Helped a team of analysts on a pricing review」/;
    await wrong("a verb", told);
    const boxes = [...(await zh(`/apply/${first}`)).matchAll(/<textarea[^>]*aria-describedby="wrong-\d+"[^>]*>([^<]*)/g)];
    assert.ok(boxes.length === 1 && /^Led a team/.test(boxes[0][1]), "that line, and no other, is marked in the editor");
    const facts = await factList(), g = plainResume(facts).experience.findIndex((e) => e.org === org), say = (b, text) => post(`/api/cards/${first}/resume`, { edits: [{ group: "experience", g, b, heading: "Reporting work", text }] });
    // another line put right first: this one is still said to be wrong
    assert.equal((await say(1, "Sorted incoming order forms")).issues.length, 1);
    await wrong("still", told);
    assert.deepEqual((await say(0, "Helped a team of analysts on a pricing review")).issues, []);
    assert.equal((await pdf()).status, 200);
    assert.ok((await row()).includes(FITS));

    await post("/api/facts", { id: ids[2], delete: true });
    await wrong("taken away", /引用了不存在的事实/);
    for (const id of [ids[0], ids[1], more]) await post("/api/facts", { id, delete: true });
    await write({});
  });

  // ---- a fact the user changed: what was written from it is asked about, whatever words or language it is in (QA, fourth round)
  const org = "Brightline Retail", role = "Data Analyst Intern", line = "Led a pricing review";
  const tell = async (statement) => (await post("/api/facts", { kind: "accomplishment", org, role, start: null, end: null, statement })).id;
  const change = async (id, statement) => assert.equal((await put((await factList()).find((f) => f.id === id), statement)).status, 200);
  const gone = (id) => post("/api/facts", { id, delete: true });

  await t.test("told in Chinese, led made took part in: the resume, the base, the untailored one, the answers and the extension all wait; \"still right\" is kept until it changes again", async () => {
    const file = scratch(), id = await tell("主导了定价复盘"), answer = "I led a pricing review.", now = "现在的事实：「参与了定价复盘」";
    // a base resume by the user's AI, and a job that starts from it
    const all = await factList(), resume = plainResume(all), g = resume.experience.findIndex((e) => e.org === org), b = resume.experience[g].bullets.findIndex((x) => x.fact_ids.includes(id));
    resume.experience[g].bullets[b] = { heading: "", text: line, fact_ids: [id] };
    const due = oj("tasks").tasks.find((x) => x.kind === "base");
    const kept = oj("task", "submit", String(due.id), file({ resume, gaps: [], english: [{ id, en: line }], review: [{ where: "all", text: "all", verdict: "ok", why: "x" }] }));
    assert.equal(kept.kept, "base_resume", JSON.stringify(kept));
    const early = (await add(next(), undefined, { force: true })).cardId;
    await until(async () => /data-untailored/.test(await zh(`/apply/${early}`)), "its first version");
    s.script({ writer: ["extra"], lines: { bullet: "Ran the review of the store prices", cite: id, instead: true, role: answer } });
    const job = (await add(next(), "tailor", { force: true })).cardId;
    await reach(job, "ready");
    // and a form with a written answer
    await stop();
    const pg = await PGlite.create(path.join(DATA, "pg"), { extensions: { pg_trgm } });
    const form = { ats: "greenhouse", board: "demo", job_id: "1", apply_url: "https://boards.example.com/form", read_at: new Date().toISOString(),
      questions: [{ id: "q1", label: "Tell us about a project you are proud of", type: "textarea", required: true, options: [], section: "", kind: "ai", value: "", source: "ai" }] };
    const made = await pg.query("update packs set form = $2::jsonb where card_id = $1 returning user_id, resume, answers", [job, JSON.stringify(form)]);
    assert.ok(made.rows[0].resume.read && made.rows[0].answers.find((a) => a.key === "why_role").fact_ids.includes(id), "it is kept what it was written from, and when that was read");
    await pg.query("insert into form_drafts (card_id, user_id, state, answers, done_at) values ($1, $2, 'done', $3::jsonb, now()) on conflict (card_id) do update set state = 'done', error = null, answers = excluded.answers",
      [job, made.rows[0].user_id, JSON.stringify([{ id: "q1", answer, fact_ids: [id], about: "work" }])]);
    await pg.close();
    await start();

    const handoff = () => read(`/api/cards/${job}/handoff`), base1 = (h) => h.includes("已按你的事实检查通过") || h.includes('data-base-stale="fits"');
    const good = async (what) => {
      const page = await zh(`/apply/${job}`), h = await handoff();
      const r = await pdfOf(job);
      assert.equal(r.status, 200, what);
      assert.match(pdfText(Buffer.from(await r.arrayBuffer())), /Ran the review of the store prices/, what);
      assert.equal(page.includes(LOOK) || page.includes("data-still-right"), false, what);
      assert.ok(h.pdf && h.questions[0].value === answer, what);
    };
    const waits = async (what, fact) => {
      const page = await zh(`/apply/${job}`), row = await rowOf(job), h = await handoff(), no = await pdfOf(job);
      assert.equal(no.status, 409, what);
      assert.match(await no.text(), /点【这句还对】/, what);
      assert.ok(page.includes(LOOK) && page.includes(fact) && !page.includes(FITS), what);
      assert.deepEqual(marks(page).map((m) => m.split(":")[0].replace(/\d+/g, "N")).sort(), ["answers.qN", "experience-N-N", "why_role"], what);
      assert.ok(row.includes("简历有 1 处要核对") && /data-look="2"/.test(row) && !row.includes(FITS), what);
      assert.deepEqual([h.pdf, h.questions[0].value, h.questions[0].hint], [null, "", "unbacked"], what);
      assert.doesNotMatch(JSON.stringify(h), /led a pricing/i, what);
      for (const [u, id2] of [["/profile", 0], [`/apply/${early}`, early]]) { const x = await zh(u); assert.ok(x.includes(LOOK) && x.includes(fact), `${what}: ${u}`); if (id2) assert.equal((await pdfOf(id2)).status, 409, what); }
      assert.equal((await zh("/profile")).includes("打印 / 存为 PDF"), false, what);
      return marks(page);
    };
    await good("just written");
    await change(id, "参与了定价复盘");
    const asked = await waits("changed", now), still = (confirm, at2 = job) => post(`/api/cards/${at2}/confirm`, { confirm });
    assert.deepEqual([(await still("experience-0-0:nothing")).status, (await still("")).status, (await still(asked[0], 999999)).status], [409, 400, 404]);

    // the line first: the file may go, the answers still wait
    const of = (list, w) => list.find((m) => m.startsWith(w)), n = s.calls().length;
    assert.equal((await still(of(asked, "experience"))).status, 200);
    assert.equal((await pdfOf(job)).status, 200);
    assert.ok(!(await zh(`/apply/${job}`)).includes(FITS) && !(await rowOf(job)).includes(FITS), "the answers do not hold yet");
    assert.equal((await handoff()).questions[0].value, "");
    for (const w of ["answers", "why_role"]) assert.equal((await still(of(asked, w))).status, 200, w);
    await good("called still right");
    assert.ok((await zh(`/apply/${job}`)).includes(FITS) && (await rowOf(job)).includes(FITS));
    // each of them taken back: asked again as before, and only once; then called right again
    const undo = (mark, at2 = job) => post(`/api/cards/${at2}/confirm`, { undo: mark });
    assert.deepEqual([(await undo("")).status, (await undo("experience-0-0:nothing")).status], [400, 409]);
    for (const x of asked) assert.deepEqual([(await undo(x)).status, (await undo(x)).status], [200, 409], x);
    assert.deepEqual(marks(await zh(`/apply/${job}`)).sort(), [...asked].sort());
    assert.equal((await pdfOf(job)).status, 409);
    for (const x of asked) assert.equal((await still(x)).status, 200, x);
    await good("called still right once more");
    const [m] = marks(await zh(`/apply/${early}`));
    assert.equal((await still(m, early)).status, 200);
    assert.equal((await pdfOf(early)).status, 200);
    assert.equal((await post("/api/resume/confirm", { confirm: "x" })).status, 409);
    for (const x of marks(await zh("/profile"))) {
      for (const body of [{ confirm: x }, { undo: x }]) assert.equal((await post("/api/resume/confirm", body)).status, 200);
      assert.ok(marks(await zh("/profile")).includes(x), "taken back: asked again");
      assert.equal((await post("/api/resume/confirm", { undo: x })).status, 409);
      assert.equal((await post("/api/resume/confirm", { confirm: x })).status, 200);
    }
    const profile = await zh("/profile");
    assert.ok(base1(profile) && profile.includes("打印 / 存为 PDF") && !profile.includes(LOOK));
    assert.equal(s.calls().length, n, "no AI was asked");
    // another fact changes: it is still remembered. This one changes once more: asked again, and the old marks are worth nothing
    const other = await tell("整理了会议记录");
    await change(other, "旁听了会议");
    await good("another fact");
    await change(id, "旁听了定价复盘");
    await waits("changed again", "现在的事实：「旁听了定价复盘」");
    for (const x of asked) assert.equal((await still(x)).status, 409);
    // the sentence on file is another one than the page showed: refused, and nothing is kept
    const shownMark = of(marks(await zh(`/apply/${job}`)), "experience"), [, gi, bi] = shownMark.split(":")[0].split("-").map(Number);
    const reworded = await post(`/api/cards/${job}/resume`, { edits: [{ group: "experience", g: gi, b: bi, heading: "", text: "Sat in on the review of the store prices" }] });
    assert.equal(reworded.status, 200);
    assert.equal((await still(shownMark)).status, 409);
    for (const x of [id, other]) await gone(x);
    for (const x of [job, early]) await act(x, "skip");
    assert.equal((await post("/api/resume")).status, 200);
    await write({});
  });

  for (const [was, text, is] of [["负责门店的排班表", "Owned the store shift schedule", "协助门店的排班表"], ["Led a pricing review", "Ran a pricing review", "Helped with a pricing review"],
    ["Led a pricing review", "Owned a pricing review", "Helped with a pricing review"], ["Led a pricing review", "Drove a pricing review", "Helped with a pricing review"]])
    await t.test(`"${was}" made "${is}": "${text}" does not go out as it is`, async () => {
      const id = await tell(was), han = /\p{Script=Han}/u.test(was);
      await write({ writer: ["extra"], lines: { bullet: text, cite: id, instead: true, ...(han ? { english: text } : {}) } });
      assert.match(pdfText(Buffer.from(await (await pdfOf(first)).arrayBuffer())), new RegExp(text));
      await change(id, is);
      const page = await zh(`/apply/${first}`), row = await rowOf(first);
      assert.equal((await pdfOf(first)).status, 409);
      assert.ok(page.includes(LOOK) && page.includes(`现在的事实：「${is}」`) && !page.includes(FITS));
      assert.ok(row.includes("处要核对") && !row.includes(FITS));
      assert.equal(marks(page).filter((m) => m.startsWith("experience")).length, 1, "that line and no other");
      await gone(id);
    });

  await t.test("a fact changed after an AI in a chat took the task: its hand-in is refused when it rests on that fact, and what it says the user called right is not believed", async () => {
    const file = scratch(), id = await tell("主导了定价复盘"), other = await tell("Sorted the incoming order forms"), why = "I led a pricing review.";
    await write({ writer: ["extra"], lines: { cite: id, role: why } });
    s.script({ writer: ["hold"] });
    await act(first, "tailor", { force: true });
    await until(() => s.calls("writer").length, "written");
    await act(first, "pause");
    const take = () => { const x = oj("task", "get", `card:${first}`); assert.equal(x.ok, true, JSON.stringify(x).slice(0, 300)); return x.task.id; };
    const task = take(), resume = plainResume(await factList()), g = resume.experience.findIndex((e) => e.org === org);
    const hand = (text, more = {}) => { resume.experience[g].bullets = [{ heading: "", text, fact_ids: [id] }]; return oj("task", "submit", String(task), file({ resume: { ...resume, ...more }, english: [{ id, en: text }], review: [{ where: "all", text: "all", verdict: "ok", why: "x" }] })); };
    await change(id, "参与了定价复盘");
    for (let i = 0; i < 2; i++) {
      const no = hand(line);
      assert.equal(no.code, "facts_changed", JSON.stringify(no));
      assert.deepEqual(no.facts.map((f) => [f.id, f.statement]), [[id, "参与了定价复盘"]]);
      assert.match(no.message, new RegExp(`fact ${id}[\\s\\S]*task get ${task}`));
    }
    assert.equal((await view(first)).includes(line), false, "nothing was kept");
    // taken again: written from what it says now. A fact it does not rest on may change in the meantime
    assert.equal(take(), task);
    await change(other, "Filed the incoming order forms");
    const good = "Took part in a pricing review", later = { id, statement: "旁听了定价复盘", org, role, start: null, end: null };
    const yes = hand(good, { held: [{ text: good, facts: [later] }], read: "2099-01-01T00:00:00.000000Z" });
    assert.equal(yes.ok, true, JSON.stringify(yes));
    assert.equal((await pdfOf(first)).status, 200);
    // the answer it did not write again is the one from before the change
    const shown = await zh(`/apply/${first}`);
    assert.ok(shown.includes(why) && shown.includes("现在的事实：「参与了定价复盘」"));
    assert.deepEqual(marks(shown).map((m) => m.split(":")[0]), ["why_role"]);
    await change(id, later.statement);
    assert.equal((await pdfOf(first)).status, 409, "only the user can call it right");
    assert.ok((await zh(`/apply/${first}`)).includes(`现在的事实：「${later.statement}」`));
    for (const x of [id, other]) await gone(x);
    await write({});
  });

  await t.test("a fact changed while the page's own run is at its review: the line goes to the reviewer again, with the new fact", async () => {
    const id = await tell("Led a pricing review"), text = "Ran a pricing review";
    s.script({ writer: ["extra"], reviewer: ["hold", "ok"], fixer: ["same"], lines: { bullet: text, cite: id, instead: true } });
    assert.equal((await act(first, "tailor", { force: true })).status, 200);
    await until(() => s.calls("reviewer").length, "the review");
    await change(id, "Helped with a pricing review");
    s.go();
    await done(first);
    const with2 = s.calls("reviewer").map((c) => JSON.parse(c.input).lines.filter((l) => l.text.includes(text)).flatMap((l) => l.facts.map((f) => f.statement)));
    assert.deepEqual([with2[0], with2.at(-1)], [["Led a pricing review"], ["Helped with a pricing review"]]);
    assert.equal((await zh(`/apply/${first}`)).includes(LOOK), false, "it was reviewed against what the fact says now");
    await gone(id);
    await write({});
  });

  await t.test("an answer refused twice: a whole sentence with the job in it, and the page does not say the AI drafted it", async () => {
    const note = "AI 两次都没写好，这里先用你的经历原话拼成，提交前请看一眼。", drafted = "你的 AI 起草，已按你的事实检查。";
    const view = async (id) => (await ask(`${base}/apply/${id}`, { headers: { cookie: "lang=zh" } })).text();
    const write = async (plan, id = first) => { s.script(plan); assert.equal((await act(id, "tailor", { force: true })).status, 200); await done(id); return view(id); };
    const html = await write({ fixer: ["same"], refuse: ["this kind of work"], writer: ["extra"], lines: { gap: "帖子要 Kubernetes，你的事实里没有", keyword: { jd: "Fictional", resume: "" } } });
    const { job, gaps_language } = JSON.parse(s.calls("writer")[0].input);
    assert.ok(job.title && job.company);
    assert.equal(gaps_language, "Chinese");
    assert.ok(html.includes(`I am applying for the ${job.title} role at ${job.company.replace(/\.$/, "")}. `), html.match(/I am applying[^<]{0,200}/)?.[0] ?? "no such sentence");
    assert.equal(html.includes("this kind of work"), false);
    assert.ok(html.includes(note), html.match(/I am applying for [\s\S]{0,700}/)[0]);
    assert.ok(html.includes(drafted), "the other answer passed and is still the AI's draft");
    assert.ok(html.includes("帖子要 Kubernetes"));
    assert.equal(/Fictional → /.test(html.replaceAll("<!-- -->", "")), false, "no row with an empty side");
    // a pasted posting that names no company: the AI is told so, and nobody writes the mark it is kept under
    const r = await post("/api/add", { text: "We need somebody who writes SQL and keeps the weekly numbers in order. ".repeat(8), title: "Reporting Analyst", action: "save" });
    const none = r.cardId;
    assert.ok(none, JSON.stringify(r));
    const page = await write({ fixer: ["same"], refuse: ["this kind of work"] }, none);
    const given = JSON.parse(s.calls("writer")[0].input).job;
    assert.equal(given.company, "");
    assert.match(given.company_note, /not known/);
    assert.ok(s.calls().every((c) => !/Unknown company/.test(c.input.replaceAll(JSON.stringify(given.company_note), ""))), "only the note names the mark");
    assert.ok(page.includes("I am applying for the Reporting Analyst role. I "), page.match(/I am applying[^<]{0,100}/)?.[0]);
    assert.equal((await act(none, "undo")).status, 200);
  });

  await t.test("an answer or a line in Chinese, or with an aside to the reviewer: not printed, though the reviewer let it pass (a real run, 2026-12-17)", async () => {
    const zh = "我希望加入这家公司，因为它在线销售家居纺织品（题目所给公司信息）。", aside = "I want to work here because you run stores (based on the posting).";
    for (const [why, says] of [[zh, /in English/], [aside, /aside|note/]]) {
      // put right by the writer
      let html = await write({ writer: ["extra"], fixer: ["plain"], lines: { why, ...(why === zh ? { bullet: "整理了门店的销售数据" } : {}) } });
      for (const words of [why, "整理了门店"]) assert.equal(html.includes(words), false, words);
      assert.ok(html.includes("I want to do this kind of work."));
      const asked = JSON.parse(s.calls("fixer")[0].input).fix_these;
      assert.match(asked.find((p) => p.where === "why_company").problem, says);
      if (why === zh) assert.ok(asked.some((p) => p.text?.includes("整理了门店")), "the bullet too, not cut to what is left without the Chinese");
      assert.equal(s.calls("reviewer").some((c) => c.input.includes(why)), false, "no call is spent on it");
      // not put right: the safe sentence
      html = await write({ writer: ["extra"], fixer: ["same"], lines: { why } });
      assert.equal(html.includes(why), false);
      assert.match(html, /I am applying for the /);
    }
  });

  let failed;
  await t.test("four drafts and still not true: nothing is kept, and the page can say why", async () => {
    s.script({ writer: ["employer"], fixer: ["employer"] });
    failed = (await add(next(), "tailor")).cardId;
    const c = await reach(failed, "failed");
    assert.equal(c.auto.error, "check_failed");
    assert.ok(c.problems.length >= 1 && c.problems.length <= 5);
    assert.ok(c.problems.every((p) => p.problem.zh && p.problem.en && typeof p.where === "string"));
    assert.ok(c.problems.some((p) => p.text && (p.text.includes("Globex") || p.where.includes("Globex"))), `the refused line itself: ${JSON.stringify(c.problems)}`);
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
  await t.test("all of the saved list: no daily goal to ask about; two at a time, the third waits", async () => {
    s.script({ writer: ["hold"] });
    for (let i = 0; i < 3; i++) three.push((await add(next(), "save")).cardId);
    const all = await post("/api/cards/tailor-all");
    assert.deepEqual([all.status, all.error, all.quota], [200, undefined, undefined], "never 429 / quota_full");
    assert.deepEqual([all.queued, (await read("/api/apply/status")).tailoring], [3, 3]);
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
