import type { FillStop } from "@/components/stage-text";
import type { ApplyAuth } from "@/lib/apply-auth";
import type { T } from "@/lib/i18n";

// A batch: "Start auto-fill" lines up every job the extension can fill and the extension fills them, at most five forms open
// at a time. This file is the part with no page in it, so it can be tested alone: who gets a batch, what the extension's
// messages mean, what each row says and offers. The messages are the extension's (extension/site.js, extension/background.js).
// Nothing here, or in the pages that use it, submits an application.

/** How many forms are open at once (the extension's own limit). An extension without the queue (before QUEUE_VERSION) takes no more than this in all. */
export const MAX_BATCH = 5;
/** The first extension version that can open a batch. */
export const BATCH_VERSION = "0.4.0";
/** The first extension version that takes more jobs into a batch that is already open ("batch-add"): the page can line up any number of jobs. */
export const QUEUE_VERSION = "0.5.0";

const atLeast = (version: string | null | undefined, need: string): boolean => {
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(version ?? "");
  if (!m) return false;
  const got = [m[1], m[2], m[3] ?? "0"].map(Number), want = need.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (got[i] !== want[i]) return got[i] > want[i];
  return true;
};

/** data-jh-ext (the extension's version) says whether it can open a batch. */
export const canBatch = (version: string | null | undefined): boolean => atLeast(version, BATCH_VERSION);
/** ... and whether it takes jobs into an open batch (batch-add), so that the number of jobs is not limited. */
export const canQueue = (version: string | null | undefined): boolean => atLeast(version, QUEUE_VERSION);

/** The forms that take one of the five places: not yet opened, being filled, waiting to be switched to, or filled and not sent. A sent form
 *  (or one marked applied), a stuck one, a closed tab and a paused job leave their place free. */
const OPEN_STATES: readonly ItemState[] = ["waiting", "filling", "on_focus", "filled"];
export const openCount = (items: BatchItem[], applied: (id: number) => boolean): number =>
  items.filter((i) => OPEN_STATES.includes(i.state) && !isSent(i, applied(i.card_id))).length;

/** The queue (job numbers, in order) as kept in sessionStorage: anything else in there is ignored. */
export function parseQueue(raw: string | null | undefined): number[] {
  try {
    const v: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(v) ? [...new Set(v.filter((n): n is number => Number.isInteger(n) && n > 0))].slice(0, 2000) : [];
  } catch { return []; }
}

/** The queue holds the jobs the extension had no room for yet (it answered "too_many"). Before they are tried again: which of them still count.
 *  drop: leave the queue without being handed over (marked applied, the job's own AI paused, no longer a job the extension can fill, or already in the
 *  batch). live: the rest, in the queue's order. */
export function cleanQueue(o: { queue: number[]; items: BatchItem[]; ready: ReadyJob[]; applied: (id: number) => boolean; paused: (id: number) => boolean }): { live: number[]; drop: number[] } {
  const inBatch = new Set(o.items.map((i) => i.card_id));
  const fillable = new Set(o.ready.filter((j) => j.by === "extension").map((j) => j.id));
  const drop = o.queue.filter((id) => inBatch.has(id) || o.applied(id) || o.paused(id) || !fillable.has(id));
  return { live: o.queue.filter((id) => !drop.includes(id)), drop };
}
/** When the leftovers are tried again: when something in the batch changed in a way that may have made room (a form sent, marked, closed, stuck, paused, or
 *  the number of jobs in it), not on every look. */
export const roomKey = (items: BatchItem[], applied: (id: number) => boolean): string =>
  `${items.length}:${items.filter((i) => isSent(i, applied(i.card_id)) || byHand(i) || isStopped(i)).length}`;

/** stopped: the app said only this job's AI is paused (403 card_stopped). The extension dropped its pack and froze its form (what was
 *  filled stays there, nothing is submitted); the rest of the batch goes on. It stays "stopped" until the job is handed over again. */
const STATES = ["waiting", "filling", "on_focus", "filled", "no_form", "timeout", "closed", "submitted", "stopped"] as const;
export type ItemState = (typeof STATES)[number];
/** marked: "submitted" because the user said so on the app's page, not because the extension saw it. */
export type BatchItem = { card_id: number; state: ItemState; filled: number; left: number; check: number; captcha: boolean; marked: boolean };
export type Batch = { active: boolean; items: BatchItem[] };
export type BatchReply = { for: string; ok: boolean; batch: Batch; rejected: { card_id: number | null; reason: string }[] };

