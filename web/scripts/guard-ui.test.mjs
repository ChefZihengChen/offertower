// The AI-guard screens as the user reads them (docs/specs/AI底线_设计.md): the header's count and stop button, the
// list of what AI is doing, the AI activity lines, the API billing tag and dialog. Words first (components/guard-text.ts,
// both languages), then what the source must never hold: a place to type a key, a dialog that opens without both boxes.
// Everyone and everything here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import * as X from "../src/components/guard-text.ts";

const zh = (z) => z;
const en = (_z, e) => e;
const src = (p) => fs.readFileSync(path.join(import.meta.dirname, "../src", p), "utf8");
const api = (o = {}) => ({ allowed: false, cap: 10, usedToday: 0, lastBilling: null, consentVersion: null, docVersion: "2026-12-16", consentOld: false, consentedAt: null, toolLogin: null, ...o });

test("usage reads as people count it: below ten thousand in full, then 万 / k", () => {
  assert.equal(X.tokensText(zh, 6300), "6,300 token");
  assert.equal(X.tokensText(en, 6300), "6,300 tokens");
  assert.equal(X.tokensText(zh, 28140), "2.8 万 token");
  assert.equal(X.tokensText(en, 28140), "28k tokens");
  assert.equal(X.tokensText(zh, null), "");
  assert.equal(X.billingText(zh, "subscription"), "走订阅");
  assert.equal(X.billingText(en, "api"), "On the API (billed separately)");
  assert.equal(X.billingText(zh, "unknown"), "", "an unknown plan says nothing rather than guess");
});

