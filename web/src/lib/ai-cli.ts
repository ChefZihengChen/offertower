// Starting the user's own AI tool (Claude Code or Codex, on the user's subscription) for one question and one answer
// (docs/specs/定制材料到自动申请.md). The tool is started without any tools of its own: it cannot read a file, run a command or go
// online; it gets a text and gives back a text. What it is asked and what is done with the answer is in tailor-run-core.ts and
// tailor-run.ts. Node's own modules only, so a plain Node test can load it. Nothing here prints what was asked or answered.
//
// For the tests: OJ_AI_CLAUDE / OJ_AI_CODEX name the programs to start instead of the real ones (when one is set, only the ones
// set are looked at), OJ_AI_CALL_MS / OJ_AI_JOB_MS shorten the time limits. A test or CI run that sets no program finds none: a
// test must never spend anybody's plan.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { aiEnv, claudeBillingArgs, claudeInitBilling, codexBillingArgs, codexLoginBilling, type BillingSeen } from "./guard/ai-launch.ts";

/** The run a call belongs to, as the shared guard knows it (lib/guard; lib/tailor-run.ts hands it in). Nothing is started without one.
 *  child: every program started is handed over at once, so that a stop ends it and a crash of the app leaves a note of it.
 *  billing: who pays, as the tool itself says; an answer that is not ok ends the call and nothing it said is taken.
 *  apiAllowed: the user turned on billing by use on the settings page. Off for everybody who did not: then only a subscription passes. */
export type AiGuard = { apiAllowed: boolean; child: (proc: ChildProcess) => void;
  billing: (seen: BillingSeen) => Promise<{ ok: true } | { ok: false; code: "not_subscription" | "api_cap" | "api_consent_old" | "mail_api_login" }>;
  /** Told once after every question, answered or not, when somebody listens: the model it was asked of (the tool's own word, else the one named
   *  on the command line) and the tokens as the tool counts them. null: the tool did not say, and nothing is guessed. For `guard.step`. */
  used?: (u: Used) => void };
export type Used = { model: string | null; tokens: number | null };

export type AiTool = "claude" | "codex";
export type FoundTool = { id: AiTool; name: string; path: string };
type Env = Record<string, string | undefined>;

export const AI_NAMES: Record<AiTool, string> = { claude: "Claude Code", codex: "Codex" };
export const isAiTool = (v: unknown): v is AiTool => v === "claude" || v === "codex";

// ---------------------------------------------------------------------------------------------------- finding it

function program(file: string | undefined): string | null {
  if (!file) return null;
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile() ? file : null;
  } catch {
    return null;
  }
}

/** A run of the tests or a server for trying things out: `node --test` marks everything it starts, CI says so itself, and a
 *  build folder of its own (OJ_NEXT_DIST, whatever its name) is only ever set for those, never by a user. */
export const isTestRun = (env: Env) => env.NODE_ENV === "test" || !!env.CI || !!env.NODE_TEST_CONTEXT || !!env.OJ_NEXT_DIST;

