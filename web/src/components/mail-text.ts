// What the daily email check says (docs/specs/每天自动看邮件_设计.md section 5): the box, the one line, the settings, the six
// reasons a run did not work, the pop-up. Imports nothing but types, so the client components use it and a plain Node test can
// load it (scripts/track-ui.test.mjs). Every sentence is written in both languages here.
import type { T } from "@/lib/i18n";
import type { DetectedTool, LastRun as CoreRun, MailState as CoreState } from "@/lib/mail-auto-core";

export type { DetectedTool };
export type FailReason = "signed_out" | "no_gmail" | "lock" | "quota" | "timeout" | "api_login" | "other";
/** The last run as the page reads it. updated: how many jobs it changed by itself (does not drop when one is undone); undone: how
 *  many of those were taken back; toPick: emails it left for the user to pick. Optional: older answers do not carry them. */
export type LastRun = CoreRun & { updated?: number; undone?: number; toPick?: number; picked?: number; toPickRun?: number; skipped?: boolean };
/** The last run was skipped by the user (not cut by "Stop all AI"): the answer says so with `skipped` or the reason "skipped". */
export const skippedRun = (r: LastRun) => r.skipped === true || (r.reason as string | null) === "skipped";
/** caughtUp: why the last run was a catch-up ("missed": the computer was off at the time; "paused": the page was not opened
 *  for a long while). A plain true from an older answer means one of the two. */
export type MailState = Omit<CoreState, "lastRun" | "caughtUp"> & { lastRun: LastRun | null; caughtUp: boolean | "missed" | "paused" | null };

/** What a run did, from the fields there are (the older answer has only updates and changed). */
export function runCounts(r: LastRun) {
  const updated = r.updated ?? r.updates;
  // toPick: every email still waiting for a pick (not only this run's); picked: this run's that the user has picked (0 if not said)
  // toPickRun: of those, the ones this run brought (null when the answer does not say: then they are not told apart)
  const toPick = r.toPick ?? 0;
  const toPickRun = typeof r.toPickRun === "number" ? Math.min(r.toPickRun, toPick) : null;
  return { updated, undone: r.undone ?? Math.max(0, updated - r.changed.length), toPick, picked: r.picked ?? 0, toPickRun };
}

/** "07:00" as people write it: "7:00". */
export function clockText(time: string): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  return m ? `${Number(m[1])}:${m[2]}` : time;
}
const morning = (time: string) => Number(/^(\d{1,2})/.exec(time)?.[1] ?? 7) < 12;

/** The tools that can be used now: supported (Claude Code, Codex) and found on this computer. Antigravity is never offered yet. */
export const usableTools = (tools: DetectedTool[]) => tools.filter((x) => x.supported && x.found);
export const toolName = (tools: DetectedTool[], id: string | null | undefined) =>
  tools.find((x) => x.id === id)?.name ?? (id === "codex" ? "Codex" : "Claude Code");

