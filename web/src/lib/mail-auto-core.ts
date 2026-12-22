// The daily email check (docs/specs/每天自动看邮件.md, DEC-012 / DEC-013): the folder it lives in, the launchd job that starts it,
// turning it on and off, importing what a run found, catching up a run the computer slept through. No server imports and
// everything the outside world offers (folder, launchctl, command lines, notification) can be swapped by environment
// variables, so the tests run it on fake ones and never touch the real ~/Library, launchctl or mailbox:
//   OJ_MAIL_DIR            the folder (default ~/Library/Application Support/open-jobhunt/mail)
//   OJ_MAIL_AGENTS_DIR     where the launchd job file goes (default ~/Library/LaunchAgents)
//   OJ_MAIL_LAUNCHCTL      the launchctl program   OJ_MAIL_CLAUDE / OJ_MAIL_CODEX   the AI tools' programs
//   OJ_MAIL_NOTIFY         the notification program (default osascript)   OJ_MAIL_TIMEOUT_MS   shorter timeout for tests
//   OJ_MAIL_AUTO=0         the web app does not start the check by itself
// In a test or CI run (CI or NODE_ENV=test) the real ones are refused: dir, agents dir and launchctl must all be swapped.
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as R from "../../mail-runner/runner-core.mjs";
import type { FailCode, MailTool } from "../../mail-runner/runner-core.mjs";
import { scopeCheck, STOP_FILE } from "./guard/stopfile.mjs";
import type { Guard } from "./guard/core";
import type { Clock, Db, trackWith } from "./track-core";

type Track = ReturnType<typeof trackWith>;
/** What this file asks of the shared guard layer (lib/guard): the stop marker, a run in the log, the processes to kill, the write that is logged and can
 *  be taken back, the billing the tool reports, and the take-back itself. The real one is `guard` from lib/guard; tests hand in one on their own database. */
export type MailGuard = Pick<Guard, "stopState" | "check" | "begin" | "end" | "note" | "child" | "commit" | "billingSeen" | "undoOne" | "adopt">;
export type Env = Record<string, string | undefined>;
export const DEFAULT_TIME = "07:00";
/** A run that is more than this late is run when the web page opens. */
export const CATCH_UP_AFTER_MS = 10 * 60 * 1000;
/** A result file that has waited this long is thrown away and its emails are read again (see importInbox). */
export const STALE_RESULT_MS = 2 * 86400_000;
const RUNNER_FILES = ["run.mjs", "runner-core.mjs", "guideline.md", "answer-schema.json"];
/** The runner's own copy of the stop marker's reader (lib/guard/stopfile.mjs), and the run id it must have to be one of ours (the label of the undo record). */
const RUN_ID_RE = /^\d{14}-\d{1,10}$/;

// ------------------------------------------------------------------------------------------------ paths and tools

export function mailPaths(env: Env, home = os.homedir()) {
  const dir = env.OJ_MAIL_DIR ? path.resolve(env.OJ_MAIL_DIR) : path.join(home, "Library", "Application Support", "open-jobhunt", "mail");
  const agents = env.OJ_MAIL_AGENTS_DIR ? path.resolve(env.OJ_MAIL_AGENTS_DIR) : path.join(home, "Library", "LaunchAgents");
  // another folder, another job name: a test can never touch the real job
  const label = env.OJ_MAIL_DIR ? `com.open-jobhunt.mail.${crypto.createHash("sha1").update(dir).digest("hex").slice(0, 8)}` : "com.open-jobhunt.mail";
  return {
    dir, agents, label, plist: path.join(agents, `${label}.plist`), launchctl: env.OJ_MAIL_LAUNCHCTL || "/bin/launchctl",
    file: (n: string) => path.join(dir, n), inbox: path.join(dir, "inbox"),
  };
}
export type Paths = ReturnType<typeof mailPaths>;

/** A test or CI run (or one on another data folder, OJ_DATA_DIR) must not reach the real folder, job or launchctl. */
export function realGuard(env: Env) {
  if ((env.CI || env.NODE_ENV === "test" || env.OJ_DATA_DIR) && !(env.OJ_MAIL_DIR && env.OJ_MAIL_AGENTS_DIR && env.OJ_MAIL_LAUNCHCTL)) throw new Error("mail_test_guard");
}

export type DetectedTool = { id: MailTool; name: string; supported: boolean; found: boolean; path: string | null };

function executable(p: string): string | null {
  try {
    const real = fs.realpathSync(p);
    if (!fs.statSync(real).isFile()) return null;
    fs.accessSync(real, fs.constants.X_OK);
    return real;
  } catch { return null; }
}

/** Where the AI tools' programs are (symlinks resolved). Claude Code is a native program and is run directly, not through node. */
export function detectTools(env: Env, platform: string, home = os.homedir()): DetectedTool[] {
  const onPath = (name: string) => (env.PATH ?? "").split(":").filter(Boolean).map((d) => path.join(d, name));
  const spots: Record<string, string[]> = {
    claude: [path.join(home, ".local", "bin", "claude"), path.join(home, ".claude", "local", "claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude", ...onPath("claude")],
    codex: ["/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex", "/Applications/Codex.app/Contents/Resources/codex", path.join(home, ".local", "bin", "codex"),
      "/opt/homebrew/bin/codex", "/usr/local/bin/codex", ...onPath("codex")],
    antigravity: [path.join(home, ".local", "bin", "agy"), "/opt/homebrew/bin/agy", "/usr/local/bin/agy", ...onPath("agy")],
  };
  const override: Record<string, string | undefined> = { claude: env.OJ_MAIL_CLAUDE, codex: env.OJ_MAIL_CODEX };
  return (Object.keys(R.TOOLS) as MailTool[]).map((id) => {
    const list = platform === "darwin" ? (override[id] ? [override[id] as string] : spots[id]) : [];
    let found: string | null = null;
    for (const p of list) { found = executable(p); if (found) break; }
    return { id, name: R.TOOLS[id].name, supported: R.TOOLS[id].supported, found: !!found, path: found };
  });
}

/** Which tool to offer first: Claude Code, then Codex (Antigravity is not supported yet). */
export const recommend = (tools: DetectedTool[]): MailTool | null => tools.find((t) => t.supported && t.found)?.id ?? null;

export const parseTime = (s: unknown): { hour: number; minute: number; text: string } | null => {
  const m = typeof s === "string" ? /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s.trim()) : null;
  return m ? { hour: Number(m[1]), minute: Number(m[2]), text: `${m[1].padStart(2, "0")}:${m[2]}` } : null;
};

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** The launchd job file: node and the script by their real paths, started every day at hour:minute. */
export function plistXml(o: { label: string; node: string; script: string; dir: string; hour: number; minute: number }) {
  const s = (v: string) => `<string>${xml(v)}</string>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${s(o.label)}
  <key>ProgramArguments</key>
  <array>${s(o.node)}${s(o.script)}${s("--trigger=schedule")}</array>
  <key>WorkingDirectory</key>${s(o.dir)}
  <key>StandardOutPath</key>${s(path.join(o.dir, "launchd.log"))}
  <key>StandardErrorPath</key>${s(path.join(o.dir, "launchd.log"))}
  <key>ProcessType</key><string>Background</string>
  <key>StartCalendarInterval</key>
  <dict><key>Hour</key><integer>${Math.trunc(o.hour)}</integer><key>Minute</key><integer>${Math.trunc(o.minute)}</integer></dict>
</dict>
</plist>
`;
}

// ------------------------------------------------------------------------------------------------ files

