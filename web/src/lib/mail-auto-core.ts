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
import type { Clock, Db, trackWith } from "./track-core";

type Track = ReturnType<typeof trackWith>;
export type Env = Record<string, string | undefined>;
export const DEFAULT_TIME = "07:00";
/** A run that is more than this late is run when the web page opens. */
export const CATCH_UP_AFTER_MS = 10 * 60 * 1000;
const RUNNER_FILES = ["run.mjs", "runner-core.mjs", "guideline.md", "answer-schema.json"];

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

export type Config = { version: 1; tool: MailTool; bin: string; lang: "zh" | "en"; time: string; notify: string | null; timeoutMs?: number };
export type RunStatus = {
  runId: string; trigger: string; tool: string; startedAt: number; finishedAt: number; ok: boolean; reason: FailCode | null; paused: boolean; noJobs: boolean;
  read: number; updates: number; dropped: number; lastSuccessAt: number | null;
  /** the user stopped it: not a failure, nothing of the run was kept */
  stopped?: boolean; repeated?: number; reported?: { k: string; d?: string; due?: string | null; c?: number[]; at: number }[];
  /** a make-up run: why it was started ("missed": the time passed while the computer was off, "paused": the checks had paused for 30 days) */
  why?: "missed" | "paused";
  /** how many times the AI tool was run: 1, or 2 when the first answer was unreadable or incomplete */
  aiRuns?: number;
};
/** updated: how many jobs this run changed by itself (does not go down when they are taken back); changed: those still changed (not taken back), with company;
 *  undone: those taken back; undoable: how many "undo this run" can still take back; toPick: ALL questions still waiting for the user (the
 *  badge and the box count the same); picked: this run's questions the user has answered (a job picked, or "not any of them").
 *  (`updates` and `read` are the runner's own counts, as before: `updates` = what it handed in, changes and questions together.) */
export type LastRun = Omit<RunStatus, "reported"> & { changed: { card: number; company: string }[]; undoable: number; updated: number; undone: number; toPick: number; picked: number };

export type MailState = {
  supported: boolean; tools: DetectedTool[]; recommended: MailTool | null;
  enabled: boolean; enabling: boolean; enableFailed: { reason: FailCode; tool: MailTool } | null;
  tool: MailTool | null; time: string; running: boolean; lastRun: LastRun | null; showFailDialog: boolean;
  /** the run that is going now: when it started and what started it ("schedule", "catchup", "retry", "manual", "enable") */
  thisRun: { startedAt: number; trigger: string } | null;
  /** the time and tool chosen last time (kept after turning it off, so turning it on again needs no choice) */
  prefs: { time: string; tool: MailTool } | null;
  /** the last run was a make-up run: "missed" (the computer was off at the time) or "paused" (the 30-day pause ended when the page was opened) */
  caughtUp: "missed" | "paused" | null;
};

type Mem = { gen: number; enabling: { tool: MailTool } | null; fail: { reason: FailCode; tool: MailTool } | null; busy: Promise<void> | null; importing: Promise<unknown> | null; stopped?: boolean; thisRun: { startedAt: number; trigger: string } | null };
type G = { __mail?: Mem };

export type MailDeps = {
  db: Db; track: Track; userId: () => Promise<string>; clock: (userId: string) => Promise<Clock>;
  env?: Env; platform?: string; runnerDir?: string; now?: () => number; node?: string;
};

