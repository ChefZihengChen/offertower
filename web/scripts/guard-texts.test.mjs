// What the user's AI is told when a stop turns a command away: three cases (everything, only the chat AI, one job), the same words
// from the app (agent-commands.ts), `node oj.mjs` and the Claude Code hook. Codes for programs do not change.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { scopeCheck, writeItem, writeStop, readStop } from "../src/lib/guard/stopfile.mjs";
import { stopBody, stopReason } from "../src/lib/guard/stop-texts.mjs";

const ROOT = path.join(import.meta.dirname, "..", "..");
const dirs = [];
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "oj-texts-")); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

const ojOut = (dir, args) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "oj.mjs"), ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: dir, OJ_MAIL_DIR: path.join(dir, "nomail") }, encoding: "utf8", timeout: 20_000 });
  return { code: r.status, out: JSON.parse(r.stdout) };
};
const hook = (dir, command) => {
  const r = spawnSync(process.execPath, [path.join(ROOT, "tools", "ai-guard-hook.mjs")], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd: os.tmpdir(), hook_event_name: "PreToolUse" }),
    encoding: "utf8", env: { ...process.env, OJ_DATA_DIR: dir }, timeout: 10_000 });
  const o = r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null;
  return { decision: o?.permissionDecision ?? "allow", reason: o?.permissionDecisionReason ?? "" };
};

test("scopeCheck says at what level the stop is; the codes stay as they were", () => {
  const d = mk();
  writeItem(d, { kind: "chat" }, true);
  writeItem(d, { card: 12 }, true);
  const st = readStop(d);
  assert.deepEqual([scopeCheck(st, "chat", null).code, scopeCheck(st, "chat", null).level], ["ai_stopped", "kind"]);
  assert.deepEqual([scopeCheck(st, "chat", 12).code, scopeCheck(st, "chat", 12).level], ["ai_stopped", "kind"], "a kind-wide stop wins over a job's");
  assert.deepEqual([scopeCheck(st, "tailor", 12).code, scopeCheck(st, "tailor", 12).level], ["card_stopped", "job"]);
  assert.equal(scopeCheck(st, "tailor", 5).level, null);
  writeStop(d, true);
  assert.deepEqual([scopeCheck(readStop(d), "fill", 12).code, scopeCheck(readStop(d), "fill", 12).level], ["ai_stopped", "all"]);
});

test("the three texts say what was stopped and which button, in both languages; the button names are the page's", () => {
  const all = stopBody("all"), kind = stopBody("kind"), job = stopBody("job");
  assert.deepEqual([all.code, kind.code, job.code], ["ai_stopped", "ai_stopped", "card_stopped"]);
  assert.deepEqual([all.scope, kind.scope, job.scope], ["all", "kind", "job"]);
  assert.match(all.zh, /所有 AI 已停下/); assert.match(all.zh, /网页页顶点「恢复 AI」/); assert.match(all.message, /press "Resume AI" at the top/);
  assert.match(kind.zh, /只暂停了「和你对话的 AI」这一类/); assert.match(kind.zh, /其他部分照常/); assert.doesNotMatch(kind.zh, /写材料|填表|看邮件/); assert.match(kind.zh, /页顶那一行点「继续」/);
  assert.match(kind.message, /Only one kind of AI/); assert.match(kind.message, /Everything else goes on as usual/); assert.doesNotMatch(kind.message, /materials|forms|mail/); assert.match(kind.message, /press "Resume" on that line/);
  assert.match(job.zh, /看是哪几个」展开）给这个岗位点「继续」/); assert.match(job.message, /press "Resume" for this job.*"Show which"/);
  for (const b of [kind, job]) { assert.doesNotMatch(b.zh, /恢复 AI/); assert.doesNotMatch(b.message, /Resume AI/); assert.doesNotMatch(b.message, /All AI is stopped/); }
  // two pairs of words, never mixed: the master switch is 停下 / 恢复 AI, one thing is 暂停 / 继续
  assert.doesNotMatch(all.zh, /暂停|点「继续」/); assert.doesNotMatch(all.message, /Turn AI back on|Pause/);
  for (const b of [kind, job]) { assert.doesNotMatch(b.zh, /点「恢复」|已停下|停下了/); assert.doesNotMatch(b.message, /Turn AI back on/); }
});

