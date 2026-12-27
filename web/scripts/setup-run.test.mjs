// The onboarding page's own talk about the user's experience (src/lib/setup-run-core.ts, setup-run.ts): the page alone gets a new user from an old resume
// to a base resume, in the background with the user's own AI; the chat and the page go on from the same place. No real AI: a stand-in answers
// (fixtures/fake-ai.mjs). 1. which question and which step comes next, plain functions; 2. a server of its own, all the way.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import * as I from "../src/lib/interview.ts";
import * as S from "../src/lib/setup-run-core.ts";
import * as A from "../src/lib/apply-auth.ts";
import * as W from "../src/lib/auth-window.ts";
import { tickedInSaid } from "../src/lib/answers.ts";
import { stage, temp } from "./fixtures/ai-stage.mjs";
import { pageHeaders } from "./fixtures/page.mjs";

const WEB = path.join(import.meta.dirname, ".."), OJ = path.join(WEB, "..", "oj.mjs");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let id = 0;
const fact = (kind, org, extra = {}) => ({ id: ++id, kind, content: { statement: `${kind} at ${org}`, org, role: null, start: null, end: null, ...extra } });
const FACTS = [fact("education", "Lakeview University"), fact("experience", "Northwind Labs", { start: "2025-06", end: "2025-09" }), fact("experience", "Old Co", { start: "2023-06" }), fact("project", "Recipe Planner")];
const past = { inventory: true, sections: { extras: true } };

test("the question shown follows the plan; without an AI the plain ones, with one the page waits for its questions", () => {
  assert.equal(S.nextAsk(I.plan([], {}), {}, "zh", true).ask.target, "inventory");
  assert.equal(S.nextAsk(I.plan(FACTS, {}), {}, "zh", true).ask.target, "extras", "asked while the AI still works out the others");
  const p = I.plan(FACTS, past);
  assert.deepEqual(S.nextAsk(p, {}, "zh", true), { waiting: "questions" });
  assert.match(S.nextAsk(p, {}, "zh", false).ask.ask, /Northwind Labs/);
  assert.match(S.nextAsk(p, { failed: { questions: "other" } }, "zh", true).ask.ask, /Northwind Labs/, "the AI could not: nobody is stuck");
  const asks = { "experience:northwindlabs": [{ id: "experience:northwindlabs#a1", target: "experience:northwindlabs", points: ["actions", "tools"], ask: "one" }, { id: "experience:northwindlabs#a2", target: "experience:northwindlabs", points: ["results"], ask: "two" }] };
  assert.equal(S.nextAsk(p, { asks }, "zh", true).ask.ask, "one");
  // answered in the chat meanwhile: that point is not asked here
  assert.equal(S.nextAsk(I.plan(FACTS, { ...past, items: { "experience:northwindlabs": { asked: 1, covered: ["actions", "tools"] } } }), { asks }, "zh", true).ask.ask, "two");
  assert.equal(S.lastOf(p.items[0], { asks }, asks["experience:northwindlabs"][0], "zh", true), false);
  assert.equal(S.lastOf(p.items[0], { asks, said: { "experience:northwindlabs#a1": { text: "x", at: "" } } }, asks["experience:northwindlabs"][1], "zh", true), true);
});

test("nobody waits for questions that will never come: a school gets the plain one", () => {
  const items = Object.fromEntries(FACTS.filter((f) => f.kind !== "education").map((f) => [`${f.kind}:${f.content.org.toLowerCase().replace(/ /g, "")}`, { done: true }]));
  const p = I.plan(FACTS, { ...past, items }), asks = { skills: [{ id: "skills#a1", target: "skills", points: [], ask: "which?" }] };
  assert.equal(p.items.find((i) => i.id === p.current).kind, "education");
  assert.match(S.nextAsk(p, { asks }, "zh", true).ask.ask, /Lakeview University/);
  assert.deepEqual(S.needQuestions(I.plan(FACTS, past), { asks: { ...asks, "experience:oldco": [{ id: "experience:oldco#m1", target: "experience:oldco", points: [], ask: "more?", more: true }] } }).includes("experience:oldco"), true,
    "a further question alone is not its questions");
});