export const NO_BATCH: Batch = { active: false, items: [] };
const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0);

/** The extension's "batch-state" message, or null when this is something else. A row we cannot read is left out. */
export function readState(data: unknown): BatchReply | null {
  const m = data as Record<string, unknown> | null;
  if (!m || typeof m !== "object" || m.source !== "jh-ext" || m.type !== "batch-state") return null;
  const items = (Array.isArray(m.items) ? m.items : []).flatMap((x): BatchItem[] => {
    const i = x as Record<string, unknown> | null;
    if (!i || !Number.isInteger(i.card_id) || !(STATES as readonly unknown[]).includes(i.state)) return [];
    return [{ card_id: i.card_id as number, state: i.state as ItemState, filled: count(i.filled), left: count(i.left), check: count(i.check), captcha: i.captcha === true, marked: i.marked === true }];
  });
  const rejected = (Array.isArray(m.rejected) ? m.rejected : []).map((x) => {
    const r = x as Record<string, unknown> | null;
    return { card_id: Number.isInteger(r?.card_id) ? (r!.card_id as number) : null, reason: String(r?.reason ?? "") };
  });
  return { for: String(m.for ?? ""), ok: m.ok === true, batch: { active: m.active === true && items.length > 0, items }, rejected };
}

export type ReadyJob = { id: number; by?: "extension" | "account" | "other" };
/** Which way the list of finished jobs offers: "Open 3 at once" (a batch), or "One at a time".
 *  one:    the way without a batch, one job's page after another (materials only, no extension, an old one, or nothing it can fill)
 *  header: a batch is possible, but the resume header has no usable name or email, so nothing can be filled
 *  batch:  open these, in the list's order: all of them when the extension can queue (canQueue; the page hands over five and adds the rest as places free up),
 *          otherwise the first five; total is how many it could fill, self how many are the user's to fill */
export type Plan = { mode: "none" } | { mode: "one"; old: boolean } | { mode: "header" } | { mode: "batch"; ids: number[]; total: number; self: number };
export function planOf(o: { auth: ApplyAuth; version: string | null; noHeader: boolean; ready: ReadyJob[] }): Plan {
  if (!o.ready.length) return { mode: "none" };
  if (o.auth !== "fill" || !o.version) return { mode: "one", old: false };
  const can = o.ready.filter((j) => j.by === "extension");
  if (!can.length) return { mode: "one", old: false };
  if (!canBatch(o.version)) return { mode: "one", old: true };
  if (o.noHeader) return { mode: "header" };
  return { mode: "batch", ids: (canQueue(o.version) ? can : can.slice(0, MAX_BATCH)).map((j) => j.id), total: can.length, self: o.ready.length - can.length };
}

/** The words of the start button and of the line under it. With an extension that can queue: every job is lined up, five forms open at a time.
 *  Without: the first five only, and a hint that updating the extension lifts the limit (shown only when there are more than five). */
export function startWords(t: T, total: number, ids: number, queue: boolean): { button: string; note: string } {
  if (queue) return { button: t(`开始自动申请（共 ${total} 份）`, `Start auto-fill (${total} job${total === 1 ? "" : "s"})`),
    note: t("插件能填的全部排上队；浏览器里一次开 5 张表，你投完或关掉一张，下一张会在后台标签页打开。", "Every job the extension can fill is lined up; 5 forms are open at a time, and when you send or close one, the next opens in a background tab.") };
  return { button: total > ids ? t(`一次打开前 ${ids} 份（共 ${total} 份）`, `Open ${ids} of ${total} at once`) : t(`一次打开 ${ids} 份`, `Open ${ids} at once`),
    note: total > ids ? t("想把剩下的也排上队：在 Chrome 打开 chrome://extensions，点 Open JobHunt 上的刷新按钮，再回来刷新这一页。", "To line up the rest too: open chrome://extensions in Chrome, press the reload button on Open JobHunt, then refresh this page.") : "" };
}
/** Under the batch's title while the extension had no room for some jobs: they are added while the page stays open. */
export const queuedText = (t: T, n: number): string => t(`还有 ${n} 份等前面投完再排上，这一页开着就会接着排`, `${n} more wait until earlier ones are done; they are added while this page stays open`);
/** Under the batch's title while the jobs are still being handed to the extension, one after another. */
export const liningText = (t: T, done: number, total: number): string => t(`正在排队：已交给插件 ${done} / ${total} 份，这几秒别关这一页`, `Lining up: ${done} of ${total} handed to the extension, keep this page open for a few seconds`);

