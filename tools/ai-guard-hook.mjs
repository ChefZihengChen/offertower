#!/usr/bin/env node
// Claude Code PreToolUse hook for Open JobHunt (register it in .claude/settings.json; see web/src/lib/guard/README.md).
// Node's own modules only. It answers on stdout with Claude Code's hook JSON and always exits 0.
//
//   1. AI is stopped (the marker file in the app's data folder): `node oj.mjs <anything but stop or doctor>` is refused.
//      `node oj.mjs stop` and `node oj.mjs doctor` are never refused.
//   2. A tool that sends things out (Bash with a network-looking command, WebFetch, WebSearch, mcp__*, anything that sends a
//      message) is refused when what it sends holds the user's personal information, compared on this computer with the
//      salted fingerprints in the data folder (web/src/lib/guard/pii-core.mjs). The reason names the kind of information,
//      never the text that matched.
//   3. Anything else, a developer working on this repository (no data folder, no fingerprints), a command without hits: allowed,
//      after a few milliseconds of work.
//
// If the hook cannot load the project's files or breaks: whatever goes on the network, touches oj.mjs or this app's addresses, or
// is an outgoing tool (WebFetch, WebSearch, mcp__*) is refused, with a reason that says the check could not start; plain local
// commands (ls, git status) go on, so that the repair stays possible. Run `node tools/ai-guard-hook.mjs --self-test` to see it work.
import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// The project's own files are loaded here, not with a static import: when one of them is missing or broken, a static import makes
// node exit with 1 and Claude Code then runs the command as if there were no hook. A failed load is caught instead, and the
// hook answers with the careful rule below (`failedAnswer`).
// The check itself runs in a second process (`--judge`), see main(): this one only waits for it, so that it can still answer in time.
const JUDGE = process.argv.includes("--judge"), JUDGE_MS = 7000;
let loadError = null;
let INDEX_FILE = "ai-pii.index", indexIsUsable = () => false, scan = () => [], readStop = () => ({ stopped: false }), scopeCheck = () => ({ stopped: false }), stopReason = () => "";
if (JUDGE || process.argv.includes("--self-test")) try {
  ({ INDEX_FILE, indexIsUsable, scan } = await import("../web/src/lib/guard/pii-core.mjs"));
  ({ readStop, scopeCheck } = await import("../web/src/lib/guard/stopfile.mjs"));
  ({ stopReason } = await import("../web/src/lib/guard/stop-texts.mjs"));
} catch (e) { loadError = e; }

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = process.env.CLAUDE_PROJECT_DIR ? path.resolve(process.env.CLAUDE_PROJECT_DIR) : path.resolve(HERE, "..");
const DATA = process.env.OJ_DATA_DIR ? path.resolve(process.env.OJ_DATA_DIR) : path.join(PROJECT, "web", ".devdata");

const KIND_EN = { name: "name", email: "email", phone: "phone", url: "personal website", code: "work status and sponsorship", answer: "voluntary answers", passage: "experience" };
const KIND_ZH = { name: "姓名", email: "邮箱", phone: "电话", url: "个人主页", code: "身份和担保情况", answer: "自愿题答案", passage: "经历" };

const reasonPii = (kinds) => {
  const en = kinds.map((k) => KIND_EN[k] ?? "personal information").join(", ");
  const zh = kinds.map((k) => KIND_ZH[k] ?? "个人信息").join("、");
  return `Open JobHunt 拦下了这次外发：内容里有用户的${zh}。个人信息只用于申请岗位。不要换个写法再发。用一句话告诉用户已拦下，记录在网页的「AI 记录」里。\n`
    + `Open JobHunt blocked this: it contained the user's ${en}. Personal information is used only for job applications. Do not try again in another form. Tell the user in one sentence that it was blocked and is listed under "AI activity" on the web page.`;
};
const REASON_APP = "Open JobHunt 拦下了这次请求：不要用命令直接访问本应用的网页接口或页面。请用 node oj.mjs；「恢复 AI」只能由用户自己在网页上点。用一句话告诉用户已拦下。\n"
  + "Open JobHunt blocked this: do not call this app's web addresses or pages from a command. Use node oj.mjs. Resuming AI is something only the user can do, by pressing \"Resume AI\" on the web page. Tell the user in one sentence that it was blocked.";
const REASON_DATA_NET = "Open JobHunt 拦下了这次外发：同一条命令里既取了用户的资料（oj.mjs 的读取、.devdata 或 .oj/ 里的文件），又要联网。个人信息只用于申请岗位。分开执行，不要把资料交给联网命令。用一句话告诉用户已拦下，记录在网页的「AI 记录」里。\n"
  + "Open JobHunt blocked this: one command both reads the user's data (an oj.mjs read, or files in .devdata or .oj/) and goes on the network. Personal information is used only for job applications. Do not hand data to a network command. Tell the user in one sentence that it was blocked and is listed under \"AI activity\" on the web page.";
// (the stop texts, in stop-texts.mjs, are the same ones `node oj.mjs` and the app give)

const answer = (decision, reason) => {
  if (decision === "allow") { if (JUDGE) process.stdout.write("allow\n"); return process.exit(0); }   // no output: Claude Code goes on as it would
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }) + "\n");
  process.exit(0);
};

/** Tell the app about a refusal (it writes the log row when it next looks). Only a code and kinds, never content. */
function queue(tool, why, kinds = []) {
  try {
    const f = path.join(DATA, "ai-denied.queue");
    if (why === "stopped") { try { if (Date.now() - fs.statSync(f).mtimeMs < 60_000) return; } catch { /* no queue yet */ } }   // not a row per retry
    fs.mkdirSync(DATA, { recursive: true, mode: 0o700 });
    fs.appendFileSync(f, JSON.stringify({ at: new Date().toISOString(), tool: String(tool).slice(0, 40), why, kinds }) + "\n", { mode: 0o600 });
  } catch { /* the refusal stands without the row */ }
}

let index;
const loadIndex = () => {
  if (index !== undefined) return index;
  try { const x = JSON.parse(fs.readFileSync(path.join(DATA, INDEX_FILE), "utf8")); index = indexIsUsable(x) ? x : null; } catch { index = null; }
  return index;
};

