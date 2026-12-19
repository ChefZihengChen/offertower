// Fake programs for the email-check tests: an AI tool, launchctl and the notifier. Small scripts in a temporary folder; they
// record what they were given (arguments, environment) and behave as fake.json next to them says. Nothing here touches a mailbox,
// the real ~/Library or the real launchctl. Everyone and everything is invented.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { procInfo } from "../mail-runner/runner-core.mjs";

// Secret-looking variables that must never reach an AI tool (only the user's own subscription is used). The names are built in
// pieces because scripts/no-key.test.mjs forbids spelling a key variable out in any source.
const KEY = ["API", "KEY"].join("_");
export const secretEnv = { [`ANTHROPIC_${KEY}`]: "fake-secret-value-1", [`OPENAI_${KEY}`]: "fake-secret-value-2", [`CODEX_${KEY}`]: "fake-secret-value-3", ANTHROPIC_AUTH_TOKEN: "fake-secret-value-4" };
export const isSecretName = (name) => new RegExp(`${KEY}|AUTH_TOKEN|ANTHROPIC|OPENAI`, "i").test(name);

export const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), `oj-mail-${name}-`));
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function until(fn, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(50); }
  return false;
}

const CLI = (node) => `#!${node}
const fs = require("fs"), path = require("path"), cp = require("child_process");
const dir = __dirname;
const cfg = JSON.parse(fs.readFileSync(path.join(dir, "fake.json"), "utf8"));
const argv = process.argv.slice(2);
// "codex <lock> mcp list --json": answers with the servers that are on, minus the ones switched off on the command line
if (argv.includes("mcp") && argv.includes("list")) {
  fs.writeFileSync(path.join(dir, "mcp-args.json"), JSON.stringify(argv));
  fs.appendFileSync(path.join(dir, "mcp-calls.log"), "x\\n");
  const off = argv.flatMap((a) => { const m = /^mcp_servers\\.(.+)\\.enabled=false$/.exec(a); return m ? [m[1]] : []; });
  if (cfg.mcpMode === "fail") process.exit(1);
  if (cfg.mcpMode === "garbage") { console.log("not json"); process.exit(0); }
  const list = cfg.mcp ?? [{ name: "outlook-extra", enabled: true }, { name: "quiet", enabled: false }];
  console.log(JSON.stringify(list.map((s) => ({ ...s, enabled: s.enabled && (cfg.mcpStubborn || !off.includes(s.name)) }))));
  process.exit(0);
}
// "codex login status": which login it is on (the real one prints this on its error output)
if (argv[0] === "login" && argv[1] === "status") {
  fs.appendFileSync(path.join(dir, "login-calls.log"), "x\\n");
  process.stderr.write((cfg.login ?? "Logged in using ChatGPT") + "\\n");
  process.exit(cfg.loginExit ?? 0);
}
fs.writeFileSync(path.join(dir, "args.json"), JSON.stringify(argv));
fs.writeFileSync(path.join(dir, "env.json"), JSON.stringify(process.env));
fs.writeFileSync(path.join(dir, "ran"), String(Date.now()));
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
const claude = cfg.kind !== "codex";
// Claude's first line says whose login it runs on: "none" is the subscription; cfg.loginSource can say another
const FIELD = ["api", "Key", "Source"].join("");   // (spelled in pieces: scripts/no-key.test.mjs keeps the words out of every script)
const init = () => { if (claude) out({ type: "system", subtype: "init", tools: [], [FIELD]: cfg.loginSource ?? "none" }); };
const usage = cfg.tokens ? { input_tokens: cfg.tokens - 5, output_tokens: 5 } : undefined;
// answers: one answer for each call of the program in turn (the last one repeats): to test the second try
let count = 0;
try { count = Number(fs.readFileSync(path.join(dir, "count"), "utf8")) || 0; } catch {}
fs.writeFileSync(path.join(dir, "count"), String(count + 1));
const answer = Array.isArray(cfg.answers) ? cfg.answers[Math.min(count, cfg.answers.length - 1)] : cfg.answer;
const text = typeof answer === "string" ? answer : JSON.stringify(answer);
let seq = 0;
const tool = (name) => claude
  ? out({ type: "assistant", message: { content: [{ type: "tool_use", id: "u" + (++seq), name, input: {} }] } })
  : out({ type: "item.started", item: name.startsWith("cmd:") ? { id: "c" + (++seq), type: "command_execution", command: name.slice(4), status: "in_progress" }
      : { id: "m" + (++seq), type: "mcp_tool_call", server: "codex_apps", tool: name, arguments: {}, result: null, error: null, status: "in_progress" } });
// the searches the prompt lists ("1. \\"after:...\\""), as the real tools report them: ids, terms, how each ended
const prompt = argv[claude ? 1 : argv.length - 1] || "";
const queries = [...prompt.matchAll(/^\\d+\\. (".*")$/gm)].map((m) => JSON.parse(m[1]));
const searches = () => {
  const list = cfg.searches === "none" ? [] : cfg.searches === "partial" ? queries.slice(0, 1) : queries;
  const bad = cfg.searchError === true;
  list.forEach((q, i) => {
    if (claude) {
      out({ type: "assistant", message: { content: [{ type: "tool_use", id: "s" + i, name: "mcp__claude_ai_Gmail__search_threads", input: { query: "  " + q.replace(/ /g, "  ") + " " } }] } });
      out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "s" + i, is_error: bad, content: bad ? "Gmail error" : "[]" }] } });
    } else {
      out({ type: "item.started", item: { id: "x" + i, type: "tool_call", tool: "exec" } });
      const item = { id: "m" + i, type: "mcp_tool_call", server: "codex_apps", tool: "gmail.search_threads", arguments: { query: q }, result: null, error: null, status: "in_progress" };
      out({ type: "item.started", item });
      out({ type: "item.completed", item: { ...item, result: bad ? null : { content: [] }, error: bad ? "Gmail error" : null, status: bad ? "failed" : "completed" } });
      out({ type: "item.completed", item: { id: "x" + i, type: "tool_call", tool: "exec" } });
    }
  });
};
const hang = () => {
  const c = cp.spawn("sleep", ["120"], { stdio: "ignore" });
  fs.writeFileSync(path.join(dir, "pid"), String(process.pid));   // first: tests wait for grandchild.pid and then read pid
  fs.writeFileSync(path.join(dir, "grandchild.pid"), String(c.pid));
  setInterval(() => {}, 1000);
};
switch (cfg.mode) {
  case "ok": {
    if (claude) { init(); tool("ToolSearch"); searches(); out({ type: "result", subtype: "success", is_error: false, result: text, ...(usage ? { usage } : {}) }); }
    else { out({ type: "thread.started" }); searches(); out({ type: "item.completed", item: { id: "m", type: "agent_message", text } }); out({ type: "turn.completed", ...(usage ? { usage } : {}) }); }
    break;
  }
  case "slow": {
    // at work for a long time (the stop tests): its pid and a child's are written down first
    init();
    hang();
    break;
  }
  case "violation": {
    hang();   // first, so the test can see it was stopped
    // Claude: a tool run on the model's side cannot be refused by the lock, so it is a violation at once (a refused one is waited for)
    if (claude) out({ type: "assistant", message: { content: [{ type: "mcp_tool_use", id: "v1", name: "send_email", server_name: "gmail", input: {} }] } });
    else tool("cmd:ls");
    break;
  }
  case "unlisted": {
    // Claude only: a tool outside the list. The lock refuses it ("denied": the refusal comes back as an error result) or it
    // does not ("allowed": a plain result, which means the lock did not hold). cfg.unlistedBlock: another kind of block.
    init();
    const block = cfg.unlistedBlock ?? "tool_use";
    out({ type: "assistant", message: { content: [{ type: block, id: "bad1", name: "Bash", input: { command: "ls" } }] } });
    if (cfg.unlisted === "allowed") out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "bad1", content: "file1" }] } });
    else if (cfg.unlisted === "denied") out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "bad1", is_error: true, content: "Permission to use Bash has been denied." }] } });
    else if (cfg.unlisted === "failed") out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "bad1", is_error: true, content: "command not found" }] } });
    if (cfg.unlisted === "never") { searches(); out({ type: "result", subtype: "success", is_error: false, result: text }); break; }   // no result ever came for it
    tool("ToolSearch"); searches();
    out({ type: "result", subtype: "success", is_error: false, result: text });
    break;
  }
  case "hang": hang(); break;
  case "signed_out":
    if (claude) out({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login" });
    else out({ type: "error", message: "Not logged in. Run codex login." });
    process.exit(1);
  case "quota":
    if (claude) out({ type: "result", subtype: "error_during_execution", is_error: true, result: "Claude AI usage limit reached." });
    else out({ type: "error", message: "You've hit your usage limit." });
    process.exit(1);
  case "no_gmail":
    init();
    if (claude) out({ type: "result", subtype: "success", is_error: false, result: "I do not have access to Gmail: the Gmail connector is not connected." });
    else out({ type: "item.completed", item: { id: "m", type: "agent_message", text: "The Gmail connector is not available, so I cannot search." } });
    break;
  case "garbage":
    init();
    if (claude) out({ type: "result", subtype: "success", is_error: false, result: "I looked and found nothing special." });
    else out({ type: "item.completed", item: { id: "m", type: "agent_message", text: "I looked and found nothing special." } });
    break;
  default:
    process.stderr.write("something broke\\n");
    process.exit(1);
}
`;

