// The "Applications" page (/track) as the user reads it: what each reminder and record line says, the filters, the dates in
// the user's time zone (app/track/track-text.ts); then the pages themselves on a real server of their own (own port, data
// folder and build folder), in Chinese and English. Everyone and everything here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as X from "../src/app/track/track-text.ts";
import * as M from "../src/components/mail-text.ts";

const zh = (z) => z;
const en = (_z, e) => e;
const item = (o = {}) => ({ stage: "applied", due_on: null, reminder: null, company: "Quillstone Software", title: "Product Analyst", ...o });

test("each reminder says what to do, in both languages", () => {
  const today = "2026-12-20";
  assert.equal(X.reminderText(zh, item({ reminder: { kind: "quiet", days: 16 } }), today), "投了 16 天，没有消息");
  assert.equal(X.reminderText(en, item({ reminder: { kind: "quiet", days: 16 } }), today), "Applied 16 days ago, no news");
  assert.equal(X.reminderText(zh, item({ stage: "assessment", due_on: "2026-12-22", reminder: { kind: "due_soon", days: 2 } }), today), "测评 12/22 截止，还有 2 天");
  assert.equal(X.reminderText(zh, item({ stage: "assessment", due_on: today, reminder: { kind: "due_soon", days: 0 } }), today), "测评今天截止");
  assert.equal(X.reminderText(zh, item({ stage: "assessment", due_on: "2026-12-12", reminder: { kind: "due_past", days: 8 } }), today), "测评截止日 12/12 已过：做完了吗？");
  assert.equal(X.reminderText(zh, item({ stage: "interview", due_on: "2026-12-21", reminder: { kind: "due_soon", days: 1 } }), today), "面试在明天（12/21）");
  assert.equal(X.reminderText(en, item({ stage: "interview", due_on: today, reminder: { kind: "due_soon", days: 0 } }), today), "Interview today");
  assert.equal(X.reminderText(zh, item({ stage: "interview", due_on: "2026-12-12", reminder: { kind: "due_past", days: 8 } }), today), "面试（12/12）过了，有结果吗？");
  assert.equal(X.reminderText(en, item({ stage: "offer", due_on: "2026-12-23", reminder: { kind: "due_soon", days: 3 } }), today), "Offer reply due 12/23, 3 days left");
  assert.equal(X.reminderText(zh, item(), today), "", "no reminder, no words");
  assert.equal(X.shortDate("2025-11-02", today), "2025/11/02", "another year keeps its year");
});

test("the filters: open by default leaves out rejected and dropped; the search looks in company and title", () => {
  const items = [item({ stage: "applied" }), item({ stage: "rejected", company: "Red Maple Retail Group", title: "Store Operations Analyst" }),
    item({ stage: "interview", reminder: { kind: "due_soon", days: 1 }, company: "Lumenfield Analytics", title: "Data Analyst" }), item({ stage: "dropped" })];
  assert.equal(X.visible(items, "active", "").length, 2);
  assert.equal(X.visible(items, "all", "").length, 4);
  assert.equal(X.visible(items, "remind", "").length, 1);
  assert.equal(X.visible(items, "rejected", "").length, 1);
  assert.equal(X.visible(items, "all", "  red maple ").length, 1);
  assert.equal(X.visible(items, "all", "analyst").length, 4);
  assert.equal(X.FILTERS[1], "active");
  assert.equal(X.emptyText(zh, "interview", ""), "没有状态是「面试」的岗位。");
  assert.equal(X.emptyText(en, "all", "zzz"), 'No jobs match "zzz".');
});

test("the record says who made each change; an email change shows its date, subject and one sentence (DEC-007)", () => {
  const h = [
    { id: 1, from_stage: null, to_stage: "applied", source: "daily_ask", status: "confirmed", summary: null, email_subject: null, email_date: null, created_at: "2026-12-14 15:00:00+00", undone: false },
    { id: 2, from_stage: "applied", to_stage: "assessment", source: "user", status: "confirmed", summary: null, email_subject: null, email_date: null, created_at: "2026-12-15 02:00:00+00", undone: true },
    { id: 3, from_stage: "applied", to_stage: "interview", source: "ai_email", status: "confirmed", summary: "They invite you to a phone interview.", email_subject: "Interview invitation", email_date: "2026-12-16", created_at: "2026-12-16 20:00:00+00", undone: false },
    { id: 4, from_stage: "interview", to_stage: "offer", source: "ai_email", status: "proposed", summary: "x", email_subject: null, email_date: null, created_at: "2026-12-17 20:00:00+00", undone: false },
  ];
  // applied (by the daily question) the day the apply page was opened, in the user's time zone
  const lines = X.recordLines(zh, h, { applied_at: "2026-12-13 03:30:00+00" }, "America/Chicago", "2026-12-20");
  assert.deepEqual(lines.map((l) => l.text), ["12/12 投了（你在「这几个投了吗」里答的）", "12/14 改成测评（你改的）", "12/16 改成面试（你的 AI 读邮件建议，你确认的）"]);
  assert.equal(lines[1].undone, true);
  // "Undo" on the record sits on the newest change still standing (what POST undo takes back), never on the applied line
  assert.deepEqual(lines.map((l) => l.undo), [false, false, true]);
  // a change the user told their AI in the chat is recorded at once, and is the one to undo when it is the newest
  const chat = X.recordLines(zh, [...h.slice(0, 3), { ...h[1], id: 5, from_stage: "interview", to_stage: "offer", source: "ai_chat", undone: false, created_at: "2026-12-18 20:00:00+00" }],
    { applied_at: "2026-12-13 03:30:00+00" }, "America/Chicago", "2026-12-20");
  assert.equal(chat.at(-1).text, "12/18 改成 offer（你在对话里告诉 AI 的）", "a space before a Latin stage name");
  assert.deepEqual(chat.map((l) => l.undo), [false, false, false, true]);
  assert.equal(lines[2].evidence, "依据：12/16 的邮件「Interview invitation」 · “They invite you to a phone interview.”");
  assert.equal(X.evidenceText(en, { email_date: "2026-12-16", email_subject: null, summary: null }, "2026-12-20"), "From an email of 12/16");
  // old data with no record still shows the day it was applied
  assert.deepEqual(X.recordLines(en, [], { applied_at: "2026-12-01 12:00:00+00" }, "UTC", "2026-12-20").map((l) => l.text), ["12/01 applied"]);
  assert.equal(X.dayOf("2026-12-13 03:30:00.123456+00", "Asia/Shanghai"), "2026-12-13");
  assert.equal(X.dayOf("not a time", "UTC"), "not a time");
});

test("a stage name after Chinese words gets a space only when it is a Latin word", () => {
  assert.equal(`改成${X.stageAfter(zh, "offer")}`, "改成 offer");
  assert.equal(`改成${X.stageAfter(zh, "interview")}`, "改成面试");
  assert.equal(X.stageAfter(en, "offer"), "Offer");
  // no Chinese line glues a stage name straight onto Chinese words
  const src = ["Proposals.tsx", "TrackList.tsx"].map((f) => fs.readFileSync(path.join(import.meta.dirname, "../src/app/track", f), "utf8")).join("\n");
  assert.doesNotMatch(src, /t\(`[^`]*[\u4e00-\u9fff]\$\{(to|stageName\([^)]*\))\}/);
});

