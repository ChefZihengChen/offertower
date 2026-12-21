// Night-run decisions 1, 4 and 11 (Zane, 2026-12-20), the parts that need no server: what the source promises.
//   1. the big-company pop-up ASKS first (DEC-020): nothing is downloaded until "Download" is pressed
//   4. every "I applied" button gives a 5-second Undo that puts the job all the way back
//   11. a job handed to the user's AI in a chat says so, and "Do it from the web page" voids the chat's task
// (The database side of 4 and the email rule of 5 are in mail-track.test.mjs.) Everything here is invented.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { handedToChat, stageOf } from "../src/lib/queue.ts";
import { fillText } from "../src/components/fill-text.ts";

const SRC = path.join(import.meta.dirname, "..", "src");
const read = (p) => fs.readFileSync(path.join(SRC, p), "utf8");
const zh = (zhText) => zhText;   // (the helper t(zh, en) of the page: here a pair is returned so both languages can be checked)
const both = (f) => { const out = []; f((a, b) => { out.push(a, b); return a; }); return out; };

test("1. the pop-up asks first: Download is the focused default, Not today and No more are beside it, and drawing the pop-up starts nothing", () => {
  const dialog = read("components/FillDialog.tsx");
  assert.doesNotMatch(dialog, /requestAnimationFrame/, "the old 'drawn, so start' effect is gone");
  assert.doesNotMatch(dialog, /onShown/, "nothing is told to the server when the pop-up is drawn");
  assert.match(dialog, /data-autofocus[^>]*onClick=\{when\(\(\) => onStart\(want\)\)\}[^>]*>\{fillText\.askDownload\(t\)\}/, "Download is the focused button and starts it");
  assert.match(dialog, /fillText\.askSkip\(t\)/);
  assert.match(dialog, /fillText\.off\(t\)/);
  // Esc and the dimmed page, while it is only asking, mean "not today", never "download"
  assert.match(dialog, /asking\) \{ if \(!busy\) onSkip\(\); \}/);
  // the page starts the download only from the button (onStart), never on its own
  const note = read("app/library/RefreshNote.tsx");
  assert.match(note, /began=\{began\} onStart=\{shown\}/);
  assert.doesNotMatch(note, /onShown=/);
  // what the question says: why, how big (the existing size rows), how long, in both languages
  for (const k of ["askTitle", "askWhy", "askTime", "askDownload", "askSkip", "askEscape"]) {
    const [a, b] = both((t) => fillText[k](t));
    assert.ok(a && b && a !== b, `${k} has Chinese and English`);
  }
  const [t0, t1] = both((t) => fillText.askDownload(t));
  assert.deepEqual([t0, t1], ["下载", "Download"]);
  assert.match(both((t) => fillText.askWhy(t))[0], /大公司/);
  assert.match(both((t) => fillText.askTime(t))[1], /minutes/);
  // a user who ticked "update automatically" is not asked: the server still starts that one by itself
  assert.match(read("lib/extra-fill.ts"), /if \(st\.extraQuiet\) \{[\s\S]*startFill\("quiet"\)/);
  // the text on Settings and Privacy no longer says it starts by itself
  assert.doesNotMatch(read("app/settings/BigCompanies.tsx"), /自动加进/);
  assert.match(read("app/privacy/page.tsx"), /你点「下载」才开始/);
  void zh;
});