/** When a run was, in this computer's clock: "今天 7:02", "昨天 7:02", "12/15 7:02". */
export function whenText(t: T, ms: number, nowMs: number): string {
  const d = new Date(ms);
  const n = new Date(nowMs);
  const hm = `${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  const day = (x: Date) => `${x.getFullYear()}-${x.getMonth()}-${x.getDate()}`;
  const y = new Date(n);
  y.setDate(n.getDate() - 1);
  if (day(d) === day(n)) return t(`今天 ${hm}`, `today ${hm}`);
  if (day(d) === day(y)) return t(`昨天 ${hm}`, `yesterday ${hm}`);
  const md = `${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
  return `${d.getFullYear() === n.getFullYear() ? md : `${d.getFullYear()}/${md}`} ${hm}`;
}

// ------------------------------------------------------------------------------------------------ the box (not on yet)

export const boxTitle = (t: T) => t("每天自动看邮件", "Check my email every day");
export const boxText = (t: T, time: string, tool: string) => morning(time)
  ? t(`每天早上 ${clockText(time)}，你的 ${tool} 去 Gmail 看投过的岗位有没有回音，状态自动改好。`,
    `Every morning at ${clockText(time)}, your ${tool} checks Gmail for replies about jobs you applied to and updates their status.`)
  : t(`每天 ${clockText(time)}，你的 ${tool} 去 Gmail 看投过的岗位有没有回音，状态自动改好。`,
    `Every day at ${clockText(time)}, your ${tool} checks Gmail for replies about jobs you applied to and updates their status.`);
export const privacyText = (t: T) => t("邮件内容会经过你的 AI 服务商；它只能看，不能发、删、改你的邮件。用的是你自己的订阅额度。",
  "Your email passes through your AI provider. It can only read: it can't send, delete or change anything. It uses your own AI plan.");
export const noJobsText = (t: T) => t("投了岗位后才会去看。", "It starts once you have applied somewhere.");
export const usingText = (t: T, tool: string) => t(`用 ${tool}`, `Using ${tool}`);
export const enablingText = (t: T) => t("正在看最近 30 天的邮件…", "Reading the last 30 days of email…");
export const enablingHint = (t: T) => t("一般一两分钟，好了这里会自动更新，你可以先去别的页面。", "Usually a minute or two. This updates by itself; feel free to go elsewhere.");
/**
 * The first run worked. Only what was read and changed: the emails to pick are said by the line above it (lastText), which follows
 * every pick, so the two never disagree. picks: the run brought emails to pick (then it is not "no news");
 * noJobs: nothing applied yet, so nothing was read ("Done." only).
 */
export function firstDoneText(t: T, read: number, k: number, picks = false, noJobs = false) {
  if (noJobs) return t("开好了。", "Done.");
  const zh = [`看了 ${read} 封`], en = [`Read ${read} ${read === 1 ? "email" : "emails"}`];
  if (k > 0) { zh.push(`改了 ${k} 个岗位`); en.push(`updated ${k} ${k === 1 ? "job" : "jobs"}`); }
  else if (!picks) { zh.push("暂时没有新进展"); en.push("no news yet"); }
  return t(`开好了。${zh.join("，")}。`, `Done. ${en.join(", ")}.`);
}
export const noToolText = (t: T) => t("这台电脑上没找到 Claude Code 或 Codex。装好其中一个并登录，回到这页就能开启。",
  "No Claude Code or Codex found on this computer. Install one and sign in, then turn this on here.");
export const notMacText = (t: T) => t("每天自动看邮件目前只支持 Mac。", "Daily email check works on Mac only for now.");
/** Turning it on was refused before it started (not a run that failed). */
export const enableRefusedText = (t: T, code: string) => code === "network"
  ? t("网络不通，请检查网络后再试一次。", "No connection. Check your network and try again.")
  : t("没开成，你的资料没受影响。请再试一次。", "It didn't turn on. Your data is fine. Please try again.");

// ------------------------------------------------------------------------------------------------ the one line (on)

export const headText = (t: T, time: string) => t(`每天 ${clockText(time)} 自动看邮件`, `Email check daily at ${clockText(time)}`);
export const runningText = (t: T) => t("正在看邮件…", "Checking email…");

/** What the last run did. text: the words; list: the jobs it still has changed follow, each a link to its row; pick: how many
 *  emails it left for the user to pick (the page adds pickText after, a link to the box). applied: the jobs the user applied to. */
/**
 * The line about the last run, in parts: text, then the companies changed (list), then after ("，你选好了 1 封"), then the link
 * "，2 封要你选一下" (pick). Example: 上次：今天 7:02，看了 3 封，改了 1 个：Quillstone，你选好了 1 封，1 封要你选一下.
 */
export function lastText(t: T, r: LastRun, nowMs: number, applied = 1): { text: string; list: boolean; after: string; pick: number; old: number } {
  const when = whenText(t, r.finishedAt || r.startedAt, nowMs);
  const plain = (text: string) => ({ text, list: false, after: "", pick: 0, old: 0 });
  // skipped (here or in "What AI is doing") or cut by "Stop all AI": not a failure, and nothing of it was kept
  if (r.stopped) return plain(skippedRun(r)
    ? t(`上次：${when}，你跳过了这一次，什么都没改`, `Last: ${when}, you skipped this one; nothing changed`)
    : t(`上次：${when}，这次中途停了，什么都没改`, `Last: ${when}, stopped partway; nothing changed`));
  if (r.paused) return plain(t("好久没打开这个网页，先暂停了；下次打开时会补看", "Paused: this page wasn't opened for a long time. It checks again when you open it"));
  if (r.noJobs || applied === 0) return plain(noJobsText(t));
  const { updated, undone, toPick, picked, toPickRun } = runCounts(r);
  const base = t(`上次：${when}，看了 ${r.read} 封`, `Last: ${when}, ${r.read} read`);
  const list = r.changed.length > 0;
  const after = picked > 0 ? t(`，你选好了 ${picked} 封`, `, you picked ${picked}`) : "";
  // the emails to pick are all of them (the same number as the tab's badge and the box below); old: those from earlier runs
  const old = toPickRun === null ? 0 : toPick - toPickRun;
  if (undone > 0)
    return { text: base + t(`，改了 ${updated} 个，撤销了 ${undone} 个${list ? "：" : ""}`, `, ${updated} updated, ${undone} undone${list ? ": " : ""}`), list, after, pick: toPick, old };
  if (list) return { text: base + t(`，改了 ${r.changed.length} 个：`, `, ${r.changed.length} updated: `), list, after, pick: toPick, old };
  // this run brought nothing (all waiting ones are from before): it says "no news", then the ones from before
  if (toPick > 0 && old === toPick && picked === 0) return { text: base + t("，没有新进展", ", no news"), list: false, after: "", pick: toPick, old };
  if (toPick > 0 || picked > 0) return { text: base, list: false, after, pick: toPick, old };
  return plain(base + t("，没有新进展", ", no news"));
}
/** After the words of lastText: "，2 封要你选一下"; old: how many of them came from earlier runs (said so, so that this run's
 *  numbers and the total do not seem to disagree). */
export function pickText(t: T, n: number, old = 0): string {
  if (old > 0 && old >= n) return t(`，之前有 ${n} 封还要你选一下`, `, ${n} from before ${n === 1 ? "still needs" : "still need"} you to pick`);
  if (old > 0) return t(`，${n} 封要你选一下（${old} 封是之前的）`, `, ${n} ${n === 1 ? "needs" : "need"} you to pick (${old} from before)`);
  return t(`，${n} 封要你选一下`, `, ${n} ${n === 1 ? "needs" : "need"} you to pick`);
}
/** The last run was a catch-up, and why. */
export const caughtUpText = (t: T, why: boolean | "missed" | "paused" | null) => why === "missed"
  ? t("到点时电脑没开，刚补看了一次。", "The computer was off at the time, so it just checked now.")
  : why === "paused" ? t("好久没来，刚补看了一次。", "You were away a while, so it just checked again.")
  : t("到点时没看成（电脑没开，或好久没打开这个网页），刚补看了一次。", "It missed its time (the computer was off, or you were away a while), so it just checked again.");
/** The tool was changed after a run that did not work: that reason is about the old tool. */
export const switchedText = (t: T, tool: string, time: string) => t(`已换成 ${tool}，明天 ${clockText(time)} 会看。`, `Switched to ${tool}. It checks tomorrow at ${clockText(time)}.`);
export const alreadyDoneText = (t: T) => t("这封已经选过了。", "This one was already picked.");
export const offAlreadyText = (t: T) => t("已经关掉了。要再看，请先开启。", "It's already off. To check, turn it on first.");
export const twiceText = (t: T) => t("上次多看了一遍，用了两次额度。", "The last check ran twice, so it used your plan twice.");
/** "Skip this run" here: the same words as the same button in "What AI is doing" (guard-text mailSkipDone), plus that nothing changed. */
export const stoppedToast = (t: T) => t("已跳过这次看邮件，什么都没改。下次照常看。", "This email check was skipped; nothing changed. The next one runs as usual.");
/** "Turn on" / "Check now" turned away because AI is stopped; scope (the 409's) says by which stop. The email check's own stop
 *  can only be made by the user's AI for now (no button on the page), so these words only say where to resume. */
export function stoppedRefusedText(t: T, scope: "all" | "mail" | null | undefined): string {
  return scope === "mail"
    ? t("停下的只是看邮件，所以这次没开始。要接着看，点页顶说看邮件停下了的那一行里的「恢复」。", "Only the email check is stopped, so nothing started. To go on, press \"Resume\" on the line about the email check at the top.")
    : t("AI 停着，这次没开始。", "AI is stopped, so nothing started.");
}
/**
 * AI is stopped ("all": the whole stop, resumed by "Resume AI" at the top; "mail": the email check's own stop, resumed on its
 * line at the top). on: it was turned on, so it is just not checking; off: it can't be turned on now. A resume does not make
 * up a check that was missed.
 */
export function aiStoppedText(t: T, which: "all" | "mail", on: boolean): string {
  const where = which === "all"
    ? t("点页顶的「恢复 AI」", "press \"Resume AI\" at the top")
    : t("点页顶说看邮件停下了的那一行里的「恢复」", "press \"Resume\" on the line about the email check at the top");
  const what = which === "all" ? t("AI 停着", "AI is stopped") : t("看邮件单独停着", "The email check is stopped");
  return on
    ? t(`${what}，所以没在看邮件。要接着看，${where}。恢复后不会补看停着时错过的那次，想马上看可以在「设置」里点「现在看一次」。`,
      `${what}, so your email isn't being checked. To go on, ${where}. A check missed while stopped isn't made up; to check right away, use "Check now" in Settings.`)
    : t(`${what}，现在开不了。先${where}，再回来开启。`, `${what}, so this can't be turned on now. First ${where}, then come back.`);
}
export const offToast = (t: T) => t("已关掉，不会再看你的邮件。", "Turned off. Your email won't be read again.");
export const retryToast = (t: T) => t("正在重新看，一般一两分钟，好了在「投递跟进」看结果。", "Checking again. Usually a minute or two; see Applications for the result.");
/** kept: emails of that run still waiting for the user to pick (undo does not touch them). */
export function undoRunToast(t: T, undone: number, skipped: number, kept = 0): string {
  const a = undone > 0 ? t(`已改回 ${undone} 个`, `${undone} changed back`) : t("没有能改回的", "Nothing to change back");
  const b = skipped > 0 ? t(`，${skipped} 个后来又变过，没动`, `; ${skipped} changed again since, left as is`) : "";
  const c = kept > 0 ? t(`，还有 ${kept} 封要你选，没动`, `; ${kept} still need you to pick, left as is`) : "";
  return `${a}${b}${c}${t("。", ".")}`;
}

// ------------------------------------------------------------------------------------------------ why a run did not work

/** One sentence each (the pop-up, the red line, the box after a first run that did not work), ending in what to do.
 *  first: the first run, so it is not on yet (no "tomorrow as usual", no "turn it off and on"). */
export function failText(t: T, reason: string | null | undefined, tool: string, time: string, first = false): string {
  if (first && reason === "quota")
    return t(`${tool} 的额度用完了，所以还没开启。额度恢复后回来点「再试一次」。`, `Your ${tool} plan has run out for now, so this isn't on yet. Press Try again once it's back.`);
  if (first && !["signed_out", "no_gmail", "lock", "timeout", "api_login"].includes(reason ?? ""))
    return t("没看成，原因不明，所以还没开启。点「再试一次」。", "It didn't run, for an unknown reason, so this isn't on yet. Press Try again.");
  switch (reason as FailReason) {
    case "signed_out": return t(`${tool} 退出登录了。打开它登录一次，再点「再试一次」。`, `${tool} is signed out. Open it, sign in, then press Try again.`);
    case "no_gmail": return t(`${tool} 里还没接上 Gmail，或者断开了。在 ${tool} 的设置里把 Gmail 连上，再点「再试一次」。`,
      `Gmail isn't connected in ${tool}. Connect Gmail in ${tool}'s settings, then press Try again.`);
    case "lock": return t("为了安全这次没有读信：只能看邮件的限制没生效。点「再试一次」会重新设好。",
      "For safety, no email was read: the read-only limit wasn't in place. Try again sets it up again.");
    case "quota": return t(`${tool} 的额度用完了。不用管，明天 ${clockText(time)} 会照常看；额度恢复后也可以点「再试一次」。`,
      `Your ${tool} plan has run out for now. Nothing to do: it checks again tomorrow at ${clockText(time)}, or press Try again once it's back.`);
    case "timeout": return t("看了 10 分钟还没看完，先停了。点「再试一次」。", "It stopped after 10 minutes. Press Try again.");
    // the tool is signed in to pay per use, not the subscription: that has no Gmail, so nothing was read (subscription only).
    // The words say it in plain terms and what to do.
    case "api_login": return t(`你的 ${tool} 现在是按用量付费的方式登录的，不是订阅，这样连不上 Gmail，所以这次没看。在 ${tool} 里退出，再用订阅账号登录就行。`,
      `Your ${tool} is signed in to pay per use, not with your subscription, so it can't reach Gmail and this check didn't run. In ${tool}, sign out and sign in again with your subscription account.`);
    default: return t("没看成，原因不明。你的资料没受影响。点「再试一次」；还不行就关掉再开一次。",
      "It didn't run, for an unknown reason. Your data is fine. Press Try again; if that fails, turn it off and on.");
  }
}
/** The red line's start: when the run that did not work was. */
export const failedWhen = (t: T, ms: number, nowMs: number) => t(`${whenText(t, ms, nowMs)} 没看成：`, `Didn't run ${whenText(t, ms, nowMs)}: `);
export function dialogTitle(t: T, ms: number, nowMs: number): string {
  const today = new Date(ms).toDateString() === new Date(nowMs).toDateString();
  if (today) return morning(`${new Date(ms).getHours()}:00`) ? t("今天早上没看成邮件", "This morning's email check didn't run") : t("今天没看成邮件", "Today's email check didn't run");
  const w = whenText(t, ms, nowMs).split(" ")[0];
  return t(`${w} 没看成邮件`, `The email check ${/^\d/.test(w) ? `on ${w}` : w} didn't run`);
}

/** Which of the states the area is in (one at a time; the design's A to F). */
export type View = "not_mac" | "no_tool" | "off" | "enabling" | "running" | "failed" | "switched" | "on";
export function viewOf(s: Pick<MailState, "supported" | "tools" | "enabled" | "enabling" | "running" | "lastRun" | "tool">): View {
  if (!s.supported) return "not_mac";
  if (s.enabling) return "enabling";
  if (!s.enabled) return usableTools(s.tools).length ? "off" : "no_tool";
  if (s.running) return "running";
  const r = s.lastRun;
  // a run that did not work, with the tool in use now; after a change of tool its reason no longer applies
  if (r && !r.ok && !r.stopped && !r.paused) return r.tool && s.tool && r.tool !== s.tool ? "switched" : "failed";
  return "on";
}