/** The AI tools on this computer the app can start, Claude Code first. */
export function detectTools(env: Env = process.env, home = os.homedir()): FoundTool[] {
  const given: Record<AiTool, string | undefined> = { claude: env.OJ_AI_CLAUDE, codex: env.OJ_AI_CODEX };
  const onPath = (name: string) => (env.PATH ?? "").split(path.delimiter).filter(Boolean).map((d) => `${d}${path.sep}${name}`);
  const inHome = (...p: string[]) => [home, ...p].join(path.sep);
  const spots: Record<AiTool, string[]> = {
    claude: [inHome(".local", "bin", "claude"), inHome(".claude", "local", "claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude", ...onPath("claude")],
    codex: ["/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex", "/Applications/Codex.app/Contents/Resources/codex", inHome(".local", "bin", "codex"),
      "/opt/homebrew/bin/codex", "/usr/local/bin/codex", ...onPath("codex")],
  };
  const onlyGiven = !!(given.claude || given.codex) || isTestRun(env);
  return (Object.keys(spots) as AiTool[]).flatMap((id) => {
    const found = (onlyGiven ? [given[id]] : spots[id]).map(program).find(Boolean);
    return found ? [{ id, name: AI_NAMES[id], path: found }] : [];
  });
}

/** The tool to use: the one the user picked while it is there, otherwise the first found. */
export const chooseTool = (found: FoundTool[], picked: unknown): FoundTool | null => found.find((t) => t.id === picked) ?? found[0] ?? null;

// ---------------------------------------------------------------------------------------------------- the lock

const CLAUDE_MODEL = "sonnet";
const CODEX_MODEL = "gpt-6-luna";
/** Everything Codex could act with. code_mode_host off makes its own "exec" fail at once (tried on the real one). */
export const CODEX_OFF = ["shell_tool", "unified_exec", "apps", "browser_use", "browser_use_external", "computer_use", "code_mode_host", "plugins", "multi_agent",
  "image_generation", "goals", "hooks", "view_image", "sleep_tool"];
const CODEX_SETTINGS = ['approval_policy="never"', 'web_search="disabled"'];

/** The command line for one question. system holds rules only, no user data: other programs can see a command line. named: false
 *  for Codex on an account that does not have CODEX_MODEL: it then takes its own usual one. apiAllowed: the shared guard's words for
 *  who may pay go on it (lib/guard/ai-launch.ts): Codex signs in with the ChatGPT plan only, unless the user allowed billing by use;
 *  Claude Code gets a ceiling per call when they did. */
export function commandFor(tool: AiTool, system: string, named = true, apiAllowed = false): string[] {
  return tool === "claude"
    ? ["-p", "--model", CLAUDE_MODEL, "--tools", "", "--strict-mcp-config", "--setting-sources", "", "--disable-slash-commands", "--no-session-persistence",
      "--permission-mode", "dontAsk", "--system-prompt", system, "--output-format", "stream-json", "--verbose", ...claudeBillingArgs(apiAllowed)]
    : ["exec", "--skip-git-repo-check", "--ignore-user-config", "--ephemeral", ...(named ? ["-m", CODEX_MODEL] : []), "-s", "read-only", ...CODEX_OFF.flatMap((f) => ["--disable", f]),
      ...CODEX_SETTINGS.flatMap((c) => ["-c", c]), ...codexBillingArgs(apiAllowed), "--json", "-"];
}

/** What goes to the tool's stdin. Codex has no flag for the rules: they go in front. */
export const stdinFor = (tool: AiTool, system: string, input: string) => (tool === "claude" ? input : `${system}\n\nThe task, as data:\n${input}`);

// flag -> does it take a value
const CLAUDE_FLAGS: Record<string, boolean> = { "-p": false, "--model": true, "--tools": true, "--strict-mcp-config": false, "--setting-sources": true, "--disable-slash-commands": false,
  "--no-session-persistence": false, "--permission-mode": true, "--system-prompt": true, "--output-format": true, "--verbose": false, "--max-budget-usd": true };
const CODEX_FLAGS: Record<string, boolean> = { exec: false, "--skip-git-repo-check": false, "--ignore-user-config": false, "--ephemeral": false, "-m": true, "-s": true, "--disable": true,
  "-c": true, "--json": false, "-": false };

/** What is missing from the lock of a command line, and anything on it that does not belong there. Empty: the lock is
 *  complete. Checked before every start; a command line that fails it is not started. The guard's words for who may pay are part
 *  of it: exactly the ones for what the user allowed, so a line that would let a key pay is not started while API billing is off. */
export function lockProblems(tool: AiTool, args: string[], apiAllowed = false): string[] {
  const flags = tool === "claude" ? CLAUDE_FLAGS : CODEX_FLAGS;
  const bad: string[] = [];
  const seen: Record<string, string[]> = {};
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!(a in flags)) { bad.push(`unknown:${i}`); continue; }
    (seen[a] ??= []).push(flags[a] ? args[++i] ?? "(none)" : "");
  }
  const need = (flag: string, ok: (v: string) => boolean = () => true) => { if (seen[flag]?.length !== 1 || !ok(seen[flag][0])) bad.push(flag); };
  const is = (v: string) => (x: string) => x === v;
  if (tool === "claude") {
    for (const f of ["-p", "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence", "--verbose"]) need(f);
    need("--tools", is(""));
    need("--setting-sources", is(""));
    need("--permission-mode", is("dontAsk"));
    need("--output-format", is("stream-json"));
    need("--model", is(CLAUDE_MODEL));
    need("--system-prompt", (v) => v.trim().length > 0);
    const budget = claudeBillingArgs(apiAllowed);
    if (budget.length) need(budget[0], is(budget[1]));
    else if (seen["--max-budget-usd"]) bad.push("--max-budget-usd");
  } else {
    const settings = [...CODEX_SETTINGS, ...codexBillingArgs(apiAllowed).filter((a) => a !== "-c")];
    if (args[0] !== "exec") bad.push("exec");
    for (const f of ["exec", "--skip-git-repo-check", "--ignore-user-config", "--ephemeral", "--json", "-"]) need(f);
    need("-s", is("read-only"));
    if (seen["-m"]) need("-m", is(CODEX_MODEL));   // this model or none named, never another
    for (const f of CODEX_OFF) if (!seen["--disable"]?.includes(f)) bad.push(`--disable ${f}`);
    for (const c of settings) if (seen["-c"]?.filter((x) => x === c).length !== 1) bad.push(`-c ${c}`);
    if (seen["-c"]?.some((c) => !settings.includes(c))) bad.push("-c");
  }
  return bad;
}