/** Sent, whether the extension saw it or the user said so. applied: the app's own record. */
export const isSent = (i: BatchItem, applied: boolean) => i.state === "submitted" || applied;
/** The extension could not fill this form, or its tab is gone: the job's own page is where to do it by hand. */
export const byHand = (i: BatchItem) => i.state === "no_form" || i.state === "timeout" || i.state === "closed";
/** This job's AI was stopped while its form was open. Not "by hand" on the job's page: there "自动申请" stays, because once the user
 *  resumes the job it hands a new pack over (switching to the old tab would not: the extension no longer holds this job). */
export const isStopped = (i: BatchItem) => i.state === "stopped";

/** The guard says this job's form filling is paused (stoppedItems has { kind: "fill", card }): the row then reads "stopped" at once, whatever
 *  the extension last said (a form already filled, or open in another tab, is frozen all the same). The extension's own word wins once it
 *  says "stopped" itself; a form that was sent, or could not be filled, is left as it is. */
const FREEZABLE: ItemState[] = ["waiting", "filling", "on_focus", "filled"];
export const withPause = (i: BatchItem, paused: boolean): BatchItem => (paused && FREEZABLE.includes(i.state) ? { ...i, state: "stopped" } : i);

/** What a row says. "Filled" and its numbers only after the extension reported them.
 *  paused: whether the guard holds this job's form filling paused right now (true), has let it go (false), or is not known (null: the
 *  past-tense words, which are true either way). A "stopped" row after the job was resumed is not "paused" any more: that form
 *  does not go on by itself, and the way on is said. */
export function rowText(t: T, i: BatchItem, applied = false, paused: boolean | null = null): string {
  if (i.state === "submitted" && !i.marked) return t("✓ 已提交", "✓ Submitted");
  if (applied || i.marked) return t("已标为已投", "Marked as applied");
  switch (i.state) {
    case "waiting": return t("等着打开", "Waiting to open");
    case "filling": return t("正在填…", "Filling in…");
    case "on_focus": return t("切过去就会填", "Fills when you switch to it");
    case "filled":
      if (!i.filled) return t("没填上，请切过去看看", "Nothing was filled in, please take a look");
      if (i.left && i.captcha) return t(`填好了，${i.left} 项要你处理，还有验证码要你本人完成`, `Filled, ${i.left} need you, and the CAPTCHA is yours to do`);
      if (i.captcha) return t("填好了，验证码要你本人完成", "Filled, the CAPTCHA is yours to do");
      if (i.left) return t(`填好了，${i.left} 项要你处理`, `Filled, ${i.left} need you`);
      return t("填好了，等你核对和提交", "Filled, ready for you to check and submit");
    case "no_form": return t("没找到申请表，岗位可能关了", "No form found, the job may have closed");
    case "submitted": return "";   // said above
    case "timeout": return t("没填完，请切过去看看", "Not finished, please take a look");
    case "closed": return t("标签页关了，还没提交", "Tab closed, not submitted");
    // past tense: still true after the user resumed the job (the row stays until the job is handed over again)
    case "stopped":
      if (paused === true) return i.filled ? t(`已暂停：已填的 ${i.filled} 项留在表上，没有提交`, `Paused: the ${i.filled} filled in stay on the form, not submitted`)
        : t("已暂停，这张表没有提交", "Paused, the form was not submitted");
      if (paused === false) return i.filled ? t(`填表已继续，但这张表不会自己接着填（已填的 ${i.filled} 项留在原来的表上，没有提交）：点「看材料」再点「自动申请」重新填`, `Resumed, but this form does not go on by itself (the ${i.filled} filled in stay on the old form, not submitted): open "See materials" and press "Auto-fill application" to start again`)
        : t("填表已继续，但这张表不会自己接着填，也没有提交：点「看材料」再点「自动申请」重新填", "Resumed, but this form does not go on by itself and was not submitted: open \"See materials\" and press \"Auto-fill application\" to start again");
      return i.filled ? t(`这个岗位的填表已暂停，已填的 ${i.filled} 项留在表上，没有提交`, `Form filling for this job was paused: the ${i.filled} filled in stay on the form, not submitted`)
        : t("这个岗位的填表已暂停，这张表没有提交", "Form filling for this job was paused, the form was not submitted");
  }
}