export function mailWith(deps: MailDeps) {
  const env = deps.env ?? process.env;
  const platform = deps.platform ?? process.platform;
  const now = deps.now ?? Date.now;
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
  const isEnabled = () => fs.existsSync(/* turbopackIgnore: true */ P.plist) && !!configOf();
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
  }
  function writeConfig(c: Config) {
    writeFileAtomic(P.file("config.json"), JSON.stringify(c));
  }
  /** jobs.json: the jobs the user applied to, for the runner. openedAt is when the user last opened the web page. */
  async function writeJobs(userId: string, openedAt?: number) {
    const jobs = await deps.track.appliedForMail(userId);
    const keep = readJson<{ openedAt?: number }>(P.file("jobs.json"))?.openedAt;
    writeFileAtomic(P.file("jobs.json"), JSON.stringify({
      version: 1, updatedAt: now(), openedAt: openedAt ?? (typeof keep === "number" ? keep : now()),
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
    try { fs.rmSync(P.dir, { recursive: true, force: true }); } catch { /* checked below */ }
    return fs.existsSync(/* turbopackIgnore: true */ P.dir) ? { ok: false, code: "folder" } : { ok: true };
  }

  // ---------------------------------------------------------------------------------------------- one run

  /** Start the runner and wait until it ends; then take in what it found. Returns its status. */
  function runner(trigger: string, userId: string, why?: "missed" | "paused"): Promise<RunStatus | null> {
    const cfg = configOf();
    return new Promise((resolve) => {
      const child = spawn(deps.node ?? fs.realpathSync(process.execPath), [P.file("run.mjs"), `--trigger=${trigger}`, ...(why ? [`--why=${why}`] : [])], {
        cwd: P.dir, stdio: "ignore", detached: true, env: R.minimalEnv(env, cfg?.bin) as NodeJS.ProcessEnv,
      });
      mem.thisRun = { startedAt: now(), trigger };
      child.on("error", () => { mem.thisRun = null; resolve(null); });
      child.on("close", async () => {
        mem.thisRun = null;
        try { await importInbox(userId); } catch (e) { console.error("[open-jobhunt] mail import failed", (e as Error).message); }
        resolve(readJson<RunStatus>(P.file("status.json")));
      });
    });
  }
  const background = (p: Promise<unknown>) => {
    const done = p.then(() => {}, () => {}).finally(() => { if (mem.busy === done) mem.busy = null; });
    mem.busy = done;
  };

  /** Take what the runner left in inbox/ into the database: one suggestion at a time, each checked by track.submit (a bad one
   *  is dropped, not the rest). The same email is never taken twice. Then jobs.json is brought up to date. */
  function importInbox(userId: string): Promise<{ auto: number; proposed: number }> {
    const run = async () => {
      const total = { auto: 0, proposed: 0 };
      let names: string[] = [];
      try { names = fs.readdirSync(/* turbopackIgnore: true */ P.inbox).filter((n) => n.endsWith(".json")).sort(); } catch { return total; }
      const clock = await deps.clock(userId);
      for (const n of names) {
        const f = path.join(P.inbox, n);
        const body = readJson<{ updates?: unknown; runId?: unknown }>(f);
        const runId = typeof body?.runId === "string" ? body.runId : null;
        for (const u of Array.isArray(body?.updates) ? body.updates.slice(0, 100) : []) {
          const x = (u && typeof u === "object" ? u : {}) as Record<string, unknown>;
          const item = { card: x.card, candidates: x.candidates, to_stage: x.to_stage, source: "ai_email", summary: x.summary, email_subject: x.email_subject, email_date: x.email_date, due_on: x.due_on, sure: x.sure === true, email_key: x.email_key };
          const r = await deps.track.submit(userId, [JSON.parse(JSON.stringify(item))], clock, { runId, keys: true }).catch(() => null);
          if (r?.ok) { total.auto += r.auto; total.proposed += r.proposed; }
        }
        fs.rmSync(f, { force: true });
      }
      if (names.length && fs.existsSync(/* turbopackIgnore: true */ P.file("jobs.json"))) await writeJobs(userId);
      return total;
    };
    const next = (mem.importing ?? Promise.resolve()).catch(() => {}).then(run);
    mem.importing = next;
    return next as Promise<{ auto: number; proposed: number }>;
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
    return { ...rest, changed: ids.map((card) => ({ card, company: names.get(card) ?? "" })), undoable, updated, undone: Math.max(0, updated - ids.length), toPick, picked };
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
    const enabled = mac() && !guarded && isEnabled() && !mem.enabling;
    const cfg = enabled || mem.enabling ? configOf() : null;
    const lastRun = enabled ? await lastRunOf(userId) : null;
    let showFailDialog = false;
    if (enabled && lastRun && !lastRun.ok && !lastRun.paused && !lastRun.stopped) {
      const { today } = await deps.clock(userId);
      showFailDialog = !(await deps.db.one(
        "select 1 as k from events where user_id = $1 and kind = 'mail_fail_dialog' and (data->>'day' = $2 or data->>'run' = $3) limit 1", [userId, today, lastRun.runId]));
    }
    const prefs = await readPrefs(userId);
    const lock = await lockInfo();
    const rec = prefs && tools.find((t) => t.id === prefs.tool)?.found ? prefs.tool : recommend(tools);
    return {
      supported: mac(), tools, recommended: rec, enabled, enabling: !!mem.enabling, enableFailed: mem.fail,
      tool: cfg?.tool ?? mem.enabling?.tool ?? null, time: cfg?.time ?? prefs?.time ?? DEFAULT_TIME, running: !!mem.busy || !!lock, lastRun, showFailDialog,
      thisRun: lock ? { startedAt: lock.at, trigger: lock.trigger ?? "schedule" } : mem.thisRun, prefs,
      caughtUp: lastRun && lastRun.trigger === "catchup" && lastRun.ok && !lastRun.paused ? (lastRun.why === "paused" ? "paused" : "missed") : null,
    };
  }

  // ---------------------------------------------------------------------------------------------- turning on and off

  type Fail = { ok: false; code: "unsupported" | "no_tool" | "bad_time" | "test_guard" | "not_enabled" | "launchctl"; reason?: "off" };

  /** Turn it on: write the files, run once now, and only when that run works install the daily job. Returns at once;
   *  the first run takes a minute or two (state() says "enabling"). A failed first run leaves nothing behind. */
  async function enable(o: { tool?: unknown; time?: unknown }): Promise<{ ok: true; started: boolean } | Fail> {
    if (!mac()) return { ok: false, code: "unsupported" };
    try { guard(); } catch { return { ok: false, code: "test_guard" }; }
    if (mem.enabling || isEnabled()) return { ok: true, started: false };
    const tools = detectTools(env, platform);
    const userId = await deps.userId();
    // what was chosen last time is the default (the time and tool survive turning it off)
    const prefs = await readPrefs(userId);
    const id = (o.tool ?? (prefs && tools.find((x) => x.id === prefs.tool)?.found ? prefs.tool : recommend(tools))) as MailTool | null;
    const t = tools.find((x) => x.id === id);
    if (!t || !t.supported || !t.found || !t.path) return { ok: false, code: "no_tool" };
    const time = parseTime(o.time ?? prefs?.time ?? DEFAULT_TIME);
    if (!time) return { ok: false, code: "bad_time" };
    const gen = ++mem.gen;
    mem.enabling = { tool: t.id };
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
        await writeJobs(userId, now());
        const s = await runner("enable", userId);
        if (gen !== mem.gen) return;   // turned off while the first run was going
        // stopped by the user: it was never turned on, nothing is left, and no reason is shown
        if (mem.stopped || s?.stopped) return await wipe(false);
        if (!s || !s.ok) return await fail(s?.reason ?? "other");
        if (!(await install(time))) return await fail("other");
        if (gen !== mem.gen) { await wipe(false); return; }
        await savePrefs(userId, { time: time.text, tool: t.id });
      } catch {
        await fail("other");
      } finally {
        if (gen === mem.gen) mem.enabling = null;
      }
    })());
    return { ok: true, started: true };
  }

  /** The time of day and / or the tool: saved at once (the job is rewritten and loaded again). */
  async function settings(o: { time?: unknown; tool?: unknown }): Promise<{ ok: true } | Fail> {
    if (!mac()) return { ok: false, code: "unsupported" };
    try { guard(); } catch { return { ok: false, code: "test_guard" }; }
    const cfg = configOf();
    if (!cfg || !isEnabled()) return { ok: false, code: "not_enabled" };
    if (o.time !== undefined) {
      const time = parseTime(o.time);
      if (!time) return { ok: false, code: "bad_time" };
      writeConfig({ ...cfg, time: time.text });
      if (!(await install(time))) return { ok: false, code: "launchctl" };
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

  /** Turn it off: the job is taken out, a run that is going is stopped, the folder is deleted. Nothing stays. */
  async function disable(): Promise<{ ok: true } | { ok: false; code: "launchctl" | "folder" }> {
    mem.gen++;
    mem.enabling = null;
    mem.fail = null;
    if (!mac()) return { ok: true };
    try { guard(); } catch { return { ok: true }; }   // a test run: nothing real to take out
    try { return await wipe(); } catch { return { ok: false, code: "folder" }; }
  }

  /** "Try again" / "check now": find the program again, write the runner and its lock again, run. Not turned on yet: the same as turning it on. */
  async function retry(o: { tool?: unknown; time?: unknown } = {}, trigger = "retry"): Promise<{ ok: true; started: boolean } | Fail> {
    void o;   // the tool and time are the saved ones here; only enable takes new ones
    if (!mac()) return { ok: false, code: "unsupported" };
    try { guard(); } catch { return { ok: false, code: "test_guard" }; }
    const cfg = configOf();
    // Not on: it is NOT turned on here. Another tab may have just turned it off, and "check now" must not undo that. (The first turning on, and
    // "try again" after it failed, go through enable.)
    if (!cfg || !isEnabled()) return mem.enabling ? { ok: true, started: false } : { ok: false, code: "not_enabled", reason: "off" };
    if (await isRunning()) return { ok: true, started: false };
    const userId = await deps.userId();
    const t = detectTools(env, platform).find((x) => x.id === cfg.tool);
    if (!t?.found || !t.path) return { ok: false, code: "no_tool" };
    copyRunner();
    writeConfig({ ...cfg, bin: t.path, lang: await langOf(userId), notify: env.OJ_MAIL_NOTIFY ?? null,
      ...(env.OJ_MAIL_TIMEOUT_MS ? { timeoutMs: Number(env.OJ_MAIL_TIMEOUT_MS) } : {}) });
    await writeJobs(userId);
    background(runner(trigger, userId));
    return { ok: true, started: true };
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
        if (!mem.enabling && !isEnabled() && fs.existsSync(P.dir) && !(await isRunning())) await wipe();   // a first run that never finished
        const cfg = configOf();
        if (cfg && isEnabled() && !mem.enabling) {
          await importInbox(userId);
          await writeJobs(userId, o.touch ? now() : undefined);
          const status = readJson<RunStatus>(P.file("status.json"));
          const sched = scheduledToday(cfg.time);
          // not run today yet; or the runs were paused (no page opened for 30 days) and the user is here again
          const missed = !status || status.startedAt < sched || (!!status.paused && !!o.touch);
          if (missed && now() >= sched + CATCH_UP_AFTER_MS && !(await isRunning())) {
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

  /** Take back everything one run changed (and close what it left to choose). */
  async function undoRun(runId: unknown) {
    if (typeof runId !== "string" || !/^[\w-]{1,60}$/.test(runId)) return { ok: false as const, code: "bad_run" as const };
    const userId = await deps.userId();
    const r = await deps.track.undoRun(userId, runId);
    if (fs.existsSync(/* turbopackIgnore: true */ P.file("jobs.json"))) await writeJobs(userId);
    return r;
  }

  return { state, enable, settings, disable, retry, open, dialogShown, importInbox, stop, undoRun, paths: P, isRunning, waitIdle: async () => { await mem.busy; await mem.importing; } };
}
