// Two walls against a future change that goes round the guard (docs/specs/AI底线.md 4.0):
//   1. Server code may reach the network or start a process only in the files named below. A new fetch, socket or process
//      anywhere else fails this test, so it cannot be merged unnoticed. (Browser files, marked "use client", may call
//      this app's own pages with fetch: they cannot reach another computer with the user's data in the server's name.)
//   2. Every command the agent route knows is in the guard's list (lib/guard/agent-commands.ts), and every command in the
//      list is in the route. A command added to one and not the other fails here.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const WEB = path.join(import.meta.dirname, "..");
const SRC = path.join(WEB, "src");

const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : [path.join(dir, e.name)]));

// The ways to reach the network or start a process that are looked for: the plain call, the same through globalThis / global /
// self / window or a bracket, a copy of it (`const f = fetch`), the built-in modules in every spelling (import, require, dynamic
// import with any quote or a template string, process.binding), undici, and workers. Text assembled at run time ("ht" + "tp") is
// not found: a reviewer reading the diff has to catch that; the README says so.
const Q = "[\"'`]";
export const PATTERNS = {
  fetch: new RegExp(`(?<![\\w.])fetch\\s*[(,;)=]|(?:globalThis|global|self|window|this)\\s*(?:\\.\\s*fetch|\\[\\s*${Q}fetch${Q}\\s*\\])|\\bundici\\b|\\bnode-fetch\\b|\\baxios\\b|\\bgot\\s*\\(|\\bsuperagent\\b`),
  http: new RegExp(`(?:\\bfrom\\s*|\\bimport\\s*\\(?\\s*|\\brequire\\s*\\(\\s*)${Q}(?:node:)?(?:http|https|http2|net|dgram|tls|dns|dns/promises|undici|inspector)${Q}|process\\s*\\.\\s*binding\\s*\\(|\\bWorker\\s*\\(`),
  process: new RegExp(`(?:\\bfrom\\s*|\\bimport\\s*\\(?\\s*|\\brequire\\s*\\(\\s*)${Q}(?:node:)?(?:child_process|worker_threads|cluster|vm)${Q}|(?<![\\w.])(?:spawn|spawnSync|execFile|execFileSync|execSync|fork)\\s*\\(|process\\s*\\.\\s*(?:binding|dlopen)\\s*\\(`),
  socket: /XMLHttpRequest|new\s+WebSocket\s*\(|new\s+EventSource\s*\(|navigator\.sendBeacon/,
};

// The files that may, and for what. Each line says why.
const ALLOWED = {
  "src/lib/guard/outbound.ts": ["fetch"],                       // the one door out
  "src/lib/guard/core.ts": ["process"],                         // chflags / stat on the log file; kills a registered process
  "src/lib/guard/procs.ts": ["process"],                        // `ps` (start time of a registered process); kills left-overs of a killed app by pid + start time
  "src/lib/ai-cli.ts": ["process"],                             // the one place the user's AI tool is started (startAi): only for a run the guard began, and every program is handed to the guard's child() at once (the test below)
  "src/lib/page-read.ts": ["http"],                            // only net.isIP, to refuse private addresses; the request itself goes through outbound
  "src/lib/refresh.ts": ["process"],                            // runs the job pipeline (pipeline/run.py): downloads jobs, sends nothing of the user's
  "src/lib/refresh-core.mjs": ["process"],
  "src/lib/mail-auto-core.ts": ["process"],                      // starts the daily email check's runner (registered with the guard's child(); the runner itself, outside the project, is the only thing that starts the AI tool and reads the stop marker), launchctl, `ps` through the runner's own helpers
  "src/lib/extra-read.mjs": ["fetch"],                          // the big-company reader, in a child process (Node 20 cannot load outbound.ts there): the parent checks the host first (preflight, "public-data"), registers the process with the guard, one host, no redirect, GET only
  "src/lib/extra-fill.ts": ["process"],                         // asks `python --version` (no network); the reader itself is started by extra.ts
  "src/lib/extra.ts": ["process"],                              // starts the reader as a child process; extra-fill.ts registers it with the guard (stop ends it)
  "src/lib/old-resume.ts": ["process"],                         // reads the text out of the user's uploaded PDF on this computer (macOS PDFKit through osascript, or pdftotext): no network, PATH only in its environment, 20 s limit
  "src/lib/auth-window.ts": ["process"],                        // the small window that asks the user before the AI may do more (macOS osascript, `display dialog`): no network, PATH only in its environment, closes itself after 90 s
  "src/lib/labels.ts": ["fetch"],                               // browser code: the page's own calls to this app
};

test("only the listed files fetch, open sockets or start processes", () => {
  const hits = [];
  for (const f of files(SRC)) {
    if (!/\.(ts|tsx|mjs|js)$/.test(f)) continue;
    const name = path.relative(WEB, f).split(path.sep).join("/");
    const text = fs.readFileSync(f, "utf8");
    const client = /^\s*["']use client["']/.test(text);
    for (const [kind, re] of Object.entries(PATTERNS)) {
      if (!re.test(text)) continue;
      if (client && kind === "fetch") continue;
      if ((ALLOWED[name] ?? []).includes(kind)) continue;
      hits.push(`${name}: ${kind}`);
    }
  }
  assert.deepEqual(hits, [], "send it through lib/guard/outbound.ts (network) or the guard's child() (processes), or name the file in ALLOWED with the reason");
});

test("the scanner finds the ways round: globalThis.fetch, undici, dynamic import of a network module, require, a copy of fetch, a worker", () => {
  const found = (kind, code) => assert.ok(PATTERNS[kind].test(code), `${kind}: ${code}`);
  const quiet = (code) => { for (const [k, re] of Object.entries(PATTERNS)) assert.ok(!re.test(code), `${k} should not match: ${code}`); };
  found("fetch", "await globalThis.fetch(url)");
  found("fetch", "const f = globalThis['fetch']; f(url)");
  found("fetch", "global.fetch(u)");
  found("fetch", "const f = fetch;");
  found("fetch", "const f = [fetch, x]");
  found("fetch", "self . fetch(u)");
  found("fetch", "import { request } from 'undici'");
  found("fetch", "const { fetch } = require(\"undici\")");
  found("fetch", "import axios from 'axios'");
  found("fetch", "fetch (u)");
  found("http", "const h = await import('https')");
  found("http", "const h = await import(\"node:http\")");
  found("http", "const h = await import(`node:net`)");
  found("http", "require('node:tls')");
  found("http", "import dns from 'node:dns/promises'");
  found("http", "process.binding('tcp_wrap')");
  found("http", "new Worker(file)");
  found("process", "const cp = await import('node:child_process')");
  found("process", "import('worker_threads')");
  found("process", "execFileSync('ls')");
  found("process", "process.dlopen(m, f)");
  found("socket", "new WebSocket(u)");
  quiet("const m = /a/.exec(text); db.exec(sql); const x = await q(`select 1`)");
  quiet("// the fetching of rows, and the network of friends");
  quiet("import { createGuard } from './core.ts'; const url = new URL(u);");
});

test("the allowed files really use what they are allowed (the list does not keep rights nobody needs)", () => {
  for (const [name, kinds] of Object.entries(ALLOWED)) {
    const text = fs.readFileSync(path.join(WEB, name), "utf8");
    for (const k of kinds) assert.ok(PATTERNS[k].test(text), `${name} no longer uses ${k}: take it off the list`);
  }
});

test("the page's own AI (\"Tailor materials\"): started only for a run the guard began, every program is the guard's to end, every write is a commit", () => {
  const src = (f) => fs.readFileSync(path.join(SRC, "lib", f), "utf8");
  const cli = src("ai-cli.ts"), run = src("tailor-run.ts");
  // one function starts a program, and hands it to the guard on the line after it is started
  assert.equal((cli.match(/(?<![\w.])spawn\(/g) ?? []).length, 2, "the two spellings (Windows or not) inside startAi");
  assert.match(cli, /spawn\("\/bin\/sh",[^\n]*\n\s*child = c;\n\s*live\.children\.add\(c\);\n\s*o\.guard\.child\(c\);/);
  assert.doesNotMatch(cli, /guard\?\./, "the guard is not optional");
  // the variables, the words for who pays and how the tool says it are the guard's own (lib/guard/ai-launch.ts)
  for (const name of ["aiEnv", "claudeBillingArgs", "codexBillingArgs", "claudeInitBilling", "codexLoginBilling"]) assert.match(cli, new RegExp(`\\b${name}\\(`), name);
  assert.match(cli, /const opts = \{ cwd: dir, env: minimalEnv\(o\.env \?\? process\.env, o\.tool\.path\)/, "the program gets the short list, never the app's own variables as they are");
  assert.match(cli, /export function minimalEnv\([^)]*\)[^{]*\{\s*(?:\/\/[^\n]*\n\s*)*const out = aiEnv\(env\);/);
  // the run: begin (kind and job, so that a stop of all writing or of one job covers it), child, who pays, end; and no write but through commit
  assert.match(run, /guard\.begin\(\{ actor: "background_ai", action: "tailor", subject: `card:\$\{t\.card_id\}`, tool: tool\.id, kind: "tailor", card: t\.card_id/);
  assert.match(run, /guard: \{ apiAllowed: await guard\.apiAllowed\(\), child: \(p\) => guard\.child\(run\.runId, p\), billing: \(seen\) => guard\.billingSeen\(run\.runId, seen\), used: \(u\) => \{ used = u; \} \}/);
  assert.match(run, /if \(await guard\.step\(run\.runId, \{[^\n]*\}\)\) return;\n\s*unlogged = true;\n\s*throw new Failed\("other"\);/, "a step that cannot be logged ends the run");
  assert.equal((run.match(/guard\.step\(/g) ?? []).length, 1, "one place writes the steps");
  // (a run that did not end well hands its error words and what it asked to the guard, which keeps only what is not personal: fail-note.ts)
  assert.match(run, /finally \{\s*off\(\);\s*if \(t\.guard\) await guard\.end\(t\.guard\.runId, \{ \.\.\.end, \.\.\.\(end\.status === "ok" \? \{\} : \{ detail, asked \}\) \}\);/);
  const keep = run.slice(run.indexOf("async function keep("), run.indexOf("const STEP_WORDS"));
  assert.match(keep, /guard\.commit\(run\.runId, run\.epoch, write,/);
  assert.equal((keep.match(/\b(?:one|q)\(/g) ?? []).length, 1, "one statement in keep");
  assert.match(keep, /await store\(\(\) => one\(`update tasks set auto_step/, "and it is inside the commit");
  assert.match(keep, /taskSubmit\(t\.user_id, t\.id, what\.result, t\.run, what\.from, store\)/, "the hand-in writes through the same commit");
  // lib/agent.ts: with a store handed in, both writes of a hand-in go through it
  const agent = src("agent.ts"), submit = agent.slice(agent.indexOf("export async function taskSubmit("), agent.indexOf("return ok({ kept: \"pack\""));
  assert.equal((submit.match(/refuse\(t, [^)]*\)/g) ?? []).every((c) => /, store\)$/.test(c)), true, "every refusal");
  assert.match(submit, /const kept = await store\(\(\) => one</);
  // three places put a task in line: the user's "Tailor materials", the user's "Continue", and the start of the app (what was being
  // written when it closed). Before anything in line is started, what a stop covers is paused: after a stop nothing goes on by itself
  assert.equal((run.match(/set auto_state = 'queued'/g) ?? []).length, 3, "a new place that puts a task in line: is it the user's press?");
  assert.match(run, /await guard\.ready\(\);\s*await afterRestart\(\);\s*await pauseStopped\(\);\s*while \(queue\.running\.size < AT_ONCE\)/);
  assert.match(run, /guard\.onStop\("tailor", pauseStopped\);/);
});

test("what only the user does, on the page: those addresses answer 403 to anything else (a command of the user's AI, a script)", () => {
  const route = (r) => fs.readFileSync(path.join(SRC, "app", r), "utf8");
  // the whole address
  // (api/cards/[id]/resume: the user's own wording of a resume line, which also answers "is this line still right"; api/resume: the base
  // resume made again from the facts. Both were open in the first round: QA wrote a line through the first without the page)
  for (const r of ["api/cards/[id]/confirm/route.ts", "api/resume/confirm/route.ts", "api/facts/route.ts", "api/cards/tailor-all/route.ts", "api/cards/[id]/resume/route.ts", "api/resume/route.ts"])
    assert.match(route(r), /export async function POST\(req: Request[^)]*\) \{\n(?:\s*\/\/[^\n]*\n)*\s*const no = pageOnly\(req\);[^\n]*\n\s*if \(no\) return no;/, `${r}: before anything is read`);
  // some of its actions: starting the AI, letting it go on, the saved list, the pack made again from the facts and the form's answers
  // written again (pausing is open to anybody: stopping is never refused)
  assert.match(route("api/cards/[id]/route.ts"), /const PAGE_ONLY = \["tailor", "takeover", "undo_applied", "resume", "save", "unsave", "retry", "answers", "unskip"\];/);
  assert.match(route("api/cards/[id]/route.ts"), /if \(PAGE_ONLY\.includes\(body\.action \?\? ""\)\) \{ const no = pageOnly\(req\); if \(no\) return no; \}/);
  assert.match(route("api/cards/route.ts"), /if \(b\?\.action !== undefined\) \{ const no = pageOnly\(req\); if \(no\) return no; \}/);
  assert.match(route("api/add/route.ts"), /if \(!b\.preview\) \{ const no = pageOnly\(req\); if \(no\) return no; \}/);
  assert.match(route("api/cards/tailoring/route.ts"), /pause_all"\) return [^\n]*\n[^\n]*resume_all[^\n]*\n\s*const no = pageOnly\(req\);/);
  // the big-company switch (on, off with the jobs it removes, "not today"): the user's own choice. Its Origin check stays, and the page's cookie is asked for too, before the body is read
  assert.match(route("api/refresh/extra/route.ts"), /export async function POST\(req: Request\) \{\n\s*if \(!isOwnPage\(req\)\) return [^\n]*\n\s*const no = pageOnly\(req\);\n\s*if \(no\) return no;\n\s*const b = /);
});

test("every address of the app that takes a POST is one of: the user's on the page, the AI's door, the guard's or the extension's own, or named here as still open", () => {
  // A new address fails here until somebody says which it is. "open": answers any caller on this computer; what each does is beside it.
  // The ones marked (waits) change what the user decided or wrote and wait for the guard line to say how they are closed.
  const OPEN = {
    "api/ai/route.ts": "which AI tool the page starts (waits)",
    "api/profile/route.ts": "the profile (waits)",
    "api/lang/route.ts": "the page's language",
    "api/events/route.ts": "what was pressed, for the user's own counts on this computer",
    "api/feed/route.ts": "retired: answers 410, changes nothing",
    "api/tasks/route.ts": "\"hand it to your AI\": a task for the chat AI (waits)",
    "api/track/ask/route.ts": "\"did you apply?\" answered (waits, with applied)",
    "api/track/cards/[id]/route.ts": "an application's progress and notes (waits, with applied)",
    "api/track/updates/[id]/route.ts": "an update from the email check accepted or not (waits, with applied)",
    "api/dev/tools/route.ts": "developer tools, off unless OJ_DEV_TOOLS=1",
  };
  const OWN = /^api\/(?:agent|guard|ext)\//;   // x-oj-token and the guard's commands; the guard's own checks; the extension's token
  const all = fs.readdirSync(path.join(SRC, "app", "api"), { recursive: true }).map((f) => `api/${String(f).split(path.sep).join("/")}`).filter((f) => f.endsWith("/route.ts"));
  const posts = all.filter((f) => /export async function (?:POST|PUT|PATCH|DELETE)\b/.test(fs.readFileSync(path.join(SRC, "app", f), "utf8")));
  assert.ok(posts.length >= 20, "the addresses were found");
  const unknown = posts.filter((f) => !OWN.test(f) && !(f in OPEN) && !/\bpageOnly\(req\)/.test(fs.readFileSync(path.join(SRC, "app", f), "utf8")));
  assert.deepEqual(unknown, [], "neither the user's on the page (pageOnly) nor named as open");
  assert.deepEqual(Object.keys(OPEN).filter((f) => !posts.includes(f)), [], "named as open, but gone");
  // of the job's own address, what is still open besides stopping (pause, undo): the marks the chat AI can set through its own door too
  const card = fs.readFileSync(path.join(SRC, "app", "api/cards/[id]/route.ts"), "utf8");
  const actions = [...card.matchAll(/^\s{4}case "([a-z_]+)":/gm)].map((m) => m[1]), closed = JSON.parse(card.match(/const PAGE_ONLY = (\[[^\]]+\]);/)[1]);
  assert.deepEqual(actions.filter((a) => !closed.includes(a)).sort(), ["applied", "apply_click", "pause", "reasons", "remove", "restore", "skip", "unapplied", "undo", "want"]);
});

test("every agent command is in the guard's list and the other way round", () => {
  const route = fs.readFileSync(path.join(SRC, "app/api/agent/[...cmd]/route.ts"), "utf8");
  const inRoute = new Set([...route.matchAll(/case "((?:GET|POST) [^"]+)":/g)].map((m) => m[1]));
  const list = fs.readFileSync(path.join(SRC, "lib/guard/agent-commands.ts"), "utf8");
  const inList = new Set([...list.matchAll(/^  "((?:GET|POST) [^"]+)":/gm)].map((m) => m[1]));
  assert.ok(inRoute.size >= 10, "the route's commands were found");
  assert.deepEqual([...inRoute].filter((k) => !inList.has(k)).sort(), [], "in the route, not in the guard's list");
  assert.deepEqual([...inList].filter((k) => !inRoute.has(k)).sort(), [], "in the guard's list, not in the route");
});

test("the task of a job number is looked up (and made) only inside a command, after the guard has begun: the write is then in the log and can be taken back", () => {
  const route = fs.readFileSync(path.join(SRC, "app/api/agent/[...cmd]/route.ts"), "utf8");
  const calls = [...route.matchAll(/taskIdForCard\(/g)].length;
  assert.equal(calls, 1, "one call, inside taskOf");
  assert.match(route, /const taskOf = async \(\) => taskNo \?\? \(cardNo \? await taskIdForCard\(/);
  assert.doesNotMatch(route, /const taskNo = [^;]*await taskIdForCard/, "not before runCommand");
  // and the handlers go through taskOf inside runCommand
  assert.match(route, /case "GET task":[^\n]*runCommand\(key, c, async \(\) => \{ const t = await taskOf\(\)/);
  assert.match(route, /case "POST task":[^\n]*runCommand\(key, c, async \(\) => \{ const t = await taskOf\(\)/);
});

test("every route that saves text refuses what is shaped like a credential", () => {
  // the routes that take text from the user or from the user's AI
  const need = ["api/add/route.ts", "api/facts/route.ts", "api/profile/route.ts", "api/cards/[id]/resume/route.ts", "api/track/cards/[id]/route.ts", "api/agent/[...cmd]/route.ts"];
  for (const r of need) assert.match(fs.readFileSync(path.join(SRC, "app", r), "utf8"), /refuseKeys\(/, r);
});

test("the big-company reader: its one network call is the default of fetchFn in makeNet, and every place that starts it or asks the source goes through preflight", () => {
  const reader = fs.readFileSync(path.join(SRC, "lib/extra-read.mjs"), "utf8");
  assert.equal([...reader.matchAll(/globalThis\s*\.\s*fetch|\bglobal\.fetch|\bundici\b|\baxios\b/g)].length, 1, "one place names the real fetch: the default of fetchFn");
  assert.match(reader, /fetchFn = globalThis\.fetch/);
  assert.equal([...reader.matchAll(/(?<![\w.])fetch\s*\(/g)].length, 0, "no other direct call");
  const fill = fs.readFileSync(path.join(SRC, "lib/extra-fill.ts"), "utf8");
  assert.equal([...fill.matchAll(/(?<![\w.])peekExtra\(/g)].length, 1, "the list file is asked for in one place (peek), which goes through preflight");
  assert.match(fill, /async function peek\(\)[\s\S]{0,400}preflight\)\("public-data"/);
  assert.match(fill, /readOnce\([\s\S]{0,40}/);
  // nothing else may import the reader's network functions
  for (const f of files(SRC)) {
    if (!/\.(ts|tsx|mjs)$/.test(f)) continue;
    const name = path.relative(WEB, f).split(path.sep).join("/");
    if (["src/lib/extra-fill.ts", "src/lib/extra.ts", "src/lib/extra-read.mjs", "src/lib/extra-read-main.mjs"].includes(name)) continue;
    assert.ok(!/(?:peekExtra|readExtra|makeNet)\b/.test(fs.readFileSync(f, "utf8")), `${name} reaches the source without going through extra-fill.ts`);
  }
});