test("an answer that puts right what is on file changes that fact: only one the AI was shown, once, and with words in it", () => {
  const raw = { corrects: [{ id: 7, statement: " Wrote the weekly newsletter. ", en: "" }, { id: 7, statement: "again" }, { id: 99, statement: "not shown" }, { id: 8, statement: "" }, "x"] };
  assert.deepEqual(S.readCorrects(raw, [7, 8]), [{ id: 7, statement: "Wrote the weekly newsletter." }]);
  assert.deepEqual(S.readCorrects(null, [7]), []);
  const p = I.plan(FACTS, past), key = p.items[0].key, asked = `${key}#p1`;
  const o = JSON.parse(S.digestInput(p, { said: { [asked]: { text: "x", at: "" } } }, key, [...FACTS.map((f) => ({ id: f.id, kind: f.kind, statement: f.content.statement, org: f.content.org })), { id: 900, kind: "skill", statement: "SQL" }], { lang: "zh", category: "c" }).input);
  assert.deepEqual(o.on_file.map((f) => f.id), [FACTS[1].id, 900], "its own facts by id, and the skills, so that none is written twice");
});

test("a further question comes between two experiences, never in the middle of one", () => {
  const nw = "experience:northwindlabs", oc = "experience:oldco";
  const more = { id: `${nw}#m1`, target: nw, points: ["results"], ask: "more?", more: true };
  const asks = { [nw]: [{ id: `${nw}#a1`, target: nw, points: ["actions"], ask: "nw" }, more], [oc]: [{ id: `${oc}#a1`, target: oc, points: ["actions"], ask: "oc1" }, { id: `${oc}#a2`, target: oc, points: ["results"], ask: "oc2" }] };
  const state = { ...past, items: { [nw]: { done: true, asked: 1 } }, focus: nw }, said = { [`${nw}#a1`]: { text: "did it", at: "" } };
  assert.equal(S.nextAsk(I.plan(FACTS, state), { asks, said }, "zh", true).ask.ask, "more?");
  assert.equal(S.nextAsk(I.plan(FACTS, state), { asks, said }, "zh", true, true).ask.ask, "oc1", "what was on the screen before it came can still be answered first");
  const mid = { ...state, focus: oc, items: { ...state.items, [oc]: { asked: 1, covered: ["actions"] } } };
  assert.equal(S.nextAsk(I.plan(FACTS, mid), { asks, said: { ...said, [`${oc}#a1`]: { text: "y", at: "" } } }, "zh", true).ask.ask, "oc2");
});

test("what is due: the resume, then what was told, the questions, the base resume; nothing twice, nothing that failed again by itself", () => {
  const due = (p, t, o = {}) => S.dueJob(p, t, { facts: FACTS.length, resume: null, directions: true, base: false, ...o });
  assert.deepEqual(due(I.plan([], {}), {}, { facts: 0, resume: "t1" }), { kind: "read" });
  assert.equal(due(I.plan([], {}), { read_at: "t1" }, { facts: 0, resume: "t1" }), null);
  assert.equal(due(I.plan(FACTS, {}), {}, { resume: "t1" }).kind, "questions", "the chat read it already: not read again");
  assert.deepEqual(due(I.plan(FACTS, {}), { read_at: "t1" }, { resume: "t2" }), { kind: "read" }, "another file was handed in");
  assert.equal(due(I.plan(FACTS, {}), {}, { directions: false }), null, "which questions fit depends on what they look for");
  assert.equal(due(I.plan(FACTS, {}), { failed: { questions: "other" } }), null);
  const all = I.skipInterview(past, I.plan(FACTS, past), "all").state;
  assert.deepEqual(due(I.plan(FACTS, all), {}), { kind: "base" });
  assert.equal(due(I.plan(FACTS, all), {}, { base: true }), null);
  assert.deepEqual(due(I.plan(FACTS, all), { said: { "skills#a1": { text: "Tableau", at: "" } } }), { kind: "digest", target: "skills" }, "what was told goes on file before the resume is written");
});