test("a change the daily email check made: its mark, its record line, and it stays in view under Open", () => {
  const mc = { from: "applied", to: "interview", date: "2026-12-16", subject: "Interview availability" };
  assert.equal(X.mailChangeText(zh, mc, "2026-12-20"), "邮件自动改的：已投 → 面试 · 依据 12/16 的邮件「Interview availability」");
  assert.equal(X.mailChangeText(en, mc, "2026-12-20"), 'Changed from email: Applied → Interview · email of 12/16: "Interview availability"');
  assert.equal(X.mailChangeText(zh, { from: null, to: "offer", date: null, subject: null }, "2026-12-20"), "邮件自动改的：改成 offer");
  assert.equal(X.unsureTag(zh), "AI 拿不准");
  assert.equal(X.mailUndoneText(zh), "已撤销，以后这封信不会再改它。");
  // a job an email just closed (rejected) still shows under "Open" while its mark is up; without one it does not
  const items = [item({ stage: "rejected", mail_change: { id: 1 } }), item({ stage: "rejected" }), item()];
  assert.equal(X.visible(items, "active", "").length, 2);
  assert.equal(X.visible(items, "rejected", "").length, 2);
  // made by itself vs. picked by the user
  const h = (auto) => [{ id: 1, from_stage: null, to_stage: "applied", source: "user", status: "confirmed", created_at: "2026-12-14 15:00:00+00", undone: false },
    { id: 2, from_stage: "applied", to_stage: "interview", source: "ai_email", status: "confirmed", summary: null, email_subject: "S", email_date: "2026-12-16", created_at: "2026-12-16 15:00:00+00", undone: false, auto }];
  assert.equal(X.recordLines(zh, h(true), { applied_at: "2026-12-14 15:00:00+00" }, "UTC", "2026-12-20")[1].text, "12/16 改成面试（你的 AI 读邮件后自动改的）");
  assert.equal(X.recordLines(zh, h(false), { applied_at: "2026-12-14 15:00:00+00" }, "UTC", "2026-12-20")[1].text, "12/16 改成面试（你的 AI 读邮件建议，你确认的）");
  // the box of emails to pick for
  assert.equal(X.pickTitle(zh, 1), "这封邮件要你选一下");
  assert.equal(X.pickTitle(zh, 3), "这 3 封邮件要你选一下");
  assert.equal(X.pickTitle(en, 2), "2 emails need you to pick");
  assert.equal(X.emailKind(zh, "rejected"), "拒信");
  assert.equal(X.emailKind(en, "interview"), "an interview invite");
});