test("the buttons these texts name really exist in the page's words (components/guard-text.ts, GuardBanner, StoppedBar)", () => {
  const comp = (f) => fs.readFileSync(path.join(import.meta.dirname, "..", "src", "components", f), "utf8");
  const words = comp("guard-text.ts") + comp("GuardBanner.tsx") + comp("StoppedBar.tsx");
  const texts = ["all", "kind", "job"].map((l) => stopBody(l));
  const zhButtons = new Set(texts.flatMap((b) => [...b.zh.matchAll(/点「([^」]+)」/g)].map((m) => m[1])));
  const enButtons = new Set(texts.flatMap((b) => [...b.message.matchAll(/press \\?"([^"\\]+)\\?"/g)].map((m) => m[1])));
  assert.deepEqual([...zhButtons].sort(), ["恢复 AI", "看是哪几个", "继续"]);
  assert.deepEqual([...enButtons].sort(), ["Resume", "Resume AI"]);
  for (const b of zhButtons) assert.ok(words.includes(`"${b}"`) || words.includes(`"${b} ▾"`), `button ${b} is in the page`);
  for (const b of [...enButtons, "Show which"]) assert.ok(words.includes(`"${b}"`) || words.includes(`"${b} ▾"`), `button ${b} is in the page`);
});

test("the app's answers use those texts (agent-commands.ts cannot be loaded outside Next, so the source is read)", () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "lib", "guard", "agent-commands.ts"), "utf8");
  assert.match(src, /import \{ stopBody \} from "\.\/stop-texts\.mjs"/);
  for (const l of ["all", "kind", "job"]) assert.match(src, new RegExp(`stopBody\\("${l}"\\)`));
  assert.doesNotMatch(src, /Turn AI back on|恢复 AI|All AI is stopped/, "no words of its own");
  assert.match(src, /bodyForLevel\(guard\.check\("chat", cardOfSubject\(ctx\.subject\)\)\.level\)/, "the commit-failed branch asks for the level too");
  assert.match(src, /refusedBody\(b\.scope, b\.level\)/);
  const route = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "app", "api", "agent", "[...cmd]", "route.ts"), "utf8");
  assert.match(route, /bodyForLevel\(c0\.level\)/);
  const hook = fs.readFileSync(path.join(ROOT, "tools", "ai-guard-hook.mjs"), "utf8");
  assert.doesNotMatch(hook, /REASON_STOPPED|All AI is stopped|这一步没做/, "the hook has no stop words of its own either");
});

test("node oj.mjs: whole stop, only the chat AI stopped, one job stopped", () => {
  const d = mk();
  writeItem(d, { kind: "chat" }, true);
  let r = ojOut(d, ["tasks"]);
  assert.equal(r.code, 2);
  assert.deepEqual([r.out.code, r.out.scope], ["ai_stopped", "kind"]);
  assert.equal(r.out.zh, stopBody("kind").zh);
  assert.equal(r.out.message, stopBody("kind").message);
  writeItem(d, { kind: "chat" }, false);
  writeItem(d, { card: 12 }, true);
  assert.equal(ojOut(d, ["task", "get", "card:12"]).out.zh, stopBody("job").zh);
  assert.equal(ojOut(d, ["task", "get", "card:12"]).out.code, "card_stopped");
  writeStop(d, true);
  r = ojOut(d, ["tasks"]);
  assert.deepEqual([r.out.code, r.out.scope, r.out.zh], ["ai_stopped", "all", stopBody("all").zh]);
});

test("the hook: whole stop and chat-only stop turn oj.mjs commands away, each with its own words; a job's stop does not (the hook does not know the job)", () => {
  const d = mk();
  fs.mkdirSync(path.join(d, "x"), { recursive: true });
  writeItem(d, { kind: "chat" }, true);
  let h = hook(d, "node oj.mjs tasks --json");
  assert.equal(h.decision, "deny");
  assert.equal(h.reason, stopReason("kind"));
  assert.equal(hook(d, "node oj.mjs doctor --json").decision, "allow");
  writeItem(d, { kind: "chat" }, false);
  writeItem(d, { kind: "tailor" }, true);
  assert.equal(hook(d, "node oj.mjs tasks --json").decision, "allow", "another kind's stop is not the chat AI's");
  writeStop(d, true);
  h = hook(d, "node oj.mjs tasks --json");
  assert.equal(h.reason, stopReason("all"));
  assert.match(h.reason, /恢复 AI/);
});