/** The variables the tool gets: the shared guard's short list (lib/guard/ai-launch.ts aiEnv: what the tool needs to find its own
 *  sign-in and its network, by name, and nothing whose value is shaped like a credential). Everything else stays out, so a key
 *  that bills by use is never passed on, whatever it is called, nor an address that would send the tool to another service. */
export function minimalEnv(env: Env, bin: string): Record<string, string> {
  const out = aiEnv(env);
  // a tool installed with npm starts through `env node`: the node running this app is on the list too
  out.PATH = [...new Set([path.dirname(bin), path.dirname(process.execPath), ...(env.PATH ?? "").split(path.delimiter), "/usr/bin", "/bin", "/usr/sbin", "/sbin"].filter(Boolean))].join(path.delimiter);
  return out;
}

// ---------------------------------------------------------------------------------------------------- what it prints

const CODEX_WORDS = new Set(["agent_message", "reasoning", "error", "todo_list", "message"]);
type Seen = { violation?: true; init?: BillingSeen; quiet?: true; text?: string; error?: string; done?: true };

/** One line of the tool's output. violation: it reached for a tool. init: Claude Code's first event, and who it says pays (read by
 *  the shared guard's own reader). quiet: a line that says nothing yet (not an event, or a note of the tool about itself). */
export function readEvent(tool: AiTool, raw: string): Seen {
  let ev: Record<string, unknown>;
  try { ev = JSON.parse(raw); } catch { return { quiet: true }; }
  if (!ev || typeof ev !== "object") return { quiet: true };
  const words = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v ?? "")).slice(0, 4000);
  if (tool === "claude") {
    // the subscription sign-in, a key that bills by use, or no word about it at all
    if (ev.type === "system") { const pays = claudeInitBilling(raw); return pays ? { init: pays } : { quiet: true }; }
    const parts = (ev.message as { content?: unknown } | undefined)?.content;
    if ((ev.type === "assistant" || ev.type === "user") && Array.isArray(parts))
      return parts.some((c) => /tool_(use|result)$/.test(String((c as { type?: unknown } | null)?.type))) ? { violation: true } : {};
    if (ev.type === "result") {
      const bad = ev.is_error === true || (typeof ev.subtype === "string" && ev.subtype !== "success");
      return bad ? { error: words(ev.result ?? ev.subtype), done: true } : typeof ev.result === "string" ? { text: ev.result, done: true } : { error: "", done: true };
    }
    return {};
  }
  const item = ev.item as Record<string, unknown> | undefined;
  if (typeof ev.type === "string" && ev.type.startsWith("item.") && item && typeof item === "object") {
    const t = String(item.type ?? "");
    // with code_mode_host off its own "exec" only fails: an attempt that did nothing is not a breach
    if (t === "tool_call" && item.tool === "exec") return {};
    if (!CODEX_WORDS.has(t)) return { violation: true };
    if (t === "agent_message" && ev.type === "item.completed" && typeof item.text === "string") return { text: item.text };
    return t === "error" ? { error: words(item.message) } : {};
  }
  if (ev.type === "turn.completed") return { done: true };
  if (ev.type === "turn.failed") return { error: words(ev.error), done: true };
  return ev.type === "error" ? { error: words(ev.message) } : {};
}