function privateFolder(dir: string) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.chmodSync(dir, 0o700); } catch { /* not ours to change */ }
}
/** Write to a temporary file, then rename: the runner never reads half a file. */
function writeFileAtomic(file: string, data: string, mode = 0o600) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, data, { mode });
  fs.renameSync(tmp, file);
}
function readJson<T = Record<string, unknown>>(file: string): T | null {
  try { return JSON.parse(fs.readFileSync(file, "utf8")) as T; } catch { return null; }
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

export type Config = { version: 1; tool: MailTool; bin: string; lang: "zh" | "en"; time: string; notify: string | null; timeoutMs?: number;
  /** the web app's data folder: the runner reads the stop marker there too (either copy saying stop is a stop) */
  dataDir?: string };
export type RunStatus = {
  runId: string; trigger: string; tool: string; startedAt: number; finishedAt: number; ok: boolean; reason: FailCode | null; paused: boolean; noJobs: boolean;
  read: number; updates: number; dropped: number; lastSuccessAt: number | null;
  /** the user stopped it: not a failure, nothing of the run was kept */
  stopped?: boolean; /** with `stopped`: true = only this check was skipped; false = AI was stopped (the whole stop's or the mail kind's) */ skipped?: boolean; /** with `stopped`: true = the web app was closed while it ran (not a skip, not a stop of AI); `skipped` is false then */ closed?: boolean; repeated?: number; reported?: { k: string; d?: string; due?: string | null; c?: number[]; at: number }[];
  /** a make-up run: why it was started ("missed": the time passed while the computer was off, "paused": the checks had paused for 30 days) */
  why?: "missed" | "paused";
  /** how many times the AI tool was run: 1, or 2 when the first answer was unreadable or incomplete */
  aiRuns?: number;
};
/** updated: how many jobs this run changed by itself (does not go down when they are taken back); changed: those still changed (not taken back), with company;
 *  undone: those taken back; undoable: how many "undo this run" can still take back; toPick: ALL questions still waiting for the user (the
 *  badge and the box count the same); picked: this run's questions the user has answered (a job picked, or "not any of them").
 *  (`updates` and `read` are the runner's own counts, as before: `updates` = what it handed in, changes and questions together.) */
export type LastRun = Omit<RunStatus, "reported"> & { changed: { card: number; company: string }[]; undoable: number; updated: number; undone: number; toPick: number; toPickRun: number; picked: number };

export type MailState = {
  supported: boolean; tools: DetectedTool[]; recommended: MailTool | null;
  /** Connected: the AI tool is chosen, its read-only lock was checked and the first sync worked (the runner folder is there). Manual sync needs only this. */
  connected: boolean;
  /** The daily job is installed (it has its own switch). Only this makes the make-up run, the 30-day pause and the failure pop-up apply. */
  schedule: boolean;
  /** Old name of `schedule` (kept for one round). */
  enabled: boolean;
  /** The first sync (the connecting) is going; `enablingSchedule`: the daily job will be installed when it works. */
  enabling: boolean; enablingSchedule: boolean;
  /** The connecting failed (the first sync): nothing was left on the computer. Cleared by the next try. */
  enableFailed: { reason: FailCode; tool: MailTool } | null;
  tool: MailTool | null; time: string; running: boolean; lastRun: LastRun | null; showFailDialog: boolean;
  /** the run that is going now: when it started and what started it ("schedule", "catchup", "retry", "manual", "enable") */
  thisRun: { startedAt: number; trigger: string } | null;
  /** the time and tool chosen last time (kept after turning it off, so turning it on again needs no choice) */
  prefs: { time: string; tool: MailTool } | null;
  /** the last run was a make-up run: "missed" (the computer was off at the time) or "paused" (the 30-day pause ended when the page was opened) */
  caughtUp: "missed" | "paused" | null;
  /** AI is stopped for this: "all" (the whole stop) or "mail" (the mail kind alone); null = not stopped. Turning on, "check now" and the make-up run
   *  are refused (409 { code: "ai_stopped" }) while it is not null; turning off, "stop this check", taking back and the time still work. */
  aiStopped: "all" | "mail" | null;
};

const TRIGGERS = new Set(["manual", "schedule", "catchup", "enable", "retry"]);
type GuardRun = { id: string; epoch: number; runnerId?: string; ended?: boolean };
type Mem = { gen: number; enabling: { tool: MailTool; schedule: boolean; time: string } | null; fail: { reason: FailCode; tool: MailTool } | null; busy: Promise<void> | null; importing: Promise<unknown> | null; stopped?: boolean; starting?: boolean; thisRun: { startedAt: number; trigger: string } | null;
  /** the guard's run for the check this app started (its log start is written before the runner is launched) */
  guardRun?: GuardRun | null; refused?: "ai_stopped" | "log_failed" | null };
type G = { __mail?: Mem };

export type MailDeps = {
  db: Db; sub?: <T>(fn: () => Promise<T>) => Promise<T>; track: Track; userId: () => Promise<string>; clock: (userId: string) => Promise<Clock>;
  env?: Env; platform?: string; runnerDir?: string; now?: () => number; node?: string;
  /** the shared guard layer (lib/guard). Without it nothing is logged or stopped (only for tests of the parts that do not need it). */
  guard?: MailGuard;
  /** the tailoring task of a job: closed when a letter marks the job as applied, open again when that is taken back (lib/agent.ts) */
  tasks?: { close: (userId: string, card: number) => Promise<unknown>; reopen: (userId: string, card: number) => Promise<unknown> };
  /** the web app's data folder (where the guard's stop marker lives); the runner reads it too */
  dataDir?: string;
};

/** A line of runs.jsonl (the runner's own record of its runs, see run.mjs) folded into one run. */
type Manifest = { id: string; at: number; end?: number; tool: string; trigger: string; result?: "ok" | "paused" | "no_jobs" | "stopped" | "failed"; reason?: string | null; tokens?: number | null; billing?: "subscription" | "api" | "unknown" | null; model?: string | null; skipped?: boolean; closed?: boolean };
const asBilling = (v: unknown): "subscription" | "api" | "unknown" | null => (v === "subscription" || v === "api" || v === "unknown" ? v : null);

export function mailWith(deps: MailDeps) {
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const now = deps.now ?? Date.now;
  /** one piece of a transaction that can be taken back on its own (lib/db.ts `sub`); without one the piece simply runs */
  const sub = <T,>(fn: () => Promise<T>): Promise<T> => (deps.sub ? deps.sub(fn) : fn());
  /** suggestions the import could not take are counted into the status of the run they came from (the page's "dropped") */
  const addDropped = (runId: string, n: number) => {
    const s = readJson<RunStatus>(P.file("status.json"));
    if (!s || s.runId !== runId) return;
    try { writeFileAtomic(P.file("status.json"), JSON.stringify({ ...s, dropped: (s.dropped ?? 0) + n })); } catch { /* the folder is gone */ }
  };
  const runnerDir = deps.runnerDir ?? path.resolve(process.cwd(), "mail-runner");
  const P = mailPaths(env);
  // the in-process state lives on globalThis (hot reload), one per folder
  const g = globalThis as unknown as G & Record<string, unknown>;
  const key = `__mail_${P.label}`;
  const mem = ((g[key] as NonNullable<G["__mail"]>) ??= { gen: 0, enabling: null, fail: null, busy: null, importing: null, thisRun: null } as Mem);

  const mac = () => platform === "darwin";
  const guard = () => realGuard(env);
  const configOf = () => readJson<Config>(P.file("config.json"));
  // the folders are chosen at run time (and swapped in tests): not part of the build's file tracing
  // the daily job's own switch: its plist is there
  const isScheduled = () => fs.existsSync(/* turbopackIgnore: true */ P.plist) && !!configOf();
  // connected: the first sync worked. The marker is written then; a folder from before this switch existed (job installed) counts as connected too.
  const isConnected = () => !!configOf() && (fs.existsSync(/* turbopackIgnore: true */ P.plist) || fs.existsSync(/* turbopackIgnore: true */ P.file("connected.json")));
  const markConnected = () => { try { writeFileAtomic(P.file("connected.json"), JSON.stringify({ version: 1, at: now() })); } catch { /* the folder is gone */ } };
  // Not async-blocking: the page polls this. No lock file = no `ps`; with one, a single `ps` (start time and command line together), asynchronously.
  const lockInfo = async () => {
    const l = readJson<R.RunLock>(P.file("run.lock"));
    // same rule as run.mjs: the process must be the run that made the lock (start time and this folder's run.mjs), not just a pid that is in use;
    // a live run is never taken over (a day at most)
    return l && typeof l.pid === "number" && now() - (l.at ?? 0) < 24 * 60 * 60 * 1000 && (await R.lockIsLiveAsync(l, P.dir)) ? l : null;
  };
  const isRunning = async () => !!mem.busy || !!(await lockInfo());

  async function langOf(userId: string): Promise<"zh" | "en"> {
    try {
      const p = await deps.db.one<{ locale: string }>("select locale from profiles where user_id = $1", [userId]);
      return p?.locale === "en" ? "en" : "zh";
    } catch { return "zh"; }
  }

  function copyRunner() {
    for (const f of RUNNER_FILES) writeFileAtomic(P.file(f), fs.readFileSync(path.join(/* turbopackIgnore: true */ runnerDir, f), "utf8"));
    // the stop marker's reader, from the guard layer: the runner checks the marker with the very code the app does
    writeFileAtomic(P.file("stopfile.mjs"), fs.readFileSync(path.join(/* turbopackIgnore: true */ runnerDir, "..", "src", "lib", "guard", "stopfile.mjs"), "utf8"));
  }
  /** After an upgrade the runner in the mail folder is an old copy: when any of its files differs from the source (or the config lacks a field this
   *  version writes, the data folder), the files are copied again and the config rewritten. Not while a check is at work. */
  async function refreshRunner() {
    const cfg = configOf();
    if (!cfg || (await isRunning())) return;
    const src = (f: string) => path.join(/* turbopackIgnore: true */ runnerDir, f);
    const pairs: [string, string][] = [...RUNNER_FILES.map((f): [string, string] => [P.file(f), src(f)]), [P.file("stopfile.mjs"), path.join(/* turbopackIgnore: true */ runnerDir, "..", "src", "lib", "guard", "stopfile.mjs")]];
    let stale = false;
    for (const [mine, theirs] of pairs) {
      try { if (!fs.existsSync(mine) || fs.readFileSync(mine, "utf8") !== fs.readFileSync(theirs, "utf8")) stale = true; } catch { /* no source to compare with */ }
    }
    const lacksDir = !!deps.dataDir && (cfg as { dataDir?: unknown }).dataDir !== path.resolve(deps.dataDir);
    if (!stale && !lacksDir) return;
    try { copyRunner(); writeConfig(cfg); } catch { /* the folder is gone, or the source is not there: the old copy stays */ }
  }
  function writeConfig(c: Config) {
    writeFileAtomic(P.file("config.json"), JSON.stringify({ ...c, ...(deps.dataDir ? { dataDir: path.resolve(deps.dataDir) } : {}) }));
  }

  // ---------------------------------------------------------------------------------------------- the stop marker (lib/guard)

  const G = deps.guard;
  /** Is AI stopped for this check: the whole stop, or the mail kind's own? */
  const aiStopped = (): "all" | "mail" | null => {
    if (!G) return null;
    const st = G.stopState();
    return st.stopped ? "all" : scopeCheck(st, "mail", null).stopped ? "mail" : null;
  };
  /** The guard's copy of the marker in this folder (it is written only into folders that exist, so a folder made now has none): the runner reads it
   *  before it starts, while it works and before it writes. Called when the folder is made, when a check starts and whenever the page opens, so that
   *  the two copies agree again after a write that failed or a resume. Either copy saying stop is a stop. */
  function syncStopCopy() {
    if (!G || !fs.existsSync(/* turbopackIgnore: true */ P.dir)) return;
    try {
      const st = G.stopState();
      const text = JSON.stringify({ v: 1, stopped: st.stopped, epoch: st.epoch, at: st.at || "", by: st.by === "ai" ? "ai" : "web", items: st.items ?? [] }) + "\n";
      let cur = "";
      try { cur = fs.readFileSync(P.file(STOP_FILE), "utf8"); } catch { /* none yet */ }
      if (cur !== text) writeFileAtomic(P.file(STOP_FILE), text);
    } catch { /* the folder is gone */ }
  }
  /** jobs.json: the jobs the user applied to, for the runner. openedAt is when the user last opened the web page. */
  async function writeJobs(userId: string, openedAt?: number) {
    const jobs = await deps.track.appliedForMail(userId);
    const keep = readJson<{ openedAt?: number }>(P.file("jobs.json"))?.openedAt;
    writeFileAtomic(P.file("jobs.json"), JSON.stringify({
      version: 1, updatedAt: now(), openedAt: openedAt ?? (typeof keep === "number" ? keep : now()),
      receipts: true,   // this web app takes in letters that confirm an application the user never marked: the runner looks for them (also with an empty list)
      jobs: jobs.map((j) => ({ card: j.card, company: j.company, title: j.title, ats: j.ats, application_id: j.application_id, applied_on: j.applied_on, stage: j.stage })),
    }));
  }

  // ---------------------------------------------------------------------------------------------- launchctl

  function launchctl(args: string[]): Promise<{ ok: boolean }> {
    return new Promise((resolve) => {
      execFile(/* turbopackIgnore: true */ P.launchctl, args, { timeout: 30_000 }, (err) => resolve({ ok: !err }));
    });
  }
  const domain = () => `gui/${process.getuid?.() ?? 501}`;
  async function install(time: { hour: number; minute: number }) {
    privateFolder(P.agents);
    const node = deps.node ?? fs.realpathSync(process.execPath);
    fs.writeFileSync(P.plist, plistXml({ label: P.label, node, script: P.file("run.mjs"), dir: P.dir, hour: time.hour, minute: time.minute }), { mode: 0o644 });
    await launchctl(["bootout", `${domain()}/${P.label}`]);   // a job of the same name from before: out first
    return (await launchctl(["bootstrap", domain(), P.plist])).ok;
  }
  /** Take the daily job out. false: it is still there (the plist stays then, so it can be tried again). "Not loaded" is not a failure. */
  async function uninstall(): Promise<boolean> {
    const out = await launchctl(["bootout", `${domain()}/${P.label}`]);
    // bootout also fails when the job was never loaded: only a job that still shows up afterwards counts as not removed
    if (!out.ok && (await launchctl(["print", `${domain()}/${P.label}`])).ok) return false;
    try { fs.rmSync(P.plist, { force: true }); } catch { return false; }
    return !fs.existsSync(/* turbopackIgnore: true */ P.plist);
  }
  /** waitBusy: false from inside the background work itself (it would wait for itself) */
  async function stopRunning(waitBusy: boolean) {
    const l = await lockInfo();
    if (l) {
      // the user ends this check from the page ("stop this check", turning it all off): the runner is told so, because a signal alone reads as "the app was closed"
      try { writeFileAtomic(P.file("user-stop.json"), JSON.stringify({ at: now() })); } catch { /* the folder is gone */ }
      // lockInfo proved the pid is the run (start time, command line). A signal goes to nothing else, ever.
      try { process.kill(l.pid, "SIGTERM"); } catch { /* gone */ }   // the runner ends the tool's group and writes "stopped"
      for (let i = 0; i < 30 && alive(l.pid); i++) await new Promise((r) => setTimeout(r, 100));
      // still there (and still the same run): the runner's own group (when the web app started it) and the tool's group are ended by force
      if (alive(l.pid) && R.lockIsLive(l, P.dir)) { try { process.kill(-l.pid, "SIGKILL"); } catch { try { process.kill(l.pid, "SIGKILL"); } catch { /* gone */ } } }
      // the tool's pid is checked the same way: only when it still started at the time the lock says
      if (l.child && R.childIsLive(l)) { try { process.kill(-l.child, "SIGKILL"); } catch { try { process.kill(l.child, "SIGKILL"); } catch { /* gone */ } } }
    }
    if (waitBusy && mem.busy) await mem.busy.catch(() => {});
  }
  /** Stop a run, take the job out, delete the folder. When the job is still there nothing else is deleted (it would be left running with no files). */
  async function wipe(waitBusy = true): Promise<{ ok: true } | { ok: false; code: "launchctl" | "folder" }> {
    await stopRunning(waitBusy);
    if (!(await uninstall())) return { ok: false, code: "launchctl" };
    // the runner's own record of its runs goes into the AI log first: it is deleted with the folder (stopped: one line per run)
    if (G && fs.existsSync(/* turbopackIgnore: true */ P.file("runs.jsonl"))) {
      const next = (mem.importing ?? Promise.resolve()).catch(() => {}).then(() => backfill(readManifest(), { force: true }));
      mem.importing = next;
      await next.catch(() => {});
    }
    try { fs.rmSync(P.dir, { recursive: true, force: true }); } catch { /* checked below */ }
    return fs.existsSync(/* turbopackIgnore: true */ P.dir) ? { ok: false, code: "folder" } : { ok: true };
  }

  // ---------------------------------------------------------------------------------------------- one run

  /** Start the runner and wait until it ends; then take in what it found. Returns its status. */
  async function runner(trigger: string, userId: string, why?: "missed" | "paused"): Promise<RunStatus | null> {
    const cfg = configOf();
    mem.refused = null;
    // The start goes into the log before anything is launched; stopped (or a log that cannot be written): nothing is launched at all.
    let gr: GuardRun | null = null;
    if (G) {
      const b = await G.begin({ actor: "mail", action: "mail_check", tool: cfg?.tool ?? null, kind: "mail" });
      if (!b.ok) { mem.refused = b.code === "stopped" ? "ai_stopped" : "log_failed"; return null; }
      gr = { id: b.runId, epoch: b.epoch };
      // written down at once: when the app is closed during this check, the next start finds its log start here and gives it its one end (settleLeft)
      try { writeFileAtomic(P.file("guardrun.json"), JSON.stringify({ id: b.runId, at: now() })); } catch { /* no folder: nothing to find later */ }
    }
    syncStopCopy();
    const startedAt = now();
    return new Promise((resolve) => {
      const child = spawn(deps.node ?? fs.realpathSync(process.execPath), [P.file("run.mjs"), `--trigger=${trigger}`, ...(why ? [`--why=${why}`] : [])], {
        cwd: P.dir, stdio: "ignore", detached: true, env: R.minimalEnv(env, cfg?.bin) as NodeJS.ProcessEnv,
      });
      mem.thisRun = { startedAt, trigger };
      if (G && gr) {
        // A stop kills the runner and the AI tool it started (the tool has a group of its own, found through run.lock) at once; the runner also looks at the
        // marker itself about every second, so that a stop works when this app is not open.
        G.child(gr.id, { kill: () => killRun(child.pid), once: (ev: string, cb: () => void) => child.once(ev, cb) }, { group: false });
      }
      let spawnFailed = false;
      child.on("error", (e) => { spawnFailed = true; mem.thisRun = null; if (G && gr) void G.end(gr.id, { status: "failed", note: "spawn", detail: e.message }); resolve(null); });
      child.on("close", async () => {
        mem.thisRun = null;
        if (spawnFailed) return;   // already ended above (a failed start can report `close` too): one end per start
        // this very run's own status (written by it, after it began) says which run of the runner's record it was
        const s0 = readJson<RunStatus>(P.file("status.json"));
        const runnerId = s0 && typeof s0.runId === "string" && RUN_ID_RE.test(s0.runId) && s0.startedAt >= startedAt - 5000 ? s0.runId : undefined;
        if (gr) mem.guardRun = { ...gr, runnerId };
        try { await importInbox(userId); } catch (e) { console.error("[open-jobhunt] mail import failed", (e as Error).message); }
        // not ended by the import (no news, a failure, stopped): its end goes into the log now, from the runner's record
        const cur = mem.guardRun;
        mem.guardRun = null;
        if (G && cur && !cur.ended) {
          try {
            const m = runnerId ? readManifest().get(runnerId) : undefined;
            await endRun(cur.id, m, runnerId ? {} : { status: "failed", note: "no_status" });
            if (runnerId) markLogged(runnerId);
          } catch { /* the log cannot be written: the run has no end row; the guard says so */ }
        }
        // the check is over and has its end: the note that finds a check the app was closed during is no longer needed
        if (gr && readJson<{ id?: unknown }>(P.file("guardrun.json"))?.id === gr.id) { try { fs.rmSync(P.file("guardrun.json"), { force: true }); } catch { /* gone */ } }
        resolve(readJson<RunStatus>(P.file("status.json")));
      });
    });
  }
  /** The runner's process group and the tool's (its pid is in run.lock; trusted only when it still started when the lock says), ended by force. */
  function killRun(pid: number | undefined) {
    const l = readJson<R.RunLock>(P.file("run.lock"));
    if (l?.child && R.childIsLive(l)) { try { process.kill(-l.child, "SIGKILL"); } catch { try { process.kill(l.child, "SIGKILL"); } catch { /* gone */ } } }
    if (pid) {
      // the runner is asked to end first (it writes "stopped" and keeps nothing); when it is still there a second later it is ended by force
      try { process.kill(pid, "SIGTERM"); } catch { /* gone */ }
      setTimeout(() => { try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } } }, 1000).unref();
    }
    return true;
  }
  const background = (p: Promise<unknown>) => {
    const done = p.then(() => {}, () => {}).finally(() => { if (mem.busy === done) mem.busy = null; });
    mem.busy = done;
  };

  /** Take what the runner left in inbox/ into the database: one suggestion at a time, each checked by track.submit (a bad one
   *  is dropped, not the rest). The same email is never taken twice. Then jobs.json is brought up to date. */
  type InboxBody = { updates?: unknown; seen?: unknown; runId?: unknown; at?: unknown; stop?: unknown; filteredAt?: unknown; rollback?: { lastSuccessAt?: unknown; reported?: unknown; receiptsAt?: unknown } };
  type Item = { card?: unknown; candidates?: unknown; company?: unknown; job_title?: unknown; to_stage?: unknown; source: string; summary?: unknown; email_subject?: unknown; email_date?: unknown; due_on?: unknown; sure: boolean; email_key?: unknown };
  /** Which job each fingerprinted email of a result was matched to, also those that changed nothing (the runner lists them as `seen`): remembered, so that
   *  the same email read again on another day and matched to another job (or step) is asked about. Called after the suggestions of the same result. */
  async function recordSeen(userId: string, body: InboxBody, runId: string | null) {
    for (const s of Array.isArray(body.seen) ? body.seen.slice(0, 300) : []) {
      const x = (s && typeof s === "object" ? s : {}) as Record<string, unknown>;
      if (typeof x.email_key !== "string" || !Number.isSafeInteger(x.card) || typeof x.to_stage !== "string") continue;
      try {
        await sub(() => deps.track.noteSeen(userId, x.email_key as string, x.card as number, x.to_stage as Parameters<Track["noteSeen"]>[3],
          typeof x.email_date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(x.email_date) ? x.email_date : null, runId));
      } catch { /* one entry that does not fit the table is left out */ }
    }
  }
  /** Jobs a letter just marked as applied: the AI is not asked to write their materials any more. (Not part of what is taken in: a failure here loses nothing.) */
  async function appliedNow(userId: string, cards: number[]) {
    for (const id of cards) try { await deps.tasks?.close(userId, id); } catch { /* the job is marked all the same */ }
  }
  const itemOf = (u: unknown): Item => {
    const x = (u && typeof u === "object" ? u : {}) as Record<string, unknown>;
    return JSON.parse(JSON.stringify({ card: x.card, candidates: x.candidates, company: x.company, job_title: x.job_title, to_stage: x.to_stage, source: "ai_email", summary: x.summary, email_subject: x.email_subject, email_date: x.email_date, due_on: x.due_on, sure: x.sure === true, email_key: x.email_key }));
  };

  // ---------------------------------------------------------------------------------------------- the runner's own record of its runs

  /** runs.jsonl (written by run.mjs, only ever added to): one `begin` and one `end` line per run, folded into one record each. */
  function readManifest(): Map<string, Manifest> {
    const out = new Map<string, Manifest>();
    let text = "";
    try { text = fs.readFileSync(P.file("runs.jsonl"), "utf8"); } catch { return out; }
    for (const line of text.split("\n").slice(-2000)) {
      let o: Record<string, unknown> | null = null;
      try { o = JSON.parse(line); } catch { continue; }
      if (!o || typeof o.id !== "string" || !RUN_ID_RE.test(o.id)) continue;
      const m = out.get(o.id) ?? { id: o.id, at: typeof o.at === "number" ? o.at : 0, tool: "", trigger: "" };
      if (o.e === "begin") Object.assign(m, { at: typeof o.at === "number" ? o.at : m.at, tool: String(o.tool ?? ""), trigger: String(o.trigger ?? "") });
      if (o.e === "end") {
        const r = o.result;
        Object.assign(m, { end: typeof o.at === "number" ? o.at : m.at, tool: String(o.tool ?? m.tool), trigger: String(o.trigger ?? m.trigger),
          result: r === "ok" || r === "paused" || r === "no_jobs" || r === "stopped" || r === "failed" ? r : "failed", reason: typeof o.reason === "string" ? o.reason : null,
          tokens: Number.isSafeInteger(o.tokens) && (o.tokens as number) >= 0 ? (o.tokens as number) : null, billing: asBilling(o.billing),
          skipped: typeof o.skipped === "boolean" ? o.skipped : undefined, closed: o.closed === true ? true : undefined,
          model: typeof o.model === "string" && /^[a-z0-9][a-z0-9._:-]{0,23}$/.test(o.model) ? o.model : null });
      }
      out.set(o.id, m);
    }
    return out;
  }
  const loggedIds = () => { const l = readJson<unknown>(P.file("logged.json")); return new Set(Array.isArray(l) ? l.filter((x): x is string => typeof x === "string") : []); };
  const markLogged = (id: string) => {
    try { const l = [...loggedIds()]; if (!l.includes(id)) writeFileAtomic(P.file("logged.json"), JSON.stringify([...l, id].slice(-300))); } catch { /* the folder is gone */ }
  };
  const logCode = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 30) || undefined;
  const statusOf = (m?: Manifest) => (!m || m.result === "failed" || !m.result ? "failed" : m.result === "stopped" ? "stopped" : "ok");
  // The reason code of a run that did not complete, for the AI log page (`why`): a failure's own code (api_login, signed_out, no_gmail, quota, timeout,
  // lock, other), `skipped` for a run the user skipped (told apart from `stopped`: all AI was stopped), paused, no_jobs.
  const noteOf = (m?: Manifest) => (!m?.result ? "no_record" : m.result === "failed" ? logCode(m.reason) ?? "failed" : m.result === "paused" || m.result === "no_jobs" ? m.result
    : m.result === "stopped" ? (m.closed ? "app_closed" : (m.skipped ?? !aiStopped()) ? "skipped" : "stopped") : undefined);

  /** The end of a run in the log: with the tool's token count and the billing it reported. A login that is not the subscription is also written as a
   *  refusal (the run was ended at once and nothing of it was kept). Only codes and numbers: no company, no job, no email. */
  async function endRun(id: string, m: Manifest | undefined, o: { status?: string; note?: string } = {}) {
    if (!G) return;
    // a pay-per-use login that was turned away is one row only (the end, with the code `api_login` in its note): no second `mail_api_login` row
    if (m?.billing === "api" && billedOf(m) === undefined) { /* turned away: nothing was spent, nothing to enter */ }
    else if (m?.billing === "api") await G.billingSeen(id, "api");
    else if (m?.billing === "subscription") await G.billingSeen(id, "subscription");
    const billing = billedOf(m);
    await G.end(id, { status: o.status ?? statusOf(m), tokens: m?.tokens ?? null, ...(billing ? { billing } : {}), note: withRan(m, o.note ?? noteOf(m)) });
  }
  /** What a run is entered as in the AI log's billing column. A check that was ended because the tool was signed in to pay per use did nothing and
   *  spent nothing: it is not entered as "api" (that would count against today's API runs and show "using API" on the page). The refusal itself is
   *  its own row (`mail_api_login`), and the reason stays in the end row's note. */
  const billedOf = (m?: Manifest): "subscription" | "api" | "unknown" | undefined => (m?.billing === "api" && m.result === "failed" && m.reason === "api_login" ? undefined : m?.billing ?? undefined);
  /** The moments the check really began and ended go into the row's note as `ran=<ms>-<ms>` (the row's own `at` is when it was written, which the hash
   *  chain needs; for a check reported afterwards that is later than it ran). The log page reads it back (`ranAt`, `ranEndAt`). */
  const withRan = (m: Manifest | undefined, note?: string) => {
    const ran = m && Number.isFinite(m.at) && m.at > 1e9 && Number.isFinite(m.end ?? m.at) ? `ran=${Math.trunc(m.at)}-${Math.trunc(m.end ?? m.at)}` : "";
    // the model last, as `model=<code>`: the log is cut at 80 characters, and a cut model name does less harm than a cut reason
    const model = m?.model && /^[a-z0-9][a-z0-9._:-]{0,23}$/.test(m.model) ? `model=${m.model}` : "";
    // what started it, as `trigger=<word>` straight after the time (only the five known words): the AI record tells a press of the button from the daily job
    const trigger = m?.trigger && TRIGGERS.has(m.trigger) ? `trigger=${m.trigger}` : "";
    return [ran, trigger, note, model].filter(Boolean).join(",") || undefined;
  };

  /** The stop numbers a result was made under still stand: the whole stop's and the mail kind's, both as they were when the run began. */
  function stampOk(s: unknown): boolean {
    if (!G) return true;
    const x = s as { epoch?: unknown; sig?: unknown } | null;
    if (!x || !Number.isSafeInteger(x.epoch) || typeof x.sig !== "string") return false;
    return x.epoch === G.stopState().epoch && x.sig === G.check("mail", null).sig;
  }

  /** A result that cannot be taken in (a stop came while it was made): the file is thrown away, and the run's emails are as if never read: they leave
   *  `reported` and the time of the last good run goes back to what it was before this run, so the next run reads them again. false: a check is
   *  running now (it would write status.json over this), so the file stays for the next time. */
  async function discard(file: string, body: InboxBody | null): Promise<boolean> {
    if (await lockInfo()) return false;
    const st = readJson<RunStatus & { reported?: { k?: string; e?: string; c?: number[]; at?: number }[] }>(P.file("status.json"));
    // A file from a runner of an older version has no `rollback` (and no stop numbers): what it does not say is worked out from this run's own status
    // (when that is the file's run): the emails it reported are the ones recorded since it began, and the last good time goes back to "none", so the
    // next check reads the first-run window again. A file whose run is not the one in status.json leaves the status alone.
    // (Not only the file whose run is the one in status.json: with two old files waiting, the earlier one's emails were reported before the later run
    // began, and status.json holds the later run: everything recorded since the earlier file's start is given back.)
    const old = !body?.rollback && !!st && typeof body?.at === "number";
    const rb = body?.rollback ?? (old ? { lastSuccessAt: null, reported: [] } : undefined);
    if (st && rb) {
      const idOf = (x: { k?: string; e?: string; c?: number[] }) => `${x.k ?? ""}|${x.e ?? ""}|${(x.c ?? []).join(",")}`;
      const t = typeof body?.filteredAt === "number" ? body.filteredAt : null;
      const since = old && typeof body?.at === "number" ? body.at : null;
      const rest = (Array.isArray(st.reported) ? st.reported : []).filter((x) => x && (since !== null ? !(typeof x.at === "number" && x.at >= since) : x.at !== t));
      const have = new Set(rest.map(idOf));
      for (const x of Array.isArray(rb.reported) ? (rb.reported as typeof rest) : []) if (x && typeof x.k === "string" && !have.has(idOf(x))) rest.push(x);
      const before = typeof rb.lastSuccessAt === "number" ? rb.lastSuccessAt : null;
      const cur = typeof st.lastSuccessAt === "number" ? st.lastSuccessAt : null;
      const next: Record<string, unknown> = { ...st, reported: rest, lastSuccessAt: before === null ? null : cur === null ? before : Math.min(cur, before),
        // when letters that confirm an application were first looked for (that check goes 30 days back): back to what it was, too
        receiptsAt: typeof rb.receiptsAt === "number" ? rb.receiptsAt : null };
      // this very run's status says it was stopped (not a failure: the page shows no pop-up), with nothing of it kept
      if (st.runId === body?.runId) Object.assign(next, { ok: false, stopped: true, skipped: false, reason: null, paused: false, noJobs: false, read: 0, updates: 0, dropped: 0, repeated: 0 });
      try { writeFileAtomic(P.file("status.json"), JSON.stringify(next)); } catch { /* the folder is gone */ }
    }
    fs.rmSync(file, { force: true });
    return true;
  }

  /** Take what the runner left in inbox/ into the database, one result file at a time: the start and end of the run in the AI log, the writes in one
   *  logged transaction that can be taken back as a whole (lib/guard), each suggestion checked by track.submit (a bad one is dropped, not the rest).
   *  The same email is never taken twice. A file is thrown away (and its emails read again later) when a stop came after the run began; nothing is
   *  taken in while AI is stopped; when the log cannot be written the file stays for the next time. Then jobs.json is brought up to date. */
  function importInbox(userId: string, o: { force?: boolean } = {}): Promise<{ auto: number; proposed: number }> {
    const run = async () => {
      const total = { auto: 0, proposed: 0 };
      // A check this app started is still at work (its result file may already be there, its status and end not yet): its own end takes the file in,
      // under the start already in the log. The page asking `open` every few seconds must not take it in here (that made a second start, and left the
      // first one as "still at work").
      if (G && mem.thisRun) return total;
      let names: string[] = [];
      try { names = fs.readdirSync(/* turbopackIgnore: true */ P.inbox).filter((n) => n.endsWith(".json")).sort(); } catch { names = []; }
      const clock = await deps.clock(userId);
      const manifest = readManifest();
      let took = 0;
      for (const n of names) {
        const f = path.join(P.inbox, n);
        const body = readJson<InboxBody>(f);
        const runId = typeof body?.runId === "string" ? body.runId : null;
        const items = Array.isArray(body?.updates) ? body.updates.slice(0, 300).map(itemOf) : [];   // (the runner puts letters that confirm an application first: they make the jobs that later news is about)
        if (!G) {
          for (const item of items) {
            const r = await deps.track.submit(userId, [item], clock, { runId, keys: true }).catch(() => null);
            if (r?.ok) { total.auto += r.auto; total.proposed += r.proposed; await appliedNow(userId, r.applied); }
          }
          await recordSeen(userId, body ?? {}, runId).catch(() => {});
          fs.rmSync(f, { force: true });
          took++;
          continue;
        }
        if (aiStopped()) break;   // nothing is taken in while stopped; after a resume the file's stop numbers do not fit and it is thrown away
        if (!body || !runId || !RUN_ID_RE.test(runId)) { fs.rmSync(f, { force: true }); continue; }
        const m = manifest.get(runId);
        // the run in the log: the one this app started (its start was written before the runner was launched), or a start written now for a check that ran by itself
        let gr: GuardRun | null = mem.guardRun && mem.guardRun.runnerId === runId && !mem.guardRun.ended ? mem.guardRun : null;
        const mine = gr;
        // Every file has two ends, and no third: it is taken in (a suggestion that cannot be taken is dropped and counted), or it is thrown away and the
        // run's `reported` and `lastSuccessAt` go back, so the next check reads those emails again. A file that waits for ever (a log that never
        // works, a write that fails each time) is the third end: after two days it is thrown away the second way.
        const stale = typeof body.at === "number" && now() - body.at > STALE_RESULT_MS;
        try {
        if (stale) {
          if (!(await discard(f, body))) continue;
          if (gr) { await endRun(gr.id, m, { status: "failed", note: "stale_result" }); gr.ended = true; markLogged(runId); }
          else if (await logPast(runId, m, { status: "failed", note: "stale_result" })) markLogged(runId);
          continue;
        }
        if (!stampOk(body.stop)) {
          if (!(await discard(f, body))) continue;   // a check is running: the file waits
          if (gr) { await endRun(gr.id, m, { status: "stopped", note: "discarded" }); gr.ended = true; markLogged(runId); }
          else if (await logPast(runId, m, { status: "stopped", note: "discarded" })) markLogged(runId);
          continue;
        }
        if (!gr) {
          const b = await G.begin({ actor: "mail", action: "mail_check", tool: m?.tool || undefined, kind: "mail" });
          if (!b.ok) { if (b.code === "stopped") break; mem.refused = "log_failed"; break; }   // stopped, or no log: the file stays
          gr = { id: b.runId, epoch: b.epoch };
        }
        const c = await G.commit(gr.id, gr.epoch, async () => {
          const t = { auto: 0, proposed: 0, dropped: 0, applied: [] as number[] };
          for (const item of items) {
            // one bad suggestion must not undo the others: each is its own piece of the same transaction (deps.db.sub). Not a plain `savepoint` through
            // deps.db.q: the real database runs every statement under a savepoint of its own, and releasing ours takes that one with it.
            try {
              const r = await sub(() => deps.track.submit(userId, [item], clock, { runId, keys: true }));
              // (news of a company the user does not follow has no job to go to: dropped and counted, like a suggestion that does not fit)
              if (r?.ok) { t.auto += r.auto; t.proposed += r.proposed; t.applied.push(...r.applied); t.dropped += r.skipped.filter((s) => s.reason === "no_job").length; } else t.dropped++;
            } catch { t.dropped++; }
          }
          // after the suggestions (so that they do not meet their own record): which job each fingerprinted email was matched to, also those that changed nothing
          await recordSeen(userId, body, runId);
          return t;
        }, { watch: [{ table: "cards", where: "user_id = $1", params: [userId] }], user: userId, label: `mail_run:${runId}` });
        if (c.ok) {
          total.auto += c.value.auto; total.proposed += c.value.proposed;
          fs.rmSync(f, { force: true });
          await appliedNow(userId, c.value.applied);
          took++;
          if (c.value.dropped) addDropped(runId, c.value.dropped);
          await endRun(gr.id, m);
          gr.ended = true;
          markLogged(runId);
        } else if (c.code === "stopped") {
          // a stop came between the check and the write: nothing was written; the file goes the way a stale one does
          if (await discard(f, body)) markLogged(runId);
          await endRun(gr.id, m, { status: "stopped", note: "discarded" });
          gr.ended = true;
        } else {
          // the log could not be written: nothing was written either; the file stays
          mem.refused = "log_failed";
          await G.end(gr.id, { status: "failed", note: "log_failed" });
          gr.ended = true;
          break;
        }
        } catch (e) {
          // the import itself broke (a database error, a full disk): nothing of this file was written (the transaction is gone), the run does not stay
          // "at work" in the log, and the file is thrown away with its emails given back, so that they are read again
          console.error("[open-jobhunt] mail import of one result failed", (e as Error).message);
          let thrown = false;
          try { thrown = await discard(f, body); } catch { /* the folder is gone */ }
          const g2 = gr ?? mine;
          const why = { status: "failed", note: "import_failed" };
          try {
            if (g2 && !g2.ended) { g2.ended = true; await endRun(g2.id, m, why); }
            else if (!g2 && thrown) await logPast(runId, m, why);
            if (thrown) markLogged(runId);
          } catch { /* the log cannot be written */ }
        }
      }
      if (G) await backfill(manifest, o);
      if (took && fs.existsSync(/* turbopackIgnore: true */ P.file("jobs.json"))) await writeJobs(userId);
      return total;
    };
    const next = (mem.importing ?? Promise.resolve()).catch(() => {}).then(run);
    mem.importing = next;
    return next as Promise<{ auto: number; proposed: number }>;
  }

  /** A run that is over (and whose result was thrown away, or that had none) goes into the log from the runner's own record: its start and its end,
   *  with the tool, how it ended, the token count and the billing. Stopped (or an unwritable log): not now; `force` (turning it off, which deletes the
   *  record) writes one line for the whole run instead. */
  async function logPast(id: string, m: Manifest | undefined, o: { status?: string; note?: string; force?: boolean } = {}): Promise<boolean> {
    if (!G || loggedIds().has(id)) return true;
    const b = await G.begin({ actor: "mail", action: "mail_check", tool: m?.tool || undefined, kind: "mail" });
    if (b.ok) { await endRun(b.runId, m, o); return true; }
    if (b.code === "stopped" && o.force) {
      return G.note({ event: "mail_run", actor: "mail", action: "mail_check", status: o.status ?? statusOf(m), tool: m?.tool || null, billing: billedOf(m), tokens: m?.tokens ?? null, note: withRan(m, o.note ?? noteOf(m)) });
    }
    return false;
  }
  /** A check this app began in the log and was closed during (the log has its start, no end). A check is ONE line in the AI record: the startup sweep of
   *  lib/guard leaves the actor "mail" alone, and it is finished here, from the runner's own record: with its real result (a result file still to be
   *  taken in goes in under this same start), or "stopped / app_closed" when the runner left nothing. */
  async function settleLeft(): Promise<void> {
    if (!G) return;
    const link = readJson<{ id?: unknown; at?: unknown }>(P.file("guardrun.json"));
    if (!link || typeof link.id !== "string" || !/^[\w-]{1,60}$/.test(link.id) || typeof link.at !== "number") return;
    if (mem.guardRun?.id === link.id || mem.thisRun || (await lockInfo())) return;   // this app's own check, or one that is going
    const a = await G.adopt(link.id, "mail");
    if (!a.ok) { if (a.code === "ended" || a.code === "unknown_run") { try { fs.rmSync(P.file("guardrun.json"), { force: true }); } catch { /* gone */ } } return; }
    const done = loggedIds();
    // the run of the runner's record that this start launched: the first one that began after it and is not in the log yet
    const m = [...readManifest().values()].filter((x) => x.at >= (link.at as number) - 5000 && !done.has(x.id)).sort((x, y) => x.at - y.at)[0];
    const gr: GuardRun = { id: link.id, epoch: a.epoch, runnerId: m?.id };
    if (m && fs.existsSync(/* turbopackIgnore: true */ path.join(P.inbox, `${m.id}.json`))) { mem.guardRun = gr; return; }   // its result is taken in under this start, which ends it
    if (m) {
      const rec: Manifest = m.end ? m : { ...m, end: m.at, result: "failed", reason: "interrupted", tokens: null, billing: null };
      await endRun(link.id, rec, {});
      markLogged(m.id);
    } else await endRun(link.id, undefined, { status: "stopped", note: "app_closed" });
    try { fs.rmSync(P.file("guardrun.json"), { force: true }); } catch { /* gone */ }
  }
  /** Every finished run of the runner's record that is not in the log yet, once each (also those with no news, which have no result file). */
  async function backfill(manifest: Map<string, Manifest>, o: { force?: boolean } = {}) {
    if (!G) return;
    const done = loggedIds();
    const running = !!(await lockInfo());
    const cut = now() - 30 * 86400_000;
    for (const m of [...manifest.values()].sort((a, b) => a.at - b.at)) {
      if (done.has(m.id) || m.at < cut) continue;
      if (mem.guardRun?.runnerId === m.id) continue;   // the one this app started is ended by its own import
      let rec: Manifest | undefined = m;
      if (!m.end) {
        if (running || now() - m.at < 60_000) continue;   // still going
        rec = { ...m, end: m.at, result: "failed", reason: "interrupted", tokens: null, billing: null };
      }
      if (fs.existsSync(/* turbopackIgnore: true */ path.join(P.inbox, `${m.id}.json`)) && !o.force) continue;   // its result is still to be taken in: that logs it
      if (await logPast(m.id, rec, { force: o.force })) markLogged(m.id); else if (!o.force) break;
    }
  }

  // ---------------------------------------------------------------------------------------------- reading

  async function lastRunOf(userId: string): Promise<LastRun | null> {
    const s = readJson<RunStatus>(P.file("status.json"));
    if (!s || typeof s.startedAt !== "number") return null;
    const rows = await deps.track.appliedForAi(userId).catch(() => []);
    const names = new Map(rows.map((r) => [r.card, r.company]));
    const ids = (await deps.db.q<{ card_id: number }>(
      `select distinct card_id::int from card_updates where user_id = $1 and source = 'ai_email' and auto and status = 'confirmed' and undone_at is null
          and card_id is not null and run_id = $2 and from_stage is distinct from to_stage`, [userId, s.runId]).catch(() => [])).map((r) => r.card_id);
    const undoable = await deps.track.undoableInRun(userId, s.runId).catch(() => 0);
    // every job this run changed by itself, taken back or not: the count does not go down with an undo
    const updated = (await deps.db.one<{ n: number }>(
      `select count(distinct card_id)::int as n from card_updates where user_id = $1 and source = 'ai_email' and auto and status = 'confirmed'
          and card_id is not null and run_id = $2 and from_stage is distinct from to_stage`, [userId, s.runId]).catch(() => null))?.n ?? ids.length;
    // toPick: every question still waiting (as the badge and the box on the page count them), not only this run's; picked: this run's
    // questions the user answered (a job picked or "not any of them"; one taken back is waiting again and not counted)
    const { tz } = await deps.clock(userId);
    const toPick = (await deps.track.proposals(userId, tz).catch(() => [])).length;
    const picked = await deps.track.pickedInRun(userId, s.runId).catch(() => 0);
    const { reported: _kept, ...rest } = s;   // the hashes of what was reported are for the runner only
    void _kept;
    // toPickRun: only the questions THIS check brought (what a chat's `track submit` leaves is not the check's), still waiting
    const toPickRun = await deps.track.toPickInRun(userId, s.runId).catch(() => 0);
    return { ...rest, changed: ids.map((card) => ({ card, company: names.get(card) ?? "" })), undoable, updated, undone: Math.max(0, updated - ids.length), toPick, toPickRun, picked };
  }

  // the time and tool chosen last time: kept as a row in events (not private, and nothing else of the app is touched)
  async function readPrefs(userId: string): Promise<{ time: string; tool: MailTool } | null> {
    const r = await deps.db.one<{ data: { time?: unknown; tool?: unknown } }>("select data from events where user_id = $1 and kind = 'mail_prefs' order by id desc limit 1", [userId]).catch(() => null);
    const time = parseTime(r?.data?.time);
    const tool = r?.data?.tool === "claude" || r?.data?.tool === "codex" ? r.data.tool : null;
    return time && tool ? { time: time.text, tool } : null;
  }
  async function savePrefs(userId: string, p: { time: string; tool: MailTool }) {
    await deps.db.q("insert into events (user_id, kind, data) values ($1, 'mail_prefs', $2::jsonb)", [userId, JSON.stringify(p)]);
  }

  async function state(): Promise<MailState> {
    const userId = await deps.userId();
    const tools = detectTools(env, platform);
    let guarded = false;
    try { guard(); } catch { guarded = true; }   // a test run never reads the real folder
    const connected = mac() && !guarded && isConnected() && !mem.enabling;
    const schedule = connected && isScheduled();
    const cfg = connected || mem.enabling ? configOf() : null;
    const lastRun = connected ? await lastRunOf(userId) : null;
    let showFailDialog = false;
    // the pop-up belongs to the daily job: a failed manual sync is told to that request (and shows in lastRun), never as a pop-up
    if (schedule && lastRun && lastRun.trigger !== "manual" && !lastRun.ok && !lastRun.paused && !lastRun.stopped) {
      const { today } = await deps.clock(userId);
      showFailDialog = !(await deps.db.one(
        "select 1 as k from events where user_id = $1 and kind = 'mail_fail_dialog' and (data->>'day' = $2 or data->>'run' = $3) limit 1", [userId, today, lastRun.runId]));
    }
    const prefs = await readPrefs(userId);
    const lock = await lockInfo();
    const rec = prefs && tools.find((t) => t.id === prefs.tool)?.found ? prefs.tool : recommend(tools);
    return {
      supported: mac(), tools, recommended: rec, connected, schedule, enabled: schedule, enabling: !!mem.enabling, enablingSchedule: !!mem.enabling?.schedule, enableFailed: mem.fail,
      tool: cfg?.tool ?? mem.enabling?.tool ?? null, time: cfg?.time ?? prefs?.time ?? DEFAULT_TIME, running: !!mem.busy || !!lock, lastRun, showFailDialog,
      thisRun: lock ? { startedAt: lock.at, trigger: lock.trigger ?? "schedule" } : mem.thisRun, prefs,
      caughtUp: lastRun && lastRun.trigger === "catchup" && lastRun.ok && !lastRun.paused ? (lastRun.why === "paused" ? "paused" : "missed") : null,
      aiStopped: aiStopped(),
    };
  }

  // ---------------------------------------------------------------------------------------------- turning on and off

  type Fail = { ok: false; code: "unsupported" | "no_tool" | "bad_time" | "bad_request" | "test_guard" | "not_enabled" | "launchctl" | "ai_stopped"; reason?: "off"; scope?: "all" | "mail" };

  /** Connect: write the files, check the read-only lock and run once now (the first sync, 30 days back). With `schedule` the daily job is installed
   *  when that run works; without it no job is installed (a manual sync). Returns at once; the first run takes a minute or two (state() says
   *  "enabling"). A failed first run leaves nothing behind. `strict`: the tool must be given (manual sync); otherwise the saved or recommended one is used. */
  async function connect(o: { tool?: unknown; time?: unknown; schedule: boolean; strict?: boolean }, trigger: string): Promise<{ ok: true; started: boolean } | Fail> {
    if (!mac()) return { ok: false, code: "unsupported" };
    try { guard(); } catch { return { ok: false, code: "test_guard" }; }
    if (mem.enabling || isConnected()) return { ok: true, started: false };
    { const sc = aiStopped(); if (sc) return { ok: false, code: "ai_stopped", scope: sc }; }   // stopped: nothing is made, nothing is started (scope: all AI, or only the mail check)
    const tools = detectTools(env, platform);
    const userId = await deps.userId();
    // what was chosen last time is the default (the time and tool survive turning it off)
    const prefs = await readPrefs(userId);
    const id = (o.tool ?? (o.strict ? null : prefs && tools.find((x) => x.id === prefs.tool)?.found ? prefs.tool : recommend(tools))) as MailTool | null;
    const t = tools.find((x) => x.id === id);
    if (!t || !t.supported || !t.found || !t.path) return { ok: false, code: "no_tool" };
    const time = parseTime(o.time ?? prefs?.time ?? DEFAULT_TIME);
    if (!time) return { ok: false, code: "bad_time" };
    const gen = ++mem.gen;
    mem.enabling = { tool: t.id, schedule: o.schedule, time: time.text };
    mem.fail = null;
    mem.stopped = false;
    const lang = await langOf(userId);
    background((async () => {
      const fail = async (reason: FailCode) => { await wipe(false); if (gen === mem.gen) mem.fail = { reason, tool: t.id }; };
      try {
        privateFolder(P.dir);
        privateFolder(P.inbox);
        copyRunner();
        writeConfig({ version: 1, tool: t.id, bin: t.path as string, lang, time: time.text, notify: env.OJ_MAIL_NOTIFY ?? null,
          ...(env.OJ_MAIL_TIMEOUT_MS ? { timeoutMs: Number(env.OJ_MAIL_TIMEOUT_MS) } : {}) });
        // a folder made now has no copy of the stop marker yet (the guard writes into folders that exist): the current one goes in before anything runs
        syncStopCopy();
        await writeJobs(userId, now());
        const s = await runner(trigger, userId);
        if (gen !== mem.gen) return;   // turned off while the first run was going
        // stopped by the user: it was never turned on, nothing is left, and no reason is shown
        if (mem.stopped || s?.stopped || mem.refused === "ai_stopped" || (aiStopped() && !s?.ok)) return await wipe(false);
        if (mem.refused === "log_failed") return await fail("other");
        if (!s || !s.ok) return await fail(s?.reason ?? "other");
        markConnected();   // the first sync worked: connected (with or without the daily job)
        // the daily job is installed only when it is asked for (it may have been switched on, or off, while the first sync went)
        const want = mem.enabling?.schedule ?? o.schedule;
        const when = parseTime(mem.enabling?.time ?? time.text) ?? time;
        if (want && !(await install(when))) return await fail("other");
        if (gen !== mem.gen) { await wipe(false); return; }
        if (want && when.text !== time.text) writeConfig({ ...(configOf() ?? {}) as Config, time: when.text });
        await savePrefs(userId, { time: when.text, tool: t.id });
      } catch {
        await fail("other");
      } finally {
        if (gen === mem.gen) mem.enabling = null;
      }
    })());
    return { ok: true, started: true };
  }

  /** Old way to turn the daily job on (kept): the same as `schedule({ on: true })`. */
  async function enable(o: { tool?: unknown; time?: unknown }): Promise<{ ok: true; started: boolean } | Fail> {
    return schedule({ on: true, tool: o.tool, time: o.time });
  }

  /** Manual sync: "sync now". Not connected yet: `tool` is required; the runner is written, the read-only lock is checked and the first sync
   *  (30 days back) runs, with NO daily job; a failure leaves nothing behind (state().enableFailed says why). Connected: one check now
   *  (from the last good sync, one day more, repeats are told apart by memory). Presses at once start one check; AI stopped: 409 ai_stopped. */
  async function sync(o: { tool?: unknown } = {}): Promise<{ ok: true; started: boolean } | Fail> {
    if (!mac()) return { ok: false, code: "unsupported" };
    try { guard(); } catch { return { ok: false, code: "test_guard" }; }
    if (mem.enabling) return { ok: true, started: false };
    if (!isConnected()) return connect({ tool: o.tool, schedule: false, strict: true }, "manual");
    return check("manual");
  }

  /** The daily job's own switch. on: install the job (not connected yet: the first sync runs first, the job is installed when it works).
   *  off: only the job is taken out; the connection, the record and manual sync stay. `tool` only matters when it is not connected yet. */
  async function schedule(o: { on?: unknown; tool?: unknown; time?: unknown }): Promise<{ ok: true; started: boolean } | Fail> {
    if (typeof o.on !== "boolean") return { ok: false, code: "bad_request" };
    if (!mac()) return { ok: false, code: "unsupported" };
    try { guard(); } catch { return { ok: false, code: "test_guard" }; }
    if (!o.on) {
      // the first sync is going: the job is simply not going to be installed after it
      if (mem.enabling) { mem.enabling.schedule = false; return { ok: true, started: false }; }
      if (!isScheduled()) return { ok: true, started: false };
      markConnected();   // a folder from before the marker existed: it stays connected without the job
      return (await uninstall()) ? { ok: true, started: false } : { ok: false, code: "launchctl" };
    }
    const time = o.time === undefined ? null : parseTime(o.time);
    if (o.time !== undefined && !time) return { ok: false, code: "bad_time" };
    if (mem.enabling) {
      mem.enabling.schedule = true;
      if (time) mem.enabling.time = time.text;
      return { ok: true, started: false };
    }
    if (isScheduled()) {
      if (time) { const r = await settings({ time: o.time }); if (!r.ok) return r; }
      return { ok: true, started: false };
    }
    const cfg = configOf();
    if (!cfg || !isConnected()) return connect({ tool: o.tool, time: o.time, schedule: true }, "enable");
    { const sc = aiStopped(); if (sc) return { ok: false, code: "ai_stopped", scope: sc }; }   // turning the job on is refused while AI is stopped, as before
    const prefs = await readPrefs(await deps.userId());
    const when = time ?? parseTime(cfg.time) ?? parseTime(prefs?.time ?? DEFAULT_TIME) ?? parseTime(DEFAULT_TIME)!;
    markConnected();
    writeConfig({ ...cfg, time: when.text });
    if (!(await install(when))) { await uninstall(); return { ok: false, code: "launchctl" }; }
    await savePrefs(await deps.userId(), { time: when.text, tool: cfg.tool });
    return { ok: true, started: false };
  }

  /** The time of day and / or the tool: saved at once (the job, when it is on, is rewritten and loaded again; when it is off the time waits). */
  async function settings(o: { time?: unknown; tool?: unknown }): Promise<{ ok: true } | Fail> {
    if (!mac()) return { ok: false, code: "unsupported" };
    try { guard(); } catch { return { ok: false, code: "test_guard" }; }
    const cfg = configOf();
    if (!cfg || !isConnected()) return { ok: false, code: "not_enabled" };
    if (o.time !== undefined) {
      const time = parseTime(o.time);
      if (!time) return { ok: false, code: "bad_time" };
      writeConfig({ ...cfg, time: time.text });
      if (isScheduled() && !(await install(time))) return { ok: false, code: "launchctl" };
    }
    if (o.tool !== undefined && o.tool !== cfg.tool) {
      const t = detectTools(env, platform).find((x) => x.id === o.tool);
      if (!t || !t.supported || !t.found || !t.path) return { ok: false, code: "no_tool" };
      writeConfig({ ...(configOf() ?? cfg), tool: t.id, bin: t.path });
    }
    const now2 = configOf();
    if (now2) await savePrefs(await deps.userId(), { time: now2.time, tool: now2.tool });
    return { ok: true };
  }

  /** Disconnect (all the way off): a run that is going is stopped, the daily job is taken out, the runner folder is deleted. Nothing stays.
   *  (`disable` is the old name.) Turning only the daily job off is `schedule({ on: false })`. */
  async function disconnect(): Promise<{ ok: true } | { ok: false; code: "launchctl" | "folder" }> {
    mem.gen++;
    mem.enabling = null;
    mem.fail = null;
    if (!mac()) return { ok: true };
    try { guard(); } catch { return { ok: true }; }   // a test run: nothing real to take out
    try { return await wipe(); } catch { return { ok: false, code: "folder" }; }
  }

  /** Old "check now" / "try again" (kept): a check when connected; not connected: 409 not_enabled (it never connects: another tab may have just disconnected). */
  async function retry(o: { tool?: unknown; time?: unknown } = {}, trigger = "retry"): Promise<{ ok: true; started: boolean } | Fail> {
    void o;   // the tool and time are the saved ones here
    if (!mac()) return { ok: false, code: "unsupported" };
    try { guard(); } catch { return { ok: false, code: "test_guard" }; }
    if (!configOf() || !isConnected()) return mem.enabling ? { ok: true, started: false } : { ok: false, code: "not_enabled", reason: "off" };
    return check(trigger);
  }

  /** One check now, when connected: find the program again, write the runner and its lock again, run. `manual`: the page is open, so the
   *  30-day pause does not apply to it. The same `lastSuccessAt` (status.json) is the start of the range for manual and daily runs. */
  async function check(trigger: string): Promise<{ ok: true; started: boolean } | Fail> {
    const cfg = configOf();
    if (!cfg || !isConnected()) return mem.enabling ? { ok: true, started: false } : { ok: false, code: "not_enabled", reason: "off" };
    { const sc = aiStopped(); if (sc) return { ok: false, code: "ai_stopped", scope: sc }; }   // stopped: "check now" starts nothing (turning it off, the time and taking back still work)
    // Several presses at once: the first claims the start (before any wait), the others find it claimed. (Checking `isRunning` alone let three presses
    // each start a check: the lock and the busy mark only exist a moment later.)
    if (mem.starting) return { ok: true, started: false };
    mem.starting = true;
    try {
      if (await isRunning()) return { ok: true, started: false };
      const userId = await deps.userId();
      const t = detectTools(env, platform).find((x) => x.id === cfg.tool);
      if (!t?.found || !t.path) return { ok: false, code: "no_tool" };
      copyRunner();
      writeConfig({ ...cfg, bin: t.path, lang: await langOf(userId), notify: env.OJ_MAIL_NOTIFY ?? null,
        ...(env.OJ_MAIL_TIMEOUT_MS ? { timeoutMs: Number(env.OJ_MAIL_TIMEOUT_MS) } : {}) });
      syncStopCopy();
      await writeJobs(userId, trigger === "manual" ? now() : undefined);
      background(runner(trigger, userId));
      return { ok: true, started: true };
    } finally { mem.starting = false; }
  }

  // ---------------------------------------------------------------------------------------------- the web page is open

  /** Today's scheduled time as a moment on this computer's clock. */
  function scheduledToday(time: string): number {
    const t = parseTime(time) ?? parseTime(DEFAULT_TIME)!;
    const d = new Date(now());
    d.setHours(t.hour, t.minute, 0, 0);
    return d.getTime();
  }

  /** The page was opened (touch: the user did it) or the server started. Takes in what runs left, brings jobs.json up to date,
   *  and runs the check that was missed (the computer was off at the time): not a failure. */
  async function open(o: { touch?: boolean } = {}): Promise<MailState> {
    if (mac()) {
      try {
        guard();
        const userId = await deps.userId();
        await settleLeft();   // a check the app was closed during: its one end in the log
        if (!mem.enabling && !isConnected() && fs.existsSync(P.dir) && !(await isRunning())) await wipe();   // a first run that never finished
        const cfg = configOf();
        if (cfg && isConnected() && !mem.enabling) {
          await refreshRunner();
          syncStopCopy();   // the page is open: the two copies of the stop marker are brought to agree again
          await importInbox(userId);
          await writeJobs(userId, o.touch ? now() : undefined);
          const status = readJson<RunStatus>(P.file("status.json"));
          const sched = scheduledToday(cfg.time);
          // a make-up run that was due while AI was stopped is not made up after the resume: it waits for the next time (or the user's own "check now")
          const held = readJson<{ at?: number }>(P.file("catchup-held.json"));
          // not run today yet; or the runs were paused (no page opened for 30 days) and the user is here again
          // the make-up run belongs to the daily job: with the job off (manual sync only) nothing is made up
          const missed = isScheduled() && !(typeof held?.at === "number" && held.at >= sched) && (!status || status.startedAt < sched || (!!status.paused && !!o.touch));
          if (missed && now() >= sched + CATCH_UP_AFTER_MS && aiStopped()) {
            try { writeFileAtomic(P.file("catchup-held.json"), JSON.stringify({ at: sched })); } catch { /* the folder is gone */ }
          } else if (missed && now() >= sched + CATCH_UP_AFTER_MS && !mem.starting && !(await isRunning())) {
            const t = detectTools(env, platform).find((x) => x.id === cfg.tool);
            if (t?.found && t.path) {
              writeConfig({ ...cfg, bin: t.path });
              background(runner("catchup", userId, status?.paused && o.touch ? "paused" : "missed"));
            }
          }
        }
      } catch (e) {
        if ((e as Error).message !== "mail_test_guard") console.error("[open-jobhunt] mail open failed", (e as Error).message);
      }
    }
    return state();
  }

  /** The failure pop-up was shown: not again today, and not for this run again. */
  async function dialogShown() {
    const userId = await deps.userId();
    const { today } = await deps.clock(userId);
    const s = readJson<RunStatus>(P.file("status.json"));
    await deps.db.q("insert into events (user_id, kind, data) values ($1, 'mail_fail_dialog', $2::jsonb)", [userId, JSON.stringify({ day: today, run: s?.runId ?? "" })]);
    return { ok: true as const };
  }

  /** Stop the check that is going: the runner and the AI tool (the whole group) are ended, nothing of that run is kept, it is not a
   *  failure (no pop-up, no make-up run today). Stopped during the first run: it was never turned on. */
  async function stop(): Promise<{ ok: true; stopped: boolean }> {
    if (!mac()) return { ok: true, stopped: false };
    try { guard(); } catch { return { ok: true, stopped: false }; }
    // the runner may just have been started and not yet written its lock
    for (let i = 0; i < 20 && mem.busy && !(await lockInfo()); i++) await new Promise((r) => setTimeout(r, 100));
    const was = await isRunning();
    if (!was) return { ok: true, stopped: false };
    mem.stopped = true;
    await stopRunning(true);
    return { ok: true, stopped: true };
  }

  /** The one way a run's changes are taken back, wherever the user asks (here, on the tracking page, or in the AI log): track.undoRun. The job a
   *  later change of the user's stands on is left as it is (skipped), the questions the run left are not touched (kept), and an email taken back
   *  stays on record, so reading it again does not change the job again. The AI log's record of the run is taken back the same way, through the guard
   *  (it calls `undoDelegate` below), so that the log page and the tracking page always say the same. */
  async function undoRun(runId: unknown) {
    if (typeof runId !== "string" || !/^[\w-]{1,60}$/.test(runId)) return { ok: false as const, code: "bad_run" as const };
    const userId = await deps.userId();
    let r: Awaited<ReturnType<Track["undoRun"]>> | null = null;
    // the log's record of this run, when it has one that is not taken back yet: through the guard, which asks undoDelegate (the same take-back)
    const rec = G ? await deps.db.one<{ id: number }>("select id::int as id from ai_undo where label = $1 and undone_at is null and purged_at is null order by id desc limit 1", [`mail_run:${runId}`]).catch(() => null) : null;
    if (G && rec) {
      const g = await G.undoOne(rec.id);
      if (g.ok) r = { ok: true as const, undone: g.restored, skipped: g.skipped.length, kept: await deps.track.toPickInRun(userId, runId) };
    }
    r ??= await deps.track.undoRun(userId, runId);
    await reopenTasks(userId, runId);
    if (fs.existsSync(/* turbopackIgnore: true */ P.file("jobs.json"))) await writeJobs(userId);
    return r;
  }
  /** What the guard calls to take back a record whose label is `mail_run:<run id>` (the AI log's "undo", "undo all of today", and the change of mind). */
  async function undoDelegate(userId: string | null, runId: string) {
    if (!userId || !/^[\w-]{1,60}$/.test(runId)) return { undone: 0, skipped: 0 };
    const r = await deps.track.undoRun(userId, runId);
    return { undone: r.undone, skipped: r.skipped };
  }
  /** The jobs a check had marked as applied and that are not any more: their tailoring task is open again, as after "I did not apply" (lib/agent.ts
   *  ensureTailorTask: only a job the user wants that has no materials from the AI yet). */
  async function reopenTasks(userId: string, runId: string) {
    if (!deps.tasks) return;
    const rows = await deps.db.q<{ id: number }>(`select distinct c.id::int as id from card_updates u join cards c on c.id = u.card_id
      where u.user_id = $1 and u.run_id = $2 and u.new_job is not null and u.undone_at is not null and c.applied_at is null and c.source <> 'mail'`, [userId, runId]).catch(() => []);
    for (const r of rows) try { await deps.tasks.reopen(userId, r.id); } catch { /* the take-back stands */ }
  }
  /** After one email's change was taken back on the tracking page: when that leaves nothing of its run to take back, the log's record of the run is
   *  marked as taken back too (so that the log page does not offer an undo that does nothing). */
  async function afterUndo(userId: string, updateId: number) {
    if (!G) return;
    try {
      const u = await deps.db.one<{ run_id: string | null }>("select run_id from card_updates where id = $1 and user_id = $2 and source = 'ai_email'", [updateId, userId]);
      if (u?.run_id) await reopenTasks(userId, u.run_id);
      if (!u?.run_id || !/^[\w-]{1,60}$/.test(u.run_id) || (await deps.track.undoableInRun(userId, u.run_id)) > 0) return;
      const rec = await deps.db.one<{ id: number }>("select id::int as id from ai_undo where label = $1 and undone_at is null and purged_at is null order by id desc limit 1", [`mail_run:${u.run_id}`]);
      if (rec) await G.undoOne(rec.id);
    } catch { /* the page's own answer stands */ }
  }

  return { state, sync, schedule, disconnect, enable, settings, disable: disconnect, retry, open, dialogShown, importInbox, stop, undoRun, undoDelegate, afterUndo, paths: P, isRunning, waitIdle: async () => { await mem.busy; await mem.importing; } };
}