/** focus: switch to the tab. look: the same, worded for a form that went wrong. reopen: the tab was closed. self: the
 *  job's own page, to copy the answers. job: the job's own page, for a job whose AI was stopped: its answers, and "自动申请",
 *  which hands it over again once the user resumed it. mark: the user says it was sent. undo: take that back.
 *  resume: let this job's form filling go on (the guard's resume: it takes the pause off; the form itself is started again from the job's page). */
export type RowAction = "focus" | "look" | "reopen" | "self" | "job" | "mark" | "undo" | "pause" | "resume";
/** paused: the guard holds this job's form filling paused right now (the row then offers "resume" where it offered "pause"). */
export function rowActions(i: BatchItem, applied = false, paused = false, allStopped = false): RowAction[] {
  if (i.state === "submitted" && !i.marked) return [];
  if (applied || i.marked) return ["undo"];
  switch (i.state) {
    // "pause": stop only this job's form filling (guard scope { kind: "fill", card }): the extension freezes this one form, the rest of
    // the batch goes on (docs/specs/AI底线_设计.md 1.6.2)
    case "waiting": return ["pause"];
    case "filling": case "on_focus": return ["focus", "pause", "mark"];
    case "filled": return [i.filled ? "focus" : "look", "pause", "mark"];
    case "no_form": case "timeout": return ["look", "self", "mark"];
    case "closed": return ["reopen", "mark"];
    // no "switch to it" or "reopen": the extension holds no pack for it any more, so the tab would not be filled (and one that was
    // closed would be opened empty and called "filling"). Going on is from the job's own page.
    // (while ALL AI is stopped there is no "resume" on the row: it would lift only this job's pause and change nothing the user can see.
    // The red bar's "Resume AI" comes first: resumeFirstText says so on the row)
    case "stopped": return paused && !allStopped ? ["resume", "job", "mark"] : ["job", "mark"];
    default: return [];
  }
}
/** Said on a paused row (and on the job's page) instead of "Resume" while all AI is stopped. */
export const resumeFirstText = (t: T, level: "all" | "kind" = "all") => level === "all"
  ? t("先点上面红条里的「恢复 AI」，才能继续这份。", "First press \"Resume AI\" in the red bar above; then this one can go on.")
  : t("所有填表都暂停着：先点上面黄条里的「继续」，才能继续这份。", "All form filling is paused: first press \"Resume\" in the yellow bar above; then this one can go on.");
/** Which stop sits over a single job's form filling: all AI, or all form filling; null when neither (then the job's own "resume" works). */
export function fillStopOver(state: { stopped?: boolean; stoppedItems?: { kind: string | null; card: number | null; stopped?: boolean }[] } | null | undefined): "all" | "kind" | null {
  if (!state) return null;
  if (state.stopped) return "all";
  return (state.stoppedItems ?? []).some((i) => i.card === null && i.kind === "fill") ? "kind" : null;
}

/** The app's 403 when AI is stopped (lib/guard extStopped: `ai_stopped` for everything or all form filling, `card_stopped` for one
 *  job): nothing was handed over, and it is not about the user's permission. Which stop it was is read from the guard's state
 *  (/api/guard/state); "any" when that could not be read. null: the answer is not a stop. */
export type { FillStop };
type StopState = { stopped?: boolean; stoppedBy?: string | null; stoppedItems?: { kind: string | null; card: number | null; by?: string }[] } | null | undefined;
export function fillStopOf(body: unknown, state: StopState): FillStop | null {
  const b = (body && typeof body === "object" ? body : {}) as { error?: unknown; card_id?: unknown };
  if (b.error !== "ai_stopped" && b.error !== "card_stopped") return null;
  const by = (x: unknown) => (x === "ai" ? "ai" : "web");
  const items = state?.stoppedItems ?? [];
  if (b.error === "card_stopped") return { level: "job", by: by(items.find((i) => i.card === Number(b.card_id))?.by) };
  if (state?.stopped) return { level: "all", by: state.stoppedBy === "unreadable" ? "unreadable" : by(state.stoppedBy) };
  const k = items.find((i) => i.kind === "fill" && i.card == null);
  return k ? { level: "kind", by: by(k.by) } : { level: "any", by: "web" };
}

/** Said instead of opening a form when the app could not say whether filling is still allowed. */
export const unsureText = (t: T) => t("没能确认你的授权，所以先不打开申请表。请刷新这一页再试。", "Could not confirm what you allow, so the form was not opened. Reload this page and try again.");

/** The row "Continue" goes to: the first one not sent that can still be filled, one that is open before one that waits.
 *  Never a page without a form, a form that got stuck, a closed tab or a job whose AI was stopped: their own rows say what to do. */