test("4. every 'I applied' button shows the 5-second Undo, and the server's undo puts the job all the way back", () => {
  const helper = read("app/apply/applied-undo.ts");
  assert.match(helper, /APPLIED_UNDO_MS = 5_000/);
  assert.match(helper, /ms: APPLIED_UNDO_MS/);
  assert.match(helper, /"undo_applied"/);
  for (const f of ["app/apply/ReadyList.tsx", "app/apply/[id]/ApplyActions.tsx", "app/apply/[id]/TailorCard.tsx", "app/apply/StartArea.tsx"])
    assert.match(read(f), /toastApplied\(/, `${f} gives the Undo after "I applied"`);
  // every button that sends "applied" belongs to one of those four files (the saved list and the job library have none)
  const sends = [];
  const walk = (d) => { for (const n of fs.readdirSync(path.join(SRC, d), { withFileTypes: true })) { const p = `${d}/${n.name}`; if (n.isDirectory()) walk(p); else if (/\.tsx?$/.test(n.name) && /(press|send)\([^)]*["`]applied["`]|action: a === "mark" \? "applied"|run\("applied"\)/.test(read(p))) sends.push(p); } };
  walk("app"); walk("components");
  const known = new Set(["app/apply/ReadyList.tsx", "app/apply/[id]/ApplyActions.tsx", "app/apply/[id]/TailorCard.tsx", "app/apply/StartArea.tsx"]);
  for (const p of sends) assert.ok(known.has(p), `${p} sends "applied": it must give the Undo too`);
  // the job page's own "Undo Applied" buttons are the note's undo (undo_applied): a saved job stays saved, no AI task is opened
  assert.match(read("app/apply/[id]/ApplyActions.tsx"), /action === "unapplied" \? "undo_applied" : action/);
  assert.match(read("app/apply/[id]/TailorCard.tsx"), /applied \? "undo_applied" : "applied"/);
  // the Ready list keeps the row in place (buttons off) for the length of the Undo, so a double click cannot mark the next row that moved up
  const ready = read("app/apply/ReadyList.tsx");
  assert.match(ready, /hold\(job, true\);[\s\S]*await send\("applied"\)/, "the row is held before the request goes");
  assert.match(ready, /APPLIED_UNDO_MS \+ 300/);
  assert.match(ready, /data-applied onClick=\{\(\) => void applied\(\)\} disabled=\{busy \|\| held\}/);
  assert.match(ready, /data-ready-held/);
  const route = read("app/api/cards/[id]/route.ts");
  assert.match(route, /case "undo_applied":[\s\S]*track\.undoMark[\s\S]*ensureTailorTask/);
});

test("11. handedToChat: an open task nobody on the page has taken, on a wanted job with no passed materials", () => {
  const c = (o) => ({ decision: "want", applied_at: null, pack_mode: null, task: { failed: false, fetched: false, idle: false, auto: null, chat: true }, ...o });
  assert.equal(handedToChat(c({})), true, "handed over with `oj.mjs want`, nobody read it yet");
  assert.equal(handedToChat(c({ task: { failed: false, fetched: true, idle: false, auto: null, chat: true } })), true, "the chat's AI read it");
  assert.equal(handedToChat(c({ task: { failed: false, fetched: true, idle: true, auto: null, chat: true } })), true, "and went quiet: still the chat's");
  assert.equal(handedToChat(c({ task: { failed: false, fetched: false, idle: false, auto: { state: "queued", step: "prepare", error: null, since: null }, chat: false } })), false, "the page is on it");
  assert.equal(handedToChat(c({ task: { failed: false, fetched: false, idle: false, auto: { state: "paused", step: "write", error: null, since: null }, chat: false } })), false, "paused by the page: its own Resume");
  assert.equal(handedToChat(c({ task: null })), false, "no task: nobody has it");
  assert.equal(handedToChat(c({ decision: "saved" })), false, "only saved, not handed over");
  assert.equal(handedToChat(c({ pack_mode: "agent" })), false, "the materials passed already");
  assert.equal(handedToChat(c({ applied_at: "2026-12-01" })), false);
  // the stages it shows on (the saved list holds idle ones; a chat that read it is "tailoring" without a run)
  assert.equal(stageOf({ ...c({}), prep: "pending", prep_error: null, job: { status: "open" } }), "idle");
});

test("11. 'Do it from the web page': the saved list, the job's page and the library card show it; the server voids the chat's task before the page's own run starts", () => {
  const tr = read("lib/tailor-run.ts");
  const take = tr.slice(tr.indexOf("export async function takeOver"), tr.indexOf("async function enqueue"));
  assert.ok(take.indexOf("blocked(") > 0 && take.indexOf("blocked(") < take.indexOf("closeTailorTask("), "if the page cannot start the work, the chat's task is left alone");
  assert.ok(take.indexOf("closeTailorTask(") < take.indexOf("return tailor("), "the chat's task is void first, so a late hand-in for it is refused");
  // C: `not_chat` and `already_done` say the same words; another 409 says the state changed (never "something went wrong on our side")
  const lab = read("lib/labels.ts");
  assert.match(lab, /not_chat: \{ zh: "你的 AI 刚交了材料，不用改由网页来做了。"/);
  assert.match(lab, /conflict: \{ zh: "这个岗位的状态刚刚变了/);
  assert.match(read("components/useStages.ts"), /whyNotMade\(t, r\.code\)\?\.text \?\? replyErrorText\(locale, r\)/);
  // the chat's AI handed the materials in a moment ago (no open task to void): nothing is redone, the page says so (409 already_done)
  assert.match(take, /\(await closeTailorTask\(userId, cardId\)\) === 0\) return \{ error: "already_done"/);
  assert.match(read("lib/agent.ts"), /closeTailorTask\(userId: string, cardId: number\): Promise<number>[\s\S]*return closed\.length/);
  assert.match(read("lib/labels.ts"), /already_done: \{ zh: "你的 AI 刚交了材料，不用改由网页来做了。", en: /);
  assert.match(read("app/api/cards/[id]/route.ts"), /PAGE_ONLY = \["tailor", "takeover", "undo_applied"/);
  assert.match(read("app/api/apply/status/route.ts"), /chat: c\.chat/, "the live poll carries it");
  for (const f of ["components/JobButtons.tsx", "app/saved/SavedList.tsx"]) assert.match(read(f), /onTakeOver=\{\(\) => void s\.takeOver\(\)\}/, f);
  const card = read("app/apply/[id]/TailorCard.tsx");
  assert.match(card, /s\.chat/);
  assert.match(card, /你的 AI 在做/);
  assert.match(card, /改由网页来做/);
  const btn = read("components/TailorButton.tsx");
  for (const w of ["你的 AI 在做", "已暂停", "改由网页来做", "Your AI is on it", "Paused", "Do it from the web page"]) assert.ok(btn.includes(w), w);
  for (const f of ["app/saved/page.tsx", "app/library/page.tsx", "app/apply/[id]/page.tsx", "app/jobs/[key]/page.tsx"]) assert.match(read(f), /chat: (c\.chat|!!at\?\.chat)/, `${f} hands the flag to the buttons`);
});
