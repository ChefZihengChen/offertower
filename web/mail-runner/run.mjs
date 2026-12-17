#!/usr/bin/env node
// One run of the daily email check (docs/specs/每天自动看邮件.md). Copied to the mail folder next to runner-core.mjs and
// guideline.md and started by launchd (or by the web app); it must not import anything from the project.
// Reads config.json and jobs.json, asks the user's own AI tool to look at Gmail (read only), checks the answer, writes
// inbox/<run>.json for the web app to import and status.json for the page. Email text is never written anywhere:
// not the quotes, not the list of emails seen, not the log.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as C from "./runner-core.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const at = (n) => path.join(DIR, n);
const DAY = 86400000;

const log = (s) => console.log(`[mail ${new Date().toISOString()}] ${s}`);

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}
/** Write to a temporary file, then rename: a reader never sees half a file. */
function writeJson(file, obj) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

// ---------------------------------------------------------------------------------------------------- one at a time

const TOKEN = crypto.randomBytes(8).toString("hex");
/** run.lock: who runs (pid + a random mark of this run), since when, what started it, and the AI tool's own pid, so "stop" can end both.
 *  A lock whose process is alive is never taken over (a slow run is a slow run), unless it is more than a day old. */
function takeLock(maxAgeMs, trigger) {
  const file = at("run.lock");
  for (let i = 0; i < 2; i++) {
    try {
      const fd = fs.openSync(file, "wx", 0o600);
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, start: C.procInfo(process.pid)?.start ?? "", argv: String(process.argv[1] ?? ""), token: TOKEN, at: Date.now(), trigger }));
      fs.closeSync(fd);
      return true;
    } catch (e) {
      if (e.code !== "EEXIST") return false;
      const cur = readJson(file);
      if (!cur) {
        // empty or half written: the run that made it may be writing it right now
        try { if (Date.now() - fs.statSync(file).mtimeMs < 5000) return false; } catch { /* gone */ }
      } else if (C.lockIsLive(cur, DIR) && Date.now() - (cur.at ?? 0) < maxAgeMs) return false;   // a pid alone proves nothing: same start time and this folder's run.mjs
      try { fs.unlinkSync(file); } catch { /* someone else took it */ }
    }
  }
  return false;
}
/** Only the lock this run made is deleted: one a later run made (or took over) stays. */
const dropLock = () => {
  const cur = readJson(at("run.lock"));
  if (cur && cur.pid === process.pid && cur.token === TOKEN) { try { fs.unlinkSync(at("run.lock")); } catch { /* already gone */ } }
};
function noteChild(pid) {
  const cur = readJson(at("run.lock"));
  if (cur && cur.pid === process.pid && cur.token === TOKEN) { try { writeJson(at("run.lock"), { ...cur, child: pid, childStart: C.procInfo(pid)?.start ?? "" }); } catch { /* the lock is only a hint */ } }
}

// ---------------------------------------------------------------------------------------------------- the AI tool