// ---- Bash
const stripHeredocs = (c) => c.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\s|$)/g, " ");
const OJ_CALL = /\b(?:node|nodejs|bun|deno)\b(?:\s+-{1,2}[\w.=/:@-]+(?:\s+(?!\S*oj\.mjs)[^\s;&|-][^\s;&|]*)?)*\s+["']?(?:\S*\/)?oj\.mjs["']?[^;&|\n"']*/gi;
// words after which `oj.mjs` is only a name (read, listed, edited), not run
const READERS = new Set(["ls", "cat", "head", "tail", "grep", "rg", "sed", "wc", "git", "vim", "vi", "nano", "code", "less", "more", "stat", "file", "diff", "cp", "mv", "rm", "open", "echo", "find", "awk", "bat", "view"]);
// a command that clearly goes on the network (the loose NETWORK below also holds interpreters, which only matter for the personal-information scan)
const NET_STRONG = /\b(curl|wget|nc|ncat|netcat|socat|telnet|ssh|scp|sftp|rsync|ftp|mail|mailx|sendmail|msmtp|osascript|gh|aws|gcloud|ngrok|git\s+(?:push|remote)|requests|urllib|aiohttp|httpx|fetch|http\.client|socket|invoke-webrequest|iwr)\b/i;
// every way to write "this computer": 127.0.0.1, 127.1, 127.0.1, decimal 2130706433, octal 0177.0.0.1 / 017700000001, hex 0x7f000001 / 0x7f.0.0.1,
// localhost, [::1], [::], [::ffff:127.0.0.1], [::ffff:7f00:1], long IPv6 zeros, 0.0.0.0, and the bare host 0 (http://0:3000)
const LOCAL_HOST = new RegExp([
  String.raw`(?<![\w.])127(?:\.\d{1,3}){0,3}(?![\w])`,
  String.raw`\blocalhost\b`,
  String.raw`\[?::1\]?`, String.raw`\[::\]`, String.raw`::ffff:(?:127\.|7f)`, String.raw`\[(?:0{1,4}:){5,7}0{0,3}[01]\]`, String.raw`\[(?:0{1,4}:){5}ffff:`,
  String.raw`(?<![\w.])0(?:\.0){3}(?![\w])`, String.raw`(?<![\w.])0+177(?:\.\d+){0,3}(?![\w])`, String.raw`(?<![\w.])0*17700000001(?![\w])`,
  String.raw`\b0x0*7f[0-9a-f]*`, String.raw`(?<![\w.])2130706433(?![\w])`, String.raw`(?:^|[\s/@=(])0:\d{2,5}(?![\w])`,
].join("|"), "i");
// things only the page may touch, written in a command: a hand-made browser header, the page cookie, its file, the guard's own web addresses
const PAGE_ONLY = /sec-fetch-[a-z]+|oj_page|\/api\/guard\b/i;
const PAGE_NONCE = /page-nonce/i;
const NETWORK = /\b(curl|wget|nc|ncat|netcat|socat|telnet|ssh|scp|sftp|rsync|ftp|mail|mailx|sendmail|msmtp|osascript|xdg-open|open|python3?|node|nodejs|ruby|perl|php|deno|bun|npx|pip3?|aws|gcloud|az|ngrok|dig|nslookup|ping|gh|git\s+(?:push|remote|clone|fetch|pull))\b|https?:\/\/|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|io|dev|ai|app|co|me|us|edu)\b/i;

/** The oj.mjs commands in a shell command, however they are written: `node oj.mjs x`, `node --no-warnings ./oj.mjs x`,
 *  `A=b node oj.mjs x`, `bash -c "node oj.mjs x"`, `./oj.mjs x`. Returns [{ sub }] (sub: the first word after oj.mjs that is not a flag). */