test("what comes back from the AI is taken only where it fits the plan", () => {
  const p = I.plan(FACTS, past), q = (points, ask) => ({ points, ask });
  const got = S.readQuestions({ deep: ["project:recipeplanner", "education:lakeviewuniversity", "nope"], experiences: [
    { key: "project:recipeplanner", known: ["tools", "actions"], questions: [q(["actions"], "a"), q(["results"], "b"), q(["more"], "c"), q(["challenge"], "d")] },
    { key: "experience:oldco", questions: [q(["actions"], "x"), q(["results"], "y")] }, { key: "experience:nobody", questions: [q(["actions"], "z")] }],
    skills: { ask: "which?", options: ["Tableau", 3, "Power BI"] } }, p, {});
  assert.deepEqual(got.deep, ["project:recipeplanner"]);
  assert.equal(got.asks["project:recipeplanner"].length, 3);
  assert.equal(got.asks["experience:oldco"].length, 1, "one question about an experience that is not one of the two");
  assert.deepEqual(Object.keys(got.asks).sort(), ["experience:oldco", "project:recipeplanner", "skills"]);
  assert.deepEqual(got.known, { "project:recipeplanner": ["tools"] }, "a point it asks about is not known");
  assert.deepEqual(got.asks.skills[0].options, ["Tableau", "Power BI"]);
  assert.equal(S.readQuestions(null, p, {}), null);
  assert.deepEqual(S.readContact({ name: "Mei Lin", email: "mei@example.com", phone: "123" }, "Mei Lin\nmei@example.com"), { name: "Mei Lin", email: "mei@example.com" }, "only what the resume says");
});

test("ticking what is fine: every one is named and nothing else is said", () => {
  assert.equal(tickedInSaid(["travel", "remote"], "出差，远程上班"), true);
  assert.equal(tickedInSaid(["travel", "remote"], "Travel, Working remotely"), true);
  assert.equal(tickedInSaid(["driver_license", "own_car"], "有驾照、有车"), true);
  assert.equal(tickedInSaid(["onsite", "remote", "travel"], "都可以"), true);
  assert.equal(tickedInSaid(["travel"], "偶尔出差可以"), false, "a condition is not a tick");
  assert.equal(tickedInSaid(["travel", "night_shift"], "出差"), false, "the night shift was not said");
  assert.equal(tickedInSaid(["travel"], "出差，夜班"), false, "one that was said is left out");
  assert.equal(tickedInSaid(["travel"], "不能出差"), false);
  assert.equal(tickedInSaid(["travel"], "no travel"), false);
});