export function nextOf(items: BatchItem[], applied: (id: number) => boolean): BatchItem | null {
  const can = items.filter((i) => !isSent(i, applied(i.card_id)) && !byHand(i) && !isStopped(i));
  return can.find((i) => i.state !== "waiting") ?? can[0] ?? null;
}
/** Nothing to continue with, but not all sent: what is left, and what the user can do about it (the rows have the buttons). */
export function stuckText(t: T, items: BatchItem[], applied: (id: number) => boolean, paused?: (id: number) => boolean | null): string {
  const left = items.filter((i) => !isSent(i, applied(i.card_id))), n = left.length;
  const all = (s: ItemState) => left.every((i) => i.state === s);
  if (all("no_form")) return t(`剩下 ${n} 份没找到申请表，点「自己填」可以自己填，也可以移走。`, `${n} left without a form: use "Fill it in yourself" to do it by hand or remove it.`);
  if (all("timeout")) return t(`剩下 ${n} 份插件没填完，点「自己填」按准备好的答案填。`, `${n} left that the extension did not finish: use "Fill it in yourself" and the prepared answers.`);
  if (all("closed")) return t(`剩下 ${n} 份的标签页关了，还要投就点「重新打开」。`, `${n} left with the tab closed: press "Reopen" if you still want to apply.`);
  // where to resume: the words of components/stage-text.ts (resumeAt, one job)
  if (all("stopped") && paused && left.every((i) => paused(i.card_id) === true)) {
    // still paused, and known to be: the rows have "Resume"
    const it = n === 1 ? "it" : "them";
    return t(`剩下 ${n} 份的填表暂停了。要插件重新填：先点${n === 1 ? "那一行" : "各自那一行"}的「继续」，再点「看材料」，在那一页点「自动申请」（会开新标签页从头填）。也可以照材料页的答案自己填。`,
      `${n} left whose form filling was paused. To have the extension fill ${it} again: press "Resume" on ${n === 1 ? "its row" : "each row"}, then "See materials" and "Auto-fill application" there (it opens a new tab and starts over). Or fill ${it} in yourself with the answers there.`);
  }
  if (all("stopped") && paused && left.every((i) => paused(i.card_id) === false)) {
    // resumed already: only the new start is left
    const it = n === 1 ? "it" : "them";
    return t(`剩下 ${n} 份的填表已继续，但这些表不会自己接着填。要插件重新填：点各自那一行的「看材料」，在那一页点「自动申请」（会开新标签页从头填）。也可以照材料页的答案自己填。`,
      `${n} left whose form filling was resumed, but ${n === 1 ? "this form does" : "these forms do"} not go on by themselves. To have the extension fill ${it} again: press "See materials" on ${n === 1 ? "its row" : "each row"} and "Auto-fill application" there (it opens a new tab and starts over). Or fill ${it} in yourself with the answers there.`);
  }
  if (all("stopped")) {
    const it = n === 1 ? "it" : "them";
    return t(`剩下 ${n} 份的填表暂停了。要插件重新填：先点页面上方黄条里的「看是哪几个」，给${n === 1 ? "这个岗位" : "它们"}点「继续」（已经继续了就跳过这步），再点「看材料」，在那一页点「自动申请」（会开新标签页从头填）。也可以照材料页的答案自己填。`,
      `${n} left whose form filling was paused. To have the extension fill ${it} again: press "Show which" in the yellow bar at the top of the page and "Resume" for ${n === 1 ? "the job" : "each job"} (skip this if resumed already), then "See materials" and "Auto-fill application" there (it opens a new tab and starts over). Or fill ${it} in yourself with the answers there.`);
  }
  if (left.some((i) => i.state === "stopped")) return t(`剩下 ${n} 份没法直接继续，按各自那一行的按钮来。填表暂停的那份，点「继续」后在「看材料」里重新点「自动申请」。`,
    `${n} left that cannot simply continue: use the buttons in each row. For a job whose form filling was paused, press "Resume" for it, then "Auto-fill application" again under "See materials".`);
  return t(`剩下 ${n} 份没法直接继续，在各自那一行选「自己填」或「重新打开」。`, `${n} left that cannot simply continue: choose "Fill it in yourself" or "Reopen" in each row.`);
}
export const allSent = (items: BatchItem[], applied: (id: number) => boolean) => items.length > 0 && items.every((i) => isSent(i, applied(i.card_id)));