let current = null;
const killGroup = (child) => {
  if (!child?.pid) return;
  try { process.kill(-child.pid, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch { /* gone */ } }
};

/** Run a program and keep its whole output (only for `codex mcp list`, which reads no email). */
function runCapture(bin, args, env, timeoutMs) {
  return new Promise((resolve) => {
    const r = { code: null, stdout: "", timedOut: false };
    let done = false;
    let child;
    const finish = () => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    try {
      child = spawn(bin, args, { stdio: ["ignore", "pipe", "ignore"], env, cwd: at("work"), detached: true });
    } catch { return resolve(r); }
    current = child;
    const timer = setTimeout(() => { r.timedOut = true; killGroup(child); setTimeout(finish, 2000).unref(); }, timeoutMs);
    child.stdout.on("data", (d) => { if (r.stdout.length < 1_000_000) r.stdout += d.toString("utf8"); });
    child.on("error", () => finish());
    child.on("close", (code) => { r.code = code; finish(); });
  });
}

/** Codex: every MCP server of the user that is on is switched off, then the list is read again to be sure none is on.
 *  Returns the names switched off, or null when that cannot be done: then nothing is read. */
async function codexMcpOff(bin, env) {
  const first = await runCapture(bin, C.mcpListArgs(), env, 15000);
  if (first.code !== 0 || first.timedOut) return null;
  const list = C.parseMcpList(first.stdout);
  if (!list.ok) return null;
  if (!list.enabled.length) return [];
  const again = await runCapture(bin, C.mcpListArgs(list.enabled), env, 15000);
  if (again.code !== 0 || again.timedOut) return null;
  const check = C.parseMcpList(again.stdout);
  return check.ok && !check.enabled.length ? list.enabled : null;
}

/** Run the tool: stdin closed, output read line by line. A call outside the list kills it at once; so does the timeout
 *  (the whole process group, not only the tool's own process). Kept in memory: the final text, error words, which searches
 *  were started and whether they ended well. Never a result. */
function runTool({ bin, args, env, tool, timeoutMs }) {
  return new Promise((resolve) => {
    const r = { exitCode: null, timedOut: false, violation: false, violationTool: "", text: "", errors: [], toolErrors: [], stderr: "", calls: [], dones: [] };
    let done = false;
    let child;
    const finish = () => { if (!done) { done = true; clearTimeout(timer); resolve(r); } };
    const work = at("work");
    fs.mkdirSync(work, { recursive: true, mode: 0o700 });
    try {
      child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"], env, cwd: work, detached: true });
    } catch (e) {
      r.errors.push(String(e?.code ?? "spawn"));
      return resolve(r);
    }
    current = child;
    noteChild(child.pid);
    const timer = setTimeout(() => { r.timedOut = true; killGroup(child); setTimeout(finish, 3000).unref(); }, timeoutMs);
    let buf = "";
    // Claude: a tool outside the list is refused by the lock and the refusal comes back as a result. The refusal is not a failure; a result
    // that is not a refusal (or none at all) means the lock did not hold: killed, "lock".
    const unlisted = new Map();
    const violate = (name) => {
      r.violation = true;
      r.violationTool = String(name ?? "").replace(/[^\w.-]/g, "").slice(0, 60);
      killGroup(child);
      setTimeout(finish, 3000).unref();
    };
    child.stdout.on("data", (d) => {
      if (r.violation) return;
      buf += d.toString("utf8");
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const ev = C.readEvent(tool, line);
        if (ev.violation) return violate(ev.tool);
        for (const u of ev.unlisted ?? []) {
          if (!u.id || unlisted.size >= 50) return violate(u.tool);
          unlisted.set(u.id, u.tool);
        }
        for (const dn of ev.dones ?? []) {
          if (!unlisted.has(dn.id)) continue;
          if (!dn.denied) return violate(unlisted.get(dn.id));
          unlisted.delete(dn.id);
        }
        if (typeof ev.text === "string") r.text = ev.text.slice(0, 2_000_000);
        if (ev.error) r.errors.push(ev.error.slice(0, 2000));
        if (ev.toolError && r.toolErrors.length < 10) r.toolErrors.push(ev.toolError.slice(0, 2000));   // only a hint when the answer fails
        if (ev.calls && r.calls.length < 500) r.calls.push(...ev.calls);
        if (ev.dones && r.dones.length < 500) r.dones.push(...ev.dones);
      }
      if (buf.length > 4_000_000) buf = "";
    });
    child.stderr.on("data", (d) => { if (r.stderr.length < 20000) r.stderr += d.toString("utf8"); });
    child.on("error", (e) => { r.errors.push(String(e?.code ?? "spawn")); finish(); });
    child.on("close", (code) => {
      r.exitCode = code;
      if (!r.violation && unlisted.size) { r.violation = true; r.violationTool = String([...unlisted.values()][0]).replace(/[^\w.-]/g, "").slice(0, 60); }   // never refused
      finish();
    });
  });
}

function notify(config, text) {
  return new Promise((resolve) => {
    if (!text) return resolve();
    const bin = typeof config.notify === "string" && config.notify ? config.notify : "/usr/bin/osascript";
    try {
      const c = spawn(bin, C.osascriptArgs(text), { stdio: "ignore" });
      const t = setTimeout(() => { try { c.kill("SIGKILL"); } catch { /* gone */ } resolve(); }, 8000);
      c.on("error", () => { clearTimeout(t); resolve(); });
      c.on("close", () => { clearTimeout(t); resolve(); });
    } catch { resolve(); }
  });
}

// ---------------------------------------------------------------------------------------------------- the run

// what "stop" needs to put right: this run's status, the inbox file it wrote, the status it had before
const run = { status: null, prev: null, inboxFile: null, stopping: false, finished: false };

/** Stopped by the user (SIGTERM): the tool and what it started are killed, nothing of this run is kept, the status says "stopped"
 *  (not a failure) and the last good time is untouched. */