test("one line of the record: what happened, to which job; the chat AI's usage is not made up", () => {
  const job = "Quillstone Software · Product Analyst";
  const base = { who: "background_ai", result: "ok", blockedKind: null, domain: null };
  assert.equal(X.actionText(zh, { ...base, action: "tailor" }, job), "给 Quillstone Software · Product Analyst 写了材料");
  assert.equal(X.actionText(en, { ...base, action: "tailor" }, job), "Wrote materials for Quillstone Software · Product Analyst");
  // an interview skip says which part (a code like e1, never the user's words)
  const sk = { who: "chat_ai", result: "ok", blockedKind: null, domain: null, action: "interview_skip" };
  assert.equal(X.actionText(zh, { ...sk, part: "e1" }, ""), "把建档里的第 1 段经历标成了「没更多可讲」");
  assert.equal(X.actionText(en, { ...sk, part: "p2" }, ""), "Marked project 2 of the profile interview as having nothing more to say");
  assert.equal(X.actionText(zh, { ...sk, part: "skills" }, ""), "把建档里的技能这一块标成了「没更多可讲」");
  assert.equal(X.actionText(zh, { ...sk }, ""), "把建档里的一段经历标成了「没更多可讲」");
  assert.equal(X.metaText(zh, { who: "background_ai", tool: "Claude Code", tokens: 28140, billing: "subscription" }), "后台写材料 · Claude Code · 2.8 万 token · 走订阅");
  assert.equal(X.metaText(zh, { who: "chat_ai", tool: "oj", tokens: 500, billing: "subscription" }), "对话里的 AI · 走订阅");
  // an email sync line says who started it (Zane 2026-12-17): pressed by you, the background check, a make-up run, the first
  // sync of turning it on, "Try again"; an older line without it says nothing about it
  const mailRow = (trigger) => ({ who: "mail", tool: "claude", tokens: null, billing: "subscription", trigger });
  assert.equal(X.metaText(zh, mailRow("manual")), "同步邮件 · 你点的 · Claude Code · 走订阅");
  assert.equal(X.metaText(zh, mailRow("schedule")), "同步邮件 · 后台定时 · Claude Code · 走订阅");
  assert.equal(X.metaText(zh, mailRow("catchup")), "同步邮件 · 后台定时补的 · Claude Code · 走订阅");
  assert.equal(X.metaText(zh, mailRow("enable")), "同步邮件 · 打开定时时的第一次 · Claude Code · 走订阅");
  assert.equal(X.metaText(zh, mailRow("retry")), "同步邮件 · 你点的再试一次 · Claude Code · 走订阅");
  assert.equal(X.metaText(zh, mailRow(null)), "同步邮件 · Claude Code · 走订阅");
  assert.equal(X.metaText(zh, mailRow("something_new")), "同步邮件 · Claude Code · 走订阅");
  assert.equal(X.metaText(en, mailRow("manual")), "Email sync · by you · Claude Code · On your plan");
  assert.equal(X.metaText(en, { ...mailRow("schedule"), tool: "codex" }), "Email sync · background check · Codex · On your plan");
  assert.equal(X.triggerDetail(zh, "manual"), "你点了「同步邮件」");
  assert.equal(X.triggerDetail(zh, "schedule"), "后台定时看，每天到点自己开始");
  assert.equal(X.triggerDetail(zh, "catchup"), "后台定时看：到点时电脑没开，或好久没打开网页，打开网页后补的");
  assert.equal(X.triggerDetail(zh, "enable"), "你打开「后台定时看邮件」时，先做的第一次同步");
  assert.equal(X.triggerDetail(zh, "retry"), "你点了「再试一次」");
  assert.equal(X.triggerDetail(zh, null), "");
  for (const k of ["manual", "schedule", "catchup", "enable", "retry"]) {
    for (const s of [X.triggerTag(en, k), X.triggerDetail(en, k)]) { assert.ok(s, k); assert.equal(X.hasCjk(s), false, s); }
  }
  // the opened line has a "Started by" row when the line says who did; a run that spends the plan and does not say gets the row too, with
  // "not recorded" in it (log-text.ts startedText / missingText, tested in ai-log.test.mjs); any other line without it has no row
  const logPage = src("app/ai-log/page.tsx");
  assert.match(logPage, /\{\(startedText\(t, i\.trigger\) \|\| missing\) && <><dt className="text-slate-600">\{t\("谁发起的", "Started by"\)\}<\/dt>/);
  assert.equal(X.actionText(zh, { who: "chat_ai", action: "x", result: "blocked", blockedKind: "email", domain: "notes.example" }, ""), "拦下了：对话里的 AI 想把你的邮箱发到 notes.example");
  assert.equal(X.undoStateText(zh, { undo: "no", undoWhy: null, result: "blocked", action: "hook" }), "没有发出去");
  assert.equal(X.undoStateText(en, { undo: "done", undoWhy: null, result: "ok", action: "tailor" }), "Taken back");
  assert.equal(X.undoStateText(zh, { undo: "no", undoWhy: "not_undoable", result: "ok", action: "profile_get" }), "", "a read has nothing to take back and says nothing");
  assert.equal(X.jobName(zh, null, 12), "岗位 #12");
  assert.equal(X.jobName(en, { company: "Lumenfield Analytics", title: "Data Analyst" }, 12), "Lumenfield Analytics · Data Analyst");
});

test("the record's check says only what it can: never that the log cannot be deleted", () => {
  assert.equal(X.verifyText(zh, { ok: true, checked: 1248, firstBad: null, backupMissing: false }).text, "✓ 记录核对正常 · 刚才查过 1,248 条");
  const bad = X.verifyText(zh, { ok: false, checked: 9, firstBad: { id: 4, at: null, label: "hash" }, backupMissing: false });
  assert.equal(bad.tone, "bad");
  assert.match(bad.text, /从第 4 条开始/);
  assert.match(bad.text, /你的资料本身没受影响/);
  assert.equal(X.verifyText(en, null).tone, "plain");
  const all = [src("components/guard-text.ts"), src("app/ai-log/page.tsx")].join("\n");
  assert.doesNotMatch(all, /删不掉|绝对安全|can't be deleted|cannot be deleted/);
  assert.match(all, /记录改不动，被动过会看得出来/);
});

test("two pairs of words, never mixed: 停下所有 AI / 恢复 AI for the master switch, 暂停 / 继续 for one thing (Zane's design 1.6)", () => {
  assert.equal(X.countText(zh, 2, 1), "2 件在做 · 1 件已暂停");
  assert.equal(X.countText(en, 2, 0), "2 running");
  assert.equal(X.countText(en, 0, 2), "2 paused");
  assert.equal(X.countText(zh, 0, 4), "4 件已暂停");
  assert.equal(X.countText(zh, 0, 0, false, 1), "1 件没做完");
  // the narrow window (fits at 360): each part in a few words, never added up into one number that could be read as "3 running"
  assert.equal(X.countText(zh, 2, 0, true), "2 在做");
  assert.equal(X.countText(en, 2, 0, true), "2 running");
  assert.equal(X.countText(zh, 2, 1, true), "2 在做·1 暂停");
  assert.equal(X.countText(en, 2, 1, true), "2 running·1 paused");
  assert.equal(X.countText(zh, 0, 3, true), "3 暂停");
  assert.equal(X.countText(zh, 0, 0, true, 2), "2 没做完");
  assert.equal(X.countText(en, 0, 0, true, 2), "2 unfinished");
  assert.doesNotMatch(X.countText(zh, 2, 1, true), /‖|AI/, "no symbol to decode");
  // the time a pause shows is said to be the time it was paused
  assert.equal(X.pausedStep(zh, { kind: "tailor", by: "web" }, "14:20"), "写材料已暂停 · 你暂停的（14:20 暂停）");
  assert.equal(X.pausedStep(en, { kind: "fill", by: "web" }, "2:20 PM"), "Filling paused · by you (paused at 2:20 PM)");
  assert.match(X.pausedWriteStep(zh, { error: null, step: null }, "14:20", (s) => s), /已暂停 · 你暂停的（14:20 暂停）/);
  assert.equal(X.pausedStep(zh, { kind: "fill", by: "web" }, ""), "填表已暂停 · 你暂停的");
  assert.equal(X.stoppedLead(zh, "web", "14:32"), "AI 已全部停下（14:32）。");
  assert.match(X.stoppedLead(en, "ai", "2:32 PM"), /as you asked/);
  assert.equal(X.kindStoppedText(zh, "tailor", "web", "14:20"), "所有写材料已暂停（14:20）。");
  assert.equal(X.jobsStoppedText(en, 1), "AI is paused for 1 job.");
  assert.equal(X.jobsStoppedText(en, 2), "AI is paused for 2 jobs.");
  assert.equal(X.jobsStoppedText(zh, 2), "2 个岗位的 AI 已暂停。");
  // on the header's list, the yellow bar and the red bar: a single thing is never "恢复" / "停下" (only "恢复 AI" and "停下所有 AI" are), the master is never 继续
  for (const f of ["components/AiRunning.tsx", "components/AiStop.tsx", "components/GuardBanner.tsx"]) {
    const words = [...src(f).matchAll(/t\(\s*[`"]([^`"]*)[`"]\s*,\s*[`"]([^`"]*)[`"]/g)].map((m) => `${m[1]} | ${m[2]}`.replace(/\$\{[^}]*\}/g, "")).join("\n");
    assert.doesNotMatch(words, /恢复(?! AI)|「停下」|全部停下|\bStop\b(?! all AI)|Stop all\b(?! AI)|Resume all AI/, f);
  }
  assert.match(src("components/AiRunning.tsx"), /t\("暂停", "Pause"\)/);
  assert.match(src("components/AiRunning.tsx"), /t\("继续", "Resume"\)/);
  assert.match(src("components/AiRunning.tsx"), /t\("全部暂停", "Pause all"\)/);
  assert.match(src("components/AiRunning.tsx"), /t\("全部继续", "Resume all"\)/);
  assert.match(src("components/AiStop.tsx"), /停下所有 AI/);
  assert.match(src("components/StoppedBar.tsx"), /t\("恢复 AI", "Resume AI"\)/);
  // the count and the stop button are two controls with a line between them, not one
  const stop = src("components/AiStop.tsx");
  assert.match(stop, /data-ai-count/);
  assert.match(stop, /h-6 w-px/);
});

test("the API tag says what really happens", () => {
  assert.equal(X.apiBadgeText(zh, api()), null, "off: no tag");
  assert.equal(X.apiBadgeText(zh, api({ allowed: true })), "已允许用 API");
  assert.equal(X.apiBadgeText(zh, api({ allowed: true, lastBilling: "api", usedToday: 3 })), "正在用 API 付费 · 今天 3/10 份");
  assert.equal(X.apiBadgeText(zh, api({ allowed: true, lastBilling: "subscription" })), "已允许用 API · 现在走订阅");
  assert.equal(X.apiBadgeText(en, api({ allowed: true, lastBilling: "api", usedToday: 10 })), "API: 10 of 10 today");
  assert.equal(X.apiBadgeText(zh, api({ consentOld: true })), "API 先不用 · 说明更新了");
  assert.equal(X.apiSummary(zh, api()), "只用订阅");
});

test("API billing turns on only with both boxes and a daily number, and no page has a place for a key", () => {
  assert.equal(X.canTurnOnApi(true, true, 10), true);
  assert.equal(X.canTurnOnApi(true, false, 10), false);
  assert.equal(X.canTurnOnApi(false, true, 10), false);
  assert.equal(X.canTurnOnApi(true, true, 0), false);
  assert.deepEqual([...X.CAP_OPTIONS], [3, 5, 10, 20, 30]);
  assert.ok(X.CAP_OPTIONS.includes(10));
  const dialog = src("components/ApiDialog.tsx");
  assert.match(dialog, /disabled=\{!ready \|\| busy\}/, "the main button waits for both boxes");
  assert.match(dialog, /href="\/help\/api" target="_blank"/);
  for (const f of ["components/ApiDialog.tsx", "components/ApiBilling.tsx", "app/help/api/page.tsx", "app/ai-log/page.tsx"]) {
    const s = src(f);
    assert.doesNotMatch(s, /type="password"/, `${f}: no password field`);
    assert.doesNotMatch(s, /<input[^>]*(api[-_ ]?key|apiKey|name="key")/i, `${f}: no field for a key`);
    assert.doesNotMatch(s, /<textarea/, `${f}: nothing to paste into`);
  }
  // the switch is shown since the app starts an AI by itself through the guard ("Tailor materials", lib/tailor-run.ts); the sentence for
  // the time before that ("this app does not start an AI by itself yet") is then not said
  assert.match(src("components/guard-flags.ts"), /API_SWITCH_READY = true/);
  assert.match(src("lib/tailor-run.ts"), /guard\.billingSeen\(run\.runId, seen\)/, "what the tool says about who pays goes to the guard");
  assert.match(src("components/ApiBilling.tsx"), /const showSwitch = live \|\| on \|\| !!a\?\.consentOld;/);
  assert.match(src("components/ApiBilling.tsx"), /\{!showSwitch && \(\s*<p[^>]*data-api-not-yet/);
});

test("every English sentence is free of Chinese characters", () => {
  const out = [];
  const items = [
    { action: "tailor" }, { action: "task_submit" }, { action: "profile_set" }, { action: "facts_add" }, { action: "handoff" }, { action: "fill", result: "refused" },
    { action: "stop" }, { action: "resume" }, { action: "api_on" }, { action: "api_off" }, { action: "undo" }, { action: "hook" }, { action: "doctor" },
    { action: "x", result: "blocked", blockedKind: "passage", domain: "upload.example" },
  ];
  for (const it of items) for (const job of ["", "Lumenfield Analytics · Data Analyst"]) out.push(X.actionText(en, { who: "chat_ai", result: "ok", blockedKind: null, domain: null, ...it }, job));
  for (const w of ["chat_ai", "background_ai", "mail", "extension", "user", "system"]) out.push(X.whoText(en, w));
  for (const k of ["tailor", "fill", "mail", "chat", null]) out.push(X.kindTitle(en, k), X.runningStep(en, k));
  out.push(X.stopTitle(en, 0), X.stopTitle(en, 3), X.stoppedRest(en), X.stoppedLead(en, "unreadable", ""), X.chatPausedNote(en), X.countLabel(en, 1, 1));
  out.push(X.lastRunText(en, "api"), X.lastRunText(en, "subscription"), X.apiSummary(en, api({ allowed: true })), X.apiSummary(en, api({ consentOld: true })));
  out.push(X.verifyText(en, { ok: false, checked: 1, firstBad: { id: 1, at: null, label: "x" }, backupMissing: false }).text, X.verifyText(en, { ok: true, checked: 3, firstBad: null, backupMissing: true }).text);
  for (const r of ["ok", "running", "refused", "error", "killed", "blocked"]) out.push(X.resultText(en, r));
  for (const a of ["stop", "resume"]) for (const scope of [null, { kind: "tailor", card: null }, { kind: null, card: 7 }, { kind: "fill", card: 7 }, { kind: "chat", card: null }])
    out.push(X.actionText(en, { action: a, who: "user", result: "ok", blockedKind: null, domain: null, scope }, scope?.card ? "Lumenfield Analytics · Data Analyst" : ""));
  for (const a of ["api_cap_set", "backup_restart", "mail_skip", "orphan_cleanup", "outbound"]) out.push(X.actionText(en, { action: a, who: "system", result: "ok", blockedKind: null, domain: null }, ""));
  out.push(X.goneJob(en, 2), X.mailSkipNote(en), X.mailSkipDone(en), X.cutTitle(en, 2), X.cutNote(en), X.resumedText(en, 1, 2), X.resumedText(en, 0, 0));
  out.push(X.cutText(en, { kind: "tailor", card: 3, at: "x" }, "2:30 PM").step, X.cutText(en, { kind: "mail", card: null, at: "x" }, "").name);
  out.push(X.backupButton(en), X.backupNote(en), X.backupDone(en, 12), X.backupFailed(en), X.countText(en, 1, 1, false, 2), X.countLabel(en, 0, 0, 3));
  out.push(X.runStep(en, { step: "正在读岗位要求" }, "tailor"));
  for (const s of out) assert.equal(X.hasCjk(s), false, s);
});

test("a job is named the same way everywhere: company · title, else the number; a removed job says so once", () => {
  assert.equal(X.listJobName(zh, { company: "Brightline Retail", title: "Data Analyst" }, 4), "Brightline Retail · Data Analyst");
  assert.equal(X.listJobName(zh, { company: null, title: null }, 2), "岗位 #2（已删除）");
  assert.equal(X.goneJob(zh, 2), "岗位 #2（已删除）");
  assert.equal(X.goneJob(en, 2), "Job #2 (deleted)");
  // the list and the AI activity page use the same words; the old second wording is gone
  assert.match(src("components/AiRunning.tsx"), /listJobName/);
  assert.match(src("app/ai-log/page.tsx"), /goneJob/);
  assert.doesNotMatch(src("app/ai-log/page.tsx"), /已删除的岗位/);
  // a step reported by the app is shown; an English page never shows a Chinese one
  assert.equal(X.runStep(zh, { step: "正在读岗位要求" }, "tailor"), "正在读岗位要求");
  assert.equal(X.runStep(en, { step: "正在读岗位要求" }, "tailor"), "Writing materials");
  assert.equal(X.runStep(zh, { step: null }, "fill"), "插件在填表");
});

test("stop and resume lines say what they covered, without repeating who did it", () => {
  const line = (t, action, scope, job = "") => X.actionText(t, { action, who: "user", result: "ok", blockedKind: null, domain: null, scope }, job);
  const job = "Lumenfield Analytics · Data Analyst";
  assert.equal(line(zh, "stop", null), "停下了所有 AI");
  assert.equal(line(zh, "stop", { kind: null, card: null }), "停下了所有 AI");
  assert.equal(line(zh, "resume", null), "恢复了 AI");
  // one kind or one job is 暂停 / 继续; only "all AI" is 停下 / 恢复
  assert.equal(line(zh, "stop", { kind: "tailor", card: null }), "暂停了所有写材料");
  assert.equal(line(zh, "stop", { kind: null, card: 7 }, job), `暂停了 ${job} 的所有 AI`);
  assert.equal(line(zh, "resume", { kind: "fill", card: 7 }, job), `继续了 ${job} 的填表`);
  assert.equal(line(en, "stop", { kind: "fill", card: 7 }, job), `Paused form filling for ${job}`);
  for (const a of ["stop", "resume", "api_on", "api_off", "undo", "undo_cancel"]) assert.doesNotMatch(line(zh, a, null), /^你/, `${a}: the line below already says 你`);
});

test("the record says why an email check did not run, as Applications does: never 'API billing not allowed'", () => {
  const row = (why, tool = "codex", result = "failed") => ({ action: "mail_check", who: "mail", result, blockedKind: null, why, tool });
  // a pay-per-use login: the email check runs on the subscription only (not "allow API billing")
  for (const why of ["mail_api_login", "api_login"]) {
    const r = row(why, "codex", "refused");
    assert.equal(X.reasonDetail(zh, r), "Codex 是按用量付费的方式登录的，不是订阅；同步邮件只走订阅，这样连不上 Gmail，所以这次没同步。在 Codex 里退出，再用订阅账号登录就行。");
    assert.equal(X.reasonDetail(en, r), "Codex is signed in to pay per use, not with your subscription. Email sync runs on your subscription only and can't reach Gmail this way, so it didn't sync. In Codex, sign out and sign in again with your subscription account.");
    assert.doesNotMatch(X.reasonDetail(zh, r) + X.actionText(zh, r, "") + X.rowResult(zh, r), /允许|API/);
    assert.equal(X.actionText(zh, r, ""), "想同步邮件，登录的不是订阅，没让它同步");
  }
  // the app was closed during the sync (Ctrl+C, the terminal closed): said so, the words of a tailoring closed midway; never
  // "you skipped", never a failure
  const shut = row("app_closed", "claude", "stopped");
  assert.equal(X.actionText(zh, shut, ""), "同步邮件到一半，Open JobHunt 关掉了，没同步完");
  assert.equal(X.actionText(en, shut, ""), "Email sync cut short: Open JobHunt was closed before it finished");
  assert.equal(X.rowResult(zh, shut), "网页关掉了，没同步完");
  assert.equal(X.rowResult(en, shut), "The app was closed, not finished");
  assert.equal(X.reasonDetail(zh, shut), "同步到一半时 Open JobHunt 被关掉了（在终端按了 Ctrl+C，或关了终端）。这次没同步完，什么都没改；下次同步会补上。");
  assert.equal(X.reasonDetail(en, shut), "Open JobHunt was closed partway through this sync (Ctrl+C in the terminal, or the terminal was closed). It didn't finish and nothing was changed; the next sync catches up.");
  assert.equal(X.failKind(shut), "stopped");
  for (const lang of [zh, en]) assert.doesNotMatch(X.actionText(lang, shut, "") + X.rowResult(lang, shut) + X.reasonDetail(lang, shut), /跳过|skipped|没同步成|didn't work|再试一次|Try again/i);
  // the tailoring's own closed line keeps its words; a skip is still a skip
  assert.equal(X.rowResult(zh, { action: "tailor", who: "background_ai", result: "stopped", blockedKind: null, why: "app_closed" }), "网页关掉了，没写完");
  assert.equal(X.rowResult(zh, row("skipped", "claude", "stopped")), "你跳过了");
  // each of its own reasons: the meaning of mail-text.ts failText, not "no finer reason"
  const want = {
    signed_out: "Claude Code 退出登录了，所以这次没同步。打开它登录一次就行。",
    no_gmail: "Claude Code 里没接上 Gmail，或者断开了，所以这次没同步。在 Claude Code 的设置里把 Gmail 连上就行。",
    lock: "为了安全这次没有读信：只能看邮件的限制没生效。",
    quota: "Claude Code 的额度用完了，所以这次没同步。额度恢复后会照常同步。",
    timeout: "同步了 10 分钟还没完，先停了。",
    other: "没同步成，原因不明。你的资料没受影响。",
  };
  for (const [why, text] of Object.entries(want)) {
    const r = row(why, "claude");
    assert.equal(X.reasonDetail(zh, r), text, why);
    assert.equal(X.rowResult(zh, r), "没同步成");
    assert.equal(X.actionText(zh, r, ""), "这次同步邮件没成");
    assert.equal(X.hasCjk(X.reasonDetail(en, r)), false);
    assert.doesNotMatch(X.reasonDetail(zh, r), /没有更细的原因/);
  }
  // skipped by the user: not "AI was stopped"
  const s = row("skipped", "codex", "stopped");
  assert.equal(X.reasonDetail(zh, s), "你跳过了这一次。下次照常同步。");
  assert.equal(X.rowResult(zh, s), "你跳过了");
  assert.equal(X.actionText(en, s, ""), "Skipped this email sync");
  assert.doesNotMatch(X.reasonDetail(zh, s), /AI 是停下的/);
  // a sync that ran but read nothing (no job applied yet, or paused): never "synced" / "done", the meaning of Applications
  const idle = (why) => row(why, "claude", "ok");
  assert.equal(X.actionText(zh, idle("no_jobs"), ""), "这次没同步：还没有标过「已投」的岗位");
  assert.equal(X.rowResult(zh, idle("no_jobs")), "没同步，还没有投的岗位");
  assert.equal(X.reasonDetail(zh, idle("no_jobs")), "还没有标过「已投」的岗位，所以这次没同步，没读邮件。投了岗位后才会同步。");
  assert.equal(X.actionText(en, idle("no_jobs"), ""), "Not synced: no job is marked as applied yet");
  assert.equal(X.rowResult(en, idle("no_jobs")), "Not synced: nothing applied yet");
  assert.equal(X.reasonDetail(en, idle("no_jobs")), "No job is marked as applied yet, so it didn't sync and no email was read. It starts once you have applied somewhere.");
  assert.equal(X.actionText(zh, idle("paused"), ""), "这次没同步：好久没打开这个网页");
  assert.equal(X.rowResult(zh, idle("paused")), "没同步，好久没打开网页");
  assert.equal(X.reasonDetail(zh, idle("paused")), "好久没打开这个网页，这次就没同步，没读邮件；下次打开网页时会补上。");
  assert.equal(X.actionText(en, idle("paused"), ""), "Not synced: this page wasn't opened for a long time");
  assert.equal(X.rowResult(en, idle("paused")), "Not synced: page not opened for a while");
  assert.equal(X.reasonDetail(en, idle("paused")), "This page wasn't opened for a long time, so it didn't sync and no email was read. It syncs when you open the page.");
  for (const why of ["no_jobs", "paused"]) {
    for (const s of [X.actionText(zh, idle(why), ""), X.rowResult(zh, idle(why))]) assert.doesNotMatch(s, /同步了|看了|做完了/, s);
    for (const s of [X.actionText(en, idle(why), ""), X.rowResult(en, idle(why))]) assert.doesNotMatch(s, /Synced your|Checked|Done/, s);
  }
  // a sync that did read says so; the record has no field for who started it (by hand or the daily check), so it doesn't say
  assert.equal(X.actionText(zh, row(null, "claude", "ok"), ""), "同步了邮件");
  assert.equal(X.actionText(en, row(null, "claude", "ok"), ""), "Synced your email");
  assert.equal(X.reasonDetail(zh, row(null, "claude", "ok")), "");
  // other lines keep their own words
  assert.equal(X.reasonDetail(zh, { action: "task_submit", who: "chat_ai", result: "refused", blockedKind: null, why: "not_subscription" }), "你没有允许用 API 付费。");
  assert.match(X.kindStoppedText(zh, "mail", "ai", ""), /^你的 AI 按你的话暂停了同步邮件/);
  // the record uses the words of the pages: 同步, never 看邮件 / 看了邮件 / 没看成 (the read-only limit keeps "只能看邮件")
  const lines = [X.whoText(zh, "mail"), X.kindTitle(zh, "mail"), X.kindStoppedText(zh, "mail", "web", ""), X.mailSkipNote(zh), X.stoppedRest(zh),
    X.stoppedRest(zh, { tailor: false, mail: true }), X.logIntro(zh), X.logEmpty(zh), X.logIntro(zh, { tailor: false, mail: true }), X.logEmpty(zh, { tailor: false, mail: true }), X.actionText(zh, { action: "mail_skip", who: "mail", result: "ok", blockedKind: null }, "")];
  for (const s of lines) assert.doesNotMatch(s, /看邮件|看了邮件|没看成|照常看|补看/, s);
  assert.doesNotMatch(src("app/ai-log/page.tsx"), /t\("看邮件"/);
});

test("after a resume, what still waits is said, and where it goes on; cut-off work (never writing) can be closed and has no continue button", () => {
  assert.equal(X.resumedText(zh, 0, 0), "已恢复 AI。");
  assert.match(X.resumedText(zh, 1, 2), /^已恢复 AI。你之前单独暂停的 1 件不动，要接着做就点它的「继续」.*停下时还有 2 件没做完，不会自己接着做，/);
  assert.match(X.resumedText(en, 1, 1), /^AI is resumed\. The 1 you paused on its own stays paused; press its "Resume".* 1 thing was unfinished when it stopped and will not carry on by itself: /);
  // writing paused by the stop keeps its draft: said so, and where it goes on (the row's own Resume, or the one button of the note)
  const w = X.resumedText(zh, 0, 0, 3);
  assert.match(w, /^已恢复 AI。停下所有 AI 时在写的 3 份材料还暂停着，写到一半的不会丢。到「等待投递」页「材料定制中」里每一份的「继续」接着写，或点下面的「继续这 3 份」。$/, "3 sets: each one's");
  assert.match(X.resumedText(zh, 0, 0, 1), /「材料定制中」里那一份的「继续」/, "one set: that one");
  assert.match(X.resumedText(en, 0, 0, 1), /1 set of materials .* is still paused, and what was half written is kept\. Press "Resume" on it in "Tailoring" on the Ready to apply page/);
  assert.match(X.resumedText(en, 0, 0, 2), /Press "Resume" on each in "Tailoring" on the Ready to apply page/);
  // forms that were open when all AI was stopped: where to start them over
  assert.match(X.resumedText(zh, 0, 2, 0, 2), /停下时还有 2 件没做完.*其中 2 份是填了一半的申请表.*「看材料」.*「自动申请」从头填/);
  assert.match(X.resumedText(en, 0, 1, 0, 1), /Of these, 1 is an application form that was half filled.*"Auto-fill application"/);
  assert.doesNotMatch(X.resumedText(zh, 0, 2, 0, 0), /申请表/, "no forms: no sentence about them");
  assert.doesNotMatch(w, /中断|重新开始|做到一半被/, "writing is not 'cut short': it is paused with its draft");
  assert.equal(X.pausedCount({ stoppedItems: [{ kind: "tailor", card: 5, at: null, by: "web" }], tailorPaused: [{ card: 5, at: null, error: null, step: null }, { card: 6, at: null, error: "cut_all", step: "write" }] }), 2, "a job in both is one thing");
  {
    // the header's "N paused" and the yellow bar's "AI is paused for N jobs" are the same list: one kind stop + 2 single stops + 1 writing paused on the page
    const s = { stoppedItems: [{ kind: "mail", card: null, at: null, by: "web" }, { kind: "fill", card: 7, at: null, by: "web" }, { kind: "tailor", card: 8, at: null, by: "web" }],
      tailorPaused: [{ card: 8, at: null, error: null, step: null }, { card: 9, at: "2026-12-20T10:00:00Z", error: null, step: "write", company: "Cobalt Transit", title: "Analyst" }] };
    assert.deepEqual(X.pausedJobs(s).map((j) => [j.card, !!j.writing]), [[7, false], [8, false], [9, true]]);
    assert.equal(X.pausedCount(s), 1 + X.pausedJobs(s).length, "kinds + jobs, one function");
    assert.equal(X.pausedCount(s), 4);
    assert.equal(X.pausedCount(null), 0);
    const banner = src("components/GuardBanner.tsx");
    assert.match(banner, /const jobs = pausedJobs\(s\)/, "the yellow bar counts the jobs the header counts");
    assert.match(banner, /press\(\{ cardId: i\.card \}, "resume"\)/, "a job whose writing is paused is resumed the way the tailoring rows do");
  }
  // the list ("N 件在做") is in every page's header (app/layout.tsx): the button's title points to it
  assert.match(src("components/guard-flags.ts"), /RUNNING_LIST_MOUNTED = true/);
  assert.match(src("app/layout.tsx"), /import \{[^}]*\bAiStop\b/);
  assert.match(X.stopTitle(zh, 3), /只暂停一件：点左边的「3 件在做」。/);
  assert.equal(X.stopTitle(zh, 3, false), "点一下，正在做的 3 件和以后的都停下，直到你点「恢复 AI」。");
  for (const s of [X.stopTitle(zh, 3, false), X.stopTitle(zh, 0, false)]) assert.doesNotMatch(s, /清单|件在做/, s);
  for (const s of [X.stopTitle(en, 3, false), X.stopTitle(en, 0, false)]) assert.doesNotMatch(s, /the list|running" on the left/, s);
  assert.equal(X.cutText(zh, { kind: "tailor", card: 3, at: "x", company: "Brightline Retail", title: "Data Analyst" }, "14:30").name, "Brightline Retail · Data Analyst");
  assert.equal(X.cutText(zh, { kind: "tailor", card: 3, at: "x" }, "14:30").step, "写材料没做完，停下所有 AI 时被打断了（14:30）");
  assert.equal(X.countText(zh, 0, 0, false, 2), "2 件没做完");
  const list = src("components/AiRunning.tsx");
  assert.match(list, /dismissInterrupted/);
  assert.match(list, /data-cut-close/);
  assert.doesNotMatch(list, /继续这/, "the list has Resume per row and per group; 'continue these N' is the one button of the note after Resume AI");
  assert.match(src("components/StoppedBar.tsx"), /resumedText/);
  assert.match(src("components/StoppedBar.tsx"), /继续这 \$\{n\} 份/);
  // the cut-off section never says writing "will not carry on": writing is paused with its draft kept (tailorPaused), and the state route leaves it out of `interrupted`
  assert.match(src("lib/guard-state.ts"), /filter\(\(c\) => c\.kind !== "tailor"\)/);
  assert.doesNotMatch(X.cutNote(zh), /写材料/);
});

test("the email check is skipped, never paused, and only while it runs", () => {
  const list = src("components/AiRunning.tsx");
  assert.match(list, /if \(k === "mail"\) \{ rows\.push\(.*scope: null, skip: true \}\); continue; \}/, "a running mail row: skip, no pause");
  assert.doesNotMatch(list.replace(/if \(k === "mail"\)[^\n]*/, ""), /skip: true/, "only the running mail row has the skip button");
  assert.match(X.mailSkipNote(zh), /只结束这一次，下次照常同步/);
  assert.match(src("components/guard-client.ts"), /\/api\/guard\/mail-skip/);
});

test("the daily number has its own request; a lost backup offers a new one", () => {
  assert.match(src("components/guard-client.ts"), /\/api\/guard\/api\/cap/);
  assert.match(src("components/ApiBilling.tsx"), /setApiCap\(cap\)/);
  assert.doesNotMatch(src("components/ApiBilling.tsx"), /ackBudget: true, ackBilling: true/, "changing the number is not agreeing again");
  const v = X.verifyText(zh, { ok: true, checked: 3, firstBad: null, backupMissing: true });
  assert.equal(v.tone, "bad");
  assert.match(v.text, /不会自己重新备份/);
  assert.match(src("app/ai-log/page.tsx"), /verify\?\.backupMissing && <RestartBackup \/>/);
  assert.match(src("components/guard-client.ts"), /\/api\/guard\/backup/);
});

test("the record and the stop button claim what is guarded today: background writing and email sync (a switch each)", () => {
  const flags = src("components/guard-flags.ts");
  assert.match(flags, /export const TAILOR_GUARDED = true;/, "\"Tailor materials\" goes through the guard (lib/tailor-run.ts)");
  assert.match(flags, /export const MAIL_GUARDED = true;/, "email sync goes through the guard (lib/mail-auto-core.ts)");
  assert.doesNotMatch(flags, /BACKGROUND_AI_GUARDED/, "one switch for both said too little of one or too much of the other");
  assert.match(src("lib/tailor-run.ts"), /guard\.begin\(\{ actor: "background_ai", action: "tailor"/);
  assert.match(src("lib/mail-auto-core.ts"), /G\.begin\(\{ actor: "mail", action: "mail_check"/);
  const five = [X.logIntro, X.logEmpty, X.stoppedRest, (t, on) => X.profileLogLine(t, null, on), (t, on) => X.profileLogLine(t, { total: 4, blocked: 1 }, on)];
  // as the switches stand (both): each is named or the sentence says "everything"; email is named the way its pages do (同步)
  for (const f of five) {
    assert.match(f(zh), /写材料|写的材料|每件事/, f(zh));
    assert.match(f(zh), /同步邮件|每件事/, f(zh));
    assert.doesNotMatch(f(zh), /看邮件|每天自动/, f(zh));
    assert.match(f(en), /materials|written|Every AI/i, f(en));
    assert.match(f(en), /email|Every AI/i, f(en));
    assert.doesNotMatch(f(en), /daily email check/i, f(en));
  }
  assert.match(X.stopTitle(zh, 0), /同步邮件/);
  assert.doesNotMatch(X.stopTitle(zh, 0), /看邮件/);
  assert.match(X.logIntro(zh), /同步邮件（你点的和后台定时看的）/);
  assert.match(X.logIntro(zh), /记录改不动，被动过会看得出来/);
  assert.equal(X.profileLogLine(zh, { total: 4, blocked: 1 }), "AI 做过的每件事都有记录。最近 7 天 4 件，拦下 1 次。");
  assert.equal(X.stoppedRest(zh), "点「恢复 AI」之前，不会再写材料、同步邮件、填表或改你的资料。");
  assert.deepEqual(X.logChipsShown(), { writing: true, mail: true }, "both filters: something can be under each");
  // each switch alone, both, none: every place follows its own switch, in both languages
  const none = { tailor: false, mail: false }, mail = { tailor: false, mail: true }, tailor = { tailor: true, mail: false }, both = { tailor: true, mail: true };
  for (const f of five) {
    assert.doesNotMatch(f(zh, none), /写材料|写的材料|同步邮件|看邮件/, f(zh, none));
    assert.doesNotMatch(f(en, none), /materials|email/i, f(en, none));
    assert.match(f(zh, mail), /同步邮件/); assert.doesNotMatch(f(zh, mail), /写材料|写的材料|看邮件/, f(zh, mail));
    assert.match(f(en, mail), /email/i); assert.doesNotMatch(f(en, mail), /materials/i, f(en, mail));
    assert.doesNotMatch(f(zh, tailor), /同步邮件|看邮件/, f(zh, tailor));
    assert.equal(f(zh, both), f(zh)); assert.equal(f(en, both), f(en));
    // both: each is named, or the sentence says "everything"
    assert.match(f(zh, both), /写材料|每件事/); assert.match(f(zh, both), /同步邮件|每件事/);
    assert.match(f(en, both), /materials|written|Every AI/i); assert.match(f(en, both), /email|Every AI/i);
    for (const on of [none, mail, tailor, both]) assert.equal(X.hasCjk(f(en, on)), false, f(en, on));
  }
  assert.equal(X.profileLogLine(zh, { total: 4, blocked: 1 }, none), "你的 AI 在对话里做的事和交给插件的岗位都有记录。最近 7 天 4 件，拦下 1 次。");
  assert.match(X.logIntro(zh, both), /写材料、同步邮件（你点的和后台定时看的）、填表/);
  assert.equal(X.profileLogLine(zh, null, both), "AI 做过的每件事都有记录。");
  assert.equal(X.profileLogLine(zh, null, mail), "同步邮件、你的 AI 在对话里做的事和交给插件的岗位都有记录。");
  assert.equal(X.stoppedRest(zh, mail), "点「恢复 AI」之前，不会同步邮件，你的 AI 在对话里改不了你的资料、交不了简历，插件也拿不到岗位资料去填表。");
  assert.deepEqual([X.logChipsShown(none), X.logChipsShown(mail), X.logChipsShown(both)], [{ writing: false, mail: false }, { writing: false, mail: true }, { writing: true, mail: true }]);
  // the pages take the words from here, not their own copies; the record's filters and the API guide's note follow the same two switches
  const pages = [src("app/ai-log/page.tsx"), src("app/profile/page.tsx"), src("app/settings/page.tsx")].join("\n");
  assert.doesNotMatch(pages, /每件事|Everything AI|Every AI/);
  assert.match(src("app/ai-log/page.tsx"), /\(c\.id !== "writing" \|\| SHOWN\.writing\) && \(c\.id !== "mail" \|\| SHOWN\.mail\)/);
  assert.match(src("app/help/api/page.tsx"), /const mailLive = MAIL_GUARDED;/);
  assert.doesNotMatch(src("app/help/api/page.tsx"), /TAILOR_GUARDED/, "whether the page starts an AI by itself is the API switch's own question there (apiSwitchLive)");
});

test("after a take-back and its Undo, every answer gets its own sentence; 'put back' only when something was", () => {
  const c = (status, data) => X.cancelResultText(zh, { ok: status >= 200 && status < 300, status, data });
  assert.deepEqual(c(200, { restored: 2, left: 0, expired: false }), { text: "不撤了：都放回去了。", good: true, can: false });
  assert.equal(c(200, { restored: 1, left: 1, expired: false }).text, "不撤了：放回了 1 处；1 处你后来又改过，没动。");
  const none = c(409, { restored: 0, left: 1, expired: false, failed: true });
  assert.equal(none.good, false);
  assert.match(none.text, /^没放回去，你的资料没变/);
  assert.match(c(200, { restored: 0, left: 0, expired: true }).text, /超过 12 秒了/);
  assert.match(c(0, null).text, /没连上网页，不知道「不撤了」做没做成/);
  assert.match(c(403, { error: "web_page_only" }).text, /只能在这个网页上点/);
  assert.match(c(500, null).text, /没放回去/);
  for (const [s, d] of [[409, { restored: 0, left: 1, expired: false, failed: true }], [200, { restored: 0, left: 0, expired: true }], [0, null], [403, null], [500, null], [200, { restored: 0, left: 2, expired: false }]])
    assert.doesNotMatch(c(s, d).text, /都放回去了|放回了 \d/, `${s}: says nothing came back`);
  const u = (status, data, line = "加了一个岗位") => X.undoResultText(zh, { ok: status === 200, status, data }, line);
  // the way back and its 12 seconds are said before they start; the button is 不撤了, not 撤销 next to 撤回
  assert.deepEqual(u(200, { records: 1, kept: 0 }), { text: "已撤回「加了一个岗位」。12 秒内点「不撤了」可以放回去。", good: true, can: true });
  assert.equal(u(200, { records: 2, kept: 0 }, "").text, "撤回了 2 件事。12 秒内点「不撤了」可以放回去。");
  assert.equal(u(200, { records: 1, kept: 1 }).text, "已撤回「加了一个岗位」。你后来自己改过的 1 处没动。12 秒内点「不撤了」可以放回去。");
  assert.equal(X.changeMindLabel(zh), "不撤了");
  assert.equal(X.actionText(zh, { action: "undo_cancel", who: "user", result: "ok", blockedKind: null, domain: null }, ""), "撤回后又点了「不撤了」");
  assert.match(src("app/ai-log/UndoActions.tsx"), /text: changeMindLabel\(t\)/);
  // English counts read right
  const ce = (d) => X.cancelResultText(en, { ok: true, status: 200, data: d }).text;
  assert.equal(ce({ restored: 0, left: 1, expired: false }), "Not put back, and nothing changed: you changed that place since. The take-back stands.");
  assert.equal(ce({ restored: 0, left: 2, expired: false }), "Not put back, and nothing changed: you changed those 2 places since. The take-back stands.");
  assert.equal(ce({ restored: 1, left: 1, expired: false }), "Put back: 1 place. One place you changed since stays as you left it.");
  assert.doesNotMatch(X.undoResultText(en, { ok: true, status: 200, data: { records: 1, kept: 1 } }, "Added a job").text, /\b1 (you|places)\b/);
  assert.equal(u(200, { records: 0, kept: 0, refused: [{ id: 1, code: "expired" }] }).can, false, "no Undo when nothing was taken back");
  assert.match(u(0, null).text, /不知道撤没撤成/);
  // English, and no Chinese in it
  const all = [[200, { restored: 2, left: 0, expired: false }], [200, { restored: 1, left: 1, expired: false }], [409, { restored: 0, left: 1, expired: false, failed: true }], [200, { restored: 0, left: 0, expired: true }], [0, null], [403, null], [500, null], [200, { restored: 0, left: 2, expired: false }], [200, { restored: 0, left: 0, expired: false }]]
    .map(([s, d]) => X.cancelResultText(en, { ok: s === 200, status: s, data: d }).text);
  all.push(...[[200, { records: 1, kept: 1 }], [200, { records: 0, kept: 0 }], [0, null], [403, null], [500, null]].map(([s, d]) => X.undoResultText(en, { ok: s === 200, status: s, data: d }, "Added a job").text));
  for (const s of all) assert.equal(X.hasCjk(s), false, s);
  // the page waits for the answer, can't be pressed twice, and reads the result out
  const undo = src("app/ai-log/UndoActions.tsx"), toast = src("components/Toast.tsx");
  assert.doesNotMatch(undo, /void undoCancel/, "the answer of Undo is read, not dropped");
  assert.match(undo, /cancelResultText\(t, await undoCancel/);
  assert.match(toast, /disabled=\{busy\}/);
  assert.match(toast, /role=\{x\.alert \? "alert" : undefined\}/);
  assert.match(toast, /aria-live="polite" className="pointer-events-none fixed/);
  assert.match(toast, /if \(!x \|\| x\.keep \|\| \(held && !x\.ms\) \|\| busy\) return;/, "the note stays while its action runs, and for ever when it is asked to (keep)");
  assert.match(src("components/guard-client.ts"), /failed\?: boolean/);
});

test("each record line says what exactly: the job, how many facts, which fields; what was not done says so in its title", () => {
  const job = "Lakeside Outfitters · Data Analyst";
  const row = (o) => ({ who: "chat_ai", result: "ok", blockedKind: null, domain: null, ...o });
  const facts = { tables: [{ table: "facts", added: 4, changed: 0, removed: 0 }, { table: "profiles", added: 0, changed: 1, removed: 0, columns: ["degree", "major", "school"] }], jobIds: [] };
  const prof = { tables: [{ table: "profiles", added: 0, changed: 1, removed: 0, columns: ["grad_date", "needs_sponsor", "onboarded_at", "resume_header", "target_places", "target_roles", "visa_status"] }], jobIds: [] };
  assert.equal(X.actionText(zh, row({ action: "jobs_add" }), job), `加了一个岗位：${job}`);
  assert.equal(X.actionText(zh, row({ action: "facts_add", detail: facts }), ""), "在档案里加了 4 条内容，并填了学位、专业、学校");
  assert.equal(X.actionText(en, row({ action: "facts_add", detail: facts }), ""), "Added 4 facts to your profile, and filled in degree, major, school");
  // field codes in the profile page's words; a stamp is not named; more than three: the first three and the count
  assert.equal(X.actionText(zh, row({ action: "profile_set", detail: prof }), ""), "改了你的档案：毕业时间、要不要工作签证担保、简历抬头等 6 项");
  assert.equal(X.actionText(en, row({ action: "profile_set", detail: prof }), ""), "Changed your profile: graduation date, visa sponsorship, resume header and 3 more");
  assert.equal(X.actionText(zh, row({ action: "track_submit", detail: { tables: [], jobIds: [2] } }), job), `更新了投递进度：${job}`);
  assert.equal(X.actionText(zh, row({ action: "jobs_add" }), X.goneJob(zh, 2)), "加了一个岗位：岗位 #2（已删除）");
  // not done: the title says so
  assert.equal(X.actionText(zh, row({ action: "jobs_add", result: "refused" }), ""), "想加一个岗位，没让它做");
  assert.equal(X.actionText(zh, row({ action: "track_submit", result: "blocked" }), ""), "想更新投递进度，被停下拦住");
  assert.equal(X.actionText(zh, row({ action: "track_submit", result: "stopped" }), job), `想更新投递进度，被停下拦住：${job}`);
  assert.equal(X.actionText(zh, row({ action: "jobs_add", result: "error" }), ""), "想加一个岗位，出错没做成");
  assert.equal(X.actionText(en, row({ action: "jobs_add", result: "refused" }), ""), "Tried to add a job, but it was not allowed");
  // a real leak block keeps its own words; "出错" is not a stop
  assert.match(X.actionText(zh, row({ action: "outbound", result: "blocked", blockedKind: "email" }), ""), /^拦下了/);
  assert.equal(X.failKind(row({ action: "jobs_add", result: "error" })), "error");
  const page = src("app/ai-log/page.tsx");
  assert.match(page, /failKind\(i\) === "refused" \|\| failKind\(i\) === "stopped"/, "the stops filter is the same as the titles");
  // take-back and change-of-mind lines name what they are about
  assert.equal(X.actionText(zh, row({ action: "undo", who: "user" }), "", `加了一个岗位：${job}`), `撤回了「加了一个岗位：${job}」`);
  assert.equal(X.actionText(zh, row({ action: "undo_cancel", who: "user" }), "", "在档案里加了 4 条内容"), "点了「不撤了」，放回了「在档案里加了 4 条内容」");
  assert.match(page, /targetRun/);
  // the popup warns above the red button when a profile set up today would be emptied
  assert.equal(X.clearsText(zh, { profile: true, facts: true }), "这会把今天建的档案也清空：档案和经历都会变回空的，要重新建档。");
  assert.equal(X.clearsText(zh, { profile: false, facts: false }), "");
  assert.match(src("app/ai-log/UndoActions.tsx"), /data-undo-today-clears[\s\S]*data-undo-today-go/);
  // 不撤了: counted in things as the popup was; what stayed is named with its reason; running out of time is not "you changed it"
  const c = (d) => X.cancelResultText(zh, { ok: true, status: 200, data: { restored: 0, left: 0, expired: false, records: 0, leftRecords: 0, expiredRecords: 0, details: [], ...d } }).text;
  assert.equal(c({ restored: 19, records: 4 }), "不撤了：4 件都放回去了。");
  assert.equal(c({ restored: 1, records: 1 }), "不撤了：放回去了。");
  assert.equal(c({ restored: 18, left: 1, records: 4, leftRecords: 1, details: [{ table: "profiles", column: "major", why: "changed_since" }] }),
    "不撤了：3 件都放回去了，另外 1 件只放回了一部分。档案里的专业没放回，你后来改成了别的。");
  assert.equal(c({ restored: 0, left: 1, records: 1, leftRecords: 1, details: [{ table: "cards", why: "exists" }] }), "没放回去。这个岗位没放回，那里已经有了新的。");
  // a job's stage and its dates are one place, said once and counted once; nothing back: no "放回了 1 件"
  const stage = c({ restored: 0, left: 2, records: 1, leftRecords: 1, details: [{ table: "cards", column: "stage", why: "changed_since" }, { table: "cards", column: "stage_at", why: "changed_since" }] });
  assert.equal(stage, "没放回去。投递进度没放回，你后来改成了别的。");
  assert.doesNotMatch(stage, /放回了 \d|其他设置|2 处/);
  assert.equal(c({ restored: 2, left: 2, records: 1, leftRecords: 1, details: [{ table: "cards", column: "stage", why: "changed_since" }, { table: "cards", column: "applied_at", why: "changed_since" }] }),
    "不撤了：只放回了一部分。投递进度没放回，你后来改成了别的。");
  assert.deepEqual(X.keptParts(zh, { kept: 2, partial: [{ why: "changed_since", table: "cards", column: "stage" }, { why: "changed_since", table: "cards", column: "stage_at" }] }, "sentence"), ["你后来自己改过的 1 处没动"]);
  // the two reasons web-dev adds next
  assert.equal(X.placeSentence(zh, "这个岗位", "has_later_work"), "这个岗位留着：后来有了简历或填表内容，或你在上面做过操作，为了不丢，没删");
  assert.equal(X.placeSentence(zh, "投递进度", "changed_by_later_ai"), "投递进度没放回，后来又被 AI 改过");
  assert.deepEqual(X.keptParts(zh, { kept: 2, partial: [{ why: "has_later_work", table: "cards" }, { why: "changed_by_later_ai", table: "profiles", column: "major" }] }, "sentence"),
    ["有 1 处后来有了简历或填表内容，或你在上面做过操作，为了不丢，没删", "有 1 处后来又被 AI 改过，没动"]);
  for (const why of ["has_later_work", "changed_by_later_ai", "not_made_by_run", "gone", "exists", "changed_since", "x"]) {
    assert.equal(X.hasCjk(X.placeSentence(en, X.placeName(en, "cards", "stage"), why)), false, why);
    assert.doesNotMatch(X.placeSentence(zh, "投递进度", why), new RegExp(why));
  }
  // field names as the profile page says them: the onboarding column is how you apply
  assert.equal(X.fieldName(zh, "onboarding"), "你想怎么投等偏好");
  // details: a result is words, never a code; a take-back that changed nothing says so
  for (const r of ["ok", "partly", "failed", "refused", "error", "killed", "stopped", "blocked", "restored", "running", "started", "submitted", "weird_code"])
    for (const action of ["undo", "undo_cancel", "jobs_add"]) {
      const s = X.rowResult(zh, { action, result: r, blockedKind: null });
      assert.doesNotMatch(s, /[a-z_]{3,}/, `${action}/${r}: ${s}`);
      assert.equal(X.hasCjk(X.rowResult(en, { action, result: r, blockedKind: null })), false);
    }
  assert.equal(X.rowResult(zh, { action: "undo", result: "partly", blockedKind: null }), "撤回了一部分");
  assert.equal(X.rowResult(zh, { action: "undo_cancel", result: "partly", blockedKind: null }), "只放回了一部分");
  const none = { action: "undo", who: "user", result: "partly", blockedKind: null, domain: null, restored: 0, why: "not_made_by_run" };
  assert.equal(X.actionText(zh, none, "", "更新了投递进度：Lakeside Outfitters 2 · Data Analyst 2"), "想撤回「更新了投递进度：Lakeside Outfitters 2 · Data Analyst 2」，没撤成：分不清是不是 AI 加的，为了安全没删");
  assert.equal(X.rowResult(zh, none), "没撤成");
  // a refusal says whose check, and no more than the record knows
  assert.match(X.reasonDetail(zh, { action: "jobs_add", result: "refused", blockedKind: null, why: "check_failed" }), /^Open JobHunt 在这台电脑上检查/);
  assert.match(X.reasonDetail(zh, { action: "jobs_add", result: "refused", blockedKind: null, why: "need_fields" }), /没有更细的原因/);
  // the popup tells two lines of the same job apart by their time
  const pg = src("app/ai-log/page.tsx");
  assert.match(pg, /<UndoToday lines=\{popupLines\}/);
  assert.match(pg, /（第 \$\{k\} 次）/, "two lines that read the same are numbered");
  // a take-back that changed nothing says so, with why, and offers no 不撤了
  const nothing = X.undoResultText(zh, { ok: true, status: 200, data: { records: 1, kept: 1, done: 0, partial: [{ why: "changed_since", table: "cards", column: "stage" }] } }, "更新了投递进度");
  assert.deepEqual(nothing, { text: "想撤回「更新了投递进度」，没撤成：你后来自己改过的 1 处没动。", good: false, can: false });
  const late = c({ expired: true, expiredRecords: 4 });
  assert.match(late, /超过 12 秒了/);
  assert.doesNotMatch(late, /改过/);
  assert.equal(c({ restored: 3, records: 1, expiredRecords: 2 }), "不撤了：放回去了。另外 2 件超过 12 秒了，没放回，撤回照旧算数。");
  const ens = [X.cancelResultText(en, { ok: true, status: 200, data: { restored: 18, left: 2, expired: false, records: 4, leftRecords: 1, expiredRecords: 1, details: [{ table: "profiles", column: "major", why: "changed_since" }, { table: "cards", why: "gone" }] } }).text,
    X.actionText(en, row({ action: "profile_set", detail: prof }), ""), X.actionText(en, row({ action: "track_submit", result: "blocked" }), ""), X.clearsText(en, { profile: true, facts: false })];
  for (const s of ens) assert.equal(X.hasCjk(s), false, s);
});

test("a line not done says why, from its code; an unknown code gets general words, never the code", () => {
  const job = "Lakeside Outfitters · Data Analyst";
  const row = (o) => ({ who: "chat_ai", blockedKind: null, domain: null, ...o });
  const zhs = (o, j = "") => X.actionText(zh, row(o), j);
  // one job paused is said as that, not as "AI was stopped"
  assert.equal(zhs({ action: "track_submit", result: "refused", why: "card_stopped" }, job), `想更新投递进度，这个岗位暂停了，没让它做：${job}`);
  assert.equal(X.actionText(en, row({ action: "fill", result: "refused", why: "card_stopped" }), job), `Tried to fill a form, but this job was paused, so it was not allowed: ${job}`);
  assert.equal(X.rowResult(zh, { action: "fill", result: "refused", why: "card_stopped" }), "这个岗位暂停了");
  assert.equal(X.reasonDetail(zh, { action: "fill", result: "refused", why: "card_stopped" }), "当时这个岗位的 AI 是暂停的。");
  // a writing the stop cut off while it was going: its own words, not "AI was stopped at the time"
  assert.equal(zhs({ action: "tailor", result: "stopped", why: "cut_all" }, job), `想写材料，被你停下所有 AI 打断，没写完：${job}`);
  assert.equal(X.actionText(en, row({ action: "tailor", result: "stopped", why: "cut_all" }), job), `Tried to write materials, but it was cut off when all AI was stopped: ${job}`);
  assert.equal(X.rowResult(zh, { action: "tailor", result: "stopped", why: "cut_job" }), "被暂停这个岗位打断");
  assert.match(X.reasonDetail(zh, { action: "tailor", result: "stopped", why: "cut_all" }), /做到一半时，你点了「停下所有 AI」/);
  assert.doesNotMatch(X.reasonDetail(zh, { action: "tailor", result: "stopped", why: "cut_all" }), /当时 AI 是停下的/);
  for (const why of ["cut_all", "cut_kind", "cut_job", "card_stopped"]) assert.equal(X.failKind(row({ action: "tailor", result: "stopped", why })), "stopped", why);
  // the list's Pause all, the block's and the job's own end the same way: no "at the job"
  assert.equal(zhs({ action: "tailor", result: "stopped", why: "ended_here" }, job), `想写材料，你暂停或撤销了，没写完：${job}`);
  assert.equal(zhs({ action: "jobs_add", result: "blocked", why: "stopped" }), "想加一个岗位，被停下拦住");
  assert.equal(zhs({ action: "jobs_add", result: "refused", why: "check_failed" }), "想加一个岗位，没通过检查");
  assert.equal(zhs({ action: "profile_set", result: "refused", why: "key_shaped" }), "想改你的档案，里面有像 Key 的内容，没让它做");
  assert.equal(zhs({ action: "facts_add", result: "refused", why: "log_failed" }), "想在档案里加经历，记录写不进去，所以没做");
  assert.equal(zhs({ action: "jobs_import", result: "error", why: "error" }), "想导入岗位库，出错没做成");
  const odd = zhs({ action: "jobs_add", result: "refused", why: "need_fields" });
  assert.equal(odd, "想加一个岗位，没让它做");
  assert.doesNotMatch(odd + X.actionText(en, row({ action: "jobs_add", result: "refused", why: "need_fields" }), ""), /need_fields/);
  // the stops filter: stopped and turned away, not what went wrong
  assert.equal(X.failKind(row({ action: "jobs_add", result: "refused", why: "card_stopped" })), "stopped");
  assert.equal(X.failKind(row({ action: "jobs_add", result: "refused", why: "check_failed" })), "refused");
  assert.equal(X.failKind(row({ action: "jobs_add", result: "refused", why: "log_failed" })), "error");
  for (const why of ["stopped", "card_stopped", "check_failed", "key_shaped", "log_failed", "error", "api_cap", "not_subscription", "api_consent_old", "whatever"])
    assert.equal(X.hasCjk(X.actionText(en, row({ action: "track_submit", result: "refused", why }), job)), false, why);
  // a take-back that kept a row it can't tell is the AI's: never "you changed it"
  const partial = [{ why: "not_made_by_run", table: "cards" }];
  const u = X.undoResultText(zh, { ok: true, status: 200, data: { records: 1, kept: 1, partial } }, "更新了投递进度").text;
  assert.match(u, /分不清是不是 AI 加的，为了安全没删/);
  assert.doesNotMatch(u, /改过/);
  assert.deepEqual(X.keptParts(zh, { kept: 3, partial: [...partial, { why: "changed_since", table: "profiles", column: "major" }, { why: "gone", table: "packs" }] }, "list"),
    ["你后来自己改过的 1 处", "分不清是不是 AI 加的 1 处：为了安全不删", "已经不是原来样子的 1 处"]);
  assert.equal(X.hasCjk(X.undoResultText(en, { ok: true, status: 200, data: { records: 1, kept: 2, partial: [...partial, ...partial] } }, "Added a job").text), false);
  assert.equal(X.whyText(zh, "not_made_by_run"), "分不清是不是 AI 加的，为了安全没删");
  assert.match(src("app/ai-log/UndoActions.tsx"), /keptParts\(t, preview, "list"\)/);
});

test("every page's header has the one \"Stop all AI\"; what is stopped, and its Resume, is right under it", () => {
  // drawn code only: comments may name the parts
  const drawn = (f) => src(f).split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)).join("\n");
  const layout = drawn("app/layout.tsx");
  const header = layout.split("<header")[1].split("</header>")[0];
  // the header's right side: the count and the stop button, then the language (docs/specs/AI底线_设计.md 1.2)
  assert.match(header, /<AiStop \/>\s*<div className="shrink-0"><LangToggle \/><\/div>/);
  // the red bar is part of the header (it stays at the top with it from 768px); the yellow lines come right after it, before the page
  assert.match(header, /<StoppedBar \/>/);
  assert.match(layout, /<\/header>\s*<GuardBanner \/>\s*<main/);
  assert.match(layout, /<Footer [^>]*\/>\s*<StoppedSpacer \/>/, "room for the narrow window's bottom bar after the footer");
  // exactly one of each on a page: nothing else draws them (template.tsx only passes the page through)
  const pages = ["app/template.tsx", "app/ai-log/page.tsx", "components/GuardBanner.tsx"].map(drawn).join("\n");
  assert.doesNotMatch(pages, /<(AiStop|StoppedBar|StoppedSpacer|StopAllButton)\b/);
  assert.equal((layout.match(/<AiStop \/>/g) ?? []).length, 1);
  assert.equal((layout.match(/<StoppedBar \/>/g) ?? []).length, 1);
  assert.doesNotMatch(src("components/AiStop.tsx"), /StopAllButton/, "no second stop button anywhere to mount");
  const stopButtons = [...src("components/AiStop.tsx").matchAll(/data-ai-stop-all/g)].length;
  assert.equal(stopButtons, 1, "one stop-all button in the component");
  // below 1024px the links go to the second row to leave the button room; the button is in the first row at every width
  const nav = src("components/NavLinks.tsx");
  assert.match(nav, /hidden items-center[^"]*\blg:flex\b/);
  assert.match(nav, /\blg:hidden\b/);
  const stopBtn = src("components/AiStop.tsx").split("<button id={STOP_BUTTON_ID}")[1].split(">")[0];
  assert.doesNotMatch(stopBtn, /\bhidden\b/, "the stop button is never hidden by width");
  // the stop button works while nothing runs, and a resume puts the focus back on it
  assert.match(src("components/AiStop.tsx"), /\{!s\?\.stopped && \(\s*<button id=\{STOP_BUTTON_ID\}/, "there whenever AI is not all stopped, whether or not anything runs");
  assert.match(src("components/StoppedBar.tsx"), /getElementById\(STOP_BUTTON_ID\)\?\.focus\(\)/);
  const banner = src("components/GuardBanner.tsx");
  assert.match(banner, /data-resume-item/);
  assert.match(banner, /aria-expanded=\{open\}/, "single jobs: one line that opens the list");
  assert.match(banner, /if \(!items\.length && !onward\.length\) return null;/, "nothing paused and nothing to say: no room taken");
  assert.match(src("components/StoppedBar.tsx"), /data-resume-all/);
});

test("the API guide says first that it can't be used yet, and offers nothing to copy", () => {
  const p = src("app/help/api/page.tsx");
  assert.match(p, /现在还不能用 API，开关还没放开，先不用照下面做。/);
  assert.match(p, /copy=\{live\}/);
  assert.match(p, /「同步邮件」也还没上线，那是以后的事。/);   // kept for before the email check was connected
  // now it is (MAIL_GUARDED): that line is not shown, and the page names what it starts by itself, plan only (it does start
  // some: "never starts an AI by itself" would be untrue)
  assert.match(p, /const mailLive = MAIL_GUARDED;/);
  assert.match(p, /这个网页自己启动的 AI（写材料、同步邮件）现在只走订阅/);
  assert.doesNotMatch(p, /还不会自己启动 AI|does not start an AI by itself/);
  assert.match(src("app/help/api/CopyCode.tsx"), /\{canCopy && </);
});

test("tokens come from one function only", () => {
  const files = ["components/guard-client.ts", "components/AiRunning.tsx", "components/AiStop.tsx", "components/StoppedBar.tsx", "components/ApiBilling.tsx", "components/ApiDialog.tsx", "app/ai-log/UndoActions.tsx", "app/ai-log/RestartBackup.tsx"];
  const hits = files.filter((f) => src(f).includes("/api/guard/token"));
  assert.deepEqual(hits, ["components/guard-client.ts"]);
  assert.equal((src("components/guard-client.ts").match(/\/api\/guard\/token/g) ?? []).length, 1);
});

test("a command the hook turned away is said as what it was: only a line that held personal information speaks of personal information (user test, 2026-12-17)", () => {
  // the hook's reasons (tools/ai-guard-hook.mjs queue): app_web, files_unreadable, data_and_network, stopped, personal_info (with what was found)
  const row = (why, more = {}) => ({ who: "chat_ai", action: "hook", result: "blocked", blockedKind: null, domain: null, why, ...more });
  // this app's own web addresses called from a command: nothing of the user's was going anywhere
  assert.equal(X.actionText(zh, row("app_web"), ""), "拦下了：对话里的 AI 想用命令直接操作本应用的网页");
  assert.equal(X.actionText(en, row("app_web"), ""), "Blocked: the AI in your chat tried to use this app's web pages straight from a command");
  assert.match(X.reasonDetail(zh, row("app_web")), /node oj\.mjs/);
  assert.match(X.reasonDetail(zh, row("app_web")), /你的资料没有被发到别处/);
  assert.equal(X.actionText(zh, row("files_unreadable"), ""), "拦下了：对话里的 AI 的一条命令点名的文件读不了，没法检查");
  assert.equal(X.actionText(zh, row("data_and_network"), ""), "拦下了：对话里的 AI 的一条命令既读你的资料又要联网");
  assert.match(X.actionText(zh, row("stopped"), ""), /被停下拦住/);
  for (const why of ["app_web", "files_unreadable", "data_and_network", "stopped"]) {
    assert.equal(X.isLeakBlock(row(why)), false, why);
    for (const t of [zh, en]) {
      const all = [X.actionText(t, row(why), ""), X.rowResult(t, row(why)), X.reasonDetail(t, row(why)), X.undoStateText(t, { undo: "no", undoWhy: null, ...row(why) })];
      for (const s of all) assert.doesNotMatch(s, /app_web|files_unreadable|data_and_network|undefined/, s);
      // "your personal information was going elsewhere" is not said of these (the third one reads the user's data, and says so in its own words)
      for (const s of all) assert.doesNotMatch(s, /想把你的|tried to send your|要发出去的内容里有|What was going out contained|没有发出去|Not sent/, s);
      if (t === en) for (const s of all) assert.equal(X.hasCjk(s), false, s);
      assert.ok(X.reasonDetail(t, row(why)), `${why}: the details say why`);
    }
    assert.equal(X.failKind(row(why)), why === "stopped" ? "stopped" : "refused");
  }
  // a line that did hold personal information reads as before, and so does one from before the hook gave its reasons
  assert.equal(X.isLeakBlock(row("personal_info", { blockedKind: "email" })), true);
  assert.equal(X.actionText(zh, row("personal_info", { blockedKind: "email" }), ""), "拦下了：对话里的 AI 想把你的邮箱发到别处");
  assert.equal(X.isLeakBlock(row(undefined)), true);
  assert.equal(X.isLeakBlock({ action: "outbound", blockedKind: null, why: "app_web" }), true, "the app's own outgoing requests are not the hook's");
  // the page's box "what was going out contained your ..." is drawn for those lines only, from the whole line (its reason too)
  assert.match(src("app/ai-log/page.tsx"), /\{i\.result === "blocked" && isLeakBlock\(i\) && <>/);
  assert.match(src("components/guard-text.ts"), /isLeakBlock\(\{ action: it\.action, blockedKind: it\.blockedKind \?\? null, why: it\.why \}\)/);
});

test("the record's lines for the page's own writing: still at it says so and what step; every command of the chat AI has words of its own", () => {
  const job = "Quillstone Software · Product Analyst";
  const run = (o) => ({ who: "background_ai", action: "tailor", result: "running", blockedKind: null, domain: null, ...o });
  // while it runs (QA and the user test, 2026-12-17: the title already said "wrote materials")
  assert.equal(X.actionText(zh, run({ step: "正在对照你的经历检查" }), job), `正在给 ${job} 写材料 · 正在对照你的经历检查`);
  assert.equal(X.actionText(en, run({ step: "Checking against your experience" }), job), `Writing materials for ${job} · Checking against your experience`);
  assert.equal(X.actionText(zh, run({}), job), `正在给 ${job} 写材料`);
  assert.equal(X.actionText(zh, run({}), ""), "正在写材料");
  assert.equal(X.actionText(en, run({ step: "正在写简历和答案" }), job), `Writing materials for ${job}`, "a step in the other language is left out on an English page");
  assert.equal(X.actionText(zh, run({ result: "ok" }), job), `给 ${job} 写了材料`, "done: as before");
  // the page looks the step up where the guard keeps it (in memory, by the run), and gives it to the line
  const log = src("app/ai-log/page.tsx");
  assert.match(log, /guard\.status\(\)/);
  assert.match(log, /step: stepOf\(i\)/);
  // every action the chat AI's commands are logged under reads as a sentence, done and turned away (jobs_want was shown as it is)
  const listed = [...src("lib/guard/agent-commands.ts").matchAll(/^  "(?:GET|POST) [^"]+": \{ action: "([a-z_]+)"/gm)].map((m) => m[1]);
  assert.ok(listed.length >= 15, "the commands were found");
  const actions = [...new Set([...listed, "profile_reveal", "answers_reveal", "jobs_add", "jobs_import"])].filter((a) => a !== "refused");
  assert.ok(actions.includes("jobs_want") && actions.includes("jobs_unwant") && actions.includes("jobs_pick"));
  for (const action of actions) for (const t of [zh, en]) for (const j of ["", job]) {
    const done = X.actionText(t, { who: "chat_ai", action, result: "ok", blockedKind: null, domain: null }, j);
    const no = X.actionText(t, { who: "chat_ai", action, result: "refused", blockedKind: null, domain: null, why: "stopped" }, j);
    for (const s of [done, no]) { assert.doesNotMatch(s, /[a-z]+_[a-z]+/, `${action}: ${s}`); assert.notEqual(s.replace(`：${j}`, "").replace(`: ${j}`, ""), action, action); if (t === en) assert.equal(X.hasCjk(s.replace(j, "")), false, s); }
    assert.doesNotMatch(no, /做一件事|do something/, `${action}: what it wanted to do is named`);
  }
  assert.equal(X.actionText(zh, { who: "chat_ai", action: "jobs_want", result: "ok", blockedKind: null, domain: null }, job), `把岗位标成要投：${job}`);
  assert.equal(X.actionText(zh, { who: "chat_ai", action: "jobs_unwant", result: "ok", blockedKind: null, domain: null }, job), `取消了一个要投的岗位：${job}`);
  // one command that marks two jobs says how many and names both
  const two = { tables: [{ table: "cards", added: 0, changed: 2 }], jobIds: [4, 5] };
  assert.equal(X.actionText(en, { who: "chat_ai", action: "jobs_want", result: "ok", blockedKind: null, domain: null, detail: two }, "Alpha · Analyst, Beta · Engineer"),
    "Marked 2 jobs to apply to: Alpha · Analyst, Beta · Engineer");
  assert.equal(X.actionText(zh, { who: "chat_ai", action: "jobs_unwant", result: "ok", blockedKind: null, domain: null, detail: two }, "A、B"), "取消了 2 个要投的岗位：A、B");
  assert.equal(X.actionText(zh, { who: "chat_ai", action: "jobs_pick", result: "ok", blockedKind: null, domain: null }, ""), "看了岗位库里推荐的岗位");
  // the onboarding list's kind label: half-width brackets with a space in English ("Course project (Project)"), full-width only in Chinese
  assert.match(src("app/onboarding/InterviewPanel.tsx"), /locale === "zh" \? `（\$\{KIND_LABEL\[i\.kind\]\.zh\}）` : ` \(\$\{KIND_LABEL\[i\.kind\]\.en\}\)`/);
  assert.match(src("app/ai-log/page.tsx"), /jobs_\(\?:un\)\?want/, "a want command that marked several jobs names all of them");
});

test("after \"Resume AI\": what still waits is pointed to where it is now, and the API block follows the switch at once", () => {
  // the header's list is on every page now (components/AiStop.tsx, in app/layout.tsx): the single stops are in the yellow lines under the
  // header and in that list, both said
  assert.equal(X.resumedText(zh, 1, 2), "已恢复 AI。你之前单独暂停的 1 件不动，要接着做就点它的「继续」（页面上方的黄条里，或右上的清单里）。停下时还有 2 件没做完，不会自己接着做，在右上的清单里能看到是哪几件。");
  assert.equal(X.resumedText(en, 1, 1), "AI is resumed. The 1 you paused on its own stays paused; press its \"Resume\" (in the yellow bar at the top of the page, or in the list at the top right). 1 thing was unfinished when it stopped and will not carry on by itself: the list at the top right shows which.");
  const drawn = src("app/layout.tsx").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*|\{\/\*)/.test(l)).join("\n");
  assert.match(drawn, /<GuardBanner \/>/, "the yellow bar is on every page");
  assert.match(drawn, /<AiStop \/>/, "the list the sentence names is on every page");
  // turning API billing on or off, or changing the day's number: the profile's own line (drawn on the server) is drawn again, and the
  // state is asked anew after the change, not answered by a question that was already on its way
  const b = src("components/ApiBilling.tsx");
  assert.match(b, /const router = useRouter\(\);/);
  assert.equal((b.match(/router\.refresh\(\)/g) ?? []).length, 3, "turned off, turned on, the day's number");
  assert.match(src("components/useGuardState.ts"), /inFlight\.then\(/, "a refresh asked while one is under way asks once more after it");
  // what the ceiling is, tool by tool: said before turning it on and where it is on
  for (const f of ["components/ApiDialog.tsx", "components/ApiBilling.tsx"]) assert.match(src(f), /\{apiCeilingText\(t\)\}/, f);
  assert.equal(X.apiCeilingText(zh), "Claude Code：每次调用最多花 $0.50（写一份材料要调用几次；按它自己的估算，可能略超）。Codex：没有单次上限，只受这里设的每天份数限制。");
  assert.equal(X.apiCeilingText(en), "Claude Code: at most $0.50 for each call (one set of materials takes several calls; by its own estimate, so it can go slightly over). Codex: no ceiling for a call, only the number a day set here.");
  assert.match(src("lib/guard/ai-launch.ts"), /\["--max-budget-usd", "0\.5"\]/, "the number said is the number set");
  assert.match(src("lib/guard/ai-launch.ts"), /codexBillingArgs = \(apiAllowed: boolean\): string\[\] => \(apiAllowed \? \[\] :/, "Codex gets no ceiling of its own");
});

test("the bars at the top and the AI activity page say a time of day in this computer's zone (user report, 2026-12-19: an hour apart; profiles.timezone is not null and the user cannot see it, so it is not the one they live in)", () => {
  assert.match(src("lib/guard-state.ts"), /timeZone: LOCAL_ZONE/);
  assert.doesNotMatch(src("lib/guard-state.ts"), /getProfile|safeZone/, "the profile's zone is not read for the clock");
  const log = src("app/ai-log/page.tsx");
  // "today" and "take back today's" go by the profile's zone as before; every clock() is this computer's
  assert.match(log, /const tz = safeZone\(/);
  const clocks = log.split("clock(locale, ").slice(1);
  assert.ok(clocks.length >= 5, "the page writes times");
  for (const c of clocks) assert.match(c.slice(0, 110), /LOCAL_ZONE/, c.slice(0, 80));
  assert.doesNotMatch(log, /America\/New_York/, "no zone of its own");
  for (const f of ["components/StoppedBar.tsx", "components/GuardBanner.tsx", "components/AiRunning.tsx"]) {
    const calls = src(f).match(/clock\(locale, [^)]*\)/g) ?? [];
    assert.ok(calls.length > 0, f);
    for (const c of calls) assert.match(c, /\.timeZone\)$/, `${f}: ${c}`);
  }
  assert.equal(X.clock("en", "2026-12-19T20:00:00Z", "America/Chicago"), "2:00 PM");
  assert.equal(X.clock("en", "2026-12-19T20:00:00Z", "America/New_York"), "3:00 PM");
});