/** What one line of the tool's output says about the model and the tokens; {} when it says neither. Claude Code names the model in its first
 *  event and counts in its last; Codex counts at the end of a turn and names no model. The count is everything that went in (also what was
 *  read from or put in the tool's cache) and came out. */
export function readUsed(tool: AiTool, raw: string): Partial<Used> {
  let ev: Record<string, unknown>;
  try { ev = JSON.parse(raw); } catch { return {}; }
  if (!ev || typeof ev !== "object") return {};
  if (tool === "claude" && ev.type === "system" && ev.subtype === "init" && typeof ev.model === "string") return { model: ev.model };
  const u = (ev.type === (tool === "claude" ? "result" : "turn.completed") && ev.usage && typeof ev.usage === "object" ? ev.usage : null) as Record<string, unknown> | null;
  if (!u) return {};
  // Codex's input_tokens already hold the cached ones
  const keys = tool === "claude" ? ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"] : ["input_tokens", "output_tokens"];
  const said = keys.map((k) => u[k]).filter((n): n is number => Number.isSafeInteger(n) && (n as number) >= 0);
  return said.length ? { tokens: said.reduce((a, b) => a + b, 0) } : {};
}

const QUOTA = /usage limit|rate.?limit|quota|limit reached|hit your (?:[\w-]+ )*limit|limit will reset|limit\b.{0,30}\bresets?\b|out of (?:extra )?usage|credit balance|too many requests|\b429\b|exceeded your/i;
const SIGNED_OUT = /not (?:logged|signed) in|log ?in required|please (?:run )?\/?login|run `?(?:claude|codex) (?:auth )?login|sign(?:ed)?[ -]?in|(?:logged|signed) out|unauthori[sz]ed|\b401\b|invalid (?:\w+ key|credentials|token)|token (?:has )?(?:expired|is invalid)|(?:session|oauth).{0,20}expired|authentication (?:failed|required|error)/i;

/** Why a call failed, from what the tool said; the words themselves are thrown away. When in doubt: "other". */
export const reasonOf = (said: string): "quota" | "signed_out" | "other" => (QUOTA.test(said) ? "quota" : SIGNED_OUT.test(said) ? "signed_out" : "other");

const NO_MODEL = /\bmodel\b.{0,80}\b(?:not (?:supported|available|found|exist|enabled)|unsupported|unavailable|no access|(?:not|n't) have access)\b|\b(?:unknown|unsupported|invalid) model\b|model_not_found|not have access to .{0,40}\bmodel\b/i;
const BUSY = /capacity|overload|high demand|temporar|try again|later/i;
/** Did it fail because the account does not have the model that was named? Not when the model is only busy. */
export const modelMissing = (said: string) => reasonOf(said) === "other" && NO_MODEL.test(said) && !BUSY.test(said);

// ---------------------------------------------------------------------------------------------------- one call

export const CALL_MS = 5 * 60_000;
export const JOB_MS = 12 * 60_000;
const ms = (v: string | undefined, usual: number) => (/^\d{1,9}$/.test(v ?? "") ? Number(v) : usual);
export const callLimit = (env: Env = process.env) => ms(env.OJ_AI_CALL_MS, CALL_MS);
export const jobLimit = (env: Env = process.env) => ms(env.OJ_AI_JOB_MS, JOB_MS);

// Shared by every copy of this file a dev server loads: the programs running now, how to stop the run of a task, and whether
// this account was found not to have the model named for Codex (until the app is started again).
type Live = { children: Set<ChildProcess>; stops: Map<number, () => void>; hooked: boolean; noModel?: true };
const g = globalThis as unknown as { __ojAi?: Live };
const live: Live = (g.__ojAi ??= { children: new Set(), stops: new Map(), hooked: false });

/** Stop a program together with everything it started. */
function killAll(child: ChildProcess) {
  if (!child.pid) return;
  try {
    if (process.platform === "win32") child.kill("SIGKILL");
    else process.kill(-child.pid, "SIGKILL");
  } catch {
    try { child.kill("SIGKILL"); } catch { /* already gone */ }
  }
}

/** How a running task is stopped from anywhere in the app (lib/agent.ts closes tasks). Returns what takes `stop` away again;
 *  a newer run of the same task keeps its own. */
export function onStop(taskId: number, stop: () => void) {
  live.stops.set(taskId, stop);
  return () => { if (live.stops.get(taskId) === stop) live.stops.delete(taskId); };
}
export const stopTask = (taskId: number) => live.stops.get(taskId)?.();
export const stopEverything = () => { for (const stop of [...live.stops.values()]) stop(); };

// The program is started through a small shell line that watches this app: when the app is gone, however it went (a closed
// terminal window gives it no chance to clean up), the line stops the program and everything it started.
const WATCHED = '(while kill -0 "$1" 2>/dev/null; do sleep 2; done; kill -KILL 0) </dev/null >/dev/null 2>&1 & shift; exec "$@"';

type Started = { how: "exit" | "cut" | "timeout" | "stopped"; code: number | null; stderr: string };

/** THE ONLY PLACE AN AI PROGRAM IS STARTED: every step, for Claude Code and for Codex. Nothing else in the app may start one.
 *  Every program started is handed to the shared guard at once (o.guard.child): the master switch ends it, and what is left of
 *  it after a crash of the app is ended at the next start.
 *  It runs in an empty folder of its own, with a short list of variables and nothing but `input` on its stdin. onLine gets every
 *  line it prints and returns true to stop it, or "last" when it has answered (it then has 3 seconds to leave by itself).
 *  However this ends, the program and everything it started are gone afterwards. */
function startAi(o: { tool: FoundTool; args: string[]; input: string; signal: AbortSignal; limitMs: number; env?: Env; guard: AiGuard; onLine: (line: string) => boolean | "last" }): Promise<Started> {
  if (o.signal.aborted) return Promise.resolve({ how: "stopped", code: null, stderr: "" });
  if (!live.hooked) {
    live.hooked = true;
    process.on("exit", () => { for (const c of live.children) killAll(c); });
  }
  return new Promise((resolve) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oj-ai-"));
    let child: ChildProcess | null = null, finished = false, stderr = "", buf = "";
    const end = (how: Started["how"], code: number | null = null) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      o.signal.removeEventListener("abort", onAbort);
      if (child) { killAll(child); live.children.delete(child); }
      fs.rm(dir, { recursive: true, force: true }, () => {});
      resolve({ how, code, stderr });
    };
    const onAbort = () => end("stopped");
    const timer = setTimeout(() => end("timeout"), o.limitMs);
    o.signal.addEventListener("abort", onAbort);
    const line = (raw: string) => {
      const more = !finished && raw.trim() ? o.onLine(raw) : false;
      if (more === "last") setTimeout(() => end("cut"), 3000).unref();
      else if (more) end("cut");
    };
    try {
      const opts = { cwd: dir, env: minimalEnv(o.env ?? process.env, o.tool.path) as NodeJS.ProcessEnv, detached: true, stdio: ["pipe", "pipe", "pipe"] as ["pipe", "pipe", "pipe"] };
      const c = process.platform === "win32" ? spawn(o.tool.path, o.args, opts) : spawn("/bin/sh", ["-c", WATCHED, "oj", String(process.pid), o.tool.path, ...o.args], opts);
      child = c;
      live.children.add(c);
      o.guard.child(c);   // a stop that is already on ends it here, before it is given anything
      c.stdout.setEncoding("utf8");
      c.stdout.on("data", (d: string) => {
        buf += d;
        for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) { const l = buf.slice(0, i); buf = buf.slice(i + 1); line(l); }
        if (buf.length > 8_000_000) end("cut");
      });
      c.stderr.setEncoding("utf8");
      c.stderr.on("data", (d: string) => { stderr = `${stderr}${d}`.slice(-20_000); });
      c.on("error", () => end("exit", 127));
      c.on("close", (code) => { line(buf); end("exit", code); });
      c.on("exit", (code) => setTimeout(() => end("exit", code), 1000).unref());
      c.stdin.on("error", () => { /* it left before reading everything: its exit says why */ });
      c.stdin.end(o.input);
    } catch {
      end("exit", 127);
    }
  });
}

export type AiAnswer = { ok: true; text: string }
  /** said: the tool's own error words (its error events and stderr), for lib/guard/fail-note.ts, which alone decides what is kept */
  | { ok: false; code: "quota" | "signed_out" | "not_subscription" | "api_cap" | "timeout" | "lock" | "no_tool" | "other" | "stopped"; said?: string };
const no = (code: Exclude<AiAnswer, { ok: true }>["code"], said?: string): AiAnswer => ({ ok: false, code, ...(said?.trim() ? { said: said.trim() } : {}) });

type Ask = { tool: FoundTool; system: string; input: string; signal: AbortSignal; limitMs: number; env?: Env; guard: AiGuard };

/** May this pay? The subscription, always; a key that bills by use only when the user allowed it. Then the shared guard is told
 *  (it counts the day's API-billed materials and ends the run when the answer is no). Anything else is told too, so that the
 *  refusal is in the AI log, and is never let through. */
const mayPay = (g: AiGuard, seen: BillingSeen | null) => seen === "subscription" || (seen === "api" && g.apiAllowed);
async function pays(o: { guard: AiGuard }, seen: BillingSeen): Promise<AiAnswer | null> {
  const r = await o.guard.billing(seen);
  if (!r.ok) return no(r.code === "api_cap" ? "api_cap" : "not_subscription");
  return mayPay(o.guard, seen) ? null : no("not_subscription");
}

/** Codex prints nothing about who pays while it works, but `codex login status` (no AI call) says how it is signed in. Only the
 *  sentence for a ChatGPT account passes as the subscription; it is looked at and thrown away. The words for a key pass only when
 *  the user allowed billing by use. null: fine. */
async function codexSignIn(o: { tool: FoundTool; signal: AbortSignal; env?: Env; guard: AiGuard }): Promise<AiAnswer | null> {
  let said = "";
  const r = await startAi({ ...o, args: ["login", "status"], input: "", limitMs: 20_000, onLine: (l) => { said = `${said}\n${l}`.slice(-2000); return false; } });
  if (r.how === "stopped") return no("stopped");
  const all = `${said}\n${r.stderr}`;
  if (/^\s*Logged in using ChatGPT\s*$/m.test(all) && r.code === 0) return pays(o, "subscription");
  if (!all.trim() && (r.code === 126 || r.code === 127)) return no("no_tool");
  if (/not logged in/i.test(all)) return no("signed_out");
  return pays(o, r.code === 0 && codexLoginBilling(all) === "api" ? "api" : "unknown");
}

/** Ask the tool one thing and wait for its answer. A reach for a tool stops it at once; so does any sign that this is not the
 *  user's subscription, or no sign that it is: then nothing it says is taken. (A key that bills by use passes only when the user
 *  turned that on: the shared guard decides, o.guard.) */
export async function askAi(o: Ask & { args?: string[] }): Promise<AiAnswer> {
  const { tool } = o, began = Date.now(), api = o.guard.apiAllowed;
  const args = o.args ?? commandFor(tool.id, o.system, !live.noModel, api);
  if (lockProblems(tool.id, args, api).length) return no("lock");
  if (tool.id === "codex") {
    const problem = await codexSignIn(o);
    if (problem) return o.signal.aborted ? no("stopped") : problem;
  }
  const first = await askOnce(o, args);
  if (tool.id !== "codex" || o.args || !first.noModel || !args.includes("-m")) return first.answer;
  // the account does not have the model named: once more with the one Codex takes by itself, within the same time, and so from now on
  live.noModel = true;
  const again = commandFor(tool.id, o.system, false, api), limitMs = o.limitMs - (Date.now() - began);
  if (lockProblems(tool.id, again, api).length) return no("lock");
  return limitMs > 0 ? (await askOnce({ ...o, limitMs }, again)).answer : no("timeout");
}

async function askOnce(o: Ask, args: string[]): Promise<{ answer: AiAnswer; noModel?: boolean }> {
  const { tool } = o, end = (answer: AiAnswer) => ({ answer });
  // Codex said who pays before it was asked anything (codexSignIn); Claude Code says it in its first event
  let seen: BillingSeen | null = null, told: Promise<AiAnswer | null> | null = null;
  const known = tool.id === "codex";
  let text: string | null = null, said = "", done = false, failed = false, stop: "lock" | "unsure" | null = null;
  const named = args[args.indexOf(tool.id === "claude" ? "--model" : "-m") + 1];
  const used: Used = { model: args.includes(tool.id === "claude" ? "--model" : "-m") ? named ?? null : null, tokens: null };
  const r = await startAi({ tool, args, input: stdinFor(tool.id, o.system, o.input), signal: o.signal, limitMs: o.limitMs, env: o.env, guard: o.guard, onLine: (raw) => {
    const e = readEvent(tool.id, raw);
    if (o.guard.used) { const u = readUsed(tool.id, raw); if (u.model) used.model = u.model; if (u.tokens !== undefined && u.tokens !== null) used.tokens = (used.tokens ?? 0) + u.tokens; }
    if (e.violation) { stop = "lock"; return true; }
    if (e.error !== undefined) said = `${said}\n${e.error}`.slice(-20_000);
    if (e.init && !told) { seen = e.init; if (mayPay(o.guard, seen)) told = pays(o, seen); }
    // the first thing it says must be who pays, and that must be allowed: anything else before that, or another answer, ends it
    if (!known && !mayPay(o.guard, seen) && !e.quiet) { stop = "unsure"; return true; }
    if (e.text !== undefined) text = e.text;
    if (e.done) { done = true; failed = e.error !== undefined; }
    return done ? "last" : false;
  } });
  o.guard.used?.(used);
  const refused = told ? await told : null;   // the guard's own word on it (the day's number of API-billed materials, a switch turned off meanwhile)
  if (refused) return end(refused);   // (the guard ended the program itself: that is not the user's stop)
  if (r.how === "stopped" || r.how === "timeout") return end(no(r.how, r.how === "timeout" ? `${said}\n${r.stderr}` : undefined));
  if (stop === "lock") return end(no("lock"));
  const paid = known || mayPay(o.guard, seen);
  if (paid && done && !failed && text !== null) return end({ ok: true, text });
  const all = `${said}\n${r.stderr}`, why = reasonOf(all);
  // not the subscription, or no word about who pays: the guard is told (the refusal is then in the AI log) and nothing is taken
  if (why === "other" && !paid) return end(r.code === 126 || r.code === 127 ? no("no_tool") : (await pays(o, seen ?? "unknown")) ?? no("not_subscription"));
  return { answer: no(why, all), noModel: modelMissing(all) };
}