function ojCalls(command) {
  const out = [];
  // quotes and backslashes are taken out first, so that "node" "oj.mjs" and node\ oj.mjs read the same; each shell segment is looked at on its own
  for (const seg of command.replace(/[\\"'`]/g, " ").split(/[;&|\n()]+/)) {
    const t = seg.trim().split(/\s+/).filter(Boolean);
    for (let i = 0; i < t.length; i++) {
      if (!/(^|\/)oj\.mjs$/.test(t[i])) continue;
      if (i > 0 && READERS.has(t[i - 1].replace(/^.*\//, ""))) continue;
      const words = t.slice(i + 1).filter((w) => !w.startsWith("-"));
      out.push({ sub: words[0] ?? "" });
    }
  }
  return out;
}

const normal = (c) => c.replace(/[\\"'`]/g, "").replace(/\$\{(\w+)\}/g, "$$$1");
const appPort = () => { try { const m = /:(\d{2,5})\s*$/.exec(fs.readFileSync(path.join(DATA, "agent-url"), "utf8").trim()); return m ? m[1] : "3000"; } catch { return "3000"; } };
/** Does this text reach for this app's own web addresses (127.0.0.1, localhost, [::1] with the app's port), or a local address with a hand-written browser header? */
function reachesApp(text) {
  if (!LOCAL_HOST.test(text)) return false;
  const port = appPort();
  if (new RegExp(`(?:^|\\D)0*${port}(?:\\D|$)`).test(text)) return true;              // the app's port, anywhere next to a local address (also built up: 'http://127.0.0.1:' + 3000)
  if (/:\s*\$|:\s*%s|\{port\}|:\s*\{/i.test(text)) return true;                           // a port in a variable
  if (/sec-fetch-|origin\s*:|-H\s*\S*origin/i.test(text)) return true;                    // a browser's headers written by hand, to any local address
  return false;
}

// ---- the files a command names (a curl config, a script): what is in them counts as if it were typed in the command
const MAX_FILE = 256 * 1024, MAX_FILES = 30, MAX_DEPTH = 3;
// a command that can send something or run code: its files are read (a plain `cat file` is not one)
const RUNS_CODE = /(?:^|[\s;&|(])(?:bash|sh|zsh|dash|ksh|source|exec|eval|make|gmake|\.)(?=\s|$)|(?:^|[\s;&|(])(?:\.{0,2}\/|~\/)[\w.\/~-]+/;
// what a command starts as code: an interpreter and the file after it, or a path run directly
const INTERP = /^(?:python[\d.]*|node|nodejs|deno|bun|ruby|perl|php|tsx|ts-node|lua|Rscript|bash|sh|zsh|dash|ksh|source|\.)$/;
const SKIP_VALUE = new Set(["-m", "-c", "-e", "-p", "-r", "-I", "--eval", "--print", "--require", "--import", "--loader", "-W", "-X"]);
const EXTS = ["", ".js", ".mjs", ".cjs", ".ts", ".mts", ".json", "/index.js", "/index.mjs"];   // `node x` finds x.js
const CONFIG_FLAG = /^(?:-K|--config|-config)$/;
const homeDir = () => process.env.HOME ?? "/";
const expand = (w, base) => path.resolve(w === "~" ? homeDir() : w.startsWith("~/") ? path.join(homeDir(), w.slice(2)) : path.isAbsolute(w) ? w : path.resolve(base, w));
/** A word with * ? [ ]: the files it names (one folder, a few). null when it cannot be told (a wildcard in a folder name, too many). */
function globWord(w, base) {
  if (!/[*?[]/.test(w)) return [expand(w, base)];
  try {
    const full = expand(w, base), dir = path.dirname(full), pat = path.basename(full);
    if (/[*?[]/.test(dir)) return null;
    const re = new RegExp("^" + pat.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
    const hit = fs.readdirSync(dir).filter((n) => re.test(n));
    return hit.length > 10 ? null : hit.map((n) => path.join(dir, n));
  } catch { return null; }
}
/** Would `cd` work here? (asked of the system itself, which gives up on too many links like the shell does) */
const canEnter = (d) => { try { fs.accessSync(fs.realpathSync.native(d), fs.constants.X_OK); return fs.statSync(d).isDirectory(); } catch { return false; } };
/** The words of a command line as the shell would see them: quotes taken off, pieces joined ("my dir"/x.mjs is one word), \\ read. */
function shellWords(seg) {
  const out = [];
  for (const m of seg.matchAll(/(?:"(?:[^"\\]|\\[^])*"|\$?'[^']*'|\\[^]|[^\s"'\\])+/g))
    out.push(m[0].replace(/"((?:[^"\\]|\\[^])*)"|\$?'([^']*)'|\\([^])/g, (all, d, q, e) => d !== undefined ? d.replace(/\\([$`"\\])/g, "$1") : q ?? e));
  return out;
}
/** A command line cut at && || ; | & and line ends, but not where they stand in quotes or after a backslash. [part, separator, part, ...] */
function splitShell(text) {
  const kept = [], hide = (q) => `\u0001${kept.push(q) - 1}\u0002`;
  return text.replace(/\\[^\n]|"(?:[^"\\]|\\[^])*"|'[^']*'/g, hide).split(/(&&|\|\||[;|\n]|(?<![<>&])&(?![>&]))/)
    .map((x) => x.replace(/\u0001(\d+)\u0002/g, (all, n) => kept[n] ?? all));
}
const PREFIX = /^(?:sudo|env|time|command|nohup|nice|exec|export)$/;
// words of the shell's own language that a command can follow (only in the command itself: in a script file they may be another language's)
const PREFIX_TOP = /^(?:sudo|env|time|command|nohup|nice|exec|export|builtin|if|then|elif|else|while|until|do|!|\{)$/;
/** Which words of a text are files read as code or settings (`code`: a script, a `-K` config, a program run by its path, a Makefile) and
 *  which are only data handed to something (`data`). `cd X &&` changes the folder the next words are looked for in. */
function classify(text, cwd, top = false) {
  const code = [], data = [];
  // dirs: the folders the command may be in at this point (several when a `cd` may fail or be skipped). been: every folder so far. A file is
  // looked for in all of them, so a `cd` that is read wrongly here can add a folder but never hide one.
  // The one exception: right after `cd /full/path &&`, written plainly, the next command runs there or not at all (`sure`).
  let dirs = [cwd], lost = false, sure = null, bare = cwd;   // bare: the folder by the bare words alone
  const been = new Set(dirs), maybe = new Set();   // maybe: where it is instead when a `cd` was skipped; settled once the chain of && ends
  const add = (list, w, probe) => { const clean = w.replace(/^[@<>=]+/, ""); if (clean && clean.length < 400) for (const base of sure ? [sure] : been) list.push({ w: clean, base, probe }); };
  const vars = new Map();   // F=c1; curl -K "$F": a name set earlier in the same command
  let before = null;        // the stage before a pipe: `cat c1 | curl -K -` feeds that file to the next one
  const parts = top ? splitShell(text) : text.split(/(&&|\|\||[;|\n])/);
  for (let p = 0; p < parts.length; p += 2) {
    const piped = p > 0 && parts[p - 1] === "|";
    const prev = before; before = null;
    if (p > 0 && parts[p - 1] !== "&&") sure = null;
    if (p > 0 && parts[p - 1] !== "&&" && maybe.size) { dirs = [...new Set([...dirs, ...maybe])]; maybe.clear(); }
    const seg = parts[p].replace(/\$\{(\w+)\}|\$(\w+)/g, (all, a, b) => vars.get(a ?? b) ?? all);
    const toks = (top ? shellWords(seg.replace(/^\s*[({]+|\)+\s*$/g, " ")) : seg.replace(/["'`]/g, " ").trim().split(/\s+/)).filter(Boolean);
    let i = 0;
    while (i < toks.length && (/^\w+=/.test(toks[i]) || (top ? PREFIX_TOP : PREFIX).test(toks[i]))) i++;
    for (const t of toks.slice(0, i)) { const m = /^(\w+)=(.*)$/.exec(t); if (m) vars.set(m[1], m[2]); }
    const head = toks[i];
    if (!head) continue;
    if (head === "cd") {
      const words = shellWords(seg.replace(/^\s*[({]+|\)+\s*$/g, "").replace(/\d*[<>]+&?\s*\S+/g, " ")), at = words.indexOf("cd");
      const arg = at < 0 ? undefined : words.slice(at + 1).find((t) => !/^-[LPe@-]+$/.test(t));
      // where it may go: as the shell reads it, and as the bare words read
      const to = [...new Set([arg ?? (at < 0 ? "." : "~"), ...(toks[i + 1] && !toks[i + 1].startsWith("-") ? [toks[i + 1]] : [])])].filter((t) => t !== "-");
      // skipped or without effect when it hangs on what came before, sits in a pipe or the background, or is only a line of a heredoc's text
      if (p > 0 && /^(?:&&|\|\|?)$/.test(parts[p - 1]) || /^[|&]$/.test(parts[p + 1] ?? "") || text.includes("<<")) for (const d of been) maybe.add(d);
      const next = to.flatMap((t) => dirs.map((d) => expand(t, d)));
      dirs = [...new Set(next.length && next.every(canEnter) ? next : [...next, ...been])];   // not there, no permission, `cd -`: any folder so far
      if (toks[i + 1] && !toks[i + 1].startsWith("-")) bare = expand(toks[i + 1], bare);
      for (const d of [...dirs, bare]) been.add(d);
      const plainly = !/<<|[()]/.test(text) && parts[p + 1] === "&&" && (p === 0 || /^(?:&&|;|\n)$/.test(parts[p - 1])) ? /^\s*cd[ \t]+(\/[\w@%+=:,./-]*)[ \t]*$/.exec(parts[p]) : null;
      sure = plainly && canEnter(plainly[1]) ? path.resolve(plainly[1]) : null;
      if (been.size > 40) { lost = true; break; }
      continue;
    }
    const args = toks.slice(i + 1);
    // a file that goes in on standard input: `< file`, or what the stage before a pipe names (`cat file | ...`)
    const redirected = /(?:^|\s)<(?!<)\s*(\S+)/.exec(seg);
    const stdin = [...(redirected ? [redirected[1]] : []), ...(piped && prev ? prev : [])];
    before = toks.slice(i + 1).filter((a) => !a.startsWith("-") && !/[<>]/.test(a));
    const base = path.basename(head);
    // a script whose name has a space in it: node "my folder/x.mjs", node my\ folder/x.mjs, "./my folder/x.sh"
    if (INTERP.test(head) || /^\s*["'\\.~/\w-]*["'\\]/.test(seg)) shellWords(seg).forEach((w, k) => {
      if (/\s/.test(w) && /\.(?:[cm]?[jt]s|py|sh|bash|zsh|rb|pl|php|lua)$/.test(w) && (k === 0 || INTERP.test(head))) add(code, w);
    });
    const reads = /^(?:curl|wget)$/.test(base) && args.some((a, j) => CONFIG_FLAG.test(a) && args[j + 1] === "-" || /^-[A-Za-z]*K$/.test(a) && args[j + 1] === "-" || /^-[A-Za-z]*K-$/.test(a) || a === "--config=-");
    let ownFile = false;
    if (head.includes("/")) add(code, head);                                   // run by its path (relative or absolute)
    else if (INTERP.test(head)) {
      for (let j = 0; j < args.length; j++) {
        if (SKIP_VALUE.has(args[j])) { j++; continue; }
        if (args[j].startsWith("-")) continue;
        if (args[j].startsWith("<") || args[j].startsWith(">")) break;
        add(code, args[j], true);                                              // the file after the interpreter
        ownFile = true;
        break;
      }
      if (!ownFile) for (const f of stdin) add(code, f, true);                 // `python3 - < r.py`, `sh < r.sh`, `cat r.sh | bash`
    } else if (reads) for (const f of stdin) add(code, f);                     // `curl -K - < c1`, `cat c1 | curl -K -`
    if (/^g?make$/.test(head)) {
      const f = args.findIndex((a) => a === "-f" || a === "--file");
      if (f >= 0 && args[f + 1]) add(code, args[f + 1]);
      for (const m of ["Makefile", "makefile", "GNUmakefile"]) add(code, m);
    }
    if (/^(?:curl|wget)$/.test(path.basename(head))) {                              // what they read by themselves
      for (const f of ["~/.curlrc", "~/.config/curlrc", "~/.wgetrc", "./.curlrc", "./.wgetrc"]) add(code, f);
      for (const e of ["CURL_HOME", "XDG_CONFIG_HOME"]) if (process.env[e]) add(code, path.join(process.env[e], e === "CURL_HOME" ? ".curlrc" : "curlrc"));
    }
    for (let j = 0; j < args.length; j++) {
      const a = args[j];
      if ((CONFIG_FLAG.test(a) || /^-[A-Za-z]+K$/.test(a)) && args[j + 1]) { add(code, args[j + 1]); j++; continue; }   // -K c1, -sK c1
      let m = /^--config=(.+)$/.exec(a) ?? /^-config=(.+)$/.exec(a) ?? /^-[A-Za-z]*K([^A-Za-z-].*|[A-Za-z].*)$/.exec(a);          // --config=c1, -Kc1, -sKc1
      if (m) { add(code, m[1]); continue; }
      for (const piece of a.split(/[=<>@,]+/)) if (piece) add(data, piece);   // anything else that may be a file
    }
  }
  return { code, data, lost };
}
const trusted = new Map();
const git = (...args) => execFileSync("git", args, { cwd: PROJECT, encoding: "utf8", timeout: 4000, maxBuffer: 64 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
let headFiles = null;
/** What the last commit holds: path -> content id (ordinary files only). Empty without git. */
function committed() {
  if (!headFiles) {
    headFiles = new Map();
    try { for (const l of git("ls-tree", "-r", "-z", "--full-tree", "HEAD").split("\0")) { const m = /^100\d+ blob ([0-9a-f]+)\t([^]+)$/.exec(l); if (m) headFiles.set(m[2], m[1]); } } catch { /* no git here */ }
  }
  return headFiles;
}
/** A file of this project that git tracks and that is exactly what the last commit has. Only the content decides, not the place. */
function isCommittedAsIs(abs) {
  if (trusted.has(abs)) return trusted.get(abs);
  let ok = false;
  try {
    // the project folder may itself be reached through a link
    const rel = [PROJECT, real(PROJECT) ?? PROJECT].map((d) => path.relative(d, abs)).find((r) => r && !r.startsWith("..") && !path.isAbsolute(r));
    const id = rel ? committed().get(rel.split(path.sep).join("/")) : undefined;
    if (id) {
      const st = fs.statSync(abs);
      const own = () => { const b = fs.readFileSync(abs); return crypto.createHash("sha1").update(`blob ${b.length}\0`).update(b).digest("hex"); };
      // git's own answer when the plain one differs: it may convert line ends
      ok = st.isFile() && ((id.length === 40 && st.size < 4 * 1024 * 1024 && own() === id) || git("hash-object", "--", abs).trim() === id);
    }
  } catch { ok = false; }
  trusted.set(abs, ok);
  return ok;
}
/** The lines of an edited project file that the last commit does not have (a new file: all of it). What was committed is not asked again. */
function newLines(abs, text) {
  try {
    const rel = path.relative(real(PROJECT), abs).split(path.sep).join("/"), id = committed().get(rel);
    if (!id) return text;
    const had = new Set(git("cat-file", "blob", id).split(/\r?\n/));
    return text.split(/\r?\n/).filter((l) => !had.has(l)).join("\n");
  } catch { return text; }
}
const MAX_LOADED = 600;
/** The project files a program file loads when it starts: relative JavaScript imports, Python modules next to it (or next to the script that
 *  was started: `start`), what a shell script sources or runs. Names put together at run time and packages in node_modules are not found. */
function loadsOf(file, text, start) {
  const dir = path.dirname(file), out = [];
  const first = (names) => { const hit = names.find((t) => { try { return fs.statSync(t).isFile(); } catch { return false; } }); if (hit) out.push(hit); };
  if (/\.[cm]?[jt]sx?$/.test(file)) {
    for (const m of text.matchAll(/(?:\bfrom|\bimport|\b(?:import|require|URL)\s*\()\s*["'`]([^"'`\s$]{1,300})["'`]/g)) {
      const base = m[1].startsWith("@/") ? path.join(PROJECT, "web", "src", m[1].slice(2)) : /^\.{0,2}\//.test(m[1]) || /\bURL\s*\(/.test(m[0]) ? path.resolve(dir, m[1].replace(/^file:\/\//, "")) : null;
      if (base) first([...EXTS, ".tsx", ".jsx", "/index.ts", "/index.tsx"].map((x) => base + x).filter((n) => /\.[cm]?[jt]sx?$/.test(n)));
    }
  } else if (/\.py$/.test(file)) {
    const mod = (name) => {
      const up = /^\.*/.exec(name)[0].length, rel = name.slice(up).split(".").filter(Boolean);
      for (const root of up ? [path.resolve(dir, ...Array(up - 1).fill(".."))] : new Set([dir, start]))
        for (let n = 1; n <= rel.length; n++) { const p = path.join(root, ...rel.slice(0, n)); first([path.join(p, "__init__.py"), `${p}.py`]); }
    };
    for (const m of text.matchAll(/^[ \t]*from[ \t]+([.\w]+)[ \t]+import[ \t]+(\([^)]*\)|[^\n#;]+)/gm))
      { mod(m[1]); for (const n of m[2].matchAll(/(\w+)(?:[ \t]+as[ \t]+\w+)?/g)) mod(m[1].endsWith(".") ? m[1] + n[1] : `${m[1]}.${n[1]}`); }
    for (const m of text.matchAll(/^[ \t]*import[ \t]+([^\n#;]+)/gm)) for (const n of m[1].split(",")) mod(n.trim().split(/\s/)[0]);
  } else if (/\.(?:sh|bash|zsh)$/.test(file) || /^#!.*\b(?:ba|z|da)?sh\b/.test(text)) {
    for (const root of new Set([dir, PROJECT])) for (const e of classify(text, root).code) if (!/[*?[$]/.test(e.w)) first([expand(e.w, e.base)]);
    // source "$(dirname "$0")/b.sh", node "$DIR/x.mjs": the part after the folder, looked for here and in the project
    for (const m of text.matchAll(/[\w./-]+\.(?:[cm]?[jt]s|py|sh|bash)\b/g)) for (const root of new Set([dir, PROJECT])) first([path.join(root, m[0])]);
  }
  return out;
}
// ---- a copy without git (a ZIP download): there is no commit to compare oj.mjs with, so it is known by content.
// The sha256 of oj.mjs and of every project file it loads. They live inside the check itself, so passing an edited file off as the
// original means rewriting the check. Whoever changes one of these files puts the new line here by hand
// (web/scripts/guard-hook-shipped.test.mjs fails and prints it); there is deliberately no command that does it.
const SHIPPED = { /* shipped:start */ "oj.mjs": "39a371b15d1e70c2e7beca2dee3102fb5dbc7bc7af5f98bb3c82ae29d597dd37", "web/src/lib/guard/stopfile.mjs": "b7d4abf58712a5ff40b9c99785af3e42a72c75c7947c2233e2175dc0ae415849", "web/src/lib/guard/stop-texts.mjs": "1733feea5ab8d0ebe0885752e8f30d5663067fcd83991df6629e74e3469a2c36" /* shipped:end */ };
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
/** Is this path the oj.mjs of the project folder (the file itself, not a link to one)? */
const isProjectOj = (abs) => { try { return !fs.lstatSync(abs).isSymbolicLink() && real(abs) === path.join(fs.realpathSync(PROJECT), "oj.mjs"); } catch { return false; } };
/** Are oj.mjs and everything it loads exactly as shipped? */
function shippedIntact() {
  try {
    return Object.entries(SHIPPED).every(([f, h]) => {
      const abs = path.join(PROJECT, f), st = fs.lstatSync(abs);
      return st.isFile() && st.size <= MAX_FILE && crypto.createHash("sha256").update(fs.readFileSync(abs)).digest("hex") === h;
    });
  } catch { return false; }
}
/** Does the command run nothing but the project's own `node oj.mjs ...`? The whole text must fit this small grammar, read from the
 *  start; whatever does not fit is "no" (the command is then judged by the other rules, as if there were no fingerprints):
 *    [cd <the project folder> &&]  then any of
 *    mkdir -p .oj  |  cat > .oj/x.json <<'EOF' ... EOF  |  echo '...' > .oj/x.json  |  echo "exit=$?"   (.json, .txt or .md)
 *    cp "<file>" .oj/x.pdf   (.pdf, .docx, .txt or .md)
 *    node oj.mjs (or ./oj.mjs, or its full path) <plain words> [2>&1] [2>/dev/null] [> x.json|txt|log] [<<'EOF' ... EOF] [| head|tail|jq .]
 *  No node option, variable, substitution or wildcard. It runs in the project folder, and no path goes through a link or `..`: a link
 *  can mean one place here and another to the shell or to node (/proc/self/cwd, a chain too long for the system, `cd ..`). A file that is written must be new or an ordinary file with one name: a
 *  link (symbolic or hard) named x.json could be oj.mjs itself, rewritten after this look at it and before node runs it. */
function onlyRunsOj(command, cwd) {
  // only space, tab and newline are blanks to the shell: a carriage return or another Unicode space is part of the file name
  if (command.length > 64_000) return false;   // keeps the time bounded
  let text = command.replace(/^[ \t\n]+|[ \t\n]+$/g, ""), calls = 0, m;
  const up = (w) => /(?:^|\/)\.\.(?:\/|$)/.test(w);
  const dir = real(PROJECT), inProject = (w, base, f = "") => !up(w) && [dir, path.resolve(PROJECT)].some((d) => path.resolve(base, w) === path.join(d, f));
  if (!dir) return false;
  const take = (re) => { m = re.exec(text); if (m) text = text.slice(m[0].length); return m; };
  const END = "[ \\t]*(?:&&[ \\t\\n]*|;[ \\t\\n]*|\\n[ \\t\\n]*|$)", WORD = "[\\w@%+=:,./-]+", OUT = "[\\w./-]+\\.(?:json|txt|log)", DRAFT = "\\.oj/[\\w.-]+\\.(?:json|txt|md)",
    REDIRECT = `(?:[ \\t]+(?:2>&1|2>/dev/null|>>?[ \\t]*${OUT}|<<[ \\t]*'\\w+'))*`;
  // every part of the path is looked at in turn and the first link ends it, never followed: following links can take many seconds, and
  // this check has ten. That is also why the length and the number of written files are limited.
  let writes = 0;
  const writable = (w) => {
    if (up(w) || w.length > 1000 || ++writes > 20) return false;
    const parts = path.resolve(dir, w).split(path.sep).slice(1);
    if (parts.at(-2)?.toLowerCase() === ".claude") return false;
    for (let i = 1, at; i <= parts.length; i++) {
      at = path.sep + parts.slice(0, i).join(path.sep);
      if (at === "/tmp" && i < parts.length) continue;   // a link on a Mac
      let st;
      try { st = fs.lstatSync(at); } catch (e) { return e.code === "ENOENT"; }
      if (i < parts.length ? !st.isDirectory() : !(st.isFile() && st.nlink === 1)) return false;
    }
    return true;
  };
  if (take(new RegExp(`^cd[ \\t]+(?:([\\w./]${WORD.replace(/\+$/, "*")})|"([\\w./][\\w@%+=:,./ -]*)"|'([\\w./][\\w@%+=:,./ -]*)')[ \\t]*&&[ \\t\\n]*`))) {
    const to = m[1] ?? m[2] ?? m[3];
    if (!/^(?:\/|\.\/|\.$)/.test(to) || !inProject(to, real(cwd) ?? cwd)) return false;   // a bare name can go elsewhere (CDPATH)
  } else if (real(cwd) !== dir) return false;
  if (!isProjectOj(path.join(dir, "oj.mjs"))) return false;
  // a heredoc's text: the shell ends it at the first line that is exactly the word (the first line too: an empty text)
  const skipText = (word) => {
    const lines = text.split("\n"), end = lines.indexOf(word);
    if (end < 0) return false;
    text = lines.slice(end + 1).join("\n").replace(/^[ \t\n]+/, "");
    return true;
  };
  while (text) {
    const whole = text;
    if (take(new RegExp(`^mkdir[ \\t]+-p[ \\t]+\\.oj/?${END}`))) continue;
    // the user's old resume copied in (oj-start): a plain file name in, a document out
    if (take(new RegExp(`^cp[ \\t]+(?:"[\\w./~][^"$\`\\\\!\\n]*"|'[\\w./~][^'\\n]*'|[\\w./~]${WORD})[ \\t]+(\\.oj/[\\w.-]+\\.(?:pdf|docx|txt|md))${END}`))) { if (!writable(m[1])) return false; continue; }
    if (take(new RegExp(`^echo[ \\t]+(?:"[\\w =:-]*\\$\\?"|[\\w=:-]*\\$\\?)${END}`))) continue;
    if (take(new RegExp(`^echo[ \\t]+'[^']*'[ \\t]*>[ \\t]*(${DRAFT})${END}`))) { if (!writable(m[1])) return false; continue; }
    if (take(new RegExp(`^cat[ \\t]*(?:>[ \\t]*(${DRAFT})[ \\t]*<<[ \\t]*'(\\w+)'|<<[ \\t]*'(\\w+)'[ \\t]*>[ \\t]*(${DRAFT}))[ \\t]*\\n`))) {
      if (!writable(m[1] ?? m[4])) return false;
      if (!skipText(m[2] ?? m[3])) return false;
      continue;
    }
    if (take(new RegExp(`^node[ \\t]+((?:[\\w./-]*/)?oj\\.mjs)(?:[ \\t]+(?:${WORD}|"[\\w@%+=:,./ -]*"|'[\\w@%+=:,./ -]*'))*(${REDIRECT})`
      + `(?:[ \\t]*\\|[ \\t]*(?:(?:head|tail)(?:[ \\t]+(?:-n[ \\t]*|-c[ \\t]*|-)\\d{1,6})?|jq(?:[ \\t]+-r)?[ \\t]+(?:\\.|'\\.'|"\\.")))?(?:${END})`))) {
      if (!inProject(m[1], dir, "oj.mjs")) return false;
      for (const o of m[2].matchAll(new RegExp(`(?:^|[ \\t])>>?[ \\t]*(${OUT})`, "g"))) if (!writable(o[1])) return false;
      // profile set - <<'EOF': the text goes to oj.mjs. It starts on the next line, and nothing may come after the call on this one
      const heredocs = [...m[2].matchAll(/<<[ \t]*'(\w+)'/g)];
      if (heredocs.length) {
        const nl = whole.indexOf("\n");
        if (heredocs.length > 1 || nl < 0 || nl >= m[0].length || /[;&][ \t]*$/.test(whole.slice(0, nl))) return false;
        text = whole.slice(nl + 1);
        if (!skipText(heredocs[0][1])) return false;
      }
      calls++;
      continue;
    }
    return false;
  }
  return calls > 0;
}
/** { texts, trouble }: the contents of the files the command names (and those they name, a few levels down). `trouble` when a file cannot
 *  be read, is too big, or there are too many or too deep: then it cannot be judged. Committed, unchanged project files are skipped. */
function namedFiles(command, cwd) {
  const texts = [], dataTexts = [], seen = new Set(), plain = onlyRunsOj(command, cwd) && shippedIntact();
  // a copy without git, oj.mjs as shipped, and nothing else is run: no file of the command is code
  if (plain) return { texts, dataTexts, trouble: null, edited: [] };
  let trouble = null;
  // does the command itself write this file (a redirect, tee, cp, mv, a heredoc into it)? then what is in it now says nothing
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&");
  const wrote = (w) => new RegExp(`(?:>>?|\\btee(?:\\s+-\\w+)*|\\b(?:cp|mv|install|ln)\\b[^;&|]*?)\\s*["']?${esc(w)}(?![\\w./-])`).test(command);
  // the settings folder moved by the command itself: what curl will read cannot be known
  if (/\b(?:CURL_HOME|XDG_CONFIG_HOME|HOME)\s*=/.test(command) && /\b(?:curl|wget)\b/.test(command)) return { texts, dataTexts, trouble: "the settings folder is changed for the command" };
  const filesOf = (e, role) => {
    const hits = globWord(e.w, e.base);
    if (!hits) return role === "code" ? null : [];
    const out = [];
    for (const h of hits) {
      const tries = e.probe ? EXTS.map((x) => h + x) : [h];
      const found = tries.find((t) => { try { return fs.statSync(t).isFile(); } catch { return false; } });
      if (found) out.push(found);
      else if (role === "code" && !/[*?[]/.test(e.w) && wrote(e.w)) return null;   // a file the command makes and then runs
    }
    return out;
  };
  const read = (p, st, role) => {
    let buf;
    try {
      const fd = fs.openSync(p, "r");
      try { buf = Buffer.alloc(Math.min(st.size, MAX_FILE + 1)); fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
    } catch { trouble = "a file cannot be read"; return null; }
    if (buf.subarray(0, 1024).includes(0)) return null;   // a program (not text): nothing to read in it
    // only what is run or read as settings must be read whole; data given to a program is looked at as far as MAX_FILE
    if (role === "code" && st.size > MAX_FILE) { trouble = "a file is too big to read"; return null; }
    return buf.subarray(0, MAX_FILE).toString("utf8");
  };
  // a committed file is trusted, but not what it loads: an edited or new file among that is read too (and what that one loads)
  const loaded = new Set(), edited = [];
  const follow = (from) => {
    const start = path.dirname(real(from) ?? from), todo = [from];
    while (todo.length) {
      const p = real(todo.pop());
      if (!p || loaded.has(p) || p.includes(`${path.sep}node_modules${path.sep}`)) continue;
      loaded.add(p);
      if (loaded.size > MAX_LOADED) { trouble = "too many files"; return; }
      let t;
      try {
        const st = fs.statSync(p);
        if (isCommittedAsIs(p)) t = fs.readFileSync(p, "utf8");
        else { t = read(p, st, "code"); if (trouble) return; if (t !== null) edited.push({ file: path.relative(real(PROJECT) ?? PROJECT, p), text: newLines(p, t) }); }
      } catch { continue; }
      if (t) todo.push(...loadsOf(p, t, start));
    }
  };
  const visit = (text, base, depth) => {
    // the command itself is read twice: by its bare words, and with the shell's own language (quotes, a single &, brackets, if ... then). What
    // either finds counts, so the second can only add to the first; and it adds only files that are there (`soft`): a word it cannot make
    // out, such as the program text after `perl -pe`, is no reason to refuse.
    const reads = [classify(text, base), ...(depth === 0 ? [classify(text, base, true)] : [])];
    if (reads.some((r) => r.lost)) { trouble = "too many folders"; return; }
    for (const e of reads[1]?.code ?? []) e.soft = true;
    const code = reads.flatMap((r) => r.code), data = reads.flatMap((r) => r.data);
    // a file that loads other files: import "./r.mjs", import("./r"), require('./r'), from "./r", source r.sh, a quoted name of a script
    if (depth > 0) {
      for (const m of text.matchAll(/\b(?:import|require|from|include|load|source|exec|execfile|spawn|run|system)\b\s*\(?\s*\[?\s*["'`]([^"'`\s]{1,300})["'`]/g)) if (/[./]/.test(m[1])) code.push({ w: m[1], base, probe: true });
      for (const m of text.matchAll(/["'`]((?:\.{1,2}\/|\/|~\/)?[\w@./~+-]{1,300}\.(?:mjs|cjs|js|mts|ts|py|sh|bash|rb|pl|php|lua))["'`]/g)) code.push({ w: m[1], base, probe: true });
    }
    for (const [role, list] of [["code", code], ["data", data]]) {
      for (const e of list) {
        const files = filesOf(e, role);
        if (files === null && e.soft) continue;
        if (files === null) { trouble = trouble ?? (/[*?[]/.test(e.w) ? "a wildcard in a file name" : "a file is made and run in the same command"); return; }
        for (const p of files) {
          if (seen.has(role + p)) continue;
          seen.add(role + p);
          if (seen.size > MAX_FILES) { trouble = "too many files"; return; }
          let st;
          try { st = fs.statSync(p); } catch { continue; }
          if (!st.isFile()) continue;
          if (isCommittedAsIs(p)) { if (role === "code") follow(p); if (trouble) return; continue; }
          if (role === "code" && depth >= MAX_DEPTH) { trouble = "files within files go too deep"; return; }
          const t = read(p, st, role);
          if (trouble) return;
          if (t === null) continue;
          if (role === "data") { dataTexts.push(t); continue; }
          texts.push(t);
          visit(t, path.dirname(p), depth + 1);
          // only the words of the refusal: an oj.mjs that is not known gets a reason that says what to do
          if (trouble && depth === 0 && role === "code" && path.basename(p) === "oj.mjs") trouble = isProjectOj(p) && shippedIntact() ? "oj_not_plain" : "oj_changed";
          if (trouble) return;
        }
      }
    }
  };
  visit(command, cwd, 0);
  return { texts, dataTexts, trouble, edited };
}

const TEXT_FILE =/\.(json|txt|md|csv|tsv|html?|xml|ya?ml|log|rtf|tex)$/i;
/** Text files a network command names (`@file`, `< file`, or a bare path): their contents go out with it. */
function filesNamed(command, cwd) {
  const found = [];
  for (const m of command.matchAll(/(?:@|<\s*)?(["']?)((?:~\/|\.{0,2}\/)?[\w./~+-]+)\1/g)) {
    const raw = m[2];
    if (!TEXT_FILE.test(raw)) continue;
    const p = path.resolve(raw.startsWith("~/") ? path.join(process.env.HOME ?? "/", raw.slice(2)) : path.resolve(cwd, raw));
    try { if (fs.statSync(p).isFile() && fs.statSync(p).size < 1_000_000) found.push(fs.readFileSync(p, "utf8")); } catch { /* not there */ }
    if (found.length >= 5) break;
  }
  return found;
}

/** Is the whole command one plain GET of this app's /api/refresh/status (what `.agents/skills/oj-refresh` has the AI run), and
 *  at most a read-only viewer after a pipe? That answer holds only the times of the last refresh and a few codes (no personal
 *  information) and a GET changes nothing. Anything else about the command (another flag, a second address, `;`, `&&`, `$()`,
 *  backticks, a redirect, an encoded or longer path, a query) is not this, and goes on to the other rules. */
function isStatusPeek(command) {
  if (/[;&`$<>()\\\n\r{}*?!]/.test(command)) return false;
  const parts = command.trim().split("|");
  if (parts.length > 2 || parts.some((p) => !p.trim())) return false;
  const bare = (t) => { const m = /^(["'])(.*)\1$/.exec(t); return m ? m[2] : t; };
  const t = parts[0].trim().split(/\s+/);
  if (t[0] !== "curl") return false;
  let url = null;
  for (let i = 1; i < t.length; i++) {
    const w = bare(t[i]);
    if (/^-[sSf]+$/.test(w) || w === "--silent" || w === "--show-error" || w === "--fail") continue;
    if (w === "--max-time" || w === "-m" || w === "--connect-timeout") { if (!/^\d{1,3}$/.test(bare(t[i + 1] ?? ""))) return false; i++; continue; }
    if (/^--max-time=\d{1,3}$/.test(w)) continue;
    if (w.startsWith("-") || url !== null) return false;
    url = w;
  }
  if (!url || /["']/.test(url)) return false;
  const m = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):(\d{2,5})\/api\/refresh\/status$/.exec(url);
  if (!m || m[2] !== appPort()) return false;
  if (parts.length === 1) return true;
  const view = parts[1].trim();
  return /^head(?:\s+-n?\s?\d{1,3})?$/.test(view) || /^python3?\s+-m\s+json\.tool$/.test(view) || /^jq(?:\s+-r)?\s+["']?\.["']?$/.test(view);
}

function decide(input) {
  const tool = String(input.tool_name ?? "");
  const ti = input.tool_input ?? {};
  const cwd = typeof input.cwd === "string" ? input.cwd : PROJECT;
  const bash = tool === "Bash" || tool === "PowerShell";
  const command = bash && typeof ti.command === "string" ? ti.command : "";

  // 1. stopped: the app's own commands
  if (bash && command) {
    const calls = ojCalls(command);
    if (calls.length && calls.some((c) => c.sub !== "stop" && c.sub !== "doctor" && c.sub !== "")) {
      // the whole stop, or a stop of the chat kind (this AI); another kind's or one job's stop is not decided here
      const sc = scopeCheck(readStop(DATA), "chat", null);
      if (sc.stopped) {
        queue(tool, "stopped");
        return ["deny", stopReason(sc.level)];
      }
    }
  }

  // 1a. the one narrow exception: reading the refresh status (oj-refresh asks it first). Allowed also while AI is stopped: it only looks.
  if (bash && isStatusPeek(command)) return ["allow"];

  // 1b. this app's own web addresses are not for tools: the page does what only the user may do (resume, API billing, take-back)
  //     and the AI's door is `node oj.mjs`. Not asked when there is no data folder (a developer's checkout), whether stopped or not.
  if (fs.existsSync(DATA)) {
    const reach = bash ? command.replace(/\bOJ_URL=\S+/g, " ") : tool === "WebFetch" || tool === "WebSearch" || /^mcp__/.test(tool) ? JSON.stringify(ti) : "";
    const n = normal(reach);
    if (tool === "Read" && PAGE_NONCE.test(String(ti.file_path ?? ""))) { queue(tool, "app_web"); return ["deny", REASON_APP]; }
    if (n && (!bash || NETWORK.test(n)) && reachesApp(n)) { queue(tool, "app_web"); return ["deny", REASON_APP]; }
    // a hand-written browser header, the page cookie, the guard's own addresses (with something that can send them), or the page's secret file (read or copied)
    if (n && PAGE_ONLY.test(n) && (!bash || NETWORK.test(n))) { queue(tool, "app_web"); return ["deny", REASON_APP]; }
    if (n && n.split(/[;&|\n]+/).some((seg) => PAGE_NONCE.test(seg) && !/^\s*(?:git|grep|rg|ls|find|wc|stat|file)\b/.test(seg))) { queue(tool, "app_web"); return ["deny", REASON_APP]; }
  }

  // 1b'. the files the command names (a curl config, a script): written there, the request is the same request. Read when the command
  //      can send or run code; what cannot be read or is too much is refused, because then it cannot be judged.
  let named = null;
  if (bash && command && fs.existsSync(DATA) && (NETWORK.test(normal(stripHeredocs(command))) || RUNS_CODE.test(command))) {
    named = namedFiles(command, cwd);
    if (named.trouble) { queue(tool, "files_unreadable"); return ["deny", { oj_not_plain: REASON_OJ_PLAIN, oj_changed: REASON_OJ_CHANGED }[named.trouble] ?? reasonFiles(named.trouble)]; }
    for (const { file, text } of named.edited ?? []) {
      const n = normal(text);
      if (reachesApp(n) || PAGE_ONLY.test(n) || PAGE_NONCE.test(n)) { queue(tool, "app_web"); return ["deny", reasonEdited(file)]; }
    }
    for (const t of named.texts) {
      const n = normal(t);
      if (reachesApp(n) || PAGE_ONLY.test(n) || PAGE_NONCE.test(n)) { queue(tool, "app_web"); return ["deny", REASON_APP]; }
    }
  }

  // 1c. one command that both takes the user's data and goes on the network
  if (bash && command && fs.existsSync(DATA)) {
    const local = stripHeredocs(command).replace(OJ_CALL, " ");
    const takes = ojCalls(command).some((c) => !["stop", "doctor", ""].includes(c.sub)) || /\.devdata\b/.test(local) || /(^|[\s/=@<>:])\.oj\//.test(local);
    if (takes && NET_STRONG.test(local)) { queue(tool, "data_and_network"); return ["deny", REASON_DATA_NET]; }
  }

  // 2. personal information leaving
  const outbound = bash || tool === "WebFetch" || tool === "WebSearch" || /^mcp__/.test(tool) || /(^|_)(send|post|publish|notify|email|message)/i.test(tool);
  if (!outbound) return ["allow"];
  if (!fs.existsSync(path.join(DATA, INDEX_FILE))) return ["allow"];   // nothing to protect (no profile yet, or a developer's checkout)
  let text, pieces = [];
  if (bash) {
    const local = stripHeredocs(command).replace(OJ_CALL, " ");
    if (!NETWORK.test(local)) return ["allow"];   // a local command (writing the profile file, running tests): not going anywhere
    pieces = [command, ...filesNamed(command, cwd), ...(named?.texts ?? []), ...(named?.edited ?? []).map((e) => e.text), ...(named?.dataTexts ?? [])];
    text = pieces.join("\n");
  } else text = JSON.stringify(ti);
  const idx = loadIndex();
  if (!idx) return ["allow"];
  // together, and each on its own: a stray % in one file must not keep %40 in the command from being read as @
  const kinds = [...new Set([text, ...(pieces.length > 1 ? pieces : [])].flatMap((t) => scan(t, idx)))];
  if (!kinds.length) return ["allow"];
  queue(tool, "personal_info", kinds);
  return ["deny", reasonPii(kinds)];
}

const reasonFiles = (why) => `Open JobHunt 拦下了这次命令：它点名的文件读不了或太多太大（${why}），无法确认里面没有访问本应用或外发个人信息的内容。把命令拆小，只用能读的小文件，用一句话告诉用户已拦下。\n`
  + `Open JobHunt blocked this command: a file it names cannot be read, or there are too many or too large (${why}), so it cannot be checked for requests to this app or personal information going out. Use fewer, smaller readable files, and tell the user in one sentence that it was blocked.`;
const REASON_OJ_CHANGED = "Open JobHunt 拦下了这次命令：这个 oj.mjs（或它加载的文件）和发布的原版不一样（被改过），或者它不在打开 AI 的这个项目文件夹里，保护检查没法确认它不会访问本应用或外发个人信息。请告诉用户：要用别的文件夹（比如一份副本）里的 oj.mjs，就在那个文件夹里重新打开 AI；改过的，用 git 装的在项目文件夹里运行 git checkout oj.mjs 恢复原版，下载压缩包装的重新下载一份。\n"
  + "Open JobHunt blocked this command: this oj.mjs (or a file it loads) is not the released one (it was changed), or it is not in the project folder the AI was opened in, so the protection check cannot tell that it does not reach this app or send personal information out. Tell the user: to use the oj.mjs of another folder (a copy), open the AI again in that folder; if it was changed, run git checkout oj.mjs in the project folder (installed with git) or download the ZIP again.";
const REASON_OJ_PLAIN = "Open JobHunt 拦下了这次命令：这份 Open JobHunt 没有 git 记录（比如下载的压缩包），这时只放行最简单的 node oj.mjs 命令。去掉别的参数、变量和同一条命令里的其他操作，在项目文件夹里单独运行 node oj.mjs <命令> --json；不在项目文件夹里时，前面加 cd <项目文件夹的完整路径> &&。\n"
  + "Open JobHunt blocked this command: this copy of Open JobHunt has no git history (a ZIP download, for example), and then only plain node oj.mjs commands are let through. Drop the other options, variables and steps of the same command, and run node oj.mjs <command> --json on its own in the project folder; from another folder, put cd <full path of the project folder> && before it.";
const reasonEdited = (file) => `Open JobHunt 拦下了这次命令：它会加载 ${file}，这个文件改过、还没提交，新增的内容里有访问本应用网页接口的写法。不是有意改的，请用户恢复这个文件（git checkout -- ${file}）；是在改代码，就先提交再运行，或者用 npm test。用一句话告诉用户已拦下。\n`
  + `Open JobHunt blocked this command: it loads ${file}, which was changed and not committed, and the new lines reach for this app's web addresses. If the change was not intended, ask the user to restore the file (git checkout -- ${file}); if you are changing the code, commit first, or use npm test. Tell the user in one sentence that it was blocked.`;
const REASON_SLOW = "Open JobHunt 拦下了这次操作：保护检查用时太久（命令太长，或点名的文件、链接太多），没法及时确认它是安全的。把命令拆短，分几次运行，用一句话告诉用户已拦下。\n"
  + "Open JobHunt blocked this: the protection check took too long (the command is very long, or names too many files or links), so it could not be confirmed safe in time. Split it into shorter commands, and tell the user in one sentence that it was blocked.";
const REASON_BROKEN ="Open JobHunt 的保护检查没能启动，这一步先不让做（联网、oj.mjs、本应用地址和外发类工具都会被拦；普通本地命令不受影响）。请告诉用户：让用户重新下载或修复项目文件。\n"
  + "The Open JobHunt protection check could not start, so this step was not allowed (anything that goes on the network, node oj.mjs, this app's addresses, and outgoing tools are blocked; ordinary local commands are not). Tell the user to download the project again or repair its files.";

/** The rule when the hook cannot do its work (a project file missing or broken, or an error of its own): everything that could take
 *  information out or reach the app is refused; plain local commands (ls, git status) go on, so that the repair itself stays possible.
 *  Uses nothing from the project. */
function failedAnswer(input) {
  const tool = String(input?.tool_name ?? "");
  const command = (tool === "Bash" || tool === "PowerShell") && typeof input?.tool_input?.command === "string" ? input.tool_input.command : "";
  const outTool = tool === "WebFetch" || tool === "WebSearch" || /^mcp__/.test(tool) || /(^|_)(send|post|publish|notify|email|message)/i.test(tool);
  const n = normal(command);
  const risky = command && (NETWORK.test(n) || /(^|[\s/])oj\.mjs\b/.test(n) || LOCAL_HOST.test(n) || PAGE_ONLY.test(n) || PAGE_NONCE.test(n) || /\.devdata\b|(^|[\s/=@<>:])\.oj\//.test(n));
  if (outTool || risky) return ["deny", REASON_BROKEN];
  return ["allow"];
}

async function main() {
  if (process.argv.includes("--self-test")) {
    process.stdout.write(`data folder: ${DATA}\nmarker: ${JSON.stringify(readStop(DATA))}\nfingerprints: ${fs.existsSync(path.join(DATA, INDEX_FILE)) ? "present" : "none"}\n`);
    return process.exit(0);
  }
  let raw = "";
  for await (const c of process.stdin) raw += c;
  let input;
  try { input = JSON.parse(raw); } catch { return answer("allow"); }   // not what Claude Code sends: nothing to judge
  if (!JUDGE) {
    // Claude Code runs the command when a hook has not answered within its time (10 s in .claude/settings.json; tried with 2.1.358). A very
    // long command, or one that names thousands of links, could take longer than that: so the check gets 7 s, and then the answer is no.
    const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--judge"], { input: raw, encoding: "utf8", timeout: JUDGE_MS, killSignal: "SIGKILL", maxBuffer: 4 * 1024 * 1024 });
    if (r.stderr) process.stderr.write(r.stderr);
    if (r.error?.code === "ETIMEDOUT") { queue(String(input?.tool_name ?? ""), "files_unreadable"); return answer("deny", REASON_SLOW); }
    if (r.status === 0 && r.stdout === "allow\n") return answer("allow");
    let said = null;
    try { said = r.status === 0 ? JSON.parse(r.stdout).hookSpecificOutput : null; } catch { /* cut off */ }
    if (said?.permissionDecision === "deny") return answer("deny", String(said.permissionDecisionReason ?? REASON_BROKEN));
    // it could not run or broke off. A long text is refused without looking at it (looking could take too long again), and so is a script
    const [d, why] = raw.length > 50_000 || RUNS_CODE.test(String(input?.tool_input?.command ?? "")) ? ["deny", REASON_BROKEN] : failedAnswer(input);
    return d === "deny" ? answer("deny", why) : answer("allow");
  }
  if (loadError) {
    process.stderr.write(`ai-guard-hook could not load the project's files: ${loadError?.message ?? loadError}\n`);
    const [d, why] = failedAnswer(input);
    return d === "deny" ? answer("deny", why) : answer("allow");
  }
  try {
    const [d, why] = decide(input);
    answer(d, why);
  } catch (e) {
    process.stderr.write(`ai-guard-hook error: ${e?.message ?? e}\n`);
    const [d, why] = failedAnswer(input);
    if (d === "deny") answer("deny", why);
    answer("allow");
  }
}
main();