test("the card of updates: one card of a fixed height, scrolled inside, three tabs; the email line names at most three companies", () => {
  const card = fs.readFileSync(path.join(import.meta.dirname, "../src/app/track/Updates.tsx"), "utf8");
  // a fixed height, scrolled inside: however many emails came, the list below does not move (Zane 2026-12-22)
  assert.match(card, /max-h-\[min\(22rem,45vh\)\] overflow-y-auto overscroll-contain sm:max-h-\[min\(22rem,55vh\)\]/);
  assert.match(card, /const TABS: UpdatesTab\[\] = \["pick", "mail", "remind"\];/);
  assert.match(card, /role="tablist"/);
  assert.equal((card.match(/role="tabpanel"/g) ?? []).length, 3);
  // the first tab with something in it is open; the picks first (they need the user)
  assert.match(card, /const first = TABS\.find\(\(k\) => count\[k\] > 0\) \?\? "pick";/);
  // every tab's panel stays drawn (hidden), so a pick just answered keeps its Undo when the user looks at another tab
  assert.match(card, /hidden=\{shown !== "pick"\}/);
  assert.match(card, /<Proposals locale=\{locale\}[^>]*inCard \/>/);
  // the old boxes are gone from the page: no amber box of emails over the list, no "to follow up" box
  const page = fs.readFileSync(path.join(import.meta.dirname, "../src/app/track/page.tsx"), "utf8");
  assert.doesNotMatch(page, /<Proposals /);
  const list = fs.readFileSync(path.join(import.meta.dirname, "../src/app/track/TrackList.tsx"), "utf8");
  assert.doesNotMatch(list, /<section data-follow-up/);
  assert.match(list, /<Updates locale=\{locale\} proposals=\{proposals\}/);
  // the email line: more than three companies -> "see which" opens the tab; the links to the card's tabs are events, so a second press works too
  const mailArea = fs.readFileSync(path.join(import.meta.dirname, "../src/components/MailAuto.tsx"), "utf8");
  assert.match(mailArea, /last\.list && r\.changed\.length > 3 && mailChanged > 0 \?/);
  assert.match(mailArea, /onClick=\{toTab\("mail"\)\}[^>]*data-mail-see-changed/);
  assert.match(mailArea, /onClick=\{toTab\("pick"\)\}[^>]*data-mail-to-pick/);
  // "收起 / 展开": folded, only the line of the title and the tabs; kept in a cookie the page reads, so it is drawn folded at once;
  // a tab or a link to one opens it again
  assert.match(card, /data-updates-fold/);
  assert.match(card, /<div id="updates-body" hidden=\{folded\}>/);
  assert.match(card, /setFolded\(false\);/);
  assert.equal(X.foldCookie(true), "oj_track_updates=folded; path=/; max-age=31536000; samesite=lax");
  assert.equal(X.isFolded("folded"), true);
  assert.equal(X.isFolded("open"), false);
  assert.match(page, /folded=\{isFolded\(jar\.get\(UPDATES_COOKIE\)\?\.value\)\}/);
  // "等待投递": the newest materials first, and a job finished while the page is open goes on top
  const apply = fs.readFileSync(path.join(import.meta.dirname, "../src/app/apply/page.tsx"), "utf8");
  assert.match(apply, /coalesce\(c\.prep_done, p\.updated_at\)/);
  assert.match(apply, /ready\.sort\(\(a, b\) => \(doneOf\.get\(b\.cardId\) \?\? ""\)\.localeCompare\(doneOf\.get\(a\.cardId\) \?\? ""\)/);
  assert.match(fs.readFileSync(path.join(import.meta.dirname, "../src/app/apply/ReadyList.tsx"), "utf8"), /setOrder\(\[\.\.\.add, \.\.\.order\]\)/);
  // the move and the email, short, for the card
  const mc = { from: "applied", to: "interview", date: "2026-12-16", subject: "Interview availability" };
  assert.equal(X.mailMoveText(zh, mc), "已投 → 面试");
  assert.equal(X.mailMoveText(en, { from: null, to: "applied" }), "Applied");
  assert.equal(X.mailFromText(zh, mc, "2026-12-20"), "12/16 的邮件「Interview availability」");
  assert.equal(X.mailFromText(en, { date: null, subject: null }, "2026-12-20"), "");
});

test("the daily email check: which state the area shows, and what each line says", () => {
  const tools = (found) => [{ id: "claude", name: "Claude Code", supported: true, found }, { id: "codex", name: "Codex", supported: true, found: false },
    { id: "antigravity", name: "Antigravity", supported: false, found: true }];
  const base = { supported: true, tools: tools(true), enabled: false, enabling: false, running: false, lastRun: null };
  const run = (o = {}) => ({ startedAt: 0, finishedAt: 0, ok: true, reason: null, stopped: false, paused: false, noJobs: false, read: 12, updates: 2, changed: [], undoable: 0, ...o });
  assert.equal(M.viewOf({ ...base, supported: false }), "not_mac");
  assert.equal(M.viewOf(base), "off");
  // Antigravity found but not supported yet: it is never offered, so nothing usable means "no tool"
  assert.equal(M.viewOf({ ...base, tools: tools(false) }), "no_tool");
  assert.deepEqual(M.usableTools(tools(true)).map((x) => x.id), ["claude"]);
  assert.equal(M.viewOf({ ...base, enabling: true }), "enabling");
  assert.equal(M.viewOf({ ...base, enabled: true, running: true, lastRun: run({ ok: false, reason: "quota" }) }), "running");
  assert.equal(M.viewOf({ ...base, enabled: true, lastRun: run({ ok: false, reason: "quota" }) }), "failed");
  assert.equal(M.viewOf({ ...base, enabled: true, lastRun: run({ ok: false, stopped: true }) }), "on", "stopped is not a failure");
  assert.equal(M.viewOf({ ...base, enabled: true, lastRun: run() }), "on");
  assert.match(M.noToolText(zh), /Claude Code 或 Codex/);
  assert.doesNotMatch(M.noToolText(en) + M.noToolText(zh), /Antigravity/);
  assert.doesNotMatch(M.privacyText(zh) + M.privacyText(en), /\d/, "no usage numbers yet");

  const now = new Date(2026, 11, 16, 9, 30).getTime();
  const at = (d, h, m) => new Date(2026, 11, d, h, m).getTime();
  assert.equal(M.whenText(zh, at(16, 7, 2), now), "今天 7:02");
  assert.equal(M.whenText(en, at(15, 7, 2), now), "yesterday 7:02");
  assert.equal(M.whenText(zh, at(12, 7, 2), now), "12/12 7:02");
  assert.equal(M.connectText(zh, "Claude Code"), "同步时，你的 Claude Code 去 Gmail 看投过的岗位有没有回音，状态自动改好。");
  assert.match(M.connectText(en, "Codex"), /^When you sync, your Codex/);
  assert.doesNotMatch(M.costText(zh) + M.costText(en), /\d{2,}\s*(美元|\$|token)/, "no made-up costs");
  const r = run({ finishedAt: at(16, 7, 2), changed: [{ card: 1, company: "Lumenfield" }, { card: 2, company: "Quillstone" }] });
  assert.deepEqual(M.lastText(zh, r, now), { text: "上次同步：今天 7:02，看了 12 封，改了 2 个：", list: true, after: "", pick: 0, old: 0 });
  assert.equal(M.lastText(en, { ...r, changed: [], updates: 0 }, now).text, "Last sync: today 7:02, 12 read, no news");
  assert.equal(M.lastText(zh, { ...r, stopped: true }, now).text, "上次同步：今天 7:02，这次中途停了，什么都没改");
  // skipped by the user: said so, the same as the AI record (either way the answer may say it)
  assert.equal(M.lastText(zh, { ...r, stopped: true, skipped: true }, now).text, "上次同步：今天 7:02，你跳过了这一次，什么都没改");
  assert.equal(M.lastText(en, { ...r, stopped: true, reason: "skipped" }, now).text, "Last sync: today 7:02, you skipped this one; nothing changed");
  // the app was closed during it (Ctrl+C, the terminal closed): never "you skipped", never a failure with "Try again"
  const shut = { ...r, ok: false, closed: true, skipped: false };
  assert.equal(M.lastText(zh, shut, now).text, "上次同步：今天 7:02，同步到一半时 Open JobHunt 被关掉了，这次没同步完，什么都没改；下次同步会补上");
  assert.equal(M.lastText(en, shut, now).text, "Last sync: today 7:02. Open JobHunt was closed partway through, so this sync didn't finish and nothing changed; the next sync catches up");
  assert.equal(M.lastText(zh, { ...shut, stopped: true, reason: "skipped" }, now).text, M.lastText(zh, shut, now).text, "closed wins over an old skip reason");
  assert.equal(M.skippedRun({ ...shut, stopped: true, skipped: true }), false);
  for (const lang of [zh, en]) assert.doesNotMatch(M.lastText(lang, shut, now).text, /跳过|skipped|再试一次|Try again/i);
  for (const s of [{ ...shut }, { ...shut, stopped: true }]) {
    assert.equal(M.viewOf({ supported: true, tools: [], enabled: true, enabling: false, running: false, tool: "claude", lastRun: s }), "on", "not the red line");
  }
  assert.equal(M.lastSyncLine(zh, shut, now), "上次同步：今天 7:02，同步到一半时 Open JobHunt 被关掉了，这次没同步完，什么都没改；下次同步会补上。");
  assert.equal(M.lastSyncLine(en, shut, now), "Last sync: today 7:02. Open JobHunt was closed partway through, so this sync didn't finish and nothing changed; the next sync catches up.");
  // without the field (an older answer): the words as they were
  assert.equal(M.lastText(zh, { ...r, stopped: true, skipped: true, closed: undefined }, now).text, "上次同步：今天 7:02，你跳过了这一次，什么都没改");
  assert.equal(M.lastSyncLine(zh, { ...r, ok: false, stopped: true }, now), "上次同步：今天 7:02");
  // the newer fields: how many it changed (does not drop on undo), how many were undone, how many wait to be picked
  assert.deepEqual(M.lastText(zh, { ...r, updated: 3, undone: 1, toPick: 2 }, now), { text: "上次同步：今天 7:02，看了 12 封，改了 3 个，撤销了 1 个：", list: true, after: "", pick: 2, old: 0 });
  assert.equal(M.lastText(en, { ...r, changed: [], updated: 2, undone: 2 }, now).text, "Last sync: today 7:02, 12 read, 2 updated, 2 undone");
  assert.deepEqual(M.lastText(zh, { ...r, changed: [], updated: 0, toPick: 2 }, now), { text: "上次同步：今天 7:02，看了 12 封", list: false, after: "", pick: 2, old: 0 });
  assert.equal(M.pickText(zh, 2), "，2 封要你选一下");
  assert.equal(M.pickText(en, 1), ", 1 needs you to pick");
  // toPickRun (this run's own): the total stays (badge and box), the ones from before are named, so the line and the green
  // words of the first run ("看了 0 封，暂时没有新进展") do not disagree
  const before = M.lastText(zh, { ...r, read: 0, changed: [], updates: 0, toPick: 1, toPickRun: 0 }, now);
  assert.deepEqual(before, { text: "上次同步：今天 7:02，看了 0 封，没有新进展", list: false, after: "", pick: 1, old: 1 });
  assert.equal(M.pickText(zh, before.pick, before.old), "，之前有 1 封还要你选一下");
  assert.equal(M.pickText(en, 2, 2), ", 2 from before still need you to pick");
  const some = M.lastText(zh, { ...r, changed: [], updated: 0, toPick: 3, toPickRun: 1 }, now);
  assert.deepEqual(some, { text: "上次同步：今天 7:02，看了 12 封", list: false, after: "", pick: 3, old: 2 });
  assert.equal(M.pickText(zh, some.pick, some.old), "，3 封要你选一下（2 封是之前的）");
  assert.equal(M.pickText(en, 3, 2), ", 3 need you to pick (2 from before)");
  assert.match(M.firstDoneText(zh, 0, 0, false), /^连上了。看了 0 封/);
  // nothing applied yet: no "0 read"
  assert.equal(M.lastText(zh, { ...r, read: 0, noJobs: true }, now).text, "投了岗位后才会去看。");
  assert.match(M.lastText(en, { ...r, changed: [], updated: 0, read: 0, noJobs: false }, now).text, /0 read/, "it reads also with nothing marked as applied: it looks for confirmation emails");
  // a job recorded from a confirmation email, and the question about one that could not be placed
  assert.equal(X.mailChangeText(zh, { from: null, to: "applied", date: "2026-12-15", subject: "Thank you for applying" }, "2026-12-16"), "按投递确认信自动记的：已投 · 依据 12/15 的邮件「Thank you for applying」");
  assert.match(X.receiptQuestion(zh, { company: "Quillstone", title: "Data Analyst" }, 2), /^Quillstone · Data Analyst 发来投递确认信/);
  assert.match(X.receiptQuestion(en, { company: "Quillstone", title: "" }, 0), /confirmation of an application: Quillstone\. Add it/);
  assert.equal(X.titleWord(en, ""), "(the email doesn't name the job)");
  assert.equal(M.undoRunToast(zh, 1, 0, 2), "已改回 1 个，还有 2 封要你选，没动。");
  assert.equal(M.undoRunToast(en, 1, 1, 1), "1 changed back; 1 changed again since, left as is; 1 still need you to pick, left as is.");
  // a catch-up says why
  assert.equal(M.caughtUpText(zh, "missed"), "到点时电脑没开，刚补同步了一次。");
  assert.equal(M.caughtUpText(zh, "paused"), "好久没来，刚补同步了一次。");
  assert.equal(M.caughtUpText(en, "paused"), "You were away a while, so it just synced again.");
  // the tool was changed after a run that did not work: that reason is no longer shown
  assert.equal(M.viewOf({ ...base, enabled: true, tool: "codex", lastRun: run({ ok: false, reason: "signed_out", tool: "claude" }) }), "switched");
  assert.equal(M.viewOf({ ...base, enabled: true, tool: "claude", lastRun: run({ ok: false, reason: "signed_out", tool: "claude" }) }), "failed");
  assert.equal(M.switchedText(zh, "Codex", "07:30"), "已换成 Codex，明天 7:30 会用它同步。");
  assert.equal(M.switchedText(en, "Codex", "07:30"), "Switched to Codex. It syncs with it tomorrow at 7:30.");
  // the daily check is off: no "tomorrow"
  assert.equal(M.switchedText(zh, "Codex", "07:30", false), "已换成 Codex，下次同步会用它。");
  // the first sync did not work: email is not connected, so no "tomorrow as usual"
  assert.equal(M.failText(zh, "quota", "Codex", "07:00", true), "Codex 的额度用完了，所以还没连上。额度恢复后回来点「再试一次」。");
  assert.equal(M.failText(en, "quota", "Codex", "07:00", true), "Your Codex plan has run out for now, so email isn't connected yet. Press Try again once it's back.");
  assert.equal(M.failText(zh, "other", "Codex", "07:00", true), "没同步成，原因不明，所以还没连上。点「再试一次」。");
  assert.equal(M.failText(en, null, "Codex", "07:00", true), "It didn't sync, for an unknown reason, so email isn't connected yet. Press Try again.");
  for (const reason of ["quota", "other", null]) assert.doesNotMatch(M.failText(zh, reason, "Codex", "07:00", true), /明天|关掉|开启/);
  assert.equal(M.failText(zh, "signed_out", "Codex", "07:00", true), M.failText(zh, "signed_out", "Codex", "07:00"));
  // a sync pressed by hand with the daily check off: no "tomorrow as usual"
  assert.equal(M.failText(zh, "quota", "Codex", "07:00", false, false), "Codex 的额度用完了。额度恢复后点「再试一次」。");
  // the first sync: emails to pick make it not "no news"; nothing applied yet: "Connected." only
  // (the emails to pick are said only by the line above, which follows each pick: the green words never say a stale count)
  assert.equal(M.firstDoneText(zh, 3, 0, true), "连上了。看了 3 封。");
  assert.equal(M.firstDoneText(en, 1, 0, true), "Connected. Read 1 email.");
  assert.equal(M.firstDoneText(zh, 4, 1, true), "连上了。看了 4 封，改了 1 个岗位。");
  for (const lang of [zh, en]) assert.doesNotMatch(M.firstDoneText(lang, 3, 1, true), /选|pick/);
  assert.equal(M.firstDoneText(zh, 0, 0, false, true), "连上了。");
  assert.equal(M.firstDoneText(en, 0, 0, false, true), "Connected.");
  // picked: this run's emails the user has picked; not "no news" any more
  const pk = (x) => { const o = M.lastText(zh, { ...r, ...x }, now); return o.text + (o.list ? "…" : "") + o.after + (o.pick ? M.pickText(zh, o.pick) : ""); };
  const pkEn = (x) => { const o = M.lastText(en, { ...r, ...x }, now); return o.text + (o.list ? "…" : "") + o.after + (o.pick ? M.pickText(en, o.pick) : ""); };
  assert.equal(pk({ changed: [], updated: 0, picked: 1 }), "上次同步：今天 7:02，看了 12 封，你选好了 1 封");
  assert.equal(pkEn({ changed: [], updated: 0, picked: 2 }), "Last sync: today 7:02, 12 read, you picked 2");
  assert.equal(pk({ updated: 2, picked: 1, toPick: 1 }), "上次同步：今天 7:02，看了 12 封，改了 2 个：…，你选好了 1 封，1 封要你选一下");
  assert.equal(pkEn({ updated: 2, picked: 1, toPick: 1 }), "Last sync: today 7:02, 12 read, 2 updated: …, you picked 1, 1 needs you to pick");
  assert.equal(pk({ changed: [], updated: 0, picked: 1, toPick: 2 }), "上次同步：今天 7:02，看了 12 封，你选好了 1 封，2 封要你选一下");
  assert.equal(pk({ changed: [], updated: 1, undone: 1, picked: 1 }), "上次同步：今天 7:02，看了 12 封，改了 1 个，撤销了 1 个，你选好了 1 封");
  assert.equal(pk({ changed: [], updated: 0 }), "上次同步：今天 7:02，看了 12 封，没有新进展", "an older answer without picked: 0");
  assert.equal(M.alreadyDoneText(zh), "这封已经选过了。");
  assert.equal(M.offAlreadyText(zh), "邮箱已经断开了，再同步一次会重新连上。");
  assert.equal(M.firstDoneText(zh, 12, 2), "连上了。看了 12 封，改了 2 个岗位。");
  assert.equal(M.firstDoneText(en, 1, 0), "Connected. Read 1 email, no news yet.");
  assert.equal(M.undoRunToast(zh, 2, 1), "已改回 2 个，1 个后来又变过，没动。");
  assert.equal(M.undoRunToast(en, 1, 0), "1 changed back.");
  assert.equal(M.stoppedToast(zh), "已跳过这次同步，什么都没改。");
  assert.equal(M.stoppedToast(en), "This sync was skipped; nothing changed.");
  // AI stopped: where to resume; with the daily check on, that a missed check is not made up
  assert.equal(M.aiStoppedText(zh, "all", true, true), "AI 停着，所以现在同步不了，后台定时看也停着。要接着同步，点页顶的「恢复 AI」。恢复后不会补上停着时错过的那次；想马上同步，恢复后再点一次同步。");
  assert.equal(M.aiStoppedText(zh, "all", true), "AI 停着，所以现在同步不了。要接着同步，点页顶的「恢复 AI」。");
  assert.equal(M.aiStoppedText(zh, "mail", true), "同步邮件单独暂停着，所以现在同步不了。要接着同步，点页顶说同步邮件暂停了的那一行里的「继续」。");
  // refused because stopped: which stop (the 409's scope), and where to resume it
  assert.equal(M.stoppedRefusedText(zh, "mail"), "暂停的只是同步邮件，所以这次没同步。要接着同步，点页顶说同步邮件暂停了的那一行里的「继续」。");
  assert.equal(M.stoppedRefusedText(en, "mail"), "Only email sync is paused, so nothing was synced. To go on, press \"Resume\" on the line about email sync at the top.");
  assert.equal(M.stoppedRefusedText(zh, "all"), "AI 停着，这次没同步。要同步，先点页顶的「恢复 AI」。");
  assert.equal(M.stoppedRefusedText(zh, undefined), "AI 停着，这次没同步。要同步，先点页顶的「恢复 AI」。");
  // the daily switch turned on while stopped: it says the switch can't be turned on now and what to do first, not "not synced"
  assert.equal(M.scheduleStoppedText(zh, "all"), "AI 停着，后台定时看现在打不开。先点页顶的「恢复 AI」，再回来打开。");
  assert.equal(M.scheduleStoppedText(zh, "mail"), "同步邮件单独暂停着，后台定时看现在打不开。先点页顶说同步邮件暂停了的那一行里的「继续」，再回来打开。");
  assert.equal(M.scheduleStoppedText(en, null), "AI is stopped, so the background check can't be turned on now. First press \"Resume AI\" at the top, then come back and turn it on.");
  // turned off while stopped: syncing by hand doesn't work either until resumed
  assert.equal(M.scheduleOffToast(zh), "已关掉后台定时看。手动同步照常能用。");
  assert.equal(M.scheduleOffToast(zh, "all"), "已关掉后台定时看。AI 停着，手动同步也要等恢复后才能用。");
  assert.equal(M.scheduleOffToast(en, "mail"), "Background check off. Email sync is paused, so syncing by hand waits until it's resumed too.");
  // the first sync's "Stop": the same word in its message (not "skipped")
  assert.equal(M.firstStoppedToast(zh), "已停下：邮箱没连上，什么都没改。");
  assert.equal(M.firstStoppedToast(zh, true), "已停下：邮箱没连上，后台定时看也没打开。什么都没改。");
  assert.equal(M.firstStoppedToast(en, true), "Stopped: email isn't connected and the background check didn't turn on. Nothing changed.");
  // the page has no button to stop only email sync: no sentence offers one
  for (const s of [M.aiStoppedText(zh, "mail", true), M.aiStoppedText(zh, "mail", false), M.stoppedRefusedText(zh, "mail"), M.scheduleStoppedText(zh, "mail")]) assert.doesNotMatch(s, /「停下|只停看邮件|在这里停|单独停下/, s);
  assert.equal(M.aiStoppedText(zh, "all", false), "AI 停着，现在连不上邮箱。先点页顶的「恢复 AI」，再回来同步。");
  assert.equal(M.aiStoppedText(en, "all", true, true), "AI is stopped, so email can't be synced now and the background check is held too. To go on, press \"Resume AI\" at the top. A sync missed while stopped isn't made up; to sync right away, sync once after resuming.");
  assert.equal(M.aiStoppedText(en, "mail", false), "Email sync is paused, so email can't be connected now. First press \"Resume\" on the line about email sync at the top, then come back and sync.");
  // the words of email sync say 同步, not 看 (the switch's own name and the read-only limit keep theirs)
  const syncWords = [M.caughtUpText(zh, "missed"), M.caughtUpText(zh, "paused"), M.caughtUpText(zh, true), M.switchedText(zh, "Codex", "07:00"),
    M.failText(zh, "quota", "Codex", "07:00"), M.failText(zh, "timeout", "Codex", "07:00"), M.failText(zh, "api_login", "Codex", "07:00"),
    M.dialogTitle(zh, at(16, 7, 0), now), M.dialogTitle(zh, at(16, 15, 0), now), M.dialogTitle(zh, at(14, 7, 0), now), M.scheduleOffText(zh)];
  for (const s of syncWords) assert.doesNotMatch(s, /没看|会看|照常看|补看|看成|看了 10/, s);
  // the old way of saying it (turn on / turn off at the top of Applications, "Check now") is gone from every sentence
  const said = [M.aiStoppedText(zh, "all", true, true), M.aiStoppedText(zh, "mail", false), M.offAlreadyText(zh), M.stoppedToast(zh), M.failText(zh, null, "Codex", "07:00"),
    M.scheduleWhereText(zh, false, "07:00"), M.scheduleWhereText(zh, true, "07:00"), M.scheduleOffText(zh), M.noToolText(zh), M.enableRefusedText(zh, "x")];
  for (const s of said) assert.doesNotMatch(s, /开启|关掉自动|现在看一次|最上面/, s);
  const saidEn = [M.aiStoppedText(en, "all", true, true), M.offAlreadyText(en), M.failText(en, null, "Codex", "07:00"), M.scheduleWhereText(en, true, "07:00"), M.noToolText(en)];
  for (const s of saidEn) assert.doesNotMatch(s, /Turn on|turn it on|Check now|top of Applications/, s);

  // the two buttons are one action with the same small words
  assert.equal(M.syncLabel(zh), "同步邮件");
  assert.equal(M.syncLabel(en), "Sync email");
  assert.equal(M.syncNowLabel, undefined, "one name for the button on both pages (Zane 2026-12-17)");
  assert.equal(M.syncHint(zh), "只查上次同步到现在的邮件");
  assert.equal(M.syncHint(en), "Only checks email since the last sync");
  assert.equal(M.syncHint(zh, false), "第一次会查最近 30 天的邮件");
  // Applications only points to the daily switch (its place is one constant, moved with the block)
  assert.equal(M.SETTINGS_PLACE.href, "/settings#email-alerts");
  assert.equal(M.scheduleWhereText(zh, false, "07:00"), "每天自动同步在「设置」里开 →");
  assert.equal(M.scheduleWhereText(zh, true, "07:30"), "后台每天 7:30 自动同步，在「设置」里改 →");
  assert.equal(M.scheduleWhereText(en, false, "07:00"), "Daily sync can be turned on in Settings →");
  // the settings block: the switch's state, the last sync, the next one
  assert.equal(M.scheduleLabel(zh), "后台定时看邮件");
  assert.equal(M.scheduleOnText(zh, "07:00", "Codex", "明天 7:00"), "开着：每天 7:00 用 Codex 同步一次，下次是明天 7:00。");
  assert.equal(M.scheduleOffText(zh), "关着：不会自己同步。想同步时点「同步邮件」。");
  assert.equal(M.scheduleOffText(en), "Off: email isn't synced on its own. Press Sync email when you want to sync.");
  assert.equal(M.nextRunText(zh, "07:00", now), "明天 7:00");
  assert.equal(M.nextRunText(en, "19:00", now), "today 19:00");
  assert.equal(M.lastSyncLine(zh, null, now), "上次同步：还没同步过");
  assert.equal(M.lastSyncLine(zh, r, now), "上次同步：今天 7:02");
  // not connected (never, or just disconnected; the answer can't tell): never "not synced yet"
  assert.equal(M.lastSyncLine(zh, null, now, false), "现在没连着邮箱。");
  assert.equal(M.lastSyncLine(en, null, now, false), "Email isn't connected now.");
  assert.match(M.disconnectText(zh, "Codex"), /投递状态、邮件改过的记录和 AI 记录都留着/);
  // the Gmail connection inside the AI tool is not this app's to cut: where to do it
  assert.match(M.disconnectText(zh, "Codex"), /Codex 里接的 Gmail 不会跟着断开；要断，去 Codex 里断。$/);
  assert.match(M.disconnectText(en, "Claude Code"), /Gmail stays connected in Claude Code; to disconnect it there, do it in Claude Code\.$/);
  // the switch turned on before connecting: why it is grey, and how to cancel
  assert.equal(M.schedulePendingText(zh, "07:00"), "第一次同步好了就会打开，之后每天 7:00 同步一次。同步完之前开关按不了；不想开了，点下面的「停下」。");
  assert.equal(M.offToast(zh), "已断开，不会再看你的邮件。投递状态和 AI 记录都留着。");
  // the summary for the settings list: three states, the last sync time
  const sOn = { ...base, connected: true, schedule: true, lastRun: run({ finishedAt: at(16, 7, 30) }) };
  assert.deepEqual(M.mailSummary(zh, sOn, now), { kind: "on", lastAt: at(16, 7, 30), text: "后台定时看：开着 · 上次同步 2 小时前", attention: false });
  assert.equal(M.mailSummary(en, sOn, now).text, "Background check: on · last synced 2 hours ago");
  assert.deepEqual(M.mailSummary(zh, { ...sOn, schedule: false }, now), { kind: "off", lastAt: at(16, 7, 30), text: "后台定时看：没开", attention: false });
  assert.deepEqual(M.mailSummary(zh, base, now), { kind: "not_connected", lastAt: null, text: "! 还没连邮箱", attention: true });
  assert.equal(M.mailSummary(en, base, now).text, "! Email not connected");
  assert.equal(M.mailSummary(zh, { ...sOn, lastRun: null }, now).text, "后台定时看：开着 · 还没同步过");
  // the time beside the title and "上次同步：…" in the block are one time (user test round 9: "还没同步过" beside "上次同步：今天 1:37"),
  // whatever the last sync was (by hand, not ok, cut short)
  for (const lr of [run({ finishedAt: at(16, 7, 30) }), run({ ok: false, reason: "quota", finishedAt: at(16, 7, 30) }), run({ ok: false, stopped: true, finishedAt: at(16, 7, 30), trigger: "manual" }), run({ ok: false, finishedAt: 0, startedAt: at(16, 7, 30) })]) {
    const sm = M.mailSummary(zh, { ...sOn, lastRun: lr }, now);
    assert.equal(sm.lastAt, at(16, 7, 30));
    assert.equal(sm.lastAt, M.lastSyncAt(lr));
    assert.equal(sm.text, "后台定时看：开着 · 上次同步 2 小时前");
    assert.match(M.lastSyncLine(zh, lr, now), /^上次同步：今天 7:30/);
  }
  assert.equal(M.lastSyncAt(null), null);
  assert.match(fs.readFileSync(path.join(import.meta.dirname, "../src/app/settings/MailSync.tsx"), "utf8"), /lastSyncLine\(t, connected \? r : null/);
  // the older answer (no connected / schedule): "enabled" meant both
  assert.equal(M.mailSummary(zh, { ...base, enabled: true, lastRun: null }, now).kind, "on");
  assert.equal(M.agoText(zh, now - 30_000, now), "刚刚");
  assert.equal(M.agoText(en, now - 5 * 60_000, now), "5 minutes ago");
  assert.equal(M.agoText(zh, now - 3 * 86400_000, now), "3 天前");
  // connected but the daily check off: the area shows the sync line, not "connect first"
  assert.equal(M.viewOf({ ...base, connected: true, schedule: false, lastRun: run() }), "on");
  assert.equal(M.viewOf({ ...base, enabled: true, connected: false }), "off", "the new field wins over the old one");
  // signed in to pay per use, not the subscription: what to do, in both languages
  assert.equal(M.failText(zh, "api_login", "Claude Code", "07:00"), "你的 Claude Code 现在是按用量付费的方式登录的，不是订阅，这样连不上 Gmail，所以这次没同步。在 Claude Code 里退出，再用订阅账号登录就行。");
  assert.equal(M.failText(en, "api_login", "Claude Code", "07:00", true), "Your Claude Code is signed in to pay per use, not with your subscription, so it can't reach Gmail and this sync didn't work. In Claude Code, sign out and sign in again with your subscription account.");
  assert.equal(M.twiceText(zh), "上次多看了一遍，用了两次额度。");
  // the six reasons each end in what to do, in both languages
  for (const reason of ["signed_out", "no_gmail", "lock", "quota", "timeout", "other", null]) {
    assert.match(M.failText(zh, reason, "Codex", "07:00"), /再试一次|明天/, String(reason));
    assert.match(M.failText(en, reason, "Codex", "07:00"), /Try again|tomorrow/, String(reason));
  }
  assert.equal(M.failText(zh, "signed_out", "Claude Code", "07:00"), "Claude Code 退出登录了。打开它登录一次，再点「再试一次」。");
  assert.equal(M.failText(zh, "other", "Codex", "07:00"), "没同步成，原因不明。你的资料没受影响。点「再试一次」；还不行就在「设置」里断开邮箱，再同步一次。");
  assert.doesNotMatch(M.failText(zh, "no_gmail", "Codex", "07:00"), /Antigravity/);
  assert.equal(M.dialogTitle(zh, at(16, 7, 0), now), "今天早上没同步成");
  assert.equal(M.dialogTitle(en, at(15, 7, 0), now), "The sync yesterday didn't work");
  assert.equal(M.failedWhen(zh, at(16, 7, 0), now), "今天 7:00 没同步成：");
  assert.equal(M.failedWhen(en, at(16, 7, 0), now), "Didn't sync today 7:00: ");
});

test("the email area: stop, undo and turn off are there; polling only while a check is going; the page is opened once", () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, "../src/components/MailAuto.tsx"), "utf8");
  const hook = fs.readFileSync(path.join(import.meta.dirname, "../src/components/useMailState.ts"), "utf8");
  const settings = fs.readFileSync(path.join(import.meta.dirname, "../src/app/settings/MailSync.tsx"), "utf8");
  // the line at the top follows a pick in the box below and a question that closed by itself (user test round 9): the box tells
  // this place after every answer, the list's count asks again, and of reads on their way at once only the newest is taken
  const box = fs.readFileSync(path.join(import.meta.dirname, "../src/app/track/Proposals.tsx"), "utf8");
  assert.match(box, /setAnswered\(\(o\) => \(\{ \.\.\.o, \[p\.id\]: \{ p, card \} \}\)\);\s*router\.refresh\(\);\s*tellMail\(\);/, "after a pick");
  assert.match(src, /if \(pending === pendingWas\.current\) return;\s*pendingWas\.current = pending;\s*void reload\(\);/, "when the questions' number changed");
  assert.match(hook, /const n = \+\+asked\.current;/);
  assert.match(hook, /if \(n === asked\.current\) take\(st\);/);
  assert.match(hook, /fetch\("\/api\/mail", \{ cache: "no-store" \}\)/);
  assert.match(hook, /else if \(asked\.current === 0\) take\(st\);/, "the opening's answer never lands over a newer read");
  // the sync button has one name on every page: "同步邮件" / "Sync email"; the old settings name is nowhere in the pages' code
  // (the pages and their parts; app/api holds no words the user reads)
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? (e.name === "api" ? [] : walk(path.join(d, e.name))) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []);
  for (const f of [...walk(path.join(import.meta.dirname, "../src/app")), ...walk(path.join(import.meta.dirname, "../src/components"))]) {
    const text = fs.readFileSync(f, "utf8");
    assert.doesNotMatch(text, /立即同步|Sync now/i, path.basename(f));
  }
  assert.match(settings, /: syncLabel\(t\)\}<\/button>/, "the settings button is the same syncLabel as on Applications");
  const connect = fs.readFileSync(path.join(import.meta.dirname, "../src/components/MailConnect.tsx"), "utf8");
  // Applications: sync, skip, undo; never the daily switch nor disconnect (they are in the settings block)
  for (const k of ["/api/mail/stop", "/api/mail/undo-run"]) assert.ok(src.includes(k), k);
  for (const k of ["/api/mail/disable", "/api/mail/schedule", "/api/mail/settings", "scheduleMail", 'role="switch"']) assert.ok(!src.includes(k), `not on Applications: ${k}`);
  assert.match(src, /syncMail\(connected, connected \? null : tool\)/);
  assert.match(src, /<Link href=\{SETTINGS_PLACE\.href\}[^>]*data-mail-schedule-link>\{scheduleWhereText\(t, connected && sched, s\.time\)\}<\/Link>/);
  assert.match(src, /<span>\{syncHint\(t, connected\)\}<\/span>/, "the same small words as in the settings");
  // the settings block: the switch alone, sync now with the same words, disconnect after one more press; it reads its own state
  for (const k of ["/api/mail/stop", "/api/mail/disconnect", "/api/mail/settings"]) assert.ok(settings.includes(k), k);
  // settings: a stop turns the switch's "on" away with its own words; a time or tool change clears the old message; the
  // disconnect words name the tool; "not connected" is said as such
  assert.match(settings, /switchOn \? scheduleStoppedText\(t, scopeOf\(rr\) \?\? stoppedNow\)/);
  assert.match(settings, /await refused\(rr, on\)/);
  assert.match(settings, /scheduleOffToast\(t, stoppedNow\)/);
  assert.match(settings, /if \(!rr\.ok\) \{ setSaved\("failed"\); return; \}\s*\/\/[^\n]*\n\s*setMsg\(null\);/);
  assert.match(settings, /disconnectText\(t, toolName\(/);
  assert.match(settings, /lastSyncLine\(t, connected \? r : null, nowMs, connected \|\| going\)/);
  assert.match(settings, /view === "enabling" \? firstStoppedToast\(t, pendingOn\) : stoppedToast\(t\)/);
  assert.match(src, /view === "enabling" \? firstStoppedToast\(/);
  assert.match(settings, /role="switch" aria-checked=\{sched \|\| pendingOn\}/);
  assert.match(settings, /scheduleMail\(on, tool\)/);
  assert.match(settings, /syncMail\(connected, connected \? null : tool\)/);
  assert.match(settings, /\{syncHint\(t, connected\)\}/);
  assert.match(settings, /useMailState\(null,/, "reads /api/mail itself: it depends on nothing of the page it sits on");
  assert.doesNotMatch(settings, /from "\.\.\/profile|from "@\/app\/profile/);
  assert.match(settings, /confirmOff \?/);
  // the new routes only (the old enable / retry / disable are not called from the pages any more)
  for (const k of ["/api/mail/sync", "/api/mail/schedule"]) assert.ok(hook.includes(k), k);
  const popup = fs.readFileSync(path.join(import.meta.dirname, "../src/components/MailFailDialog.tsx"), "utf8");
  for (const f of [hook, src, settings, popup]) for (const k of ["/api/mail/enable", "/api/mail/retry", "/api/mail/disable"]) assert.ok(!f.includes(k), k);
  assert.match(popup, /send\("\/api\/mail\/sync", \{\}\)/);
  assert.match(hook, /if \(!going\) return;[\s\S]*setInterval/);
  assert.match(hook, /clearInterval/);
  // the settings page holds the block in its "Email tracking" section, with the line beside the title read on the server
  // (not connected: in amber, the section open); the profile has no copy, and its old address lands on the settings page
  const setPage = fs.readFileSync(path.join(import.meta.dirname, "../src/app/settings/page.tsx"), "utf8");
  assert.match(setPage, /<Section \{\.\.\.at\("email-alerts"\)\}[^>]*summary=\{mailNow\.summary\} missing=\{mailNow\.missing\}>[\s\S]*?<MailSync locale=\{locale\} \/>/);
  const prof = fs.readFileSync(path.join(import.meta.dirname, "../src/app/profile/page.tsx"), "utf8");
  assert.doesNotMatch(prof, /MailSync/);
  assert.match(fs.readFileSync(path.join(import.meta.dirname, "../src/app/profile/MovedHash.tsx"), "utf8"), /"email-alerts"/);
  const sum = fs.readFileSync(path.join(import.meta.dirname, "../src/app/settings/mail-summary.ts"), "utf8");
  assert.match(sum, /m\.attention \? \{ summary: "", missing: m\.text\.replace\(\/\^! \/, ""\) \}/, "the section adds its own '! '");
  assert.match(settings, /if \(before && before !== lineKey\) router\.refresh\(\)/, "the line beside the title follows the block");
  const dlg = fs.readFileSync(path.join(import.meta.dirname, "../src/components/MailFailDialog.tsx"), "utf8");
  assert.equal((dlg.match(/fetch\("\/api\/mail\/open"/g) ?? []).length, 1, "one place calls open");
  assert.match(dlg, /if \(opened && Date\.now\(\) - opened\.at <= maxAgeMs\) return/, "shared, not called again");
  assert.ok(!src.includes("/api/mail/open"));
  const layout = fs.readFileSync(path.join(import.meta.dirname, "../src/app/layout.tsx"), "utf8");
  assert.match(layout, /<MailFailDialog locale=\{locale\} skip=\{firstUse\} \/>/, "not on top of the first-use notice");
  // after the notice is closed it waits for the next page; Tab stays inside it
  assert.match(dlg, /if \(held\.current === path\) return;/);
  assert.match(dlg, /e\.key !== "Tab"/);
  // the pop-up is about the daily check only
  assert.match(dlg, /!st\.lastRun \|\| !scheduleOf\(st\)\) return;/);
  // half hours in the time list; the stop that came too late does not claim "nothing changed"
  assert.match(settings, /length: 48/);
  assert.match(src, /if \(r\.data\.stopped !== false\)/);
  assert.match(settings, /if \(rr\.data\.stopped !== false\)/);
  const props = fs.readFileSync(path.join(import.meta.dirname, "../src/app/track/Proposals.tsx"), "utf8");
  assert.match(props, /"already_done"/);
  assert.match(props, /reopened === true \? t\("已撤销，可以重新选。"/, "\"pick again\" only when the answer says so");
  // a pick, its undo and a row's undo tell the line at the top to read again (no reload)
  assert.equal((props.match(/tellMail\(\);/g) ?? []).length, 3);
  const list = fs.readFileSync(path.join(import.meta.dirname, "../src/app/track/TrackList.tsx"), "utf8");
  assert.match(list, /async function undoMail[\s\S]*?window\.dispatchEvent\(new Event\(MAIL_CHANGED\)\)[\s\S]*?\n  }/);
  // a first try that failed is not blamed on a tool picked after it
  assert.match(connect, /const shownFail = failed && \(!tool \|\| tool === failed\.tool\) \? failed : null;/);
  assert.match(connect, /failText\(t, shownFail\.reason, shownFail\.tool \? toolName\(s\.tools, shownFail\.tool\) : t\("AI 工具", "AI tool"\), s\.time, true\)/);
  // before the first sync: what it does, that it only reads, what it costs, then one press
  assert.match(connect, /\{privacyText\(t\)\}[\s\S]*\{costText\(t\)\}/);
  // the AI guard: stopped is said on the line (live from the guard), a refusal is not a silent press; the running check's button
  // reads the same as "Skip this run" in "What AI is doing", and either side tells the other at once
  for (const f of [src, settings]) {
    assert.match(f, /g\.stopped \? "all" : g\.stoppedItems\?\.some\(\(i\) => i\.kind === "mail" && i\.card === null\) \? "mail" : null/);
    assert.match(f, /data-mail-ai-stopped=\{stoppedNow\}>\{aiStoppedText\(t, stoppedNow, connected, sched\)\}/);
  }
  assert.match(src, /if \(code === "ai_stopped"\) \{ await stoppedRefused\(scopeOf\(r\)\); return; \}/);
  assert.match(src, /setErr\(stoppedRefusedText\(t, scope \?\? stoppedNow\)\);/);
  assert.match(settings, /stoppedRefusedText\(t, scopeOf\(rr\) \?\? stoppedNow\)/);
  // the first run's green words count only this run's emails to pick (the line above names the earlier ones)
  assert.match(src, /\(c\.toPickRun \?\? c\.toPick\) \+ c\.picked > 0/);
  // the questions below changed in number (picked, or closed by themselves): the line reads again
  assert.match(src, /if \(pending === pendingWas\.current\) return;/);
  assert.match(fs.readFileSync(path.join(import.meta.dirname, "../src/app/track/page.tsx"), "utf8"), /pending=\{o\.proposals\.length\}/);
  assert.match(src, /t\("跳过这次", "Skip this run"\)\}<\/button>/);
  assert.match(src, /void refreshGuard\(\);/);
  assert.match(src, /if \(mailInList === false && \(was\.current\?\.running \|\| was\.current\?\.enabling\)\) void reload\(\);/);
  const running = fs.readFileSync(path.join(import.meta.dirname, "../src/components/AiRunning.tsx"), "utf8");
  assert.match(running, /t\("跳过这次", "Skip this run"\)/);
  assert.match(running, /window\.dispatchEvent\(new Event\(MAIL_CHANGED\)\)/);
  // a second reading of the same email says what it read before and now
  assert.match(props, /p\.why === "reread_stage" && p\.why_stage/);
  assert.match(props, /这封信上次读成「\$\{stageName\(t, p\.why_stage\)\}」，这次读成「\$\{toZh\}」。/);
  assert.match(props, /这封信上次对上的是另一个岗位，这次对上的不一样。/);
  // the job it matched last time, when the answer carries it
  assert.match(props, /const name = was \? \[was\.company, was\.title\]\.filter\(Boolean\)\.join\(" · "\) : "";/);
  assert.match(props, /t\(`这封信上次对上的是 \$\{name\}，这次对上的不一样。`, `Last time this email matched \$\{name\}; this time it matched a different job\.`\)/);
  // the AI record: a line written down afterwards shows when it really ran
  const logPage = fs.readFileSync(path.join(import.meta.dirname, "../src/app/ai-log/page.tsx"), "utf8");
  assert.match(logPage, /const time = clock\(locale, ran \?\? i\.at, LOCAL_ZONE\);/);
  assert.match(logPage, /\(c\.id !== "mail" \|\| SHOWN\.mail\)/);
  // the pop-up that came up as the page opened gives the focus to the page's title when closed
  assert.match(dlg, /querySelector<HTMLElement>\("main h1"\)/);
});

test("the dropdown and the date box name the job for a screen reader", () => {
  const src = fs.readFileSync(path.join(import.meta.dirname, "../src/app/track/TrackList.tsx"), "utf8");
  assert.match(src, /data-stage-select aria-label=\{t\(`状态：\$\{jobName\(t, i\)\}`/);
  assert.match(src, /label=\{`\$\{dateLabel\(t, i\.stage\)\}\$\{t\("：", ": "\)\}\$\{jobName\(t, i\)\}`\}/);
  assert.match(src, /type="date"[^>]*aria-label=\{label\}/);
  // the date box is not remade on every save (that drops the keyboard focus while typing)
  assert.match(src, /key=\{`due:\$\{i\.stage\}`\}/);
});

test("the page words never ask for a key and never name the code", () => {
  const files = ["../src/app/track/track-text.ts", "../src/app/track/TrackList.tsx", "../src/app/track/Proposals.tsx", "../src/app/track/EmailHelp.tsx",
    "../src/app/track/page.tsx", "../src/components/DailyAsk.tsx", "../src/components/MailAuto.tsx", "../src/components/MailFailDialog.tsx",
    "../src/components/mail-text.ts", "../src/components/MailConnect.tsx", "../src/app/settings/MailSync.tsx"].map((f) => fs.readFileSync(path.join(import.meta.dirname, f), "utf8"));
  // the words the user reads are the t("…", "…") pairs
  const words = files.flatMap((s) => [...s.matchAll(/t\(\s*(["`])([\s\S]*?)\1,\s*(["`])([\s\S]*?)\3\s*\)/g)].flatMap((m) => [m[2], m[4]]));
  assert.ok(words.length > 60, `found ${words.length}`);
  for (const w of words) assert.doesNotMatch(w, /API|token|OAuth|JSON|oj\.mjs|database|数据库|密钥/i, w);
  const help = files[3];
  assert.match(help, /看看邮件里投递有什么进展/);
  assert.match(help, /不存任何邮箱授权/);
  assert.match(help, /订阅额度/);
  assert.match(help, /邮件内容会经过它/);
});

// ------------------------------------------------------------------------------------------------ the pages on a server

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

test("the pages show the applied jobs, the stage, the way to /track, in both languages", { timeout: 300_000 }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-track-ui-"));
  fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
  const WORK = fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-track-ui-"));
  t.after(() => { for (const d of [DATA, WORK]) fs.rmSync(d, { recursive: true, force: true }); });
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let server = null;
  const start = async () => {
    server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
      cwd: WEB, env: { ...process.env, OJ_DATA_DIR: DATA, OJ_NEXT_DIST: ".next-test-track-ui", PORT: String(port) }, stdio: "ignore",
    });
    for (let i = 0; i < 150; i++) {
      if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break;
      await sleep(1000);
    }
  };
  const stop = () => new Promise((ok) => { if (!server || server.exitCode !== null) return ok(); server.once("exit", ok); server.kill("SIGTERM"); });
  t.after(() => server?.kill("SIGTERM"));
  await start();
  const oj = (...args) => {
    const r = spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8", timeout: 160_000 });
    return JSON.parse(r.stdout);
  };
  const draft = (name, v) => { const f = path.join(WORK, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };
  // connection: close = a new connection for every request. oj() blocks this process; on a busy computer that is longer
  // than the 5 seconds after which the server closes an idle connection, and reusing that one fails with ECONNRESET.
  const post = (p, body) => fetch(`${base}${p}`, { method: "POST", headers: { connection: "close", origin: base, "content-type": "application/json" }, body: JSON.stringify(body) });
  const html = async (p, lang) => { const r = await fetch(`${base}${p}`, { headers: { connection: "close", cookie: `lang=${lang}` } }); assert.equal(r.status, 200, p); return r.text(); };
  const JD = (c, tt) => `Company: ${c}\nTitle: ${tt}\n` + `Build weekly reports in SQL as a ${tt}. `.repeat(12);

  // nothing applied yet: the page says how jobs get here
  assert.match(await html("/track", "zh"), /还没有投过的岗位/);
  assert.match(await html("/track", "en"), /Nothing applied yet/);

  // "did you apply?" asks about a job whose apply page was opened before today: one wanted job, its click moved to
  // yesterday in this test's own database (server stopped meanwhile). The box is on all three pages.
  const asked = oj("jobs", "add", draft("c.json", { company: "Brightwater Labs", title: "Junior Data Analyst", jd_text: JD("Brightwater Labs", "Junior Data Analyst") })).card;
  await stop();
  {
    const pg = await PGlite.create(path.join(DATA, "pg"), { extensions: { pg_trgm } });
    await pg.query("update cards set decision = 'want', apply_clicked = now() - interval '1 day' where id = $1", [asked]);
    await pg.close();
  }
  await start();
  for (const p of ["/library", "/apply", "/track"]) {
    assert.match(await html(p, "zh"), /data-daily-ask[^>]*>[\s\S]*这个你投了吗？[\s\S]*Brightwater Labs/, `the daily question on ${p}`);
    assert.match(await html(p, "en"), /Did you apply to this one\?/, `the daily question on ${p} (en)`);
  }
  // "Didn't apply": the row stays with its undo; taking it back asks again
  assert.equal((await post("/api/track/ask", { action: "answer", card: asked, applied: false })).status, 200);
  assert.equal((await post("/api/track/ask", { action: "undo_no", card: asked })).status, 200);
  // "Applied" then take it back: the job is asked about again and its tailor task is open again; a second take-back is refused
  assert.equal((await post("/api/track/ask", { action: "answer", card: asked, applied: true })).status, 200);
  assert.ok(!oj("tasks").tasks.some((x) => x.card === asked), "applied: no tailor task");
  assert.equal((await post("/api/track/ask", { action: "undo_yes", card: asked })).status, 200);
  assert.ok(oj("tasks").tasks.some((x) => x.card === asked), "its tailor task is open again");
  assert.equal((await post("/api/track/ask", { action: "undo_yes", card: asked })).status, 409);

  const a = oj("jobs", "add", draft("a.json", { company: "Quillstone Software", title: "Product Analyst", jd_text: JD("Quillstone Software", "Product Analyst") })).card;
  const b = oj("jobs", "add", draft("b.json", { company: "Harborpoint Health", title: "Operations Analyst", jd_text: JD("Harborpoint Health", "Operations Analyst") })).card;
  for (const c of [a, b]) assert.equal((await post(`/api/cards/${c}`, { action: "applied" })).status, 200);
  assert.equal((await post(`/api/track/cards/${b}`, { action: "stage", to: "rejected" })).status, 200);

  let page = await html("/track", "zh");
  assert.match(page, /投递跟进/);
  assert.match(page, /已投 2 个 · 进行中 1 个/);
  assert.match(page, /Quillstone Software/);
  assert.match(page, /不用「同步邮件」？也可以在对话里让你的 AI 看一次/);
  // email sync sits at the top (connected, not yet, no tool or not a Mac: each says its name); the daily switch is not here
  assert.match(page, /data-mail-auto[^>]*>[\s\S]*同步邮件/);
  assert.doesNotMatch(page, /每天自动看邮件|role="switch"[^>]*data-mail-schedule/);
  assert.doesNotMatch(page, /点「对」才会改/);
  page = await html("/track", "en");
  assert.match(page, /2 applied · 1 still open/);
  assert.match(page, /To follow up/);

  // a suggestion from the AI that must not be made by itself (b is "rejected": backwards) waits on the page with what it rests on; the navigation counts it
  // two days back: "yesterday" in UTC is already the user's own today in the evening east of UTC, and then the two days match
  const day = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  oj("track", "submit", draft("s.json", [{ card: b, to_stage: "interview", source: "ai_email", summary: "They invite you to a phone interview.", email_subject: "Interview invitation", email_date: day }]));
  page = await html("/track", "zh");
  // the user set it to "rejected" after the email's day: one press decides ("change to interview" / "keep it"), no yes-and-no step
  assert.match(page, /这封邮件要你选一下/);
  // it sits in the card of updates, in its first tab
  assert.match(page, /data-updates[\s\S]*role="tablist"[\s\S]*待你选[\s\S]*邮件自动改的[\s\S]*该跟进[\s\S]*id="updates-panel-pick"[\s\S]*这封邮件要你选一下/);
  assert.match(page, /Harborpoint Health：你 \d\d\/\d\d 自己改成了「被拒」，\d\d\/\d\d 的邮件看着像面试邀请。/);
  assert.match(page, /Interview invitation/);
  assert.match(page, />改成面试</);
  assert.match(page, />不改</);
  assert.doesNotMatch(page, /待你确认|对，改成/);
  assert.match(await html("/track", "en"), /This email needs you to pick[\s\S]*>Change to Interview<[\s\S]*>Keep it</);
  assert.match(page, /data-nav-count[^>]*>1</);

  // the to-apply list points to /track instead of listing applied jobs; a job's own page says its stage
  page = await html("/apply", "zh");
  assert.match(page, /已投 2 个，之后的测评、面试、结果在「投递跟进」里记/);
  page = await html(`/apply/${b}`, "en");
  assert.match(page, /Now: Rejected/);
  assert.match(page, /Change it in Applications/);
  // the settings page holds the email block (sync, the background switch; it reads its own state once open); the line beside
  // the title says email is not connected yet (this account never connected); the old three choices are gone
  page = await html("/settings", "zh");
  assert.match(page, /可以随时手动同步，也可以打开后台定时看/);
  assert.match(page, /data-mail-sync-settings/);
  // email sync is for the Mac only: elsewhere (CI runs on Linux) the line says so instead, and the item is not opened by itself
  if (process.platform === "darwin") assert.match(page, /<details[^>]*id="email-alerts"[^>]*open=""[\s\S]*?<span aria-hidden="true">! <\/span>还没连邮箱/);
  else assert.match(page, /id="email-alerts"[\s\S]*?同步邮件目前只支持 Mac。/);
  assert.doesNotMatch(page, /! ! /);
  assert.doesNotMatch(page, /怎么做见「投递跟进」页底部|在「投递跟进」页最上面开启或关掉/);
  assert.doesNotMatch(page, /name="email_alerts"/);
  assert.doesNotMatch(page, /立即同步/);
  assert.doesNotMatch(await html("/settings", "en"), /Sync now/i);
  // the profile no longer holds it
  assert.doesNotMatch(await html("/profile", "zh"), /data-mail-sync-settings/);
  await html("/library", "en");
});