function stop() {
  if (run.stopping) return;
  run.stopping = true;
  // the result is final once the lock is released (only the notice is left): it belongs to the web page now, a signal only ends the notice
  if (run.finished) process.exit(0);
  killGroup(current);
  if (run.inboxFile) { try { fs.unlinkSync(run.inboxFile); } catch { /* not written */ } }
  if (run.status) {
    const prev = run.prev ?? {};
    Object.assign(run.status, { ok: false, stopped: true, reason: null, paused: false, noJobs: false, read: 0, updates: 0, dropped: 0, repeated: 0,
      finishedAt: Date.now(), lastSuccessAt: typeof prev.lastSuccessAt === "number" ? prev.lastSuccessAt : null, reported: Array.isArray(prev.reported) ? prev.reported : [] });
    try { writeJson(at("status.json"), run.status); } catch { /* the folder is gone */ }
    log("stopped by the user");
  }
  dropLock();
  process.exit(0);
}

/** Has this run been told to stop? Checked before anything is read and before the inbox file is written. For now it only looks at
 *  this run's own stop signal (SIGTERM); a stop mark file is for a later change to add here. When it says yes, the run ends as "stopped". */
function stopRequested() {
  if (run.stopping) return true;
  return false;
}
/** The two checks: when a stop was asked, end the same way as a SIGTERM does (status "stopped", nothing kept, not a failure). */
function stopIfRequested() {
  if (!stopRequested()) return false;
  run.stopping = false;   // stop() ends it now
  stop();
  return true;
}

