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
  "src/lib/page-read.ts": ["http"],                            // only net.isIP, to refuse private addresses; the request itself goes through outbound
  "src/lib/refresh.ts": ["process"],                            // runs the job pipeline (pipeline/run.py): downloads jobs, sends nothing of the user's
  "src/lib/refresh-core.mjs": ["process"],
  "src/lib/extra-read.mjs": ["fetch"],                          // the big-company reader, in a child process (Node 20 cannot load outbound.ts there): the parent checks the host first (preflight, "public-data"), registers the process with the guard, one host, no redirect, GET only
  "src/lib/extra-fill.ts": ["process"],                         // asks `python --version` (no network); the reader itself is started by extra.ts
  "src/lib/extra.ts": ["process"],                              // starts the reader as a child process; extra-fill.ts registers it with the guard (stop ends it)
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
