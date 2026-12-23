// The pages of "what you let us do" and of a batch: the rules of a batch alone, the pages as the
// server writes them, and, when Playwright is installed, the pages in a browser with a pretend extension (the messages
// of extension/site.js, answered by this test). No hiring site is opened: the cards are written into this test's own
// database, and the browser may reach only this server. Everyone and everything here is invented.
// OJ_UI_SHOTS=<folder> also saves pictures of the pages there.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import zlib from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as B from "../src/app/apply/batch-core.ts";
import { pretendExtension } from "./fixtures/pretend-extension.mjs";

let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }

const zh = (z) => z;
const en = (_z, e) => e;
const item = (o = {}) => ({ card_id: 1, state: "filled", filled: 12, left: 0, check: 2, captcha: false, marked: false, ...o });

// ------------------------------------------------------------------------------------------------ the rules alone

test("which extension versions can open a batch", () => {
  for (const v of ["0.4.0", "0.4", "0.4.1", "0.10.0", "1.0.0"]) assert.ok(B.canBatch(v), v);
  for (const v of ["0.3.9", "0.3", "", null, undefined, "x"]) assert.ok(!B.canBatch(v), String(v));
});

test("which extension versions can take jobs into an open batch (the queue)", () => {
  for (const v of ["0.5.0", "0.5", "0.5.1", "0.10.0", "1.0.0"]) assert.ok(B.canQueue(v), v);
  for (const v of ["0.4.9", "0.4.0", "0.4", "0.3.9", "", null, undefined, "x"]) assert.ok(!B.canQueue(v), String(v));
});

test("with an extension that can queue, every job it can fill is lined up; an older one gets the first five; the words say so", () => {
  const ready = Array.from({ length: 12 }, (_, n) => ({ id: n + 1, by: "extension" })).concat({ id: 20, by: "account" });
  const plan = (o) => B.planOf({ auth: "fill", version: "0.5.0", noHeader: false, ready, ...o });
  assert.deepEqual(plan(), { mode: "batch", ids: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], total: 12, self: 1 });
  assert.deepEqual(plan({ version: "0.4.9" }), { mode: "batch", ids: [1, 2, 3, 4, 5], total: 12, self: 1 });
  assert.deepEqual(plan({ auth: "materials" }), { mode: "one", old: false });
  assert.deepEqual(plan({ noHeader: true }), { mode: "header" });
  assert.deepEqual(B.startWords(en, 12, 12, true), { button: "Start auto-fill (12 jobs)", note: "Every job the extension can fill is lined up; 5 forms are open at a time, and when you send or close one, the next opens in a background tab." });
  assert.equal(B.startWords(zh, 12, 12, true).button, "开始自动申请（共 12 份）");
  assert.equal(B.startWords(zh, 12, 12, true).note, "插件能填的全部排上队；浏览器里一次开 5 张表，你投完或关掉一张，下一张会在后台标签页打开。");
  assert.equal(B.startWords(zh, 12, 5, false).note, "想把剩下的也排上队：在 Chrome 打开 chrome://extensions，点 Open JobHunt 上的刷新按钮，再回来刷新这一页。");
  assert.equal(B.startWords(en, 12, 5, false).note, "To line up the rest too: open chrome://extensions in Chrome, press the reload button on Open JobHunt, then refresh this page.");
  assert.equal(B.liningText(zh, 3, 12), "正在排队：已交给插件 3 / 12 份，这几秒别关这一页");
  assert.equal(B.liningText(en, 3, 12), "Lining up: 3 of 12 handed to the extension, keep this page open for a few seconds");
  assert.equal(B.startWords(en, 2, 2, true).button, "Start auto-fill (2 jobs)");
  assert.equal(B.startWords(zh, 12, 5, false).button, "一次打开前 5 份（共 12 份）", "an old extension: as before");
  assert.equal(B.startWords(zh, 4, 4, false).button, "一次打开 4 份");
  assert.equal(B.startWords(zh, 4, 4, false).note, "");
  assert.equal(B.queuedText(zh, 7), "还有 7 份等前面投完再排上，这一页开着就会接着排");
  assert.equal(B.queuedText(en, 7), "7 more wait until earlier ones are done; they are added while this page stays open");
});

test("the queue (jobs the extension had no room for): what drops out, when it is tried again, and how it is read back from sessionStorage", () => {
  const ready = Array.from({ length: 12 }, (_, n) => ({ id: n + 1, by: "extension" }));
  const no = () => false;
  const run = (o) => B.cleanQueue({ queue: [6, 7, 8, 9, 10, 11, 12], items: [1, 2, 3, 4, 5].map((card_id) => item({ card_id, state: "filling" })), ready, applied: no, paused: no, ...o });
  assert.deepEqual(run(), { live: [6, 7, 8, 9, 10, 11, 12], drop: [] });
  // a job marked applied, a job whose own AI is paused, and one that is no longer a job to fill leave the queue without being handed over
  assert.deepEqual(run({ items: [], applied: (id) => id === 6, paused: (id) => id === 7, ready: ready.filter((j) => j.id !== 8) }), { live: [9, 10, 11, 12], drop: [6, 7, 8] });
  assert.deepEqual(run({ items: [item({ card_id: 6, state: "waiting" })] }).drop, [6], "already in the batch");
  assert.deepEqual(run({ queue: [] }), { live: [], drop: [] });
  // tried again only when something that may make room changed
  const five = (state) => [1, 2, 3, 4, 5].map((card_id) => item({ card_id, state }));
  const key = (items, applied = no) => B.roomKey(items, applied);
  assert.equal(key(five("filling")), key(five("on_focus")), "a form being filled or switched to changes nothing");
  assert.notEqual(key(five("filling")), key([item({ card_id: 1, state: "submitted" }), ...five("filling").slice(1)]), "one sent");
  assert.notEqual(key(five("filling")), key(five("filling"), (id) => id === 2), "one marked applied");
  assert.notEqual(key(five("filling")), key([item({ card_id: 1, state: "closed" }), ...five("filling").slice(1)]), "a closed tab");
  assert.notEqual(key(five("filling")), key([item({ card_id: 1, state: "stopped" }), ...five("filling").slice(1)]), "a paused job");
  assert.notEqual(key(five("filling")), key([...five("filling"), item({ card_id: 9, state: "waiting" })]), "a job added");
  assert.equal(B.openCount([item({ state: "waiting" }), item({ card_id: 2, state: "on_focus" }), item({ card_id: 3, state: "submitted" }), item({ card_id: 4, state: "timeout" })], no), 2);
  // the stored queue: only job numbers, once each, in order; anything else is ignored
  assert.deepEqual(B.parseQueue("[6,7,7,8]"), [6, 7, 8]);
  assert.deepEqual(B.parseQueue('[6,"7",null,-1,0,1.5,{"a":1},9]'), [6, 9]);
  for (const bad of [null, undefined, "", "nope", "{}", '"x"', "7"]) assert.deepEqual(B.parseQueue(bad), [], String(bad));
});

test("what Start applying does, by what the user allows and what the extension can do", () => {
  const ready = [1, 2, 3, 4, 5, 6, 7].map((id) => ({ id, by: "extension" })).concat({ id: 8, by: "account" }, { id: 9, by: "other" });
  const plan = (o) => B.planOf({ auth: "fill", version: "0.4.0", noHeader: false, ready, ...o });
  assert.deepEqual(plan(), { mode: "batch", ids: [1, 2, 3, 4, 5], total: 7, self: 2 }, "five at most, in the list's order");
  assert.deepEqual(plan({ ready: ready.slice(5) }), { mode: "batch", ids: [6, 7], total: 2, self: 2 });
  for (const version of ["0.4.0", "0.3.0", null]) assert.deepEqual(plan({ auth: "materials", version }), { mode: "one", old: false }, "materials only: never a batch");
  assert.deepEqual(plan({ version: null }), { mode: "one", old: false });
  assert.deepEqual(plan({ version: "0.3.0" }), { mode: "one", old: true });
  assert.deepEqual(plan({ ready: ready.slice(7) }), { mode: "one", old: false }, "nothing it can fill");
  assert.deepEqual(plan({ noHeader: true }), { mode: "header" });
  assert.deepEqual(plan({ ready: [] }), { mode: "none" });
});