async function main() {
  const trigger = (process.argv.find((a) => a.startsWith("--trigger=")) ?? "--trigger=schedule").slice(10).replace(/[^\w-]/g, "").slice(0, 20);
  // why a make-up run was started (the web page says): the time was missed, or the checks had been paused for the page not being opened
  const whyArg = (process.argv.find((a) => a.startsWith("--why=")) ?? "").slice(6);
  const why = whyArg === "paused" || whyArg === "missed" ? whyArg : undefined;
  const config = readJson(at("config.json")) ?? {};
  const timeoutMs = Number.isFinite(config.timeoutMs) && config.timeoutMs > 0 ? config.timeoutMs : C.TIMEOUT_MS;
  if (!takeLock(DAY, trigger)) { log("another run is under way"); return; }
  const startedAt = Date.now();
  const prev = readJson(at("status.json")) ?? {};
  const runId = `${new Date(startedAt).toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-${process.pid}`;
  const status = { runId, trigger, ...(why ? { why } : {}), tool: String(config.tool ?? ""), startedAt, finishedAt: 0, ok: false, reason: null, stopped: false, paused: false, noJobs: false,
    read: 0, updates: 0, dropped: 0, repeated: 0, aiRuns: 0, lastSuccessAt: typeof prev.lastSuccessAt === "number" ? prev.lastSuccessAt : null,
    reported: Array.isArray(prev.reported) ? prev.reported : [] };
  run.status = status;
  run.prev = prev;
  const end = (patch) => {
    Object.assign(status, patch, { finishedAt: Date.now() });
    if (status.ok && !status.paused) status.lastSuccessAt = status.finishedAt;
    writeJson(at("status.json"), status);
    log(`${status.ok ? "ok" : `failed (${status.reason})`}${status.paused ? " paused" : ""} read=${status.read} updates=${status.updates} dropped=${status.dropped}`);
  };
  const fail = (reason) => end({ ok: false, reason });
  try {
    const jobsFile = readJson(at("jobs.json"));
    if (!jobsFile || !Array.isArray(jobsFile.jobs)) return fail("other");
    const jobs = jobsFile.jobs.filter((j) => j && Number.isSafeInteger(j.card) && typeof j.company === "string");
    if (!jobs.length) return end({ ok: true, noJobs: true });
    if (typeof jobsFile.openedAt === "number" && startedAt - jobsFile.openedAt > C.PAUSE_AFTER_DAYS * DAY) return end({ ok: true, paused: true });

    const tool = String(config.tool ?? "");
    const bin = String(config.bin ?? "");
    if (!C.TOOLS[tool]?.supported || !bin) return fail("other");
    try { fs.accessSync(bin, fs.constants.X_OK); } catch { return fail("other"); }
    let guideline;
    try { guideline = fs.readFileSync(at("guideline.md"), "utf8"); } catch { return fail("lock"); }
    if (stopIfRequested()) return;   // before anything is read or the AI is called
    const today = C.ymdDash(startedAt);
    const after = C.afterMs(prev.lastSuccessAt, startedAt);
    const queries = C.searchQueries(jobs, after);
    const prompt = C.buildPrompt({ jobs, queries, today, lang: config.lang === "en" ? "en" : "zh" });
    const env = C.minimalEnv(process.env, bin);
    fs.mkdirSync(at("work"), { recursive: true, mode: 0o700 });
    // Codex: the user's other MCP servers are switched off first; when that cannot be done and checked, nothing is read
    let mcpOff = [];
    if (tool === "codex") {
      mcpOff = await codexMcpOff(bin, env);
      if (!mcpOff) return fail("lock");
    }
    // Codex answers in the shape of the answer schema, which sits next to this file
    const schemaPath = at("answer-schema.json");
    if (tool === "codex" && !fs.existsSync(schemaPath)) return fail("other");
    const args = C.buildCommand(tool, { guideline, prompt, mcpOff, schemaPath: tool === "codex" ? schemaPath : "" });
    // the lock is checked before anything is read: not complete, no run
    if (!args || C.lockProblems(tool, args).length) return fail("lock");

    // One try, and when the tool finished but its answer cannot be read or misses a part, one more try inside the same time limit.
    // The answer used is the one with the fewer incomplete entries; entries still incomplete are counted as dropped.
    const judge = (r) => {
      const hints = [...r.errors, r.stderr, ...r.toolErrors, r.text];
      const answer = r.errors.length || r.exitCode !== 0 ? null : C.validateAnswer(C.extractJson(r.text), { jobs, today });
      if (!answer || !answer.ok) return { answer: null, fail: C.classifyFailure({ timedOut: false, violation: false, texts: hints }), retry: !r.errors.length && r.exitCode === 0 };
      // "no news" only counts when every fixed search really ended well: an AI without Gmail can answer an empty list too
      const sd = C.searchesDone(queries, r.calls, r.dones);
      if (sd.done < sd.total) {
        const hint = C.classifyFailure({ timedOut: false, violation: false, texts: hints });
        return { answer: null, fail: hint !== "other" ? hint : sd.done === 0 ? "no_gmail" : "other", retry: false };
      }
      return { answer, fail: null, retry: answer.incomplete > 0 };
    };
    const t0 = Date.now();
    status.aiRuns = 1;   // 1 or 2: the second is the retry; shown so a slow run can be understood
    let r = await runTool({ bin, args, env, tool, timeoutMs });
    if (r.violation) { log(`a call outside the list was stopped: ${r.violationTool}`); return fail("lock"); }
    if (r.timedOut) return fail("timeout");
    let best = judge(r);
    const left = timeoutMs - (Date.now() - t0);
    if (best.retry && left > Math.min(30000, timeoutMs / 4) && !stopRequested()) {
      log("the answer was not complete: asking once more");
      status.aiRuns = 2;
      r = await runTool({ bin, args, env, tool, timeoutMs: left });
      if (r.violation) { log(`a call outside the list was stopped: ${r.violationTool}`); return fail("lock"); }
      if (r.timedOut) { if (!best.answer) return fail("timeout"); }
      else {
        const again = judge(r);
        if (!best.answer || (again.answer && again.answer.incomplete <= best.answer.incomplete)) best = again;
      }
    }
    if (!best.answer) return fail(best.fail);
    const answer = best.answer;
    // what an earlier run reported is not written or announced again
    if (stopIfRequested()) return;   // before the inbox file is written
    const f = C.filterReported(answer.updates, prev.reported, Date.now(), { openedAt: typeof jobsFile.openedAt === "number" ? jobsFile.openedAt : 0, jobs });
    if (f.fresh.length) {
      fs.mkdirSync(at("inbox"), { recursive: true, mode: 0o700 });
      run.inboxFile = path.join(DIR, "inbox", `${runId}.json`);
      writeJson(run.inboxFile, { version: 1, runId, at: startedAt, tool, updates: f.fresh });
    }
    end({ ok: true, read: answer.read, updates: f.fresh.length, dropped: answer.dropped + answer.incomplete, repeated: f.repeated, reported: f.reported });
    // the run is over: the lock goes before the notice (a "stop" now finds nothing to stop), the notice is only a notice
    dropLock();
    run.finished = true;
    await notify(config, C.noticeText(f.fresh, jobs, config.lang === "en" ? "en" : "zh"));
  } catch {
    if (!status.finishedAt) fail("other");
  } finally {
    dropLock();
  }
}

for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, stop);
await main();
