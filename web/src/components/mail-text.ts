// What the daily email check says (docs/specs/每天自动看邮件_设计.md section 5): the box, the one line, the settings, the six
// reasons a run did not work, the pop-up. Imports nothing but types, so the client components use it and a plain Node test can
// load it (scripts/track-ui.test.mjs). Every sentence is written in both languages here.
import type { T } from "@/lib/i18n";
import type { DetectedTool, LastRun, MailState } from "@/lib/mail-auto-core";

export type { DetectedTool, LastRun, MailState };
export type FailReason = "signed_out" | "no_gmail" | "lock" | "quota" | "timeout" | "other";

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
export const firstDoneText = (t: T, read: number, k: number) => k > 0
  ? t(`开好了。看了 ${read} 封，改了 ${k} 个岗位。`, `Done. Read ${read} ${read === 1 ? "email" : "emails"}, updated ${k} ${k === 1 ? "job" : "jobs"}.`)
  : t(`开好了。看了 ${read} 封，暂时没有新进展。`, `Done. Read ${read} ${read === 1 ? "email" : "emails"}, no news yet.`);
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

/** What the last run did, before the companies it changed (the page puts them after this, each a link to its row). */
export function lastText(t: T, r: LastRun, nowMs: number): string {
  const when = whenText(t, r.finishedAt || r.startedAt, nowMs);
  if (r.stopped) return t(`上次：${when}，你停下了，什么都没改`, `Last: ${when}, you stopped it; nothing changed`);
  if (r.paused) return t("好久没打开这个网页，先暂停了；下次打开时会补看", "Paused: this page wasn't opened for a long time. It checks again when you open it");
  if (r.noJobs) return t(`上次：${when}，还没有投过的岗位，没去看`, `Last: ${when}, no applied jobs to check yet`);
  const k = r.changed.length;
  if (k > 0) return t(`上次：${when}，看了 ${r.read} 封，改了 ${k} 个：`, `Last: ${when}, ${r.read} read, ${k} updated: `);
  if (r.updates > 0) return t(`上次：${when}，看了 ${r.read} 封，改的都撤销了`, `Last: ${when}, ${r.read} read, its changes were undone`);
  return t(`上次：${when}，看了 ${r.read} 封，没有新进展`, `Last: ${when}, ${r.read} read, no news`);
}
/** The last run was a catch-up: the computer was off at the time, or the page was not opened for a long while (the data does not say which). */
export const caughtUpText = (t: T) => t("到点时没看成（电脑没开，或好久没打开这个网页），刚补看了一次。",
  "It missed its time (the computer was off, or you were away a while), so it just checked again.");
export const twiceText = (t: T) => t("上次多看了一遍，用了两次额度。", "The last check ran twice, so it used your plan twice.");
export const stoppedToast = (t: T) => t("已停下，这次什么都没改。", "Stopped. Nothing was changed.");
export const offToast = (t: T) => t("已关掉，不会再看你的邮件。", "Turned off. Your email won't be read again.");
export const retryToast = (t: T) => t("正在重新看，一般一两分钟，好了在「投递跟进」看结果。", "Checking again. Usually a minute or two; see Applications for the result.");
export function undoRunToast(t: T, undone: number, skipped: number): string {
  const a = undone > 0 ? t(`已改回 ${undone} 个`, `${undone} changed back`) : t("没有能改回的", "Nothing to change back");
  const b = skipped > 0 ? t(`，${skipped} 个后来又变过，没动`, `; ${skipped} changed again since, left as is`) : "";
  return `${a}${b}${t("。", ".")}`;
}

// ------------------------------------------------------------------------------------------------ why a run did not work

/** One sentence each (the pop-up, the red line, the box after a first run that did not work), ending in what to do. */
export function failText(t: T, reason: string | null | undefined, tool: string, time: string): string {
  switch (reason as FailReason) {
    case "signed_out": return t(`${tool} 退出登录了。打开它登录一次，再点「再试一次」。`, `${tool} is signed out. Open it, sign in, then press Try again.`);
    case "no_gmail": return t(`${tool} 里还没接上 Gmail，或者断开了。在 ${tool} 的设置里把 Gmail 连上，再点「再试一次」。`,
      `Gmail isn't connected in ${tool}. Connect Gmail in ${tool}'s settings, then press Try again.`);
    case "lock": return t("为了安全这次没有读信：只能看邮件的限制没生效。点「再试一次」会重新设好。",
      "For safety, no email was read: the read-only limit wasn't in place. Try again sets it up again.");
    case "quota": return t(`${tool} 的额度用完了。不用管，明天 ${clockText(time)} 会照常看；额度恢复后也可以点「再试一次」。`,
      `Your ${tool} plan has run out for now. Nothing to do: it checks again tomorrow at ${clockText(time)}, or press Try again once it's back.`);
    case "timeout": return t("看了 10 分钟还没看完，先停了。点「再试一次」。", "It stopped after 10 minutes. Press Try again.");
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
export type View = "not_mac" | "no_tool" | "off" | "enabling" | "running" | "failed" | "on";
export function viewOf(s: Pick<MailState, "supported" | "tools" | "enabled" | "enabling" | "running" | "lastRun">): View {
  if (!s.supported) return "not_mac";
  if (s.enabling) return "enabling";
  if (!s.enabled) return usableTools(s.tools).length ? "off" : "no_tool";
  if (s.running) return "running";
  const r = s.lastRun;
  if (r && !r.ok && !r.stopped && !r.paused) return "failed";
  return "on";
}