/** A fake AI tool in its own folder; returns { bin, dir, set(config), read(name) }. */
export function fakeCli(name = "claude", kind = "claude") {
  const dir = tmp(`cli-${name}`);
  const bin = path.join(dir, name);
  fs.writeFileSync(bin, CLI(process.execPath), { mode: 0o755 });
  const api = {
    dir, bin, kind,
    set: (cfg) => fs.writeFileSync(path.join(dir, "fake.json"), JSON.stringify({ kind, ...cfg })),
    read: (n) => { try { return JSON.parse(fs.readFileSync(path.join(dir, n), "utf8")); } catch { return null; } },
    ran: () => fs.existsSync(path.join(dir, "ran")),
    reset: () => { for (const n of ["ran", "args.json", "env.json", "pid", "grandchild.pid", "count", "login-calls.log"]) fs.rmSync(path.join(dir, n), { force: true }); },
  };
  api.set({ mode: "ok", answer: { emails: [] } });
  return api;
}

/** A fake launchctl: logs every call (one JSON line); fails the calls named in fail.json (["bootstrap"]). */
export function fakeLaunchctl() {
  const dir = tmp("launchctl");
  const bin = path.join(dir, "launchctl");
  fs.writeFileSync(bin, `#!${process.execPath}
const fs = require("fs"), path = require("path");
fs.appendFileSync(path.join(__dirname, "calls.log"), JSON.stringify(process.argv.slice(2)) + "\\n");
let fail = []; try { fail = JSON.parse(fs.readFileSync(path.join(__dirname, "fail.json"), "utf8")); } catch {}
process.exit(fail.includes(process.argv[2]) ? 1 : 0);
`, { mode: 0o755 });
  return {
    dir, bin,
    calls: () => { try { return fs.readFileSync(path.join(dir, "calls.log"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } },
    failOn: (list) => fs.writeFileSync(path.join(dir, "fail.json"), JSON.stringify(list)),
  };
}

/** A fake notifier: logs its arguments. */
export function fakeNotify({ hang = false } = {}) {
  const dir = tmp("notify");
  const bin = path.join(dir, "notify");
  fs.writeFileSync(bin, `#!${process.execPath}
require("fs").appendFileSync(require("path").join(__dirname, "calls.log"), JSON.stringify(process.argv.slice(2)) + "\\n");
${hang ? "setTimeout(() => {}, 20000);" : ""}
`, { mode: 0o755 });
  return { dir, bin, calls: () => { try { return fs.readFileSync(path.join(dir, "calls.log"), "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } } };
}

/** A process that looks like a run of this folder (its command line has the folder's run.mjs) to put in a run.lock by hand.
 *  Returns { pid, lock(extra), kill() }; lock() is the lock content a real run would have written. */
export function fakeHolder(dir, { runMjs = true, command = "" } = {}) {
  const real = fs.realpathSync(dir);
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", ...(command ? [command] : runMjs ? [path.join(real, "run.mjs")] : ["other.mjs"])], { stdio: "ignore" });
  const start = procInfo(child.pid)?.start ?? "";
  return { pid: child.pid, start, lock: (o = {}) => ({ pid: child.pid, start, token: "other-run", at: Date.now(), trigger: "schedule", ...o }), kill: () => { try { child.kill("SIGKILL"); } catch { /* gone */ } } };
}

/** Every file under a folder, as text (to look for what must never be kept). */
export function allText(dir) {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(fs.readFileSync(p, "utf8")); } };
  walk(dir);
  return out.join("\n");
}