// "Mark applied" and its undo reach the extension's batch: batch-mark {card_id, applied}, sent only after the save succeeded.
// A source check (the page itself runs in a browser test below, which needs Playwright).
test("marking applied and undoing it tell the extension, only after the save", () => {
  const read = (f) => fs.readFileSync(path.join(import.meta.dirname, "..", "src", "app", "apply", f), "utf8");
  const store = read("batch-store.ts");
  assert.match(store, /"batch-mark"/);
  assert.match(store, /tell\("batch-mark", \{ card_id: cardId, applied \}\)/);
  const row = read("StartArea.tsx");
  assert.match(row, /if \(!r\.ok\) setNote\([^\n]*\n\s*else \{\n\s*tellMark\(i\.card_id, a === "mark"\)/, "the batch row: only after r.ok");
  const one = read("[id]/ApplyActions.tsx");
  assert.match(one, /if \(!r\.ok\) setNote\([^\n]*\n\s*else if \(action === "applied" \|\| action === "unapplied"\) tellMark\(id, action === "applied"\)/, "a job's own page: only after r.ok");
  const list = read("ReadyList.tsx");
  assert.match(list, /if \(!\(await send\("applied"\)\)\) \{[^}]*return; \}\n\s*tellMark\(job\.cardId, true\)/, "a row of the list: only after the save");
  // taking it back is the 5-second Undo (app/apply/applied-undo.ts): the extension is told only when the server said yes
  assert.match(list, /toastApplied\(/);
  assert.match(read("applied-undo.ts"), /if \(!r\.ok\) \{[\s\S]*?return; \}\s*tellMark\(o\.cardId, false\)/, "and the same for taking it back");
});

test("only the extension's own messages are read, and only rows that make sense", () => {
  const ok = { source: "jh-ext", type: "batch-state", for: "push", ok: true, active: true, items: [item()], rejected: [] };
  assert.deepEqual(B.readState(ok).batch, { active: true, items: [item()] });
  for (const bad of [null, "x", 3, {}, { ...ok, source: "jh-page" }, { ...ok, type: "handoff-ok" }]) assert.equal(B.readState(bad), null);
  const one = (o) => B.readState({ ...ok, items: [{ ...item({ state: "submitted" }), ...o }] }).batch.items[0].marked;
  assert.deepEqual([one({ marked: true }), one({ marked: false }), one({ marked: undefined }), one({ marked: "yes" })], [true, false, false, false], "an extension that does not say: not marked");
  const odd = B.readState({ ...ok, items: [item({ state: "sent_for_you" }), item({ card_id: "1" }), null, item({ card_id: 2, filled: -3, left: "9", captcha: "yes" })] });
  assert.deepEqual(odd.batch.items, [item({ card_id: 2, filled: 0, left: 0, captcha: false })]);
  assert.equal(B.readState({ ...ok, items: [] }).batch.active, false, "a batch with no rows is no batch");
  assert.deepEqual(B.readState({ ...ok, rejected: [{ card_id: 4, reason: "bad_url" }] }).rejected, [{ card_id: 4, reason: "bad_url" }]);
});

test("each state has its words and its buttons, and Filled is said only for a form that was filled", () => {
  const rows = [
    // "pause": only this job's form filling (until the form is sent, or the extension holds nothing for it any more)
    [item({ state: "waiting" }), "等着打开", "Waiting to open", ["pause"]],
    [item({ state: "filling" }), "正在填…", "Filling in…", ["focus", "pause", "mark"]],
    [item({ state: "on_focus" }), "切过去就会填", "Fills when you switch to it", ["focus", "pause", "mark"]],
    [item({ left: 2 }), "填好了，2 项要你处理", "Filled, 2 need you", ["focus", "pause", "mark"]],
    [item(), "填好了，等你核对和提交", "Filled, ready for you to check and submit", ["focus", "pause", "mark"]],
    [item({ captcha: true }), "填好了，验证码要你本人完成", "Filled, the CAPTCHA is yours to do", ["focus", "pause", "mark"]],
    [item({ captcha: true, left: 1 }), "填好了，1 项要你处理，还有验证码要你本人完成", "Filled, 1 need you, and the CAPTCHA is yours to do", ["focus", "pause", "mark"]],
    [item({ filled: 0 }), "没填上，请切过去看看", "Nothing was filled in, please take a look", ["look", "pause", "mark"]],
    [item({ state: "no_form" }), "没找到申请表，岗位可能关了", "No form found, the job may have closed", ["look", "self", "mark"]],
    [item({ state: "timeout" }), "没填完，请切过去看看", "Not finished, please take a look", ["look", "self", "mark"]],
    [item({ state: "closed" }), "标签页关了，还没提交", "Tab closed, not submitted", ["reopen", "mark"]],
    [item({ state: "submitted" }), "✓ 已提交", "✓ Submitted", []],
  ];
  for (const [i, z, e, acts] of rows) {
    assert.equal(B.rowText(zh, i), z);
    assert.equal(B.rowText(en, i), e);
    assert.deepEqual(B.rowActions(i), acts, z);
    if (i.state !== "filled" || !i.filled) assert.doesNotMatch(z, /填好了/);
  }
  // the extension reports a form the user marked as submitted too, with marked: it stays "marked", and can be taken back
  for (const applied of [true, false]) {
    const own = item({ state: "submitted", marked: true });
    assert.equal(B.rowText(zh, own, applied), "已标为已投");
    assert.deepEqual(B.rowActions(own, applied), ["undo"]);
    assert.ok(B.isSent(own, applied), "counted as sent");
    assert.equal(B.rowText(zh, item({ state: "submitted" }), applied), "✓ 已提交", "confirmed by the extension");
    assert.deepEqual(B.rowActions(item({ state: "submitted" }), applied), []);
  }
  assert.equal(B.rowText(zh, item(), true), "已标为已投");
  assert.deepEqual(B.rowActions(item(), true), ["undo"]);
});

test("where Continue goes, and when the batch is done", () => {
  const items = [item({ card_id: 1, state: "submitted" }), item({ card_id: 2 }), item({ card_id: 3, state: "waiting" }), item({ card_id: 4 })];
  assert.equal(B.nextOf(items, () => false).card_id, 2);
  assert.equal(B.nextOf(items, (id) => id === 2).card_id, 4, "one marked as applied is passed over");
  assert.equal(B.nextOf(items, (id) => id === 2 || id === 4).card_id, 3, "one not opened yet only when no open one is left");
  // only a form that can still be filled: never back to a page without a form, one that got stuck, or a closed tab
  for (const state of ["waiting", "filling", "on_focus", "filled"]) assert.equal(B.nextOf([item({ card_id: 8, state: "no_form" }), item({ card_id: 9, state })], () => false).card_id, 9, state);
  for (const state of ["no_form", "timeout", "closed", "submitted"]) assert.equal(B.nextOf([item({ state })], () => false), null, state);
  // then one sentence says what is left
  const sentOne = item({ card_id: 5, state: "submitted" }), none = () => false;
  assert.match(B.stuckText(zh, [sentOne, item({ state: "no_form" })], none), /^剩下 1 份没找到申请表/);
  assert.match(B.stuckText(en, [sentOne, item({ state: "no_form" })], none), /^1 left without a form/);
  assert.match(B.stuckText(zh, [item({ state: "timeout" })], none), /^剩下 1 份插件没填完/);
  assert.match(B.stuckText(zh, [item({ state: "closed" }), item({ card_id: 2, state: "closed" })], none), /^剩下 2 份的标签页关了.*重新打开/);
  assert.match(B.stuckText(zh, [item({ state: "closed" }), item({ card_id: 2, state: "no_form" })], none), /^剩下 2 份/);
  assert.match(B.stuckText(zh, [item({ state: "no_form" }), item({ card_id: 2, state: "no_form" })], (id) => id === 2), /^剩下 1 份/);
  assert.equal(B.allSent(items, () => false), false);
  assert.equal(B.allSent(items, (id) => id > 1), true);
  assert.equal(B.allSent([], () => true), false);
});

// The app said only this job's AI is stopped (card_stopped): the extension froze that one form and calls its row "stopped".
test("a job whose AI was stopped stays in the batch, says so, and is never where Continue goes", () => {
  const ok = { source: "jh-ext", type: "batch-state", for: "push", ok: true, active: true, rejected: [] };
  const got = B.readState({ ...ok, items: [item({ card_id: 1, state: "stopped", filled: 9 }), item({ card_id: 2 })] });
  assert.deepEqual(got.batch.items.map((i) => [i.card_id, i.state, i.filled]), [[1, "stopped", 9], [2, "filled", 12]], "the row is not dropped");
  assert.equal(got.batch.active, true);

  const stopped = item({ state: "stopped", filled: 9 });
  assert.equal(B.rowText(zh, stopped), "这个岗位的填表已暂停，已填的 9 项留在表上，没有提交");
  assert.equal(B.rowText(en, stopped), "Form filling for this job was paused: the 9 filled in stay on the form, not submitted");
  assert.equal(B.rowText(zh, item({ state: "stopped", filled: 0 })), "这个岗位的填表已暂停，这张表没有提交");
  assert.equal(B.rowText(en, item({ state: "stopped", filled: 0 })), "Form filling for this job was paused, the form was not submitted");
  for (const t of [zh, en]) assert.doesNotMatch(B.rowText(t, stopped), /填好了|Filled,|✓/, "never called filled or sent");
  // no switching or reopening (the extension holds nothing for it, the tab would not be filled): the job's page, or "mark as applied"
  assert.deepEqual(B.rowActions(stopped), ["job", "mark"]);
  for (const a of ["focus", "look", "reopen"]) assert.ok(!B.rowActions(stopped).includes(a), a);
  // the user marked it applied (they sent it by hand): marked, with undo, like any other row
  assert.equal(B.rowText(zh, stopped, true), "已标为已投");
  assert.deepEqual(B.rowActions(stopped, true), ["undo"]);

  assert.equal(B.isSent(stopped, false), false, "not counted as submitted");
  assert.equal(B.isStopped(stopped), true);
  assert.equal(B.byHand(stopped), false, "the job's page keeps Auto-fill for it, for after it is resumed");
  const none = () => false;
  assert.equal(B.nextOf([stopped], none), null);
  assert.equal(B.nextOf([item({ card_id: 1, state: "stopped" }), item({ card_id: 2, state: "waiting" })], none).card_id, 2, "passed over, the rest goes on");
  assert.equal(B.nextOf([item({ card_id: 1, state: "stopped" }), item({ card_id: 2, state: "filled" })], none).card_id, 2);
  assert.equal(B.allSent([stopped, item({ card_id: 2, state: "submitted" })], none), false);
  assert.equal(B.allSent([stopped], (id) => id === 1), true, "marked applied: the batch can be done");

  assert.match(B.stuckText(zh, [stopped], none), /^剩下 1 份的填表暂停了。.*「看是哪几个」.*给这个岗位点「继续」.*「看材料」.*「自动申请」/);
  assert.match(B.stuckText(zh, [stopped, item({ card_id: 2, state: "stopped" })], none), /^剩下 2 份的填表暂停了。.*给它们点「继续」/);
  assert.match(B.stuckText(en, [stopped], none), /^1 left whose form filling was paused\. .*"Show which".*"Resume" for the job.*"Auto-fill application"/);
  assert.match(B.stuckText(zh, [stopped, item({ card_id: 2, state: "closed" })], none), /^剩下 2 份没法直接继续.*填表暂停的那份/);
  assert.match(B.stuckText(zh, [stopped, item({ card_id: 2, state: "closed" })], (id) => id === 1), /^剩下 1 份的标签页关了/, "a stopped one marked applied is not left");
});

// The guard's own word (stoppedItems: { kind: "fill", card }) rules the row: paused is paused whatever the extension last said, and the row
// has Resume where it had Pause. Once the pause is off, the extension may still call its form stopped: that is said as what it is then.
test("a row follows the guard: paused shows 'paused' and Resume, resumed says the form does not go on by itself", () => {
  for (const state of ["waiting", "filling", "on_focus", "filled"]) {
    const v = B.withPause(item({ state, filled: 9 }), true);
    assert.equal(v.state, "stopped", `${state}: frozen all the same`);
    assert.equal(B.withPause(item({ state }), false).state, state, `${state}: not paused, left alone`);
  }
  for (const state of ["submitted", "no_form", "timeout", "closed"]) assert.equal(B.withPause(item({ state }), true).state, state, `${state}: not touched`);
  const v = B.withPause(item({ state: "filled", filled: 9 }), true);
  assert.equal(B.rowText(zh, v, false, true), "已暂停：已填的 9 项留在表上，没有提交");
  assert.equal(B.rowText(en, v, false, true), "Paused: the 9 filled in stay on the form, not submitted");
  assert.equal(B.rowText(zh, B.withPause(item({ state: "waiting", filled: 0 }), true), false, true), "已暂停，这张表没有提交");
  assert.deepEqual(B.rowActions(v, false, true), ["resume", "job", "mark"], "Resume where Pause was; the way to the job's page stays");
  assert.ok(!B.rowActions(v, false, true).includes("pause"));
  assert.deepEqual(B.rowActions(item({ state: "filled" }), false, false), ["focus", "pause", "mark"], "not paused: as before");
  assert.deepEqual(B.rowActions(v, true, true), ["undo"], "marked applied: only the way back");
  // resumed: the extension's word "stopped" stays until the job is handed over again
  const stopped = item({ state: "stopped", filled: 9 });
  assert.match(B.rowText(zh, stopped, false, false), /^填表已继续，但这张表不会自己接着填（已填的 9 项留在原来的表上，没有提交）：点「看材料」再点「自动申请」重新填$/);
  assert.match(B.rowText(en, stopped, false, false), /^Resumed, but this form does not go on by itself \(the 9 filled in stay on the old form, not submitted\): open "See materials"/);
  assert.doesNotMatch(B.rowText(zh, stopped, false, false), /已暂停/, "not 'paused' any more");
  assert.deepEqual(B.rowActions(stopped, false, false), ["job", "mark"], "nothing to resume any more");
  assert.equal(B.rowText(zh, stopped, false, null), "这个岗位的填表已暂停，已填的 9 项留在表上，没有提交", "not known: the words that are true either way");
  // Next goes past a paused form
  const none = () => false;
  assert.equal(B.nextOf([B.withPause(item({ card_id: 1, state: "filled" }), true), item({ card_id: 2, state: "on_focus" })], none).card_id, 2);
  assert.equal(B.nextOf([B.withPause(item({ card_id: 1, state: "filled" }), true)], none), null);
  // what is left says where Resume is (the rows) while paused, and only the new start once resumed
  const two = [item({ card_id: 1, state: "stopped" }), item({ card_id: 2, state: "stopped" })];
  assert.match(B.stuckText(zh, two, none, () => true), /^剩下 2 份的填表暂停了。.*点各自那一行的「继续」.*「自动申请」/);
  assert.match(B.stuckText(en, [two[0]], none, () => true), /^1 left whose form filling was paused\. .*press "Resume" on its row/);
  assert.match(B.stuckText(zh, two, none, () => false), /^剩下 2 份的填表已继续，但这些表不会自己接着填。.*「看材料」.*「自动申请」/);
  assert.match(B.stuckText(zh, two, none, () => null), /黄条里的「看是哪几个」/, "not known: the long way, as before");
  assert.match(B.stuckText(zh, two, none), /黄条里的「看是哪几个」/);
});

test("the page words: no 'Continue' for two things, and the right names for where things are", () => {
  const src = (f) => fs.readFileSync(path.join(import.meta.dirname, "..", "src", f), "utf8");
  const row = src("app/apply/StartArea.tsx");
  assert.match(row, /下一份：\$\{nameOf\(next\.card_id\)\} →/);
  assert.doesNotMatch(row, /继续：\$\{|Continue: \$/, "'继续' is Resume's word");
  assert.match(row, /resume: t\("继续", "Resume"\)/);
});

test("the profile page has one name in English, the one in the navigation", () => {
  const src = path.join(import.meta.dirname, "..", "src");
  for (const dir of ["app", "components"]) for (const f of fs.readdirSync(path.join(src, dir), { recursive: true }).filter((x) => x.endsWith(".tsx")))
    assert.doesNotMatch(fs.readFileSync(path.join(src, dir, f), "utf8"), /My profile|Open my profile/, `${dir}/${f}`);
});

test("the pages never name a kind of user and offer no level that submits", () => {
  const src = path.join(import.meta.dirname, "../src");
  const files = fs.readdirSync(src, { recursive: true }).filter((f) => /\.(tsx?|css)$/.test(f)).map((f) => [f, fs.readFileSync(path.join(src, f), "utf8")]);
  for (const [f, s] of files) if (f.endsWith(".tsx")) {
    const said = s.match(/甩手党|海投效率党|谨慎用户|hands-off user|即将推出|coming soon|代你提交|代我提交|填表并提交|fill and submit/i);
    assert.equal(said?.[0], undefined, f);
  }
});

// ------------------------------------------------------------------------------------------------ the pages

const WEB = path.join(import.meta.dirname, "..");
const SHOTS = process.env.OJ_UI_SHOTS || "";
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

const question = (id, label, type, required, options = [], section = "") => ({ id, label, type, required, options, section, description: "", kind: "user", value: "", source: "" });
const QUESTIONS = [
  question("first_name", "First Name", "text", true), question("email", "Email", "text", true), question("resume", "Resume/CV", "file", true),
  question("q1", "Are you legally authorized to work in the United States?", "select", true, ["Yes", "No"]),
  question("q2", "Will you now or in the future require visa sponsorship?", "select", true, ["Yes", "No"]),
  question("q3", "Have you ever worked for this company before?", "select", true, ["Yes", "No"]),
  question("team", "Which team interests you most?", "select", true, ["Retail Analytics", "Supply Chain"]),   // chosen by the AI (form_drafts below)
  question("why", "Why are you interested in this role?", "textarea", true),   // written by the AI (form_drafts below)
  question("gender", "Gender", "select", false, ["Male", "Female", "Decline To Self Identify"], "EEO"),
  question("disability", "Disability Status", "select", false, ["Yes", "No"], "EEO"),
  question("veteran", "Veteran Status", "select", true, ["I am a veteran", "I am not a veteran"], "EEO"),
];
const JOBS = [
  ["greenhouse:lumenfield:101", "Lumenfield Analytics", "Data Analyst, New Grad"], ["greenhouse:quillstone:102", "Quillstone Software", "Product Analyst"],
  ["lever:harborpoint:103", "Harborpoint Health", "Operations Analyst"], ["ashby:redmaple:104", "Red Maple Retail Group", "Merchandising Analyst"],
  ["greenhouse:brightwater:105", "Brightwater Labs", "Junior Data Analyst"], ["greenhouse:lantern:106", "Lantern Cooperative", "Business Analyst"],
  ["workday:beacon/wd5/ext:J-7", "Beacon Foods", "Supply Analyst"],
];

/** What the app's page said, told to the real extension/background.js in the same order; then the form's page asks for its
 *  pack. True when it would still get one. card: which job of a batch. */
async function formStillGetsPack(said, card) {
  const store = {}, ev = { addListener() {} };
  let hear;
  const session = { get: async (k) => (k === null ? { ...store } : Array.isArray(k) ? Object.fromEntries(k.filter((x) => x in store).map((x) => [x, store[x]])) : { [k]: store[k] }), set: async (o) => { Object.assign(store, structuredClone(o)); }, remove: async (ks) => { for (const k of [].concat(ks)) delete store[k]; } };
  const chrome = { storage: { session: { ...session, setAccessLevel: async () => {} }, local: session, sync: session }, windows: { update: async () => ({}) },
    tabs: { onRemoved: ev, onActivated: ev, onUpdated: ev, sendMessage: async () => {}, get: async (id) => ({ id, windowId: 1 }), create: async () => ({ id: 9, windowId: 1 }), update: async () => ({}) },
    runtime: { onMessage: { addListener: (f) => { hear = f; } }, onInstalled: ev, onStartup: ev, getManifest: () => ({ version: "0.4.0" }) } };
  vm.runInNewContext(fs.readFileSync(path.join(WEB, "..", "extension", "background.js"), "utf8"), { chrome, fetch: async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }), URL, Date, console, setTimeout, clearTimeout });
  const tell = (m, url) => new Promise((ok) => hear(m, { url, tab: { id: 5, windowId: 1 } }, ok));
  let pack = null;
  for (const m of said) {
    if (m.type === "handoff") { pack = m.payload; await tell({ type: "handoff", payload: pack }, "http://127.0.0.1:3450/apply/1"); }
    if (m.type === "batch-start") { pack = m.payload.packs.find((p) => p.card_id === card); await tell({ type: "batch-start", packs: m.payload.packs }, "http://127.0.0.1:3450/apply"); }
    if (m.type === "revoke") await tell({ type: "revoke" }, "http://127.0.0.1:3450/apply/1");
  }
  assert.ok(pack, "the page handed a pack over at first");
  // the form gets its pack, or nothing: after a revoke the extension answers { blocked: "revoked" } (and "unconfirmed" when the app cannot be asked), never a pack
  const gotBack = await tell({ type: "get", key: pack.key }, pack.apply_url);
  return !!gotBack && !gotBack.blocked;
}

test("the pages, for each thing the user allows", { timeout: 600_000 }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-hands-ui-"));
  fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
  const WORK = fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-hands-ui-"));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  let server = null;
  const start = async () => {
    server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
      cwd: WEB, env: { ...process.env, OJ_DATA_DIR: DATA, OJ_AUTO_REFRESH: "0", OJ_DEV_TOOLS: "1", OJ_NEXT_DIST: ".next-test-hands-ui", PORT: String(port) }, stdio: "ignore",
    });
    for (let i = 0; i < 150; i++) {
      if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) return;
      await sleep(1000);
    }
    assert.fail("the server did not start");
  };
  const stop = () => new Promise((ok) => { if (!server || server.exitCode !== null) return ok(); server.once("exit", ok); server.kill("SIGTERM"); });
  t.after(async () => { await stop(); for (const d of [DATA, WORK]) fs.rmSync(d, { recursive: true, force: true }); });
  // a dev server under load sometimes drops a connection: ask again (every request here may be sent twice)
  // (connection: close = a new connection for every request: spawnSync blocks this process for longer than the server keeps an idle one, ECONNRESET)
  const ask = async (url, init = {}) => { for (let i = 0; ; i++) { try { return await fetch(url, { ...init, headers: { connection: "close", ...(init.headers ?? {}) } }); } catch (e) { if (i >= 4) throw e; await sleep(1500); } } };
  const post = (p, body) => ask(`${base}${p}`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify(body) });
  const html = async (p, lang = "zh") => { const r = await ask(`${base}${p}`, { headers: { cookie: `lang=${lang}` } }); assert.equal(r.status, 200, p); return (await r.text()).replaceAll("<!-- -->", ""); };
  const allow = async (v) => assert.equal((await post("/api/profile", { apply_auth: v })).status, 200, v);

  await start();
  assert.equal((await post("/api/dev/tools", { action: "sample_profile" })).status, 200);
  assert.equal((await post("/api/profile", { notice_read: true })).status, 200);
  const lib = path.join(WORK, "jobs.v1.jsonl.gz");
  fs.writeFileSync(lib, zlib.gzipSync(JOBS.map(([job_key, company, title]) => JSON.stringify({ job_key, group_key: `${company}|${title}`, company, title, url: `https://boards.example.com/${job_key.replace(/\W+/g, "-")}`,
    ats: job_key.split(":")[0], status: "open", first_seen: new Date().toISOString().slice(0, 10), jd_text: `Fictional posting for ${title} at ${company}. `.repeat(6), function: "data_analytics", seniority: "entry",
    employment_type: "full_time", states: ["NY"], board_location: "New York, NY", workplace: "onsite", sponsor_status: "jd_yes", skills: ["SQL"], majors: [] })).join("\n") + "\n"));
  const imported = spawnSync(process.execPath, [path.join(WEB, "..", "oj.mjs"), "jobs", "import", lib, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8" });
  assert.equal(imported.status, 0, imported.stdout + imported.stderr);

  // nothing to apply to yet: the way to pick one's own, then the sentence for the user's AI, with what is left of the day's goal
  assert.match(await html("/apply"), /data-apply-empty[\s\S]*点【定制材料】[\s\S]*href="\/library"[\s\S]*data-say-pick[\s\S]*今天帮我投 3 个/);
  assert.match(await html("/apply", "en"), /Press (?:&quot;|")Tailor materials[\s\S]*apply to 3 jobs today/);
  // in the job library the buttons of each job are the way (design §4): no sentence to copy to a chat
  const day = await html("/library?place=any&sponsor=any&fn=any");
  assert.match(day, /data-job-row="[^"]+"[\s\S]*data-tailor="?[\s\S]*?定制材料/);
  assert.doesNotMatch(day, /data-say-pick|今天帮我投/);

  // ready jobs, written straight into this test's database: "want" on the page would read the company's real form
  await stop();
  {
    const pg = await PGlite.create(path.join(DATA, "pg"), { extensions: { pg_trgm } });
    const { rows: [u] } = await pg.query("select user_id from profiles limit 1");
    const { rows: [fact] } = await pg.query("select id from facts where user_id = $1 order by id limit 1", [u.user_id]);
    const resume = { education: [], experience: [{ org: "Maple Campus Store", title: "Data Assistant", location: null, start: "2025-01", end: null, bullets: [{ text: "Built weekly sales reports in SQL", fact_ids: [Number(fact?.id ?? 1)] }] }], projects: [], skills: [] };
    for (const [n, [key]] of JOBS.entries()) {
      const { rows: [c] } = await pg.query("insert into cards (user_id, job_key, source, decision, decided_at, prep, prep_started, prep_done, score) values ($1, $2, 'search', 'want', now() - ($3 || ' minutes')::interval, 'ready', now(), now(), 80) on conflict (user_id, job_key) do update set decision = 'want', decided_at = excluded.decided_at, prep = 'ready', prep_started = now(), prep_done = now() returning id", [u.user_id, key, String(n)]);
      const [ats, board, job_id] = key.split(":");
      const form = ats === "workday" ? null : { ats, board, job_id, apply_url: "https://boards.example.com/form", read_at: new Date().toISOString(), questions: QUESTIONS };
      await pg.query("insert into packs (card_id, user_id, mode, resume, form) values ($1, $2, 'agent', $3::jsonb, $4::jsonb)", [c.id, u.user_id, JSON.stringify(resume), form && JSON.stringify(form)]);
      if (form) await pg.query("insert into form_drafts (card_id, user_id, state, answers, done_at) values ($1, $2, 'done', $3::jsonb, now()) on conflict (card_id) do update set state = 'done', answers = excluded.answers, error = null",
        [c.id, u.user_id, JSON.stringify([{ id: "team", answer: "Retail Analytics", fact_ids: [] }, { id: "why", answer: "I enjoy turning sales data into reports.", fact_ids: [] }])]);
    }
    await pg.close();
  }
  await start();

  await t.test("not chosen yet: form filling, and the pages say so", async () => {
    // DEC-017: "what you let it do" and the standard answers live on the settings page; the F-1 question stays in the profile
    const s = await html("/settings");
    const p = s + await html("/profile");
    assert.match(s, /id="apply-auth"/);
    assert.match(p, /id="apply-style"/, "an old link still lands there");
    assert.match(p, /生成材料并填表[\s\S]{0,120}还没选，先按这个/);
    assert.match(p, /两档都由你自己点 Submit/);
    assert.match(p, /有些招聘系统在你点 Submit 之前就会收到这个文件/);
    assert.match(p, /id="form-answers"[\s\S]*data-voluntary="gender"/);
    assert.equal((p.match(/data-voluntary="/g) ?? []).length, 6, "gender, race, Hispanic, veteran, disability, LGBTQ+");
    assert.match(p, /自愿回答的题除外/);
    const e = await html("/settings", "en") + await html("/profile", "en");
    for (const x of ["What you let it do", "Standard form answers", "Prefer not to say", "With either one, you click Submit yourself."]) assert.ok(e.includes(x), x);
    const o = await html("/onboarding");
    assert.match(o, /生成材料并填表<\/span>\s*<span[^>]*>（还没选，先按这个）<\/span>[\s\S]*以后在「设置」里随时能改。/, "beside the level in force, as in the settings");
    assert.match(await html("/onboarding", "en"), /Prepare materials and fill forms<\/span>\s*<span[^>]*>\(not chosen yet; used for now\)/);
    // DEC-016: the sample student is on F-1 and has not said the CPT or OPT is approved, so the answer is blank, with the reason, and the profile asks
    assert.match(p, /你是 F-1 在读，还没确认 CPT 或 OPT 已批，请自己答这一题/);
    assert.match(p, /data-f1-work-notice/);
    assert.match(p, /id="f1-work"[\s\S]*你的 CPT 或 OPT 已经批下来了吗[\s\S]*已批[\s\S]*还没批[\s\S]*不确定[\s\S]*USCIS 批下来、到 EAD 上的开始日期才算。拿不准就选不确定，并问学校的国际学生办公室。/);
    assert.match(e, /You are on F-1 and have not confirmed that your CPT or OPT is approved: please answer this one yourself/);
    assert.match(e, /Has your CPT or OPT been approved\?[\s\S]*Approved[\s\S]*Not yet[\s\S]*Not sure[\s\S]*ask your school(?:'|&#x27;)s international student office\./);
    const list = await html("/apply");
    assert.match(list, /data-by="account"[^>]*>要注册账号/);
  });

  await t.test("the question list: yellow from the profile, red for the user, grey when it may stay empty", async () => {
    const id = (await html("/apply")).match(/href="\/apply\/(\d+)"[\s\S]{0,400}Lumenfield/)[1];
    const p = await html(`/apply/${id}`);
    // these resumes are from before a line had a heading: the page and the PDF do without
    const shown = p.replace(/<script[\s\S]*?<\/script>/g, "");
    assert.match(shown, /<li>Built weekly sales reports in SQL/);
    assert.doesNotMatch(shown, /undefined/);
    const pdf = await ask(`${base}/api/cards/${id}/pdf`);
    assert.deepEqual([pdf.status, pdf.headers.get("content-type")], [200, "application/pdf"]);
    assert.equal((p.match(/data-check="legal"/g) ?? []).length, 1, "sponsorship only: the F-1 student's work authorization is red until the CPT or OPT is said to be approved");
    assert.equal((p.match(/data-check="voluntary"/g) ?? []).length, 1, "gender only: the other two have no matching option");
    // "ever worked for this company" is worked out from the facts (No, yellow): two are left in red
    assert.match(p, /标红的 2 项要你自己答，标黄的 5 项已替你答好，请核对。/);
    assert.match(p, /<div data-check="facts"[\s\S]*?ever worked for this company[\s\S]*?你的事实里没有在这家公司工作（包括实习和合同工）的记录，所以按「没在这里工作过」填。/);
    assert.match(p, /你是 F-1 在读，还没确认 CPT 或 OPT 已批，请自己答这一题/);
    // what the AI chose: yellow too, in its own words, with no link to the profile (nothing there changes it) and no second remark
    const rowOf = (h, kind) => h.match(new RegExp(`<div data-check="${kind}"[\\s\\S]*?(?:请核对。|please check\\.)[\\s\\S]*?</p>`))?.[0] ?? "";
    const ai = rowOf(p, "ai");
    assert.match(ai, /Which team interests you most\?[\s\S]*Retail Analytics[\s\S]*AI 代选的，请核对。/);
    assert.doesNotMatch(ai, /在档案里改|在设置里改|#form-answers|提交前看一眼/);
    assert.match(rowOf(p, "legal"), /按你的档案填的，请核对。[\s\S]*href="\/profile#conditions"[^>]*>在档案里改 →/);
    assert.match(p, /这题必填，但选项里没有和你档案对得上的，请你自己选。/);
    // what the AI wrote, not chose: says so, and once only
    const written = (h) => h.match(/<div data-check="ai"(?:(?!<div data-check)[\s\S])*?Why are you interested(?:(?!<div data-check)[\s\S])*?(?:请核对。|please check\.)[\s\S]*?<\/p>/)?.[0] ?? "";
    assert.match(written(p), /I enjoy turning sales data into reports\.[\s\S]*AI 写的，请核对。/);
    assert.doesNotMatch(written(p), /代选|提交前看一眼|在档案里改/);
    const e = await html(`/apply/${id}`, "en");
    assert.match(written(e), /Written by your AI, please check\./);
    assert.doesNotMatch(written(e), /Answered by AI|Chosen by/);
    assert.match(e, /2 in red are yours to answer\. 5 in yellow are answered for you: please check them\./);
    assert.match(rowOf(e, "ai"), /Chosen by your AI, please check\./);
  });

  await t.test("materials only: one job after another, nothing for the extension", async () => {
    // the blue button is the one that works: the extension's with "fill", the link with "materials" (why is said when the other is
    // pressed: the browser tests below)
    const looks = (h, id) => { const row = h.match(new RegExp(`data-ready-row="${id}"[\\s\\S]*?data-auto="${id}"[^>]*>`))[0]; return [/<a data-posting[^>]*>/, /<button[^>]*data-auto[^>]*>/].map((re) => /bg-blue-700/.test(row.match(re)[0])); };
    const before = await html("/apply");
    const id = before.match(/href="\/apply\/(\d+)"[\s\S]{0,400}Lumenfield/)[1];
    assert.deepEqual(looks(before, id), [false, true], "fill: 自动申请 is the main button");
    await allow("materials");
    const list = await html("/apply");
    assert.match(list, /data-one-by-one/);
    assert.deepEqual(looks(list, id), [true, false], "materials only: 打开链接 is");
    assert.doesNotMatch(list, /data-start-batch|data-by="other"/);
    const p = await html(`/apply/${id}`);
    assert.match(p, /data-posting[^>]*bg-blue-700[^>]*>打开链接 ↗/);
    assert.match(p, /Which team interests you most\?[\s\S]*Retail Analytics/, "the answers to copy are on the page");
    assert.equal((await ask(`${base}/api/cards/${id}/handoff`)).status, 403);
    await allow("fill");
  });

  await t.test("in a browser, with a pretend extension", { skip: chromium ? false : "playwright is not installed" }, async (tb) => {
    // no real keychain is touched, and no name but this computer's resolves
    const browser = await chromium.launch({ headless: true, args: ["--use-mock-keychain", "--password-store=basic", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1"] });
    tb.after(() => browser.close());
    const open = async (o = {}) => {
      const ctx = await browser.newContext({ viewport: { width: o.width ?? 1200, height: 900 }, reducedMotion: "reduce" });
      await ctx.addCookies([{ name: "lang", value: o.lang ?? "zh", url: base }]);
      // nothing outside this server is ever reached
      await ctx.route((u) => u.hostname !== "127.0.0.1", (r) => r.abort());
      if (o.ext !== null) await ctx.addInitScript(pretendExtension, o.ext ?? "0.4.0");
      const page = await ctx.newPage();
      page.setDefaultTimeout(20_000);
      const errors = [];
      page.on("pageerror", (x) => errors.push(String(x)));
      return { ctx, page, errors };
    };
    const shot = async (page, name) => {
      if (!SHOTS) return;
      fs.mkdirSync(SHOTS, { recursive: true });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.addStyleTag({ content: "nextjs-portal{display:none}" });
      await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: true });
    };
    const fits = async (page, where) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${where}: nothing sticks out on a phone`);
    const sent = (page, type) => page.evaluate((x) => window.__sent.filter((m) => m.type === x), type);

    // an extension that can queue (0.5.0): all of them are handed over at once, the five that fit first; what it has no room for waits, and is added when a place is free
    await tb.test("0.5.0: five first, the others one by one; the one with no room waits in the queue and goes in when one is sent", async () => {
      const { page: q, ctx: c, errors: errs } = await open({ ext: "0.5.0" });
      await q.goto(`${base}/apply`);
      await q.locator("[data-start-batch]:enabled").waitFor();
      assert.equal(await q.locator("[data-start-batch]").innerText(), "开始自动申请（共 6 份）");
      assert.equal(await q.locator("[data-start-note]").innerText(), "插件能填的全部排上队；浏览器里一次开 5 张表，你投完或关掉一张，下一张会在后台标签页打开。");
      await q.evaluate(() => { window.__cap = 5; });   // the extension has room for five
      await q.locator("[data-start-batch]").click();
      await q.locator("[data-batch-queued]").waitFor();
      const starts = await sent(q, "batch-start");
      assert.equal(starts.length, 1);
      assert.equal(starts[0].payload.packs.length, 5, "the first five at once");
      const adds = await sent(q, "batch-add");
      assert.equal(adds.length >= 1 && adds[0].payload.packs.length, 1, "the others one at a time");
      assert.equal(await q.locator("[data-batch-row]").count(), 5);
      assert.equal(await q.locator("[data-batch-queued]").innerText(), "还有 1 份等前面投完再排上，这一页开着就会接着排");
      assert.match(await q.locator("[data-batch] h2").innerText(), /已提交 0 \/ 6/, "the whole batch, not five");
      assert.deepEqual(await q.evaluate(() => JSON.parse(sessionStorage.getItem("oj-apply-queue"))), [adds[0].payload.packs[0].card_id]);
      // one is sent: there is room, so the waiting one goes in without a click
      const ids = await q.locator("[data-batch-row]").evaluateAll((x) => x.map((e) => Number(e.dataset.batchRow)));
      await q.evaluate((id) => window.__push({ [id]: { state: "submitted" } }), ids[0]);
      await q.waitForFunction(() => document.querySelectorAll("[data-batch-row]").length === 6);
      assert.equal(await q.locator("[data-batch-queued]").count(), 0);
      assert.equal(await q.evaluate(() => sessionStorage.getItem("oj-apply-queue")), null, "the queue is empty");
      assert.match(await q.locator("[data-batch] h2").innerText(), /已提交 1 \/ 6/);
      assert.deepEqual(errs, []);
      await c.close();
    });
    await tb.test("an extension before 0.5.0: the first five only, and the way to update it", async () => {
      const { page: q, ctx: c } = await open({ ext: "0.4.0" });
      await q.goto(`${base}/apply`);
      await q.locator("[data-start-batch]:enabled").waitFor();
      assert.equal(await q.locator("[data-start-batch]").innerText(), "一次打开前 5 份（共 6 份）");
      assert.match(await q.locator("[data-start-note]").innerText(), /chrome:\/\/extensions.*Open JobHunt.*刷新按钮/);
      await q.locator("[data-start-batch]").click();
      await q.locator("[data-batch]").waitFor();
      assert.equal((await sent(q, "batch-add")).length, 0, "no batch-add to an extension that does not know it");
      assert.equal(await q.locator("[data-batch-row]").count(), 5);
      await c.close();
    });

    // the start button, then the batch
    const { page, errors, ctx } = await open();
    await page.goto(`${base}/apply`);
    const startBtn = page.locator("[data-start-batch]");
    await startBtn.and(page.locator(":enabled")).waitFor();
    assert.equal(await startBtn.innerText(), "一次打开前 5 份（共 6 份）");
    // the seventh is not one of them: its own row says what it needs
    assert.match(await page.locator("#ready-title").innerText(), /写好了，可以投（7）/);
    assert.match(await page.locator("[data-ready-row]").filter({ hasText: "Beacon Foods" }).innerText(), /要注册账号/);
    assert.match(await page.locator("main, body").first().innerText(), /【自动申请】由插件填表、附上定制简历，Submit 你自己点。/);
    assert.equal((await sent(page, "batch-start")).length + (await sent(page, "handoff")).length, 0, "nothing is handed over before the click");
    await shot(page, "apply-start-zh");
    await startBtn.click();
    await page.locator("[data-batch]").waitFor();
    const [m] = await sent(page, "batch-start");
    assert.equal(m.payload.packs.length, 5, "five packs in one message");
    const ids = m.payload.packs.map((p) => p.card_id);
    assert.deepEqual(await page.locator("[data-batch-row]").evaluateAll((x) => x.map((e) => Number(e.dataset.batchRow))), ids, "in the same order");
    assert.ok(m.payload.packs.every((p) => p.token && p.apply_url && p.questions.length), "whole packs");
    const row = (n) => page.locator(`[data-batch-row="${ids[n]}"]`);
    assert.match(await row(0).innerText(), /正在填…/);
    assert.doesNotMatch(await page.locator("[data-batch]").innerText(), /填好了/, "nothing is called filled before the extension says so");
    assert.equal(await page.locator(`[data-list-row="${ids[0]}"]`).count(), 0, "a job in the batch is not listed twice");
    // every form that was opened is remembered as opened (tomorrow's question needs it)
    await page.waitForTimeout(300);
    assert.equal((await sent(page, "batch-get")).length >= 1, true);

    await page.evaluate(([a, b, c, d, e]) => window.__push({ [a]: { state: "submitted" }, [b]: { state: "filled", filled: 14, left: 2, check: 4 }, [c]: { state: "on_focus" }, [d]: { state: "no_form" }, [e]: { state: "closed" } }), ids);
    await row(1).getByText("填好了，2 项要你处理").waitFor();
    assert.match(await page.locator("[data-batch] h2").innerText(), /已提交 1 \/ 5/);
    assert.match(await row(3).innerText(), /没找到申请表，岗位可能关了[\s\S]*切过去看看[\s\S]*自己填/);
    assert.match(await row(4).innerText(), /标签页关了，还没提交[\s\S]*重新打开/);
    await shot(page, "apply-batch-zh");
    await page.locator("[data-batch-continue]").click();
    await page.waitForFunction(() => window.__sent.some((x) => x.type === "batch-focus"));
    assert.equal((await sent(page, "batch-focus"))[0].payload.card_id, ids[1], "Continue goes to the first one not sent");

    // the extension missed one: the user says it was sent, and can take that back
    await row(2).locator('[data-act="mark"]').click();
    await row(2).getByText("已标为已投").waitFor();
    assert.match(await page.locator("[data-batch] h2").innerText(), /已提交 2 \/ 5/);
    await page.waitForFunction(() => JSON.parse(sessionStorage.getItem("ext")).items.some((i) => i.marked));   // the extension has answered
    await page.waitForTimeout(300);
    assert.match(await row(2).innerText(), /已标为已投[\s\S]*撤销/, "still the user's own mark, with the way back");
    await shot(page, "apply-batch-marked-zh");
    await page.reload();
    await row(2).getByText("已标为已投").waitFor();
    assert.match(await page.locator("[data-batch] h2").innerText(), /已提交 2 \/ 5/);
    await row(2).locator('[data-act="undo"]').click();
    await row(2).getByText("切过去就会填").waitFor();

    // it keeps asking while the batch is open
    const before = (await sent(page, "batch-get")).length;
    await page.waitForTimeout(4500);
    assert.ok((await sent(page, "batch-get")).length >= before + 2, "asked again about every two seconds");

    // the job's own page, while its form is open in the batch
    await page.goto(`${base}/apply/${ids[1]}`);
    await page.locator("[data-in-batch]").waitFor();
    assert.equal(await page.locator("[data-submitted-next], [data-skip]").count(), 0, "one way on, not two");
    assert.equal((await sent(page, "handoff")).length, 0, "not handed over a second time");
    await shot(page, "job-in-batch-zh");

    // only this job's AI was stopped (card_stopped): its row stays and says so, offers its page, never a switch to its frozen tab
    await page.goto(`${base}/apply`);
    await page.locator("[data-batch]").waitFor();
    // the row offers "暂停" while its form is waiting or being filled: pressed, it pauses only this job's form filling (nothing else)
    // (the real guard here: the page follows the guard's own word on what is paused, so nothing is pretended about it)
    const stopRows = async (card) => (await (await ask(`${base}/api/guard/log?days=1`)).json()).items.filter((i) => i.action === "stop" && i.scope?.card === card).length;
    assert.equal(await row(2).locator('[data-act="pause"]').count(), 1, "a form being filled can be paused on its own");
    assert.equal(await row(2).locator('[data-act="resume"]').count(), 0, "nothing to resume yet");
    await row(2).locator('[data-act="pause"]').click();
    await page.locator("[data-batch-note]").waitFor();
    assert.match(await page.locator("[data-batch-note]").innerText(), /已暂停「.+ · .+」的填表（\d{1,2}:\d{2}）。已填的留在那张表上，没有提交，其他的表照填。要接着填：点这一行的「继续」.*「自动申请」/);
    // the row follows at once, whatever the extension has said (it has not been told yet): "paused", with "继续" in place of "暂停"
    await row(2).locator('[data-act="resume"]').waitFor();
    assert.equal(await row(2).locator('[data-act="pause"]').count(), 0, "paused: no second Pause to press");
    assert.match(await row(2).locator("[data-batch-text]").innerText(), /^! 已暂停，这张表没有提交$/);   // ("! " marks a row that needs a look)
    assert.equal(await stopRows(ids[2]), 1, "one line in the AI log");
    // paused from somewhere else too (another tab, the user's AI): the same job again changes nothing and writes nothing more
    assert.equal((await post("/api/guard/stop", { kind: "fill", card: ids[2] })).status, 200);
    assert.equal(await stopRows(ids[2]), 1, "pausing what is paused is not logged a second time");
    // the extension then reports what it did: its form is frozen
    await page.evaluate((id) => window.__push({ [id]: { state: "stopped", filled: 9 } }), ids[2]);
    await row(2).getByText("已暂停：已填的 9 项留在表上，没有提交").waitFor();
    assert.equal(await row(2).locator('[data-act="focus"], [data-act="look"], [data-act="reopen"], [data-act="pause"]').count(), 0);
    assert.equal(await row(2).locator('[data-act="job"]').getAttribute("href"), `/apply/${ids[2]}`);
    assert.equal(await row(2).locator('[data-act="mark"]').count(), 1);
    assert.match(await page.locator("[data-batch] h2").innerText(), /已提交 1 \/ 5/, "not counted as submitted");
    assert.equal(await page.locator("[data-batch-continue]").count(), 1, "the rest goes on");
    assert.match(await page.locator("[data-batch-continue]").innerText(), /^下一份：/, "not 'Continue', that word is Resume's");
    assert.doesNotMatch(await page.locator("[data-batch-continue]").innerText(), new RegExp(await row(2).locator("p").first().innerText()), "and never to the paused one");
    await shot(page, "apply-batch-stopped-zh");
    // its own page: paused, with its one way back; "自动申请" stays, nothing is handed over by itself
    await page.goto(`${base}/apply/${ids[2]}`);
    await page.locator("[data-fill-paused]").waitFor();
    // the guard's word (paused) can come before the extension's answer (how many were filled): the count joins the line a moment later
    await page.locator("[data-fill-paused]").getByText("已填的 9 项留在原来的标签页").waitFor();
    assert.equal(await page.locator("[data-in-batch], [data-by-hand], [data-pause-fill], [data-batch-stopped]").count(), 0, "no Pause to press again, no second note");
    assert.equal(await page.locator("[data-auto]").count(), 1);
    assert.match(await page.locator("[data-fill-paused]").innerText(), /已暂停「.*」的填表。已填的 9 项留在原来的标签页，没有提交。要接着填：点「继续」，再点「自动申请」[\s\S]*继续$/);
    assert.equal((await sent(page, "handoff")).length, 0, "not handed over by itself");
    await shot(page, "job-stopped-zh");
    // it can be resumed from here; the page then says where it goes on (and nothing else about the pause)
    await page.locator("[data-resume-fill]").click();
    await page.locator("[data-fill-news]").waitFor();
    assert.equal(await page.locator("[data-fill-paused], [data-batch-stopped]").count(), 0, "one note at a time");
    assert.match(await page.locator("[data-fill-news]").innerText(), /已继续「.*」的填表。原来那张表不会自己接着填/);
    // another look later: the pause is off, the extension still calls its form stopped: said as what it is now
    await page.goto(`${base}/apply/${ids[2]}`);
    await page.locator("[data-batch-stopped]").waitFor();
    assert.match(await page.locator("[data-batch-stopped]").innerText(), /已填的 9 项留在原来的标签页，没有提交。现在填表已经可以继续，但那张表不会自己接着填：点「自动申请」/);
    assert.equal(await page.locator("[data-fill-paused]").count(), 0);
    // back on the list: the row follows (resumed: "继续" is gone, nothing says "paused" any more)
    await page.goto(`${base}/apply`);
    await row(2).getByText(/填表已继续，但这张表不会自己接着填（已填的 9 项留在原来的表上，没有提交）/).waitFor();
    assert.equal(await row(2).locator('[data-act="resume"], [data-act="pause"]').count(), 0);
    // paused again from the row, and resumed from the row: the earlier note goes, only the latest is there, and each is logged once
    await page.evaluate((id) => window.__push({ [id]: { state: "filled", filled: 9 } }), ids[2]);
    await row(2).locator('[data-act="pause"]').click();
    await row(2).locator('[data-act="resume"]').waitFor();
    assert.equal(await page.locator("[data-batch-note]").count(), 1);
    assert.match(await page.locator("[data-batch-note]").innerText(), /^已暂停「/);
    assert.equal(await stopRows(ids[2]), 2, "a pause after a resume is a new one");
    // (a filled form that was paused: its row is paused too, though the extension still says filled)
    assert.match(await row(2).locator("[data-batch-text]").innerText(), /^! 已暂停：已填的 9 项/);
    await row(2).locator('[data-act="resume"]').click();
    await row(2).locator('[data-act="pause"]').waitFor();   // (the pretend extension still says "filled": the row reads as before the pause)
    assert.equal(await row(2).locator('[data-act="resume"]').count(), 0);
    await page.locator("[data-batch-note]").getByText(/^已继续「/).waitFor();
    assert.equal(await page.locator("[data-batch-note]").count(), 1, "the pause note is gone, the resume note is there");
    assert.doesNotMatch(await page.locator("[data-batch-note]").innerText(), /已暂停「/);
    // a pause made elsewhere while the resume note is up takes that note away (the row says paused)
    assert.equal((await post("/api/guard/stop", { kind: "fill", card: ids[2] })).status, 200);
    await row(2).locator('[data-act="resume"]').waitFor();
    assert.equal(await page.locator("[data-batch-note]").count(), 0, "the old 'resumed' is not said while it is paused again");
    // and it is resumed from the yellow bar: the row follows, with no "paused" note left on the page
    await page.locator("[data-stopped-jobs-toggle]").click();
    await page.locator(`[data-resume-item="fill:${ids[2]}"]`).click();
    await page.locator("[data-resumed-fill]").waitFor();
    await row(2).locator('[data-act="pause"]').waitFor();
    assert.equal(await row(2).locator('[data-act="resume"]').count(), 0);
    assert.equal(await page.locator("[data-batch-note]").count(), 0);
    await page.evaluate((id) => window.__push({ [id]: { state: "stopped", filled: 9 } }), ids[2]);

    // English, on a phone
    await ctx.addCookies([{ name: "lang", value: "en", url: base }]);
    await page.goto(`${base}/apply`);
    await page.locator("[data-batch]").waitFor();
    // until the page has read the pause state the row uses the past tense ("was paused"), true either way: wait for it
    await row(2).getByText(/Resumed, but this form/).waitFor();
    assert.match(await row(2).innerText(), /Resumed, but this form does not go on by itself \(the 9 filled in stay on the old form, not submitted\)[\s\S]*See materials →/);
    await shot(page, "apply-batch-en");
    await page.setViewportSize({ width: 375, height: 800 });
    await fits(page, "the batch");
    await shot(page, "apply-batch-en-375");
    await ctx.addCookies([{ name: "lang", value: "zh", url: base }]);
    await page.reload();
    await page.locator("[data-batch]").waitFor();
    await fits(page, "the batch");
    await shot(page, "apply-batch-zh-375");

    // a form the extension could not fill: the job's page is the way to do it by hand, and never sends the user back to that tab
    for (const [n, state] of [[4, "closed"], [3, "timeout"], [3, "no_form"]]) {
      await page.evaluate(([id, s]) => window.__push({ [id]: { state: s } }), [ids[n], state]);
      await page.goto(`${base}/apply/${ids[n]}`);
      await page.locator("[data-by-hand]").waitFor();
      await page.waitForTimeout(500);
      assert.equal(await page.locator("[data-in-batch]").count(), 0, state);
      assert.match(await page.locator("[data-posting]").getAttribute("href"), /^https:\/\/boards\.example\.com\//, "the posting itself");
      assert.equal(await page.locator("[data-posting]").count(), 1, "one way on");
      assert.equal(await page.locator("[data-auto]").count(), 0, "not offered to the extension again: it could not do this one");
      assert.match(await page.locator("[data-by-hand]").innerText(), state === "no_form" ? /没找到申请表/ : state === "timeout" ? /没填完/ : /标签页关了/);
      assert.equal((await sent(page, "handoff")).length, 0, "not handed over again");
      await fits(page, `by hand, ${state}`);
    }
    await shot(page, "job-by-hand-zh-375");
    await page.setViewportSize({ width: 1200, height: 900 });
    assert.ok((await page.locator("h1").boundingBox()).width > 350, "the buttons leave the job's title its room");
    await shot(page, "job-by-hand-zh");
    await ctx.addCookies([{ name: "lang", value: "en", url: base }]);
    await page.reload();
    await page.locator("[data-by-hand]").waitFor();
    await shot(page, "job-by-hand-en");
    await ctx.addCookies([{ name: "lang", value: "zh", url: base }]);
    await page.reload();
    // taken off the list: it leaves the batch card too
    await page.locator("[data-remove]").click();
    await page.waitForURL(`${base}/apply`);
    await page.locator("[data-batch]").waitFor();
    assert.equal(await row(3).count(), 0);
    assert.match(await page.locator("[data-batch] h2").innerText(), /已提交 1 \/ 4/);
    await page.setViewportSize({ width: 375, height: 800 });

    // all sent: what is left can be opened next
    const all = (patch) => page.evaluate(([x, p]) => window.__push(Object.fromEntries(x.map((i) => [i, p]))), [ids, patch]);
    await all({ state: "submitted" });
    await page.getByText("这批 4 份都投了。").waitFor();
    assert.equal(await page.locator("[data-batch-more]").innerText(), "接着自动申请（共 1 份）→");
    assert.equal(await page.locator("[data-batch-continue]").count(), 0);
    // only one without a form is left: no Continue to that dead page, the way on is in its row, and the main button ends the batch
    await page.evaluate((id) => window.__push({ [id]: { state: "no_form" } }), ids[1]);
    await page.getByText("剩下 1 份没找到申请表").waitFor();
    assert.equal(await page.locator("[data-batch-continue]").count(), 0);
    assert.equal(await page.locator("[data-batch-end]").count(), 1, "one button to end it");
    assert.equal(await page.locator("[data-batch-end]").evaluate((b) => b.classList.contains("bg-blue-700")), true);
    assert.equal(await row(1).locator("a").innerText(), "自己填 →");
    await fits(page, "only one without a form left");
    await shot(page, "apply-only-no-form-zh-375");
    await page.setViewportSize({ width: 1200, height: 900 });
    await shot(page, "apply-only-no-form-zh");
    await ctx.addCookies([{ name: "lang", value: "en", url: base }]);
    await page.reload();
    await page.getByText("1 left without a form").waitFor();
    await shot(page, "apply-only-no-form-en");
    await ctx.addCookies([{ name: "lang", value: "zh", url: base }]);
    await page.reload();
    await page.evaluate((id) => window.__push({ [id]: { state: "closed" } }), ids[1]);
    await page.getByText("剩下 1 份的标签页关了").waitFor();
    assert.equal(await page.locator("[data-batch-continue]").count(), 0);
    assert.equal(await row(1).locator('[data-act="reopen"]').count(), 1);
    await all({ state: "filled", filled: 9 });
    await page.locator("[data-batch-continue]").waitFor();

    // ending it: the card goes, the jobs are back in the list
    await page.locator("[data-batch-end]").click();
    await page.getByText("已结束。打开的标签页不会关。").waitFor();
    assert.equal(await page.locator("[data-batch]").count(), 0);
    assert.equal(await page.locator(`[data-list-row="${ids[1]}"]`).count(), 1);
    const quiet = (await sent(page, "batch-get")).length;
    await page.waitForTimeout(2500);
    assert.equal((await sent(page, "batch-get")).length, quiet, "no batch: it stops asking");

    // the settings page: taking form filling back tells the extension at once
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto(`${base}/settings`);
    // the section starts closed, its title already says what is allowed; opened by the user, it stays open (the reloads below)
    assert.equal(await page.locator("#apply-auth").evaluate((d) => d.open), false);
    assert.match(await page.locator("#apply-auth > summary").innerText(), /投递授权[\s\S]*生成材料并填表/);
    await page.locator("#apply-auth > summary").click();
    await page.locator("#form-answers > summary").click();
    await shot(page, "profile-fill-zh");
    await page.locator('input[name="apply_auth"][value="materials"]').click();
    await page.getByText("已保存。插件不再填新的表。").waitFor();
    assert.equal((await sent(page, "revoke")).length, 1);
    await page.reload();
    assert.ok(await page.locator('input[name="apply_auth"][value="materials"]').isChecked(), "saved");
    assert.equal(await page.getByText("还没选，先按这个").count(), 0);
    // a voluntary answer is saved as soon as it is picked
    await page.locator('[data-voluntary="gender"]').selectOption("female");
    await page.getByText("已保存。之后打开的申请表用新的答案。").waitFor();
    await page.reload();
    assert.equal(await page.locator('[data-voluntary="gender"]').inputValue(), "female");
    await page.locator("[data-apply-auth] details summary").click();
    await shot(page, "profile-materials-open-zh");
    // a save that fails puts the earlier answer back and says so
    await page.route("**/api/profile", (r) => r.fulfill({ status: 400, contentType: "application/json", body: '{"error":"bad_voluntary"}' }));
    await page.locator('[data-voluntary="race"]').selectOption("asian");
    await page.getByText("自愿题的答案没存上，请重新选一次。").waitFor();
    assert.equal(await page.locator('[data-voluntary="race"]').inputValue(), "decline");
    await page.unroute("**/api/profile");

    // materials only, with the extension there: no batch, no hand-over; the reason, with the way to change it, once it is asked for
    await page.goto(`${base}/apply`);
    await page.locator(`[data-auto="${ids[1]}"]`).click();
    await page.locator('[data-stop="materials"] a[href="/settings#apply-auth"]').waitFor();
    assert.match(await page.locator("[data-stop]").innerText(), /你选的是「只生成材料」，所以插件不填表。[\s\S]*改授权 →[\s\S]*打开链接，自己填/);
    assert.equal(await page.locator("[data-start-batch]").count(), 0);
    assert.equal((await sent(page, "handoff")).length, 0);
    await shot(page, "apply-materials-zh");
    await page.goto(`${base}/apply/${ids[1]}?q=1`);
    await page.locator("[data-auto]").click();
    await page.locator('[data-stop="materials"]').waitFor();
    await page.waitForTimeout(800);
    assert.equal((await sent(page, "handoff")).length, 0);
    assert.equal(ctx.pages().length, 1, "no form was opened");
    await shot(page, "job-materials-zh");
    await page.setViewportSize({ width: 375, height: 800 });
    await fits(page, "a job");
    await shot(page, "job-materials-zh-375");
    for (const [p, name] of [["/profile", "profile"], ["/settings", "settings"], ["/library", "library"], ["/onboarding", "onboarding"], ["/apply", "apply-materials"]]) {
      await page.goto(`${base}${p}`);
      await fits(page, p);
      await shot(page, `${name}-zh-375`);
    }
    await page.setViewportSize({ width: 1200, height: 900 });
    await page.goto(`${base}/onboarding`);
    await shot(page, "onboarding-zh");
    assert.deepEqual(errors, [], "no script error on the way");
    await ctx.close();

    // the choice was taken back in another tab after this page was opened: the server refuses, and the page says why
    await allow("fill");
    {
      const { page: q, ctx: c } = await open();
      await q.goto(`${base}/apply`);
      await q.locator("[data-start-batch]:enabled").waitFor();
      await allow("materials");
      await q.locator("[data-start-batch]").click();
      await q.locator('[data-batch-note] a[href="/settings#apply-auth"]').waitFor();
      assert.match(await q.locator("[data-batch-note]").innerText(), /你的授权是「只生成材料」/);
      assert.equal((await sent(q, "batch-start")).length, 0);
      await tb.test("taken back while a batch was asked for: said once on the list, with one link", async () => {
        await q.locator("[data-start-batch]").waitFor({ state: "detached" });   // the list has been drawn again under the new choice
        assert.equal(await q.locator("[data-one-by-one]").count(), 1, "one at a time is still there");
        assert.equal((await q.locator("main, body").first().innerText()).split("你的授权是「只生成材料」").length - 1, 1);
        assert.equal(await q.locator('a[href="/settings#apply-auth"]').count(), 1);
        await shot(q, "apply-revoked-once-zh");
      });
      await allow("fill");
      await c.close();
    }
    // the same on a job's own page that was left open: it must not go on promising that the extension will fill the form
    const openJob = async (lang) => {
      await allow("fill");
      const x = await open({ lang });
      await x.page.goto(`${base}/apply/${ids[1]}`);
      await x.page.waitForFunction(() => window.__sent.some((m) => m.type === "batch-get"));   // the page's script is running and knows the extension
      assert.equal((await sent(x.page, "handoff")).length, 0, "opening the page hands nothing over");
      return x;
    };
    // "自动申请" hands over and opens the form; "打开链接" opens the posting, with nothing for the extension
    const auto = (q) => q.locator("[data-auto]"), posting = (q) => q.locator("[data-posting]");
    const stopped = (q, why) => q.locator(`[data-stop="${why}"]`).waitFor({ timeout: 6000 });
    /** The page is drawn as for this choice: the blue button is the one that works. */
    const drawnFor = (q, auth) => q.locator(auth === "fill" ? "[data-auto].bg-blue-700" : "[data-posting].bg-blue-700").waitFor({ timeout: 6000 });
    const until = async (f) => { for (let i = 0; !f(); i++) { if (i >= 60) assert.fail(`not in 6 seconds: ${f}`); await sleep(100); } };
    const opens = async (c, link, o) => {
      // (diagnosis: how long each handoff took, and what the page said if no tab opened)
      const q = link.page(), took = [];
      const t0 = new Map(), onReq = (r) => { if (r.url().includes("/handoff")) t0.set(r, Date.now()); }, onDone = (r) => { if (t0.has(r)) took.push(`${new URL(r.url()).pathname} ${Date.now() - t0.get(r)} ms`); };
      const onFail = (r) => { if (t0.has(r)) took.push(`${new URL(r.url()).pathname} failed after ${Date.now() - t0.get(r)} ms`); };
      q.on("request", onReq); q.on("requestfinished", onDone); q.on("requestfailed", onFail);
      try {
        const [form] = await Promise.all([c.waitForEvent("page", { timeout: 15000 }), link.click(o)]);
        return form;
      } catch (e) {
        const said = await q.locator("[data-stop]").first().getAttribute("data-stop").catch(() => null);
        throw new Error(`${e.message}; handoff: ${took.join(", ") || "none"}; the page says: ${said}`);
      } finally { q.off("request", onReq); q.off("requestfinished", onDone); q.off("requestfailed", onFail); }
    };   // 15 s: a busy CI machine once took longer than 6
    // OJ_UI_REPEAT=10 runs these ten times: they are about what is shown in the short time before an answer comes
    for (const how of Array.from({ length: Number(process.env.OJ_UI_REPEAT || 1) }, () => ["focus", "visibilitychange"]).flat()) await tb.test(`taken back in another tab, then this page comes back (${how})`, async () => {
      const { page: q, ctx: c } = await openJob("zh");
      const back = () => q.evaluate((x) => (x === "focus" ? window : document).dispatchEvent(new Event(x)), how);   // without a window the browser sends neither by itself
      try {
        await (await opens(c, auto(q))).close();
        assert.equal((await sent(q, "handoff")).length, 1, "the click handed it over");
        await allow("materials");
        await back();
        await drawnFor(q, "materials");
        assert.ok((await sent(q, "revoke")).length >= 1, "what the extension held is gone");
        await auto(q).click();
        await stopped(q, "materials");
        assert.match(await q.locator("[data-stop]").innerText(), /你选的是「只生成材料」[\s\S]*改授权 →/);
        assert.equal(await q.locator('a[href="/settings#apply-auth"]').count(), 1);
        assert.equal((await sent(q, "handoff")).length, 1, "and nothing more was handed over");
        assert.equal(c.pages().length, 1, "no form was opened");
        await shot(q, `job-taken-back-${how}-zh`);
        // allowed again: the click hands over again
        await allow("fill");
        await back();
        await drawnFor(q, "fill");
        await (await opens(c, auto(q))).close();
        assert.equal((await sent(q, "handoff")).length, 2);
        assert.equal(await q.locator("[data-stop]").count(), 0);
      } finally { await c.close(); }
    });
    // an explanation that is open must not go on saying what is no longer so
    await tb.test("allowed again while the page says why it did not fill: the sentence goes when the user comes back", async () => {
      const { page: q, ctx: c } = await openJob("zh");
      try {
        await allow("materials");
        await auto(q).click();
        await stopped(q, "materials");
        await allow("fill");
        await q.evaluate(() => window.dispatchEvent(new Event("focus")));
        await drawnFor(q, "fill");
        await q.waitForTimeout(500);
        assert.equal(await q.locator('[data-stop="materials"]').count(), 0);
      } finally { await c.close(); }
    });
    // allowed again somewhere else, and this page is used as it is, without a reload. start: how the page came to say "not allowed"
    const starts = {
      "opened while not allowed": async () => {
        await allow("materials");
        const x = await open();
        await x.page.goto(`${base}/apply/${ids[1]}`);
        await drawnFor(x.page, "materials");
        await x.page.waitForFunction(() => window.__sent.some((m) => m.type === "revoke"));   // its script is running
        await x.page.waitForTimeout(500);
        return x;
      },
      "stopped once": async () => {
        const x = await openJob("zh");
        await allow("materials");
        await auto(x.page).click();
        await stopped(x.page, "materials");
        await drawnFor(x.page, "materials");
        return x;
      },
    };
    const held = async (q) => { const m = await q.evaluate(() => window.__sent); return m.findLastIndex((x) => x.type === "handoff") > m.findLastIndex((x) => x.type === "revoke"); };
    for (const [name, begin] of Object.entries(starts)) {
      await tb.test(`${name}, then allowed again: 自动申请 hands over before the form opens, and the page is as before`, async () => {
        const { page: q, ctx: c } = await begin();
        try {
          await allow("fill");
          let before = null;   // was the pack with the extension when the form opened?
          c.once("page", () => { before = held(q); });
          const form = await opens(c, auto(q));
          assert.equal(await before, true, "the extension has the pack when the form opens");
          await drawnFor(q, "fill");
          assert.equal(await auto(q).innerText(), "自动申请");
          assert.equal(await q.locator("[data-stop]").count(), 0);
          await q.waitForTimeout(500);
          assert.equal(c.pages().length, 2, "opened once");
          await form.close();
        } finally { await c.close(); }
      });
      for (const how of ["focus", "visibilitychange"]) await tb.test(`${name}, then allowed again and back to this page (${how}): 自动申请 is the main button again and hands over, not the coming back`, async () => {
        const { page: q, ctx: c } = await begin();
        try {
          await allow("fill");
          await q.evaluate((x) => (x === "focus" ? window : document).dispatchEvent(new Event(x)), how);
          await drawnFor(q, "fill");
          assert.equal((await sent(q, "handoff")).length, 0, "coming back hands nothing over");
          await (await opens(c, auto(q))).close();
          assert.equal(await held(q), true);
          assert.equal(await q.locator("[data-stop]").count(), 0);
        } finally { await c.close(); }
      });
      await tb.test(`${name}, and still not allowed, or no answer: no form for the extension; the posting opens by hand, with nothing for it`, async () => {
        const { page: q, ctx: c } = await begin();
        try {
          // the page asks the app first, and the box may already say "materials" from before (stopped once): wait for this question's
          // answer, not that box. While it is being asked a click on "打开链接" does nothing (the page is busy), so a click too early opened nothing.
          await Promise.all([q.waitForResponse((r) => r.url().includes("/api/cards/0/handoff"), { timeout: 15000 }), auto(q).click()]);
          await q.waitForFunction(() => !document.querySelector('[data-auto][aria-busy="true"]'));
          await stopped(q, "materials");
          const text = await q.locator("main, body").first().innerText();
          assert.equal(text.split("你选的是「只生成材料」").length - 1, 1, "the reason, once");
          assert.equal(await q.locator('a[href="/settings#apply-auth"]').count(), 1);
          assert.match(text, /打开链接，自己填/);
          await (await opens(c, q.locator("[data-stop]").getByText("打开链接，自己填"))).close();
          await (await opens(c, posting(q))).close();
          await q.route("**/api/cards/*/handoff", (r) => r.abort());
          await auto(q).click();
          await stopped(q, "materials");
          await q.waitForTimeout(500);
          assert.equal(c.pages().length, 1, "no answer: 自动申请 opens nothing");
          assert.equal((await sent(q, "handoff")).length, 0);
          assert.equal(await held(q), false);
        } finally { await c.close(); }
      });
    }
    await tb.test("opened while not allowed: the answers are there to copy, and 自动申请 says why it does not fill, with the way to change it", async () => {
      const { page: q, ctx: c } = await starts["opened while not allowed"]();
      try {
        assert.ok(await q.getByText("Which team interests you most?").isVisible());
        assert.ok(await q.getByRole("button", { name: /复制/ }).count() > 0, "with their copy buttons");
        await auto(q).click();
        await stopped(q, "materials");
        assert.match(await q.locator("[data-stop]").innerText(), /你选的是「只生成材料」，所以插件不填表。[\s\S]*改授权 →[\s\S]*打开链接，自己填/);
        assert.equal(await q.evaluate(() => document.activeElement.getAttribute("href")), "/settings#apply-auth", "the keyboard stands on the way on");
        await q.keyboard.press("Escape");
        await q.locator("[data-stop]").waitFor({ state: "detached" });
        assert.equal(await auto(q).evaluate((b) => b === document.activeElement), true, "and goes back to the button");
        await shot(q, "job-opened-not-allowed-zh");
        await c.addCookies([{ name: "lang", value: "en", url: base }]);
        await q.setViewportSize({ width: 375, height: 800 });
        await q.reload();
        await auto(q).click();
        await stopped(q, "materials");
        assert.match(await q.locator("[data-stop]").innerText(), /You chose "materials only", so the extension does not fill in forms\.[\s\S]*Change it →[\s\S]*Open link and fill it in myself/);
        await fits(q, "opened while not allowed");
        await shot(q, "job-opened-not-allowed-en-375");
      } finally { await c.close(); }
    });
    await tb.test("by hand, then taken back: the link opens with the old packs gone; allowed again, 自动申请 is back and hands over before the form opens", async () => {
      await allow("fill");
      const { page: q, ctx: c } = await open();
      try {
        await q.goto(`${base}/apply`);
        await q.locator("[data-start-batch]:enabled").click();
        await q.locator("[data-batch]").waitFor();
        await q.waitForTimeout(1500);
        await q.evaluate((id) => window.__push({ [id]: { state: "closed" } }), ids[1]);
        await q.goto(`${base}/apply/${ids[1]}`);
        const link = q.locator("[data-by-hand] [data-posting]");
        await link.waitFor();
        await allow("materials");
        let told = null;   // had the extension been told to drop its packs when the page opened?
        c.once("page", () => { told = q.evaluate(() => window.__sent.some((m) => m.type === "revoke")); });
        await (await opens(c, link)).close();
        assert.equal(await told, true);
        assert.equal((await sent(q, "handoff")).length, 0);
        await allow("fill");
        await q.evaluate(() => window.dispatchEvent(new Event("focus")));
        let before = null;
        await drawnFor(q, "fill");
        c.once("page", () => { before = held(q); });
        await (await opens(c, auto(q))).close();
        assert.equal(await before, true);
        assert.equal(await auto(q).innerText(), "自动申请");
      } finally { await c.close(); }
    });
    await allow("fill");
    await tb.test("with a slow server: the form opens only after the pack was handed over", async () => {
      const { page: q, ctx: c } = await openJob("zh");
      try {
        await q.route(`**/api/cards/${ids[1]}/handoff`, async (r) => { await new Promise((f) => setTimeout(f, 1500)); await r.continue(); });
        let before = null;
        c.once("page", () => { before = held(q); });
        await auto(q).click();
        await q.getByText("正在打开…").waitFor();
        assert.equal(c.pages().length, 1, "the pack is still on its way: nothing is open");
        assert.equal((await sent(q, "handoff")).length, 0);
        await auto(q).click();   // pressed again meanwhile: one form all the same
        await until(() => c.pages().length === 2);
        assert.equal(await before, true);
        await q.waitForTimeout(500);
        assert.equal((await sent(q, "handoff")).length, 1);
        assert.equal(c.pages().length, 2);
      } finally { await c.close(); }
    });
    // the first question after a start can take the app some seconds. The page asks once by itself when it opens (for no job)...
    for (const [where, at] of [["the job's page", `/apply/${ids[1]}`], ["the list", "/apply"]]) await tb.test(`opening ${where} wakes up the hand-over address once, and gives nothing to the extension`, async () => {
      const { page: q, ctx: c } = await open();
      try {
        const asked = [];
        q.on("request", (r) => { if (new URL(r.url()).pathname.endsWith("/handoff")) asked.push(new URL(r.url()).pathname); });
        await q.goto(`${base}${at}`);
        await q.waitForFunction(() => window.__sent.some((m) => m.type === "batch-get"));
        await q.waitForTimeout(500);
        assert.deepEqual(asked, ["/api/cards/0/handoff"]);
        assert.equal((await sent(q, "handoff")).length + (await sent(q, "batch-start")).length, 0);
        assert.equal(await q.locator("[data-stop], [data-batch-note]").count(), 0, "and says nothing");
      } finally { await c.close(); }
    });
    // ...and without that (it gets no answer here), an address that takes nearly three seconds still makes no false alarm
    for (const [name, press] of [["自动申请", auto], ["打开链接", posting]]) await tb.test(`not woken up, the first ${name} gets its answer after 2.7 seconds: it opens, and nothing says it could not be confirmed`, async () => {
      const { page: q, ctx: c } = await open();
      try {
        await q.route((u) => u.pathname === "/api/cards/0/handoff" && u.searchParams.has("warm"), (r) => r.abort());
        await q.route("**/api/cards/*/handoff", async (r) => { await new Promise((f) => setTimeout(f, 2700)); await r.continue().catch(() => {}); });
        // the extension takes half a second as well
        await q.addInitScript(() => {
          window.__mute = true;
          window.addEventListener("message", (e) => {
            if (e.data?.source === "jh-page" && e.data.type === "handoff") setTimeout(() => window.postMessage({ source: "jh-ext", type: "handoff-ok", ok: true, key: e.data.payload.key }, location.origin), 500);
          });
        });
        await q.goto(`${base}/apply/${ids[1]}`);
        await q.waitForFunction(() => window.__sent.some((m) => m.type === "batch-get"));
        await (await opens(c, press(q))).close();
        assert.equal(await q.locator("[data-stop]").count(), 0);
        assert.equal((await sent(q, "handoff")).length, name === "自动申请" ? 1 : 0);
      } finally { await c.close(); }
    });
    await tb.test("the server takes longer than the page waits: it says so, and hands nothing over afterwards", async () => {
      const { page: q, ctx: c } = await openJob("zh");
      try {
        await q.route(`**/api/cards/${ids[1]}/handoff`, async (r) => { await new Promise((f) => setTimeout(f, 4000)); await r.continue().catch(() => {}); });
        await auto(q).click();
        await stopped(q, "unsure");
        await q.waitForTimeout(2500);
        assert.equal(c.pages().length, 1, "no form was opened");
        assert.equal((await sent(q, "handoff")).length, 0, "and the extension got nothing");
      } finally { await c.close(); }
    });
    await tb.test("taken back in another tab, and 自动申请 is pressed at once: no empty form, the page says why", async () => {
      const { page: q, ctx: c } = await openJob("en");
      try {
        const clicks = [];
        q.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith(`/api/cards/${ids[1]}`)) clicks.push(r.postData()); });
        await allow("materials");
        await q.getByRole("button", { name: /^Auto-fill application/ }).click();
        await stopped(q, "materials");
        await q.waitForTimeout(500);
        assert.equal(c.pages().length, 1, "the form was not opened");
        assert.deepEqual(clicks, [], "and not counted as opened");
        await q.setViewportSize({ width: 375, height: 800 });
        await fits(q, "taken back");
        await shot(q, "job-taken-back-click-en-375");
        // knowing that, the user can still open the posting and fill the form in by hand
        await (await opens(c, q.locator("[data-stop]").getByText("Open link and fill it in myself"))).close();
        assert.equal((await sent(q, "handoff")).length, 0);
      } finally { await c.close(); }
    });
    await tb.test("allowed: each press of 自动申请 hands over, then opens the form, once", async () => {
      const { page: q, ctx: c } = await openJob("zh");
      try {
        const asked = [];
        await c.route((u) => u.hostname !== "127.0.0.1", (r) => { asked.push(r.request().url()); return r.abort(); });
        const form = await opens(c, auto(q));
        assert.equal((await sent(q, "handoff")).length, 1);
        const pack = (await sent(q, "handoff"))[0].payload;
        assert.equal(pack.card_id, ids[1], "this job's pack");
        await q.waitForTimeout(500);
        assert.equal(c.pages().length, 2);
        assert.equal(await form.evaluate(() => window.opener), null);
        assert.ok(pack.apply_url.startsWith("https://"));
        assert.equal(asked[0], pack.apply_url, "the form itself was opened");
        await form.close();
        await (await opens(c, auto(q))).close();
        assert.equal((await sent(q, "handoff")).length, 2, "pressed again: handed over again");
      } finally { await c.close(); }
    });
    for (const [where, at] of [["the job's page", `/apply/${ids[1]}`], ["the list", "/apply"]]) await tb.test(`打开链接 on ${where} opens the posting, and the extension gets nothing`, async () => {
      await allow("fill");
      const { page: q, ctx: c } = await open();
      try {
        await q.goto(`${base}${at}`);
        await q.waitForFunction(() => window.__sent.some((m) => m.type === "batch-get"));
        const link = where === "the list" ? q.locator(`[data-ready-row="${ids[1]}"] [data-posting]`) : posting(q);
        const href = await link.getAttribute("href"), clicks = [], asked = [];
        assert.match(href, /^https:\/\/boards\.example\.com\//);
        await c.route((u) => u.hostname !== "127.0.0.1", (r) => { asked.push(r.request().url()); return r.abort(); });
        q.on("request", (r) => { if (r.method() === "POST" && r.url().endsWith(`/api/cards/${ids[1]}`)) clicks.push(JSON.parse(r.postData()).action); });
        for (const button of ["left", "middle"]) {
          const form = await opens(c, link, { button });
          await until(() => asked.length > 0);
          assert.equal(asked.pop(), href, "the posting, not the form");
          await form.close();
        }
        await until(() => clicks.length === 2);
        assert.deepEqual(clicks, ["apply_click", "apply_click"], "remembered as opened");
        assert.equal((await sent(q, "handoff")).length + (await sent(q, "batch-start")).length, 0);
        assert.equal(await held(q), false);
      } finally { await c.close(); }
    });
    // taken back where this extension could not hear it (another browser): the page is the one to tell it, or the pack it
    // holds from before would still fill the form the user opens to do by hand
    for (const how of ["自动申请", "click", "middle click", "focus"]) await tb.test(`taken back in another browser (${how}): the extension's old pack is cleared before the form can open`, async () => {
      const { page: q, ctx: c } = await openJob("zh");
      const all = () => q.evaluate(() => window.__sent);
      try {
        await (await opens(c, auto(q))).close();
        assert.equal(await formStillGetsPack(await all()), true, "before: it holds the pack");
        await allow("materials");
        let then = null;   // what the extension had been told when the posting opened
        c.once("page", () => { then = all(); });
        if (how === "focus" || how === "自动申请") {
          if (how === "focus") await q.evaluate(() => window.dispatchEvent(new Event("focus")));
          else { await auto(q).click(); await stopped(q, "materials"); }
          await drawnFor(q, "materials");
          assert.equal(c.pages().length, 1, "no form opened yet");
          assert.ok((await sent(q, "revoke")).length >= 1, "the extension was told");
        }
        await (await opens(c, posting(q), { button: how === "middle click" ? "middle" : "left" })).close();
        assert.equal(await formStillGetsPack(await then), false, "the page opened by hand gets nothing");
      } finally { await c.close(); }
    });
    await tb.test("taken back in another browser, then a batch is asked for: the extension is told", async () => {
      await allow("fill");
      const { page: q, ctx: c } = await open();
      try {
        await q.goto(`${base}/apply`);
        await q.locator("[data-start-batch]:enabled").waitFor();
        // the page is not drawn again here (its refresh gets no answer): the refusal alone is enough
        await q.route((u) => u.searchParams.has("_rsc"), () => {});
        await allow("materials");
        await q.locator("[data-start-batch]").click();
        await q.locator("[data-batch-note]").waitFor();
        assert.equal((await sent(q, "revoke")).length, 1);
      } finally { await c.close(); }
    });
    for (const [name, answer] of [["no answer", () => {}], ["no connection", (r) => r.abort()], ["a server error", (r) => r.fulfill({ status: 500, body: "x" })]]) await tb.test(`what is allowed cannot be confirmed (${name}): the form is not opened, and other forms are left alone`, async () => {
      const { page: q, ctx: c } = await openJob("zh");
      try {
        await q.route("**/api/cards/*/handoff", answer);
        for (const press of [auto(q), posting(q)]) {
          await press.click();
          await stopped(q, "unsure");
          await q.getByText("没能确认你的授权，所以先没打开。").waitFor();
          await q.waitForTimeout(500);
          assert.equal(c.pages().length, 1, "not opened: the extension may still hold an old pack");
          assert.equal((await sent(q, "handoff")).length, 0);
          assert.equal((await sent(q, "revoke")).length, 0, "revoke would also stop a batch and every other open form");
          await q.keyboard.press("Escape");
          await q.locator("[data-stop]").waitFor({ state: "detached" });
        }
        if (name === "no answer") {
          await shot(q, "job-unsure-zh");
          await c.addCookies([{ name: "lang", value: "en", url: base }]);
          await q.reload();
          await q.setViewportSize({ width: 375, height: 800 });
          await q.waitForFunction(() => window.__sent.some((m) => m.type === "batch-get"));
          await auto(q).click();
          await stopped(q, "unsure");
          await q.getByText("Could not confirm what you allow, so it was not opened.").waitFor();
          await fits(q, "not confirmed");
          await shot(q, "job-unsure-en-375");
        } else { await auto(q).click(); await stopped(q, "unsure"); }
        // the answer comes again: "try again" hands over and opens the form
        await q.unroute("**/api/cards/*/handoff");
        await (await opens(c, q.locator("[data-stop] [data-main] button"))).close();
        assert.equal(await held(q), true);
        assert.equal(await q.locator("[data-stop]").count(), 0);
      } finally { await c.close(); }
    });
    // an open batch, when the permission was taken back in another browser or cannot be confirmed. The question is the
    // hand-over address for no job (0): the server looks at the permission first, then finds no such job
    assert.equal((await ask(`${base}/api/cards/0/handoff`)).status, 404, "allowed");
    assert.equal((await ask(`${base}/api/cards/0/handoff?warm=1`)).status, 204, "the page's warm-up is not an error in the console");
    await allow("materials");
    assert.equal((await ask(`${base}/api/cards/0/handoff`)).status, 403, "not allowed");
    const UNSURE = "没能确认你的授权，所以先不打开申请表。请刷新这一页再试。", DENIED = "你的授权是「只生成材料」";
    const times = async (q, s) => (await q.locator("main, body").first().innerText()).split(s).length - 1;
    const openBatch = async (o) => {
      await allow("fill");
      const x = await open(o);
      await x.page.goto(`${base}/apply`);
      await x.page.locator("[data-start-batch]:enabled").click();
      await x.page.locator("[data-batch]").waitFor();
      await x.page.waitForTimeout(1500);   // starting a batch draws the list again by itself: that must be over before anything is changed
      const said = await x.page.evaluate(() => window.__sent), list = said.find((m) => m.type === "batch-start").payload.packs.map((p) => p.card_id);
      await x.page.evaluate(([a, b]) => window.__push({ [a]: { state: "filled", filled: 9 }, [b]: { state: "closed" } }), list);
      await x.page.locator(`[data-batch-row="${list[1]}"] [data-act="reopen"]`).waitFor();
      return { ...x, q: x.page, c: x.ctx, said, list };
    };
    // (a failed check must not leave AI stopped, or a job paused, for the tests after it: the page lets everything go, as the user would)
    const letGo = (q) => q.evaluate(async () => {
      const resume = async (scope) => { const { token } = await (await fetch("/api/guard/token")).json(); await fetch("/api/guard/resume", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...scope, token }) }); };
      const s = await (await fetch("/api/guard/state")).json();
      if (s.stopped) await resume({});
      for (const i of s.stoppedItems ?? []) await resume({ kind: i.kind, card: i.card });
    }).catch(() => {});
    const silent = { "no answer": () => {}, "no connection": (r) => r.abort(), "a server error": (r) => r.fulfill({ status: 500, body: "x" }) };
    const buttons = { reopen: (l) => `[data-batch-row="${l[1]}"] [data-act="reopen"]`, focus: (l) => `[data-batch-row="${l[0]}"] [data-act="focus"]`, continue: () => "[data-batch-continue]" };
    for (const [name, at] of Object.entries(buttons)) {
      await tb.test(`batch, ${name}: taken back in another browser, so nothing opens, the old packs go, and it is said once`, async () => {
        const { q, c, said, list } = await openBatch();
        try {
          assert.equal(await formStillGetsPack(said, list[1]), true, "before: it holds the packs");
          await allow("materials");
          await q.locator(at(list)).click();
          await q.locator('[data-batch-note] a[href="/settings#apply-auth"]').waitFor({ timeout: 6000 });
          await q.locator("[data-start-batch]").waitFor({ state: "detached", timeout: 6000 });   // the list has been drawn again under the new choice
          assert.equal(await q.locator(`[data-ready-row="${list[0]}"]`).count(), 1, "the batch's jobs are back in it");
          assert.equal((await sent(q, "batch-focus")).length, 0);
          assert.equal(await formStillGetsPack(await q.evaluate(() => window.__sent), list[1]), false);
          assert.equal(await times(q, DENIED), 1);
          assert.equal(await q.locator("[data-batch]").count(), 0);
          if (name === "reopen") await shot(q, "apply-batch-taken-back-zh");
        } finally { await c.close(); }
      });
      await tb.test(`batch, ${name}: allowed, so it goes there without a wait anyone would notice`, async () => {
        const { q, c, list } = await openBatch();
        try {
          const t0 = Date.now();
          await q.locator(at(list)).click();
          await q.waitForFunction(() => window.__sent.some((m) => m.type === "batch-focus"));
          assert.ok(Date.now() - t0 < 1000, `${Date.now() - t0} ms`);
          assert.equal((await sent(q, "handoff")).length, 0);
        } finally { await c.close(); }
      });
    }
    for (const [name, answer] of Object.entries(silent)) await tb.test(`batch: cannot be confirmed (${name}), so nothing opens and the batch goes on`, async () => {
      const { q, c, list } = await openBatch();
      try {
        await q.route("**/api/cards/*/handoff", answer);
        // coming back to the page must not end the batch or say anything either
        await q.evaluate(() => window.dispatchEvent(new Event("focus")));
        await q.locator(buttons.reopen(list)).click();
        await q.getByText(UNSURE).waitFor({ timeout: 8000 });
        assert.equal(await times(q, UNSURE), 1);
        assert.equal((await sent(q, "batch-focus")).length, 0);
        assert.equal((await sent(q, "revoke")).length, 0);
        assert.equal(await q.locator("[data-batch-row]").count(), list.length, "the batch is still there");
        if (name === "no answer") { await shot(q, "apply-batch-unsure-zh"); await q.setViewportSize({ width: 375, height: 800 }); await fits(q, "unsure"); await shot(q, "apply-batch-unsure-zh-375"); }
        await q.unroute("**/api/cards/*/handoff");
        await q.locator(buttons.reopen(list)).click();
        await q.waitForFunction(() => window.__sent.some((m) => m.type === "batch-focus"));
        assert.equal(await q.getByText(UNSURE).count(), 0);
      } finally { await c.close(); }
    });
    for (const how of ["focus", "visibilitychange"]) await tb.test(`batch: taken back in another browser, then the list comes back (${how})`, async () => {
      const { q, c, said, list } = await openBatch();
      try {
        await allow("materials");
        await q.evaluate((x) => (x === "focus" ? window : document).dispatchEvent(new Event(x)), how);
        await q.locator("[data-batch]").waitFor({ state: "detached", timeout: 6000 });
        await q.locator("[data-start-batch]").waitFor({ state: "detached", timeout: 6000 });
        assert.equal(await q.locator(`[data-ready-row="${list[0]}"]`).count(), 1, "the batch's jobs are back in the list");
        assert.equal(await times(q, DENIED), 1);
        assert.equal(await formStillGetsPack([...said, ...(await sent(q, "revoke"))], list[1]), false);
        // allowed again: the sentence goes, and a batch can be started again
        await allow("fill");
        await q.evaluate(() => window.dispatchEvent(new Event("focus")));
        await q.locator("[data-start-batch]:enabled").waitFor({ timeout: 6000 });
        assert.equal(await times(q, DENIED), 0);
      } finally { await c.close(); }
    });
    // the job's own page, for a form the extension did not finish: "fill it in with the answers on this page"
    const openByHand = async (state, o) => {
      const x = await openBatch(o);
      await x.q.evaluate(([id, s]) => window.__push({ [id]: { state: s } }), [x.list[1], state]);
      await x.q.goto(`${base}/apply/${x.list[1]}`);
      await x.q.locator("[data-by-hand]").waitFor();
      return { ...x, link: x.q.locator("[data-by-hand] a").first() };
    };
    for (const [state, how] of [["closed", "left"], ["timeout", "middle"], ["no_form", "left"]]) await tb.test(`by hand (${state}): taken back in another browser, so the old pack goes first and the way by hand stays`, async () => {
      const { q, c, said, list, link } = await openByHand(state, { lang: state === "timeout" ? "en" : "zh" });
      try {
        const href = await link.getAttribute("href");
        await allow("materials");
        // this link opens the posting for the user to fill in: it may open, but only after the old pack is gone
        let then = null;
        c.once("page", () => { then = q.evaluate(() => window.__sent); });
        await (await opens(c, link, { button: how === "middle" ? "middle" : "left" })).close();
        assert.equal(await formStillGetsPack([...said, ...(await then)], list[1]), false, "the old pack went before the page opened");
        // back on this page the reason is there for the asking, and the way by hand is the main one
        await q.evaluate(() => window.dispatchEvent(new Event("focus")));
        await drawnFor(q, "materials");
        await auto(q).click();
        await stopped(q, "materials");
        assert.equal(await posting(q).getAttribute("href"), href, "the same way on");
        if (state === "closed") await shot(q, "job-by-hand-taken-back-zh");
        if (state === "timeout") { await q.setViewportSize({ width: 375, height: 800 }); await fits(q, "by hand"); await shot(q, "job-by-hand-taken-back-en-375"); }
        await (await opens(c, posting(q))).close();
        assert.equal((await sent(q, "handoff")).length, 0);
      } finally { await c.close(); }
    });
    await tb.test("by hand: allowed, so it opens at once; not confirmed, so it does not, and the batch goes on", async () => {
      const { q, c, link } = await openByHand("closed");
      try {
        const [form] = await Promise.all([c.waitForEvent("page"), link.click()]);
        assert.equal(await form.evaluate(() => window.opener), null);
        await form.close();
        await q.route("**/api/cards/*/handoff", silent["no connection"]);
        await link.click();
        await stopped(q, "unsure");
        assert.equal(await times(q, "没能确认你的授权，所以先没打开。"), 1);
        assert.equal(await q.locator("[data-by-hand]").count(), 1, "the batch goes on");
        assert.equal(c.pages().length, 1);
        assert.equal((await sent(q, "revoke")).length, 0);
        assert.equal((await sent(q, "handoff")).length, 0);
      } finally { await c.close(); }
    });
    // "Stop all AI" while forms are open (user test, 2026-12-19): the cut-off forms are told, in the header's list, in the red bar's resume note
    // and where the batch was, and they are still told after a reload and a resume, until handed over again or closed
    await tb.test("stop all AI with forms open: they are listed everywhere, kept over a reload and a resume, cleared by a new hand-over or 'Got it'", async () => {
      const { q, c, list } = await openBatch({ width: 390 });
      const interrupted = async () => (await (await ask(`${base}/api/guard/state`)).json()).interrupted;
      try {
        await q.locator("#oj-stop-all").click();
        await q.locator("[data-stopped-bar]").waitFor();
        // (the real extension drops what it holds by itself; this one is told)
        await q.evaluate(() => window.postMessage({ source: "jh-page", type: "batch-end" }, location.origin));
        await q.locator("[data-batch]").waitFor({ state: "detached" });
        // (every form handed over in the last 45 minutes and not sent: the batch's, and any the earlier checks of this test handed over)
        const open = (await interrupted()).filter((x) => x.kind === "fill").map((x) => x.card).sort((a, b) => a - b);
        for (const id of list) assert.ok(open.includes(id), `the guard keeps the open form ${id}`);
        const n = open.length;
        // where the batch was: what happened, and where to go on (red bar first: AI is still stopped)
        await q.locator("[data-batch-cut]").waitFor();
        assert.match(await q.locator("[data-batch-cut]").innerText(), new RegExp(`停下所有 AI 时，有 ${n} 份申请表填到一半被打断了[\\s\\S]*今天 \\d{1,2}:\\d{2} 停的[\\s\\S]*先点红条里的「恢复 AI」，再到各岗位的「看材料」点「自动申请」`));
        assert.equal(await q.locator("[data-batch-cut] li").count(), n);
        // the header's list has them too, and the count says so
        assert.match(await q.locator("[data-ai-count]").getAttribute("aria-label"), new RegExp(`${n} 件没做完`));
        await q.locator("[data-ai-count]").click();
        await q.locator("[data-ai-running] [data-cut-row]").first().waitFor();
        assert.equal(await q.locator("[data-ai-running] [data-cut-row]").count(), n);
        assert.match(await q.locator("[data-ai-running]").innerText(), /填申请表没做完，停下所有 AI 时被打断了/);
        assert.match(await q.locator("[data-ai-running]").innerText(), /想让 AI 接着做：点页面上方红条里的「恢复 AI」/, "the button 'Stop all AI' is not on the page: the way back is said instead");
        assert.doesNotMatch(await q.locator("[data-ai-running]").innerText(), /想停下所有 AI/);
        await q.keyboard.press("Escape");
        // a reload: still there
        await q.reload();
        await q.locator("[data-batch-cut]").waitFor();
        assert.equal(await q.locator("[data-batch-cut] li").count(), n);
        // resume: the note says where the cut-off forms go on; it stays (it has no button, so it ends by itself, but the list keeps them)
        await q.locator("[data-resume-all]").first().click();
        await q.locator("[data-stopped-bar]").waitFor({ state: "detached" });
        assert.match(await q.locator("[data-toast]").innerText(), new RegExp(`停下时还有 ${n} 件没做完.*其中 ${n} 份是填了一半的申请表.*「看材料」.*「自动申请」从头填`));
        assert.doesNotMatch(await q.locator("[data-batch-cut]").innerText(), /红条/, "AI is resumed: no red bar to press any more");
        assert.match(await q.locator("[data-batch-cut]").innerText(), /到各岗位的「看材料」点「自动申请」/);
        await q.reload();
        await q.locator("[data-batch-cut]").waitFor();
        assert.equal(await q.locator("[data-batch-cut] li").count(), n, "kept over the resume and a reload");
        // handed over again (the form is started again from its page): that one is no longer cut short
        assert.equal((await ask(`${base}/api/cards/${list[0]}/handoff`)).status, 200);
        assert.deepEqual((await interrupted()).map((x) => x.card).sort((a, b) => a - b), open.filter((id) => id !== list[0]));
        await q.reload();
        await q.locator("[data-batch-cut]").waitFor();
        assert.equal(await q.locator("[data-batch-cut] li").count(), n - 1);
        // closed by the user: all of them go
        await q.locator("[data-cut-got-it]").click();
        await q.locator("[data-batch-cut]").waitFor({ state: "detached" });
        assert.deepEqual(await interrupted(), []);
      } finally { await letGo(q); await c.close(); }
    });
    // the narrow header: "AI 3" alone does not say whether something is paused (user test, 2026-12-19)
    for (const [width, lang] of [[360, "zh"], [375, "zh"], [390, "zh"], [360, "en"], [375, "en"], [390, "en"]]) await tb.test(`the narrow header (${width}, ${lang}) shows that something is paused, and keeps the stop button and the language switch`, async () => {
      const { q, c, list } = await openBatch({ width, lang });
      try {
        assert.equal((await post("/api/guard/stop", { kind: "fill", card: list[1] })).status, 200);
        const count = q.locator("[data-ai-count-short]");
        await count.waitFor();
        await q.waitForFunction(() => /暂停|paused/.test(document.querySelector("[data-ai-count-short]")?.textContent ?? ""));
        assert.match(await count.innerText(), lang === "zh" ? /^(\d+ 在做·)?1 暂停$/ : /^(\d+ running·)?1 paused$/);
        assert.match(await q.locator("[data-ai-count]").getAttribute("aria-label"), lang === "zh" ? /1 件已暂停/ : /1 paused/, "and the full words are read out");
        assert.equal(await count.evaluate((e) => e.classList.contains("text-amber-800")), true, "and in the colour of a pause");
        // nothing is pushed out of the row: the count, the stop button and the language switch are all inside the window and do not overlap
        const box = async (sel) => q.locator(sel).first().boundingBox();
        const [b1, b2, b3] = [await box("[data-ai-count]"), await box("#oj-stop-all"), await box('button[aria-label="EN, 切换到中文"], button[aria-label="中文，Switch to English"]')];
        for (const b of [b1, b2, b3]) assert.ok(b && b.x >= 0 && b.x + b.width <= width, `inside the window at ${width}: ${JSON.stringify({ b1, b2, b3 })}`);
        assert.ok(b1.x + b1.width <= b2.x + 1 && b2.x + b2.width <= b3.x + 1, "side by side, in that order");
        await fits(q, "the header");
        await shot(q, `header-paused-${lang}-${width}`);
        await q.locator("[data-ai-count]").click();   // opens the list, where the pause can be resumed
        assert.equal(await q.locator("[data-ai-running] [data-ai-row]").count() >= 1, true);
        await q.keyboard.press("Escape");
        await q.locator("[data-stopped-jobs-toggle]").click();
        await q.locator(`[data-resume-item="fill:${list[1]}"]`).click();
        await q.waitForFunction(() => !/暂停|paused/.test(document.querySelector("[data-ai-count-short]")?.textContent ?? ""));
      } finally { await letGo(q); await c.close(); }
    });
    await tb.test("a job whose form is open in the batch: Switch to it asks first too", async () => {
      const { q, c, list } = await openBatch();
      try {
        await q.goto(`${base}/apply/${list[0]}`);
        const go = q.locator("[data-in-batch] button:not([data-pause-fill])");
        await go.waitFor();
        await q.route("**/api/cards/*/handoff", silent["no connection"]);
        await go.click();
        await q.getByText(UNSURE).waitFor({ timeout: 6000 });
        assert.equal((await sent(q, "batch-focus")).length, 0);
        await q.unroute("**/api/cards/*/handoff");
        await allow("materials");
        await go.click();
        await q.locator('[role="alert"] a[href="/settings#apply-auth"]').waitFor({ timeout: 6000 });
        await drawnFor(q, "materials");
        assert.equal(await times(q, DENIED), 1);
        assert.equal((await sent(q, "batch-focus")).length, 0);
        assert.ok((await sent(q, "revoke")).length >= 1);
      } finally { await c.close(); }
    });
    await allow("fill");
    // every pack says when it was asked for: before the request left, not when the answer came. The extension refuses one
    // asked for before the permission was taken back, and then the page says so instead of "could not hand over"
    for (const refuse of [false, true]) {
      const { page: q, ctx: c } = await open();
      if (refuse) await q.addInitScript(() => { window.__refuse = true; });
      const asked = [];
      await q.route("**/api/cards/*/handoff", async (r) => { asked.push(Date.now()); await new Promise((f) => setTimeout(f, 500)); await r.continue(); });
      await q.goto(`${base}/apply`);
      await q.locator("[data-start-batch]:enabled").waitFor();
      const clicked = Date.now();
      await q.locator("[data-start-batch]").click();
      await q.waitForFunction(() => window.__sent.some((m) => m.type === "batch-start"));
      const { packs } = (await sent(q, "batch-start"))[0].payload;
      assert.equal(packs.length, 5);
      for (const p of packs) assert.ok(Number.isInteger(p.issued_at) && p.issued_at >= clicked && p.issued_at <= asked[0], `batch: ${clicked} <= ${p.issued_at} <= ${asked[0]}`);
      if (refuse) {
        const said = q.locator("[data-batch-note]");
        await said.locator('a[href="/settings#apply-auth"]').waitFor();
        assert.match(await said.innerText(), /你的授权是「只生成材料」/);
        assert.doesNotMatch(await said.innerText(), /没能交给|没交成/);
      }
      asked.length = 0;
      await q.evaluate(() => sessionStorage.removeItem("ext"));   // no batch is open on the job's own page
      await q.goto(`${base}/apply/${ids[1]}`);
      await q.waitForFunction(() => window.__sent.some((m) => m.type === "batch-get"));
      assert.equal(asked.length, 0, "opening the page asks for no pack");
      const pressed = Date.now();
      await auto(q).click();
      await q.waitForFunction(() => window.__sent.some((m) => m.type === "handoff"));
      const one = (await sent(q, "handoff"))[0].payload;
      assert.ok(Number.isInteger(one.issued_at) && one.issued_at >= pressed && one.issued_at <= asked[0], `one job: ${pressed} <= ${one.issued_at} <= ${asked[0]}`);
      if (refuse) {
        await q.locator('[data-stop="materials"] a[href="/settings#apply-auth"]').waitFor();
        assert.equal(await q.getByText("没能交给插件").count(), 0);
        assert.equal(c.pages().length, 1, "refused by the extension: no form opens");
        await shot(q, "job-revoked-zh");
      } else await until(() => c.pages().length === 2);
      await c.close();
    }
    // some could not be handed over: named, each with the way to fill it in
    for (const lang of ["zh", "en"]) {
      const { page: q, ctx: c } = await open({ lang });
      for (const id of [ids[0], ids[1]]) await q.route(`**/api/cards/${id}/handoff`, (r) => r.fulfill({ status: 404, contentType: "application/json", body: '{"error":"no form for this card"}' }));
      await q.goto(`${base}/apply`);
      await q.locator("[data-start-batch]:enabled").click();
      const said = q.locator("[data-batch-note]");
      await said.waitFor();
      assert.match(await said.innerText(), lang === "zh" ? /打开了 3 份，下面这 2 份没交成[\s\S]*Lantern Cooperative[\s\S]*自己填 →[\s\S]*Brightwater Labs[\s\S]*自己填 →/
        : /Opened 3\. These 2 could not be handed over[\s\S]*Lantern Cooperative[\s\S]*Fill it in yourself →[\s\S]*Brightwater Labs/);
      assert.deepEqual(await said.locator("a").evaluateAll((x) => x.map((a) => a.getAttribute("href"))), [`/apply/${ids[0]}`, `/apply/${ids[1]}`]);
      await shot(q, `apply-not-handed-${lang}`);
      await q.setViewportSize({ width: 375, height: 800 });
      await fits(q, "what was not handed over");
      await shot(q, `apply-not-handed-${lang}-375`);
      await c.close();
    }
    // an older extension, and none: as before, one at a time
    for (const ext of ["0.3.0", null]) {
      const { page: q, ctx: c } = await open({ ext });
      await q.goto(`${base}/apply`);
      await q.locator("[data-one-by-one]").waitFor();
      await q.waitForTimeout(500);
      assert.equal(await q.locator("[data-start-batch]").count(), 0);
      assert.equal(await q.locator("[data-stop], [data-install-steps]").count(), 0, "nobody is told about it before it matters");
      await q.locator(`[data-auto="${ids[1]}"]`).click();
      await stopped(q, ext ? "old_ext" : "no_ext");
      const said = await q.locator("[data-stop]").innerText();
      if (ext) assert.match(said, /插件是旧版[\s\S]*chrome:\/\/extensions[\s\S]*刷新按钮[\s\S]*更新好了，刷新/);
      else assert.match(said, /还没装浏览器插件，没法自动填。[\s\S]*chrome:\/\/extensions[\s\S]*extension 文件夹[\s\S]*装好了，刷新[\s\S]*打开链接，自己填/);
      assert.equal(await q.locator("[data-install-steps]").count(), ext ? 0 : 1);
      if (ext) assert.equal((await sent(q, "handoff")).length, 0);
      assert.equal(c.pages().length, 1, "no form that nobody fills");
      await shot(q, ext ? "apply-old-extension-zh" : "apply-no-extension-zh");
      await c.close();
    }
    // one at a time with the extension: handed over as before; and the rest of the pictures in English
    {
      const { page: q, ctx: c } = await open({ lang: "en" });
      await q.goto(`${base}/apply/${ids[1]}`);
      await drawnFor(q, "fill");
      await (await opens(c, auto(q))).close();
      assert.equal((await sent(q, "handoff")).length, 1);
      await shot(q, "job-fill-en");
      // a site that wants an account first: said so, and no promise that the form gets filled
      await q.goto(`${base}/apply`);
      await q.getByText("Beacon Foods").click();
      await q.waitForURL(/\/apply\/\d+$/);
      await q.locator('[data-by="account"]').waitFor();
      await auto(q).click();
      await stopped(q, "account");
      assert.match(await q.locator("[data-stop]").innerText(), /This company wants an account first, and the extension does not make one for you\./);
      assert.equal((await sent(q, "handoff")).length, 0);
      assert.equal(c.pages().length, 1);
      await shot(q, "job-account-en");
      for (const [p, name] of [["/profile", "profile"], ["/onboarding", "onboarding"], ["/apply", "apply-start"], ["/library", "library"], ["/settings", "settings"], ["/privacy", "privacy"]]) {
        await q.goto(`${base}${p}`);
        await q.waitForTimeout(400);
        await shot(q, `${name}-en`);
      }
      await q.setViewportSize({ width: 375, height: 800 });
      for (const [p, name] of [["/profile", "profile"], ["/onboarding", "onboarding"], [`/apply/${ids[1]}`, "job-fill"]]) {
        await q.goto(`${base}${p}`);
        await fits(q, p);
        await shot(q, `${name}-en-375`);
      }
      await c.close();
    }
  });
});