test("the computer's own window: never on a test run without a stand-in, never the stand-in for a user, and only a clean \"allow\" is a yes", async () => {
  const o = { text: "t", title: "t", no: "n", yes: "y" };
  assert.equal(await W.askInWindow(o, { OJ_NEXT_DIST: "x" }, "darwin"), "none");
  assert.equal(await W.askInWindow(o, { OJ_ALLOW_WINDOW: "/bin/echo" }, "linux"), "none", "a user's run does not look at the stand-in");
  assert.deepEqual([[false, "allow\n"], [true, "allow\n"], [false, "deny\n"], [false, "allowed"], [false, ""]].map((x) => W.readAnswer(...x)), ["allow", "none", "deny", "none", "none"]);
  assert.deepEqual([[{}, "fill"], [{ apply_auth: "materials" }, "fill"], [{ apply_auth: "submit" }, "fill"], [{ apply_style: "careful" }, "fill"], [{ apply_auth: "materials" }, "materials"], [{ apply_auth: "fill" }, "materials"]].map((x) => A.raises(...x)),
    [false, true, true, true, false, false]);
});

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
async function serve(t, ai, name) {
  const DATA = temp("oj-setup-run-"), port = await freePort(), base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], { cwd: WEB, detached: true, stdio: "ignore",
    env: { ...process.env, OJ_AUTO_REFRESH: "0", OJ_DATA_DIR: DATA, OJ_NEXT_DIST: `.next-test-${name}`, PORT: String(port), ...ai } });
  t.after(() => { try { process.kill(-server.pid, "SIGTERM"); } catch { /* gone */ } });
  for (let i = 0; i < 150; i++) { if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break; await sleep(1000); }
  // connection: close: spawnSync (oj) stops this process for a while, and a connection kept from before it may be closed by then
  const headers = { ...(await pageHeaders(base)), connection: "close" };
  const post = async (url, body) => { const r = await fetch(base + url, { method: "POST", headers, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const view = async () => (await fetch(`${base}/api/onboarding/talk`, { headers })).json();
  const until = async (ok, what) => { let v; for (let i = 0; i < 300; i++) { v = await view(); if (ok(v)) return v; await sleep(200); } assert.fail(`${what}: ${JSON.stringify({ ...v, plan: undefined })}`); };
  const oj = (...args) => { const r = spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8", timeout: 120_000 }); try { return JSON.parse(r.stdout); } catch { return { text: r.stdout + r.stderr }; } };
  const say = (v, text) => post("/api/onboarding/talk", text === null ? { action: "say", id: v.ask.id, none: true } : { action: "say", id: v.ask.id, text });
  return { base, headers, post, view, until, oj, say };
}
const RESUME = ["Mei Lin", "mei.lin@example.com", "MS Data Science at Fairview University, 2025-09 to 2027-05", "Data Analyst Intern at Brightline Retail, 2025-06 to 2025-08", "- Built a weekly sales dashboard used by 12 stores",
  "Research Assistant at Fairview Lab, 2024-09 to 2025-05", "- Cleaned survey data in Python", "Volunteer at Food Bank, 2023-01 to 2023-06", "Skills: Python, SQL"].join("\n");

test("the page alone: the resume is read, the questions fit it, the answers become facts, the base resume is written; the chat goes on from the same place", { timeout: 400_000, skip: process.platform === "win32" }, async (t) => {
  const st = stage();
  st.script({ more: "那 12 家店是怎么用它的？" });
  // a stand-in for the computer's own window: it answers what the test wrote, and cannot be shown before that
  const win = { file: st.at("window"), log: st.at("window-log"), say: (w) => fs.writeFileSync(st.at("window"), w) };
  fs.writeFileSync(st.at("allow-window"), `#!/bin/sh\n[ -f "${win.file}" ] || exit 1\nprintf '%s\\n' "$@" >> "${win.log}"\ncat "${win.file}"\n`, { mode: 0o755 });
  const { base, headers, post, view, until, oj, say } = await serve(t, { OJ_AI_CLAUDE: st.tool("claude").path, OJ_AI_CODEX: "", OJ_ALLOW_WINDOW: st.at("allow-window") }, "setup-run");
  assert.equal((await post("/api/onboarding/resume", { text: RESUME })).status, 200);
  assert.equal((await view()).busy, null, "handing it in starts nothing");
  await post("/api/onboarding/talk", { action: "go" });
  let v = await until((x) => x.facts > 0 && !x.busy, "the resume is read");
  assert.deepEqual(v.contact, { name: "Mei Lin", email: "mei.lin@example.com" }, "a phone the resume does not have is not offered");
  assert.equal(v.facts, 7, "a fact whose words are not in the resume is not kept");
  assert.equal(st.calls("asker").length, 0, "no questions before the directions are known");
  assert.equal((await post("/api/profile", { visa_status: "f1_student", target_roles: ["data_analytics"], locale: "zh" })).status, 200);
  await post("/api/onboarding/talk", { action: "go" });
  assert.equal(v.ask.target, "extras");
  assert.equal((await say(v, null)).status, 200);
  v = await until((x) => x.ask && x.ask.target.startsWith("experience:"), "the questions are written");
  assert.match(st.calls("asker")[0].input, /weekly sales dashboard/);
  assert.equal(v.ask.ask, "问 Brightline Retail 一");
  // the same question answered twice (two windows): the second one is told that it is gone
  const first = v;
  v = (await say(first, "我做了每周的销售看板，用 SQL 和 Tableau")).body;
  assert.equal((await say(first, "又一次")).status, 409);
  assert.equal(v.ask.ask, "问 Brightline Retail 二");
  // over to the chat: what was answered on the page is covered there; what is answered there is not asked on the page
  let n = oj("interview", "next");
  assert.deepEqual(n.plan.items[0].covered, ["actions", "tools"]);
  assert.equal(oj("interview", "note", "e1", "results").ok, true);
  v = await view();
  assert.equal(v.ask.ask, "问 Brightline Retail 三");
  v = (await say(v, "还整理过库存数据")).body;
  // the first experience is through: its answers are recorded, and what is worth one more question comes before the next one
  v = await until((x) => x.ask?.more, "the further question");
  assert.equal(v.ask.ask, "那 12 家店是怎么用它的？");
  assert.ok(oj("facts", "get").facts.some((f) => f.statement === "我做了每周的销售看板，用 SQL 和 Tableau" && f.org === "Brightline Retail"));
  v = (await say(v, "店长每周一看它来订货")).body;
  st.script({});
  for (let i = 0; i < 12 && v.ask && v.ask.target.includes(":"); i++) { v = (await say(v, i ? null : "负责清洗问卷数据")).body; if (v.waiting) v = await until((x) => !x.waiting, "the next question"); }
  assert.equal(v.ask.target, "skills");
  assert.deepEqual(v.ask.options, ["Tableau", "Power BI"]);
  v = (await say(v, "Tableau")).body;
  assert.equal(v.ask.target, "languages");
  assert.ok(v.ask.options.includes("粤语"));
  // something said earlier is put right in passing: the fact on file changes, no second one appears beside it
  st.script({ corrects: { find: "Volunteer at Food Bank", statement: "Volunteer shift lead at Food Bank, 2023-01 to 2023-06" } });
  v = (await say(v, "中文（母语）。对了，Food Bank 那段我是 shift lead")).body;
  assert.equal(v.ask.target, "motivation");
  v = (await say(v, "我喜欢用数据帮人做决定")).body;
  assert.equal(v.ask, null);
  v = await until((x) => x.base && !x.busy, "the base resume");
  assert.equal(v.failed, null);
  const facts = oj("facts", "get").facts;
  const why = facts.find((f) => f.statement === "我喜欢用数据帮人做决定");
  assert.equal(why.kind, "other");
  assert.equal(facts.filter((f) => f.kind === "language").length, 1);
  assert.deepEqual(facts.filter((f) => /Food Bank,/.test(f.statement)).map((f) => f.statement), ["Volunteer shift lead at Food Bank, 2023-01 to 2023-06"]);
  assert.ok(why.use, "the AI is told what the reason is for");
  assert.equal(oj("doctor").base_resume.mode, "agent");
  assert.ok(st.calls("reviewer").length >= 1, "somebody else reviewed it");
  assert.ok(!st.calls("writer")[0].args.join(" ").includes("Mei"), "nothing of the user's on a command line");
  assert.equal(oj("profile", "get").setup_left.some((x) => ["facts", "stories", "base_resume"].includes(x.key)), false);
  // the voluntary questions and "what is fine with you", in the chat: saved, and never read back
  let left = oj("profile", "get").setup_left.filter((x) => x.ask_in_chat).map((x) => x.key);
  assert.ok(left.includes("voluntary.gender") && left.includes("work_prefs") && left.at(-1) === "prefs");
  const draft = (o) => { const f = path.join(WEB, "..", ".oj", `test-setup-run-${process.pid}.json`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(o)); t.after(() => fs.rmSync(f, { force: true })); return f; };
  assert.equal(oj("profile", "set", draft({ voluntary_answers: { gender: "female" } })).ok, true);
  assert.equal(JSON.stringify(oj("profile", "get")).includes('"female"') && /"voluntary_answers":\{"gender":"female"/.test(JSON.stringify(oj("profile", "get"))), false);
  assert.equal(oj("answers", "set", draft({ key: "work_prefs", accept: ["travel"], said: "偶尔出差" })).code, "not_plain");
  assert.deepEqual(oj("answers", "set", draft({ key: "work_prefs", accept: ["travel", "remote"], said: "出差、远程上班" })).saved, ["travel", "remote"]);
  // the middle of the posted range, the way it is said in a chat (product owner, 2026-12-25)
  assert.equal(oj("answers", "set", draft({ key: "salary", mode: "range", at: 50, said: "按中位数填" })).ok, true);
  assert.deepEqual(oj("answers", "list", "--reveal").items.find((i) => i.key === "salary").salary, { mode: "range", at: 50, fallback: "self" });
  left = oj("profile", "get").setup_left.map((x) => x.key);
  assert.ok(!left.includes("salary") && !left.includes("work_prefs") && !left.includes("voluntary.gender"));

  // the English of a sentence put right in the chat: alone, and together with the sentence; one that says more changes nothing
  const edit = (o) => oj("facts", "edit", draft({ source: "对，就这么写", id: why.id, ...o })), enOf = () => oj("facts", "get").facts.find((f) => f.id === why.id);
  assert.equal(edit({ en: "I like using data to help people decide." }).ok, true);
  assert.equal(enOf().en, "I like using data to help people decide.");
  assert.equal(edit({ en: "I like using data to help 300 people decide." }).code, "bad_en");
  assert.equal(edit({ source: "我喜欢用数据帮店长做决定", statement: "我喜欢用数据帮店长做决定", en: "I like using data to help store managers decide." }).ok, true);
  assert.deepEqual([enOf().statement, enOf().en, enOf().kind], ["我喜欢用数据帮店长做决定", "I like using data to help store managers decide.", "other"]);

  // the apply permission: the first pick in the chat and a lower one are saved; more than now only with the user's own click in the computer's window
  const auth = () => { const p = oj("profile", "get").profile; return [p.apply_auth, p.apply_auth_chosen]; };
  assert.deepEqual(auth(), ["fill", false]);
  assert.equal(oj("profile", "set", draft({ apply_auth: "materials" })).code, "user_only", "not among the other answers");
  assert.equal(oj("profile", "auth", "submit").code, "bad_apply_auth");
  let a = oj("profile", "auth", "materials");
  assert.deepEqual([a.ok, a.apply_auth, a.first_choice], [true, "materials", true]);
  assert.equal(fs.existsSync(win.log), false, "no window for that");
  a = oj("profile", "auth", "fill");
  assert.deepEqual([a.ok, a.code, auth()[0]], [false, "auth_no_window", "materials"], "no window could be shown: as it was");
  assert.match(a.open, /\/settings#apply-auth$/, "and where the user can do it");
  win.say("something else");
  assert.equal(oj("profile", "auth", "fill").code, "auth_no_window", "only the one word is a yes");
  win.say("allow");
  a = oj("profile", "auth", "fill");
  assert.deepEqual([a.ok, a.apply_auth, a.allowed_in_window, auth()[0]], [true, "fill", true, "fill"]);
  assert.match(fs.readFileSync(win.log, "utf8"), /只生成材料[^]*生成材料并填表[^]*不允许/);
  assert.equal(oj("profile", "auth", "materials").ok, true, "less is always fine");
  win.say("deny");
  assert.equal(oj("profile", "auth", "fill").code, "auth_denied");
  win.say("allow");
  assert.equal(oj("profile", "auth", "fill").code, "auth_denied", "not asked again until they give in");
  assert.equal(auth()[0], "materials");
  // all of it is in the AI log, by name
  const log = await (await fetch(`${base}/api/guard/log`, { headers })).json();
  const rows = (log.items ?? log.runs).filter((x) => x.action === "apply_auth");
  assert.deepEqual(rows.filter((x) => x.result === "ok").map((x) => x.part), ["materials", "allowed", "materials"]);
  assert.ok(rows.some((x) => x.why === "auth_denied") && rows.some((x) => x.why === "auth_no_window"));
});

test("a step that fails says why, keeps what was told and is tried again only on the user's word; without an AI the answers are kept word for word", { timeout: 400_000, skip: process.platform === "win32" }, async (t) => {
  const st = stage();
  st.script({ reader: ["quota"] });
  const { post, until, oj, say } = await serve(t, { OJ_AI_CLAUDE: st.tool("claude").path, OJ_AI_CODEX: "" }, "setup-run-b");
  await post("/api/onboarding/resume", { text: RESUME });
  await post("/api/onboarding/talk", { action: "go" });
  let v = await until((x) => x.failed, "it fails");
  assert.deepEqual(v.failed, { job: "read", code: "quota" });
  await post("/api/onboarding/talk", { action: "go" });
  await sleep(500);
  assert.equal(st.calls("reader").length, 1, "not again by itself");
  st.away();
  await post("/api/onboarding/resume", { text: RESUME });
  v = (await post("/api/onboarding/talk", { action: "add", kind: "experience", org: "Brightline Retail", role: "Data Analyst Intern", start: "2025-06", end: "2025-08", did: "做过每周的销售看板\n整理过库存数据" })).body;
  assert.equal(v.tool, null);
  assert.equal(v.facts, 3);
  assert.equal(v.ask.target, "extras");
  v = (await say(v, null)).body;
  assert.match(v.ask.ask, /Brightline Retail/);
  v = (await say(v, "每周一给 12 家店出报表")).body;
  assert.equal(v.facts, 4);
  assert.ok(oj("facts", "get").facts.some((f) => f.statement === "每周一给 12 家店出报表" && f.org === "Brightline Retail" && f.kind === "accomplishment"));
  v = (await post("/api/onboarding/talk", { action: "enough", what: "all" })).body;
  assert.equal(v.plan.complete, true);
  v = await until((x) => x.base, "a resume as the facts say it");
});

test("stop all AI: nothing is written after it; words that could not be recorded stay as they were said; a plan to leave is not kept", { timeout: 400_000, skip: process.platform === "win32" }, async (t) => {
  const st = stage();
  st.script({ recorder: ["misquote"], writer: ["hold"] });
  const { post, until, oj, say } = await serve(t, { OJ_AI_CLAUDE: st.tool("claude").path, OJ_AI_CODEX: "" }, "setup-run-c");
  assert.equal((await post("/api/profile", { target_roles: ["data_analytics"], locale: "zh" })).status, 200);
  await post("/api/onboarding/talk", { action: "add", kind: "experience", org: "Brightline Retail", role: "Data Analyst Intern", start: "2025-06", end: "2025-08", did: "做过每周的销售看板" });
  let v = await until((x) => x.ask?.target === "extras", "the first question"), r = await say(v, "没有新的。我打算干一年就回国");
  assert.equal(r.body.left_out, true);
  v = await until((x) => x.recording === 0 && !x.busy, "the answer is recorded");
  const all = JSON.stringify(oj("facts", "get"));
  assert.ok(all.includes("没有新的") && !all.includes("回国"), "kept in the user's words, without the plan");
  await post("/api/onboarding/talk", { action: "enough", what: "all" });
  await until((x) => x.busy?.job === "base", "the base resume is being written");
  assert.equal((await post("/api/guard/stop", {})).status, 200);
  st.go();
  v = await until((x) => !x.busy, "it ends");
  assert.equal(v.failed.code, "stopped");
  await sleep(1000);
  assert.equal(v.base, false, "no resume was written after the stop");
  assert.equal((await until((x) => !x.busy, "still")).base, false);
});
