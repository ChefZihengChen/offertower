// What the AI-guard screens say (docs/specs/AI底线_设计.md, sections 1-4 and 6): the stop button and its list, the AI
// activity page, the API billing switch. Pure functions of t("中文", "English") and the answers of /api/guard/*, so that
// scripts/guard-ui.test.mjs can read every sentence in both languages without a browser.
// No imports from the app (only the flag file next to it): the tests load this file with plain Node.

import { COVERED, RUNNING_LIST_MOUNTED, type Covered } from "./guard-flags.ts";

export type T = (zh: string, en: string) => string;

export type Kind = "tailor" | "fill" | "mail" | "chat";
export type Who = "chat_ai" | "background_ai" | "mail" | "extension" | "user" | "system";

/** One running AI action, as /api/guard/state lists it: `company` / `title` looked up by the app, `step` what it is doing now, may be empty. */
export type Running = { runId: string; who: string; label: string; jobId: number | null; kind?: Kind | null; card?: number | null; company?: string | null; title?: string | null; step?: string | null; startedAt?: string | null };
/** One single stop (a kind, one job, or one kind for one job). */
export type StoppedItem = { kind: Kind | null; card: number | null; at: string | null; by: "web" | "ai"; company?: string | null; title?: string | null };
/** A job whose writing is paused (lib/tailor-run.ts pausedWriting). */
export type PausedWriting = { card: number; at: string | null; error: string | null; step: string | null; company?: string | null; title?: string | null };
/** Work that "stop all AI" cut short (not writing: that is paused with its draft kept); kept over a resume until it is started again or the user closes it. */
export type Cut = { kind: Kind | null; card: number | null; at: string; company?: string | null; title?: string | null };
export type ApiState = {
  allowed: boolean; cap: number; usedToday: number; lastBilling: string | null; consentVersion: string | null;
  docVersion: string; consentOld: boolean; consentedAt: string | null; toolLogin: string | null;
};
export type GuardState = {
  stopped: boolean; stoppedAt: string | null; stoppedBy: "web" | "ai" | "unreadable" | null;
  running: Running[]; stoppedItems?: StoppedItem[]; interrupted?: Cut[]; api: ApiState;
  /** every job whose writing is paused (the page's own Pause, a stop, a used-up plan): the tailoring's state, the same one the rows
   *  under "Tailoring" show. `error` is the reason code (null: the user paused it), `step` where it stopped */
  tailorPaused?: PausedWriting[];
  /** the zone times are said in: this computer's (the AI activity page uses the same) */
  timeZone?: string;
  /** Open JobHunt was updated on disk while this website runs (lib/guard/code-version.ts): AI waits until it is restarted. `deps`:
   *  the packages changed too, so `npm install` comes first. null or absent: nothing to do */
  restart?: { deps: boolean } | null;
};
/** The yellow bar's words while the website must be restarted (components/GuardBanner.tsx RestartBar): what happened, what is held,
 *  and the steps, each a command to copy. */
export function restartText(t: T, deps: boolean) {
  return {
    title: t("Open JobHunt 已经更新，请重启网站", "Open JobHunt was updated. Please restart the website"),
    why: t("网站开着的时候代码换成了新版本。重启之前，AI 先不动（写材料和你的 AI 发来的操作都会等着），免得新旧代码混在一起出错。你的资料不受影响。",
      "The code changed to a new version while the website was running. Until it restarts, AI waits (tailoring and what your AI asks for), so that old and new code are not mixed. Your data is not affected."),
    steps: [
      { text: t("回到运行网站的终端窗口，按 Ctrl+C 停下网站。", "Go to the terminal window where the website runs and press Ctrl+C to stop it.") },
      ...(deps ? [{ text: t("再输入下面这条，装上新版本要的东西：", "Then run this to install what the new version needs:"), cmd: "npm install" }] : []),
      { text: t("再输入下面这条，重新打开网站：", "Then run this to start the website again:"), cmd: "npm run dev" },
      { text: t("等终端里出现网址后刷新这个页面。写到一半的材料，到「等待投递」或岗位页点「继续」。", "When the terminal shows the address, reload this page. For materials that were cut off, press Resume on Ready to apply or on the job's page.") },
    ] as { text: string; cmd?: string }[],
  };
}
/** One line of /api/guard/log. */
export type LogItem = {
  id: string; at: string; seq?: number; who: string; action: string; jobId: number | null; tokens: number | null; billing: string | null;
  domain: string | null; result: string; undo: "can" | "done" | "partial" | "no"; undoWhy: string | null; blockedKind: string | null; tool: string | null;
  /** stop and resume rows: what was stopped (null = every kind / every job) */
  scope?: { kind: string | null; card: number | null } | null;
  /** what a write touched: counts and column codes only, never the content */
  detail?: Detail | null;
  /** the part of the interview an `interview skip` closed: a plan id (e1, p1, d1) or a section name, never what the user said */
  part?: string;
  /** take-back and "不撤了" rows: the run they are about */
  targetRun?: string | null;
  /** a line turned away or failed: the reason code (never shown as it is) */
  why?: string | null;
  /** take-back and "不撤了" lines: how many places really changed (0: none) */
  restored?: number | null;
  /** a line written down afterwards (the email check's runs): when it really ran, ISO; null or absent otherwise */
  ranAt?: string | null;
  /** the same line: when that run ended, ISO; null or absent otherwise */
  ranEndAt?: string | null;
  /** an email sync line: what started it ("manual", "schedule", "catchup", "enable", "retry"); null on older lines and other actors */
  trigger?: string | null;
};
/** One write's footprint (lib/guard README, "Log page data"). */
export type Detail = { tables: { table: string; added: number; changed: number; removed: number; columns?: string[] }[]; jobIds: number[] };

const CJK = /[㐀-鿿＀-￯　-〿]/;
/** True when a string has Chinese characters or full-width punctuation (an English page must have none). */
export const hasCjk = (s: string) => CJK.test(s);

// ------------------------------------------------------------------------------------------------ small pieces

/** "6,300 token" / "2.8 万 token"; "6,300 tokens" / "28k tokens". */
export function tokensText(t: T, n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n) || n < 0) return "";
  if (n < 10_000) return t(`${n.toLocaleString("en-US")} token`, `${n.toLocaleString("en-US")} tokens`);
  const wan = Math.round(n / 1000) / 10, k = Math.round(n / 1000);
  return t(`${wan} 万 token`, `${k}k tokens`);
}

export function billingText(t: T, b: string | null | undefined): string {
  if (b === "subscription") return t("走订阅", "On your plan");
  if (b === "api") return t("走 API（另外收费）", "On the API (billed separately)");
  return "";
}

export function whoText(t: T, who: string): string {
  switch (who) {
    case "chat_ai": return t("对话里的 AI", "AI in your chat");
    case "background_ai": return t("后台写材料", "Background writing");
    case "mail": return t("同步邮件", "Email sync");
    case "extension": return t("插件", "Extension");
    case "user": return t("你", "You");
    default: return t("Open JobHunt 自己", "Open JobHunt itself");
  }
}

/** The kind a run belongs to, from the kind the state gives or from who runs it. */
export function kindOf(r: { kind?: Kind | null; who?: string }): Kind | null {
  if (r.kind) return r.kind;
  return r.who === "background_ai" ? "tailor" : r.who === "extension" ? "fill" : r.who === "mail" ? "mail" : r.who === "chat_ai" ? "chat" : null;
}

export function kindTitle(t: T, k: Kind | null): string {
  switch (k) {
    case "tailor": return t("写材料", "Writing");
    case "fill": return t("填申请表", "Filling forms");
    case "mail": return t("同步邮件", "Email sync");
    case "chat": return t("对话里的 AI", "AI in your chat");
    // a kind the page does not know (a run), or a stop of one job (every kind): never said as "all AI for one job"
    default: return t("一项 AI 任务", "An AI task");
  }
}

/** "Quillstone Software · Product Analyst", or "岗位 #12" when the name is not known. */
export function jobName(t: T, job: { company?: string | null; title?: string | null } | null | undefined, id: number | null): string {
  // a pasted posting with no company is kept as a mark (app/add/posting.ts UNKNOWN_COMPANY), which is not a name and is never shown
  const c = job?.company?.trim() === "Unknown company" ? "" : job?.company?.trim(), ti = job?.title?.trim();
  if (c || ti) return [c, ti].filter(Boolean).join(" · ");
  if (id === null) return "";
  return t(`岗位 #${id}`, `Job #${id}`);
}
/** A job that is no longer there: the same words in the list and on the AI activity page. The app finds no company and no
 *  title only when the job (or its row in the job library) was removed, so the list uses this too. */
export const goneJob = (t: T, id: number) => t(`岗位 #${id}（已删除）`, `Job #${id} (deleted)`);
/** For the list: the name, or the removed-job words when the app found no name for a job. */
export const listJobName = (t: T, job: { company?: string | null; title?: string | null } | null | undefined, id: number | null) =>
  id !== null && !job?.company?.trim() && !job?.title?.trim() ? goneJob(t, id) : jobName(t, job, id);

/** Hours and minutes in the page's language ("14:32" / "2:32 PM"); "" for no time. */
export function clock(locale: "zh" | "en", iso: string | null | undefined, timeZone?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  try { return d.toLocaleTimeString(locale === "en" ? "en-US" : "zh-CN", { hour: "numeric", minute: "2-digit", hour12: locale === "en", ...(timeZone ? { timeZone } : {}) }); }
  catch { return d.toISOString().slice(11, 16); }
}

/** When something was stopped, with enough of the date to tell two days apart: "今天 14:32 停的" / "12 月 20 日 21:05 停的"
 *  ("stopped today at 2:32 PM" / "stopped Dec 20, 9:05 PM"). The year is said only when it is not this one. */
export function stoppedWhen(t: T, locale: "zh" | "en", iso: string | null | undefined, timeZone?: string, now: Date = new Date()): string {
  const time = clock(locale, iso, timeZone);
  if (!time) return t("没记下什么时候停的", "stop time not recorded");
  const d = new Date(iso as string);
  const zone = timeZone ? { timeZone } : {};
  const day = (x: Date) => x.toLocaleDateString("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", ...zone });   // YYYY-MM-DD
  const on = day(d), today = day(now);
  if (on === today) return t(`今天 ${time} 停的`, `stopped today at ${time}`);
  const [year, month, date] = on.split("-").map(Number), thisYear = on.slice(0, 4) === today.slice(0, 4);
  return t(`${thisYear ? "" : `${year} 年 `}${month} 月 ${date} 日 ${time} 停的`,
    `stopped ${d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(thisYear ? {} : { year: "numeric" }), ...zone })}, ${time}`);
}

// ------------------------------------------------------------------------------------------------ the header: stop button, count, list

// Two pairs of words, never mixed (docs/specs/AI底线_设计.md 1.6; the same in what the AI is told, lib/guard/stop-texts.mjs):
//   the master switch   停下所有 AI / 恢复 AI   (Stop all AI / Resume AI), the state "AI 已全部停下"
//   one thing, a kind   暂停 / 继续, 全部暂停 / 全部继续   (Pause / Resume, Pause all / Resume all), the state "已暂停" / "paused"
// (a job's row under "Tailoring" and the header's list are the same state and use the same words; email has only 跳过这次.)

/** "1 thing" / "2 things": English needs the plural, Chinese does not. */
export const things = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** How many things are paused one by one: the guard's own single stops, and the jobs whose writing is paused (`tailorPaused`: the page's
 *  own pause, a stop's, a used-up plan). A job in both is one thing. */
export function pausedCount(s: Pick<GuardState, "stoppedItems" | "tailorPaused"> | null | undefined): number {
  return (s?.stoppedItems ?? []).filter((i) => i.card === null).length + pausedJobs(s).length;
}

/** The jobs paused one by one, whoever paused them: a job the guard holds stopped (any kind) and a job whose writing is paused (the page's own
 *  Pause, a stop's, a used-up plan). A job both lists is one thing. This is the ONE list behind every "N paused": the header's count
 *  (`pausedCount`) and the yellow bar's "AI is paused for N jobs" both come from it, so they cannot differ. `writing` marks the second sort
 *  (resumed through the tailoring's own Resume); `error` is its reason code. */
export type PausedJob = StoppedItem & { card: number; writing?: boolean; error?: string | null; step?: string | null };
export function pausedJobs(s: Pick<GuardState, "stoppedItems" | "tailorPaused"> | null | undefined): PausedJob[] {
  const items = s?.stoppedItems ?? [];
  const guard = items.filter((i): i is StoppedItem & { card: number } => i.card !== null);
  const writing: PausedJob[] = (s?.tailorPaused ?? []).filter((p) => !items.some((i) => i.kind === "tailor" && i.card === p.card))
    .map((p) => ({ kind: "tailor" as const, card: p.card, at: p.at, by: "web" as const, company: p.company, title: p.title, writing: true, error: p.error, step: p.step }));
  return [...guard, ...writing];
}

/** The words on the button that opens the list: "2 件在做 · 1 件已暂停 ▾"; `short` for a narrow window ("3 件 ▾"). */
export function countText(t: T, running: number, paused: number, short = false, cut = 0): string {
  // narrow window (the stop button and the language switch share the row, down to 360): the same parts as the long words, each shortened,
  // with a thin dot between: "3 在做·1 暂停" / "3 running·1 paused". Nothing is added up into one number, so it is never read as "3 running" when some are paused.
  if (short) {
    const bits = [running ? t(`${running} 在做`, `${running} running`) : "", paused ? t(`${paused} 暂停`, `${paused} paused`) : "", cut ? t(`${cut} 没做完`, `${cut} unfinished`) : ""].filter(Boolean);
    return bits.join("·");
  }
  const parts = [running ? t(`${running} 件在做`, `${running} running`) : "", paused ? t(`${paused} 件已暂停`, `${paused} paused`) : "",
    cut ? t(`${cut} 件没做完`, `${cut} unfinished`) : ""].filter(Boolean);
  return parts.join(" · ");
}
/** What a screen reader hears for that button. */
export function countLabel(t: T, running: number, paused: number, cut = 0): string {
  return t(`AI 在做的事：${running} 件在做，${paused} 件已暂停${cut ? `，${cut} 件没做完` : ""}，打开清单`, `What AI is doing: ${running} running, ${paused} paused${cut ? `, ${cut} unfinished` : ""}, open the list`);
}

export function stopTitle(t: T, running: number, list = RUNNING_LIST_MOUNTED): string {
  return running
    ? list
      ? t(`点一下，正在做的 ${running} 件和以后的都停下，直到你点「恢复 AI」。只暂停一件：点左边的「${running} 件在做」。`,
        `Stops the ${running} running now and anything new, until you press "Resume AI". To pause just one, use "${running} running" on the left.`)
      // the list is not on the page yet: no pointer to it
      : t(`点一下，正在做的 ${running} 件和以后的都停下，直到你点「恢复 AI」。`, `Stops the ${running} running now and anything new, until you press "Resume AI".`)
    : COVERED.mail
      ? t("现在没有 AI 在做事。点了以后，在你点「恢复 AI」之前，你的 AI 改不了这里的东西，不会同步邮件，插件也拿不到岗位去填表。", "No AI is running now. After you press this, until you press \"Resume AI\", your AI can't change anything here, your email isn't synced, and the extension gets no job to fill in.")
      : t("现在没有 AI 在做事。点了以后，在你点「恢复 AI」之前，你的 AI 改不了这里的东西，插件也拿不到岗位去填表。", "No AI is running now. After you press this, until you press \"Resume AI\", your AI can't change anything here and the extension gets no job to fill in.");
}

/** The first sentence of the red bar, by who stopped. */
export function stoppedLead(t: T, by: GuardState["stoppedBy"], time: string): string {
  const at = time ? t(`（${time}）`, ` (${time})`) : "";
  if (by === "ai") return t(`你的 AI 按你的话把所有 AI 停下了${at}。`, `Your AI stopped all AI as you asked${at}.`);
  if (by === "unreadable") return t(`为了安全，AI 已全部停下：停下的记号读不懂了${at}。点「恢复 AI」会重新写好。`, `For safety, all AI is stopped: the stop marker could not be read${at}. Press "Resume AI" to reset it.`);
  return t(`AI 已全部停下${at}。`, `All AI is stopped${at}.`);
}
/** What the app starts by itself and the guard covers (guard-flags.ts: a switch each), as the words put in front of what is always
 *  covered. Both: the sentence for everything, written whole. (Email: the words of its pages, 同步 / sync.) */
const own = (on: Covered, tailor: [string, string], mail: [string, string]) => [on.tailor ? tailor : null, on.mail ? mail : null].filter((x): x is [string, string] => !!x);
export const stoppedRest = (t: T, on: Covered = COVERED) => {
  if (on.tailor && on.mail) return t("点「恢复 AI」之前，不会再写材料、同步邮件、填表或改你的资料。",
    "Until you press \"Resume AI\", nothing is written, your email isn't synced, no form is filled and nothing in your profile changes.");
  const more = own(on, ["不会再写材料，", "no materials are written, "], ["不会同步邮件，", "your email isn't synced, "]);
  return t(`点「恢复 AI」之前，${more.map((m) => m[0]).join("")}你的 AI 在对话里改不了你的资料、交不了简历，插件也拿不到岗位资料去填表。`,
    `Until you press "Resume AI", ${more.map((m) => m[1]).join("")}your AI can't change your profile or hand in a resume from a chat, and the extension gets no job to fill in.`);
};

/** The bar for one paused kind ("所有写材料已暂停"), for the top of every page. */
export function kindStoppedText(t: T, k: Kind | null, by: "web" | "ai", time: string): string {
  const at = time ? t(`（${time}）`, ` (${time})`) : "";
  const who = by === "ai" ? t("你的 AI 按你的话", "Your AI, as you asked, ") : "";
  switch (k) {
    case "tailor": return by === "ai" ? t(`${who}暂停了所有写材料${at}。`, `${who}paused all writing${at}.`) : t(`所有写材料已暂停${at}。`, `All writing is paused${at}.`);
    case "fill": return by === "ai" ? t(`${who}暂停了所有填表${at}。插件拿不到岗位去填。`, `${who}paused all form filling${at}. The extension gets no job to fill in.`) : t(`所有填表已暂停${at}。插件拿不到岗位去填。`, `All form filling is paused${at}. The extension gets no job to fill in.`);
    // only your AI can pause the email check on its own (the page has no button for that yet): say who did
    case "mail": return by === "ai" ? t(`${who}暂停了同步邮件${at}。`, `${who}paused email sync${at}.`) : t(`同步邮件已暂停${at}。`, `Email sync is paused${at}.`);
    case "chat": return by === "ai" ? t(`${who}暂停了对话里的 AI${at}。它还能和你聊天，改不了这里的东西。`, `${who}paused the AI in your chat${at}. It can still talk with you but can't change anything here.`)
      : t(`对话里的 AI 已暂停${at}。它还能和你聊天，改不了这里的东西。`, `The AI in your chat is paused${at}. It can still talk with you but can't change anything here.`);
    default: return t(`AI 已暂停${at}。`, `AI is paused${at}.`);
  }
}
/** The one line for jobs paused one by one: "2 个岗位的 AI 已暂停". */
export const jobsStoppedText = (t: T, n: number) => t(`${n} 个岗位的 AI 已暂停。`, `AI is paused for ${things(n, "job", "jobs")}.`);

// ------------------------------------------------------------------------------------------------ what the record covers

/** The AI record's opening sentence: only what is really logged today (guard-flags.ts TAILOR_GUARDED, MAIL_GUARDED). */
export const logIntro = (t: T, on: Covered = COVERED) => {
  const rest = t("只记做了什么，不记写出来的内容。记录改不动，被动过会看得出来。", "Only what was done is kept, not what was written. The record can't be edited, and any tampering shows.");
  if (on.tailor && on.mail) return `${t("AI 做过的每件事都记在这里：写材料、同步邮件（你点的和后台定时看的）、填表，还有你的 AI 在对话里改的东西。", "Everything AI did is listed here: writing materials, email sync (by hand and the background check), filling forms, and what your AI changed from a chat.")}${t("", " ")}${rest}`;
  const more = own(on, ["这个网页启动 AI 写的材料、", "the materials this app had your AI write, "], ["同步邮件（你点的和后台定时看的）、", "email sync (by hand and the background check), "]);
  return `${t(`这里记的是：${more.map((m) => m[0]).join("")}你在对话里让 AI 做的事（读你的资料、改档案和经历、交简历、加岗位、更新投递进度），和把岗位资料交给插件填表。`,
    `Listed here: ${more.map((m) => m[1]).join("")}what your AI did from a chat (reading your information, changing your profile and facts, handing in a resume, adding a job, updating an application's progress), and each job handed to the extension to fill in.`)}${t("", " ")}${rest}`;
};
export const logEmpty = (t: T, on: Covered = COVERED) => {
  if (on.tailor && on.mail) return t("AI 做的每件事都会记在这里：写材料、同步邮件、填表，还有你的 AI 在对话里改的东西。", "Everything AI does shows up here: writing materials, syncing email, filling forms, and what your AI changes from a chat.");
  const more = own(on, ["这个网页启动 AI 写材料，", "this app has your AI write materials, when "], ["同步邮件，", "your email is synced, when "]);
  return t(`${more.map((m) => m[0]).join("")}你在对话里让 AI 读资料、改档案、交简历、加岗位、更新投递进度，或把岗位交给插件填表，都会记在这里。`,
    `When ${more.map((m) => m[1]).join("")}your AI reads your information, changes your profile, hands in a resume, adds a job or updates an application from a chat, or a job is handed to the extension, it shows up here.`);
};
/** The line in Profile → Data. `log` is null when the count could not be read. */
export function profileLogLine(t: T, log: { total: number; blocked: number } | null, on: Covered = COVERED): string {
  const more = own(on, ["这个网页启动 AI 写的材料、", "The materials this app has your AI write, "], ["同步邮件、", "email sync, "]);
  const en = `${more.map((m) => m[1]).join("")}what your AI does from a chat, and each job handed to the extension, ${more.length ? "are" : "is"} recorded.`;
  const head = on.tailor && on.mail ? t("AI 做过的每件事都有记录。", "Every AI action is recorded.")
    : t(`${more.map((m) => m[0]).join("")}你的 AI 在对话里做的事和交给插件的岗位都有记录。`, en[0].toUpperCase() + en.slice(1));
  return log ? `${head}${t(`最近 7 天 ${log.total} 件，拦下 ${log.blocked} 次。`, ` Last 7 days: ${log.total} actions, ${log.blocked} blocked.`)}` : head;
}
/** The record's filter chips for background writing and the email check: each only when something can be under it. */
export const logChipsShown = (on: Covered = COVERED) => ({ writing: on.tailor, mail: on.mail });

/** The second line of a row in the list: how far it got, or why it is stopped. */
export function runningStep(t: T, k: Kind | null): string {
  switch (k) {
    case "tailor": return t("正在写材料", "Writing materials");
    case "fill": return t("插件在填表", "Extension filling the form");
    case "mail": return t("正在看最近的邮件", "Reading recent email");
    case "chat": return t("在改这里的东西", "Changing something here");
    default: return t("在做", "Running");
  }
}
/** The step the app reports ("正在读岗位要求") when it has one; it comes in one language, so an English page shows it only
 *  when it has no Chinese in it, and otherwise says the kind's own words. */
export function runStep(t: T, r: Pick<Running, "step">, k: Kind | null): string {
  const s = r.step?.trim();
  if (s && !(t("zh", "en") === "en" && hasCjk(s))) return s;
  return runningStep(t, k);
}
export function pausedStep(t: T, it: Pick<StoppedItem, "kind" | "by">, time: string): string {
  const head = it.kind === "fill" ? t("填表已暂停", "Filling paused") : it.kind === "tailor" ? t("写材料已暂停", "Writing paused") : t("已暂停", "Paused");
  const by = it.by === "ai" ? t("你的 AI 按你的话暂停的", "by your AI, as you asked") : t("你暂停的", "by you");
  // the time is when it was PAUSED (said so: a bare time reads as "when it started")
  return `${head} · ${by}${time ? t(`（${time} 暂停）`, ` (paused at ${time})`) : ""}`;
}
/** A job whose writing is paused, as one line of the list: why (by the code the row reads: lib/tailor-run-core.ts) and where it stopped.
 *  The same state as the job's own "已暂停" row under "Tailoring", so the same reasons. */
export function pausedWriteStep(t: T, p: Pick<PausedWriting, "error" | "step">, time: string, stepWord: (s: string) => string): string {
  // `time` is when it was paused (the app writes the stamp at every pause), and it is said so
  const at = time ? t(`（${time} 暂停）`, ` (paused at ${time})`) : "";
  const e = p.error ?? "";
  const why = e.startsWith("cut_all") ? t("停下所有 AI 时暂停的", "paused when all AI was stopped") : e.startsWith("cut_kind") ? t("写材料已全部暂停", "all writing is paused")
    : e.startsWith("cut_job") ? t("这个岗位的 AI 暂停了", "AI for this job is paused") : e === "quota" ? t("额度用完", "plan used up")
    : e === "restart_needed" ? t("要先重启网站", "the website needs a restart")
    : e === "signed_out" ? t("AI 工具没登录", "AI tool signed out") : e === "not_subscription" ? t("AI 工具不是订阅账号", "AI tool is not on a subscription") : e === "api_cap" ? t("今天 API 的份数用完", "today's API limit used up")
    : t("你暂停的", "paused by you");
  const where = p.step ? t(` · 停在：${stepWord(p.step)}`, ` · Stopped at: ${stepWord(p.step)}`) : "";
  return `${t("已暂停", "Paused")} · ${why}${at}${where}`;
}
export const chatPausedNote = (t: T) => t("暂停后它还能和你聊天，改不了这里的东西。", "Once paused it can still chat with you but can't change anything here.");

/** A job's form filling was resumed (yellow bar, list): that lets the extension be handed the job again, but the form that was open stays
 *  as it was (the extension dropped its pack when the pause came), so the way on is "自动申请" on the job's page, which opens it afresh. */
export const onwardFillText = (t: T, who: string) => t(`已继续「${who}」的填表。原来那张表不会自己接着填：到「看材料」点「自动申请」，会开新标签页从头填。`,
  `Resumed form filling for ${who}. The form that was open does not go on by itself: open "See materials" and press "Auto-fill application", which opens a new tab and starts over.`);

/** The email check's row: it is never stopped from the list, only this run is ended. */
export const mailSkipNote = (t: T) => t("跳过只结束这一次，下次照常同步。", "Skipping ends only this run; the next sync runs as usual.");
export const mailSkipDone = (t: T) => t("已跳过这次同步，什么都没改。", "This sync was skipped; nothing changed.");

/** One line for work "stop all AI" cut short (never writing: that is paused with its draft kept, see `pausedWriteStep`): what it was, and when. */
export function cutText(t: T, c: Cut, time: string): { name: string; step: string } {
  const name = c.card !== null ? listJobName(t, c, c.card) : kindTitle(t, c.kind);
  const what = c.card !== null && c.kind ? kindTitle(t, c.kind) : "";
  const at = time ? t(`（${time}）`, ` (${time})`) : "";
  return { name, step: what ? t(`${what}没做完，停下所有 AI 时被打断了${at}`, `${what} did not finish: it was cut off when all AI was stopped${at}`) : t(`停下所有 AI 时被打断了${at}`, `Cut off when all AI was stopped${at}`) };
}
/** The heading over those lines, and the sentence under it. The things in it do not go on by themselves and keep no draft: a form
 *  that was being filled is filled again from the start with "自动申请" on the job's page. (Writing is not here: it is paused with its draft kept.) */
export const cutTitle = (t: T, n: number) => t(`停下所有 AI 时没做完的 ${n} 件`, `${things(n, "thing", "things")} unfinished when all AI was stopped`);
export const cutNote = (t: T) => t("这些不会自己接着做。填了一半的表，到那个岗位点「看材料」，再点「自动申请」从头填（已填的留在原来的页面上，没有提交）；看过了就关掉。",
  "These do not carry on by themselves. For a form that was half filled, open that job (\"See materials\") and press \"Auto-fill application\" to fill it again from the start (what was filled stays on the old page, nothing was submitted). Close the ones you have seen.");
/** After "Resume AI": what still waits and where it goes on. writing: jobs whose writing the stop paused (draft kept: "Resume" on their
 *  row, or the one button this message carries); paused: what the user paused on its own (not touched); cut: what this stop cut off
 *  (not writing); forms: how many of those are application forms that were being filled. */
export function resumedText(t: T, paused: number, cut: number, writing = 0, forms = 0): string {
  // (the page and block names are the real ones: "Ready to apply" (等待投递) and, in it, "Tailoring" (材料定制中))
  const w = writing ? `${t(`停下所有 AI 时在写的 ${writing} 份材料还暂停着，写到一半的不会丢。到「等待投递」页「材料定制中」里${writing === 1 ? "那一份" : "每一份"}的「继续」接着写，或点下面的「继续这 ${writing} 份」。`,
    writing === 1 ? " The 1 set of materials being written when all AI was stopped is still paused, and what was half written is kept. Press \"Resume\" on it in \"Tailoring\" on the Ready to apply page, or the button below."
      : ` The ${writing} sets of materials being written when all AI was stopped are still paused, and what was half written is kept. Press \"Resume\" on each in \"Tailoring\" on the Ready to apply page, or the button below.`)}` : "";
  // where each is found: the single pauses in the yellow lines under the header (GuardBanner, on every page) and in the header's own list
  // ("1 件已暂停 ▾", AiStop, at the top right); what was cut off on the AI activity page and in that same list
  const p = paused ? `${t(`你之前单独暂停的 ${paused} 件不动，要接着做就点它的「继续」`, paused === 1 ? " The 1 you paused on its own stays paused; press its \"Resume\"" : ` The ${paused} you paused on their own stay paused; press \"Resume\" on the ones you want`)}${t("（页面上方的黄条里，或右上的清单里）。", " (in the yellow bar at the top of the page, or in the list at the top right).")}` : "";
  const c = cut ? `${t(`停下时还有 ${cut} 件没做完，不会自己接着做`, cut === 1 ? " 1 thing was unfinished when it stopped and will not carry on by itself" : ` ${cut} things were unfinished when it stopped and will not carry on by themselves`)}${t("，在右上的清单里能看到是哪几件。", ": the list at the top right shows which.")}` : "";
  // forms that were open: they are not filled again by themselves either; where to start them over
  const f = forms ? t(`其中 ${forms} 份是填了一半的申请表（已填的留在原来的标签页，没有提交）：到那个岗位点「看材料」，再点「自动申请」从头填。`,
    forms === 1 ? " Of these, 1 is an application form that was half filled (what was filled stays in its old tab, nothing was submitted): open that job (\"See materials\") and press \"Auto-fill application\" to fill it again from the start."
      : ` Of these, ${forms} are application forms that were half filled (what was filled stays in their old tabs, nothing was submitted): open each job (\"See materials\") and press \"Auto-fill application\" to fill it again from the start.`) : "";
  return `${t("已恢复 AI。", "AI is resumed.")}${w}${p}${c}${f}`;
}

// ------------------------------------------------------------------------------------------------ the AI activity page

/** A stop or resume row, by what it covered: everything, one kind, one job, or one kind for one job. */
export function stopLine(t: T, action: string, scope: LogItem["scope"], job: string): string {
  const k = scope?.kind ?? null, card = scope?.card ?? null;
  const stop = action === "stop";
  if (!k && card === null && !job) return stop ? t("停下了所有 AI", "Stopped all AI") : t("恢复了 AI", "Resumed AI");
  // one kind or one job: 暂停 / 继续 (only "all AI" is 停下 / 恢复)
  const verb = stop ? t("暂停了", "Paused") : t("继续了", "Resumed");
  const w = kindWords(t, k);
  if (job && w) return t(`${verb} ${job} 的${w}`, `${verb} ${w} for ${job}`);
  if (job) return t(`${verb} ${job} 的所有 AI`, `${verb} all AI for ${job}`);
  return t(`${verb}所有${w}`, `${verb} all ${w}`);
}
function kindWords(t: T, k: string | null): string {
  switch (k) {
    case "tailor": return t("写材料", "writing");
    case "fill": return t("填表", "form filling");
    case "mail": return t("同步邮件", "email sync");
    case "chat": return t("对话里的 AI", "AI in your chat");
    default: return "";
  }
}

// ------------------------------------------------------------------------------------------------ what a write touched

/** A profile column, in the words the profile and onboarding pages use. "" for stamps the user never sees. */
export function fieldName(t: T, col: string): string {
  switch (col) {
    case "display_name": return t("姓名", "name");
    case "resume_header": return t("简历抬头", "resume header");
    case "needs_sponsor": return t("要不要工作签证担保", "visa sponsorship");
    case "show_no_sponsor": return t("看不看写明不担保的岗位", "jobs that say no sponsorship");
    case "visa_status": return t("现在的身份", "current status");
    case "school": return t("学校", "school");
    case "degree": return t("学位", "degree");
    case "major": return t("专业", "major");
    case "grad_date": return t("毕业时间", "graduation date");
    case "seeking": return t("找实习还是全职", "internship or full-time");
    case "target_roles": return t("想做的方向", "directions you want");
    case "target_places": return t("想去的地方", "places you want");
    case "timezone": return t("你的时区", "time zone");
    case "locale": return t("网页语言", "page language");
    case "pref_view": return t("看岗位的方式", "how jobs are shown");
    case "apply_style": return t("你想怎么投", "how you apply");
    case "email_alerts": return t("邮件提醒", "email alerts");
    // one column that holds several choices of the profile page: how you apply first, as it is the one people change
    case "onboarding": return t("你想怎么投等偏好", "how you apply and similar choices");
    case "onboarded_at": case "notice_read_at": case "created_at": case "updated_at": case "pack_inputs_at": return "";
    default: return t("其他设置", "other settings");
  }
}
/** A table, in the page's words. */
export function tableName(t: T, table: string): string {
  switch (table) {
    case "profiles": return t("档案", "profile");
    case "writing_prefs": return t("写法要求", "writing lists");
    case "answer_memory": return t("申请表答案", "saved form answers");
    case "facts": return t("经历", "experience");
    case "onboarding_turns": return t("建档对话", "onboarding conversation");
    case "base_resumes": return t("底稿简历", "base resume");
    case "cards": return t("岗位", "job");
    case "card_updates": return t("投递进度", "application status");
    case "packs": return t("写好的材料", "written materials");
    case "tasks": return t("写材料的任务", "writing task");
    case "form_drafts": return t("申请表草稿", "form draft");
    default: return t("其他资料", "other data");
  }
}
/** One place as the user sees it, from a table and column code: a job's stage and its dates are one place ("投递进度").
 *  Same words, same place: callers count places by these words. */
export function placeName(t: T, table: string, column?: string | null): string {
  if (table === "profiles") {
    const f = column ? fieldName(t, column) : "";
    return f ? t(`档案里的${f}`, `the ${f} in your profile`) : t("你的档案", "your profile");
  }
  if (table === "cards") {
    switch (column ?? "") {
      case "stage": case "stage_at": case "applied_at": case "unapplied": case "apply_clicked": return t("投递进度", "the application status");
      case "decision": case "decided_at": case "skip_reasons": case "snooze_until": return t("要不要投这个岗位的选择", "your choice on whether to apply");
      case "note": return t("岗位的备注", "the job's note");
      case "next_step": case "due_on": return t("下一步和截止日", "the next step and its date");
      case "": return t("这个岗位", "the job");
      default: return t("岗位的内容", "the job's details");
    }
  }
  switch (table) {
    case "card_updates": return t("投递进度", "the application status");
    case "facts": return t("一条经历", "a fact");
    case "writing_prefs": return t("一条写法要求", "a writing item");
    case "answer_memory": return t("一条申请表答案", "a saved form answer");
    case "packs": return t("写好的简历和答案", "the written resume and answers");
    case "form_drafts": return t("申请表草稿", "the form draft");
    case "tasks": return t("写材料的任务", "the writing task");
    case "base_resumes": return t("底稿简历", "the base resume");
    case "onboarding_turns": return t("建档对话", "the onboarding conversation");
    default: return t("其他资料", "other data");
  }
}
/** "学位、专业、学校等 5 项" / "degree, major, school and 2 more": at most three names. */
export function listNames(t: T, names: string[], unitZh = "项"): string {
  const u = [...new Set(names.filter(Boolean))];
  const head = u.slice(0, 3), more = u.length - head.length;
  if (!more) return t(head.join("、"), head.join(", "));
  return t(`${head.join("、")}等 ${u.length} ${unitZh}`, `${head.join(", ")} and ${more} more`);
}
/** The profile fields a write changed, in the page's words (stamps left out). */
export function profileFields(t: T, d: Detail | null | undefined): string[] {
  const cols = d?.tables.find((x) => x.table === "profiles")?.columns ?? [];
  return [...new Set(cols.map((c) => fieldName(t, c)).filter(Boolean))];
}
const added = (d: Detail | null | undefined, table: string) => d?.tables.find((x) => x.table === table)?.added ?? 0;

/** What a command wanted to do, for the lines of what did not get done: "想加一个岗位，没让它做". */
function wantText(t: T, action: string): string {
  switch (action) {
    case "jobs_add": return t("加一个岗位", "add a job");
    case "jobs_pick": return t("看岗位库里推荐的岗位", "look at the jobs the library recommends");
    case "jobs_want": return t("把岗位标成要投", "mark a job to apply to");
    case "jobs_unwant": return t("取消一个要投的岗位", "take a job off the to-apply list");
    case "hook": return t("运行一条命令", "run a command");
    case "facts_add": return t("在档案里加经历", "add facts to your profile");
    case "facts_edit": return t("改档案里的一条经历", "change a fact in your profile");
    case "facts_remove": return t("删档案里的经历", "delete facts from your profile");
    case "prefs_list": return t("看你的写法要求", "look at your writing lists");
    case "prefs_add": return t("加一条写法要求", "add a writing item");
    case "prefs_edit": return t("改一条写法要求", "change a writing item");
    case "prefs_remove": return t("删一条写法要求", "delete a writing item");
    case "prefs_reset": return t("把写法要求恢复成默认", "restore the writing list to the defaults");
    case "answers_list": return t("看你存的申请表答案", "look at your saved form answers");
    case "answers_reveal": return t("看你存的申请表答案，包括期望薪资的数字", "look at your saved form answers, including the salary figures");
    case "answers_set": return t("存或改一条申请表答案", "save or change a form answer");
    case "answers_remove": return t("删一条申请表答案", "delete a form answer");
    case "profile_set": return t("改你的档案", "change your profile");
    case "apply_auth": return t("放宽投递授权", "allow more when applying");
    case "setup": return t("帮你建档", "set up your profile");
    case "track_submit": return t("更新投递进度", "update an application status");
    case "task_submit": case "tailor": return t("写材料", "write materials");
    case "task_get": return t("取写材料的任务", "take the writing task");
    case "fill": return t("填申请表", "fill a form");
    case "handoff": return t("把资料交给插件", "hand a job to the extension");
    case "profile_get": return t("读你的档案", "read your profile");
    case "profile_reveal": return t("读你的档案和联系方式", "read your profile and contact details");
    case "facts_get": return t("读你的经历", "read your facts");
    case "tasks_list": return t("看要做的任务", "look at the open tasks");
    case "applied_list": return t("看投过的岗位", "look at the jobs you applied to");
    case "interview_next": return t("取下一道建档问题", "take the next profile question");
    case "interview_note": return t("记下问到哪了", "note how far the profile questions are");
    case "interview_deep": return t("选定要细问的经历", "choose the experience to ask about in depth");
    case "resume_keep": return t("收下你的旧简历", "keep your old resume");
    case "interview_skip": return t("把建档里的一段经历标成「没更多可讲」", "mark a profile experience as having nothing more to say");
    case "jobs_import": return t("导入岗位库", "load the job library");
    case "mail": case "mail_check": return t("同步邮件", "sync your email");
    case "doctor": return t("检查网页是否在运行", "check that the app is running");
    // a command a stop turned away before the app ran it: only the command's first word is known
    case "jobs": return t("加岗位或导入岗位库", "add or load jobs");
    case "profile": return t("读或改你的档案", "read or change your profile");
    case "facts": return t("读、加、改或删经历", "read, add, change or delete facts");
    case "prefs": return t("看或改你的写法要求", "look at or change your writing lists");
    case "answers": return t("看或改你存的申请表答案", "look at or change your saved form answers");
    case "task": return t("取或交写材料的任务", "take or hand in a writing task");
    case "track": return t("更新投递进度", "update an application status");
    case "tasks": return t("看要做的任务", "look at the open tasks");
    case "applied": return t("看投过的岗位", "look at the jobs you applied to");
    case "interview": return t("取建档问题", "take a profile question");
    case "resume": return t("收旧简历", "keep an old resume");
    default: return t("做一件事", "do something");
  }
}
/** Actions whose "denied" lines are about something held back on its way out. */
export const LEAK_ACTIONS = ["outbound", "hook"] as const;
/** The hook's reasons that are not "personal information was in what went out" (tools/ai-guard-hook.mjs `queue`): this app's own web
 *  addresses called from a command, files the command names that could not be read, one command that both reads the user's data and goes
 *  on the network, and a command turned away because AI is stopped. Each has words of its own; none is said to be a leak. */
const HOOK_OTHER: Record<string, Reason> = { app_web: "app_web", files_unreadable: "files", data_and_network: "data_net", stopped: "stopped" };
/** A line about personal information that was held back on its way out (as opposed to a command turned away for another reason).
 *  A hook line with no reason at all is an older one, from before the hook said why: read as before. */
export const isLeakBlock = (it: Pick<LogItem, "action" | "blockedKind"> & { why?: string | null }) =>
  !!it.blockedKind || ((LEAK_ACTIONS as readonly string[]).includes(it.action) && !(it.action === "hook" && (it.why ?? "").split(",")[0] in HOOK_OTHER));
/** How a line that did not get done ended: "refused" (the app said no), "stopped" (stopped by the user), "error", or null. */
export function failKind(it: Pick<LogItem, "action" | "result" | "blockedKind"> & { why?: string | null }): "refused" | "stopped" | "error" | null {
  const r = failReason(it);
  if (!r) return null;
  return r === "ended_run" || r === "stopped" || r === "job_stopped" ||r === "cut_all" || r === "cut_kind" || r === "cut_job" || r === "by_user" || r === "closed" || r === "mail_closed" || r === "skipped" ? "stopped" : r === "error" || r === "log" || r === "mail_fail" ? "error" : "refused";
}
/** by_user: a tailoring the user ended at the job itself (its own buttons there, or "Not a fit"), not with the stop button.
 *  closed: the app was closed while it was being written.
 *  mail_login: the email sync's tool is signed in to pay per use, not the subscription; mail_fail: an email sync that did not
 *  work for one of its own reasons (the codes of mail-text.ts failText); skipped: the user skipped that sync; mail_closed: the app
 *  was closed (Ctrl+C, the terminal closed) during that sync: not the user's skip, not a failure (mail-text.ts closedRunText). */
type Reason = "ended_run" | "restart" | "stopped" | "job_stopped" | "cut_all" | "cut_kind" | "cut_job" | "by_user" | "closed"| "check" | "key" | "log" | "api_cap" | "api_off" | "api_old" | "done_before" | "error" | "refused" | "app_web" | "files" | "data_net"
  | "mail_login" | "mail_fail" | "skipped" | "mail_closed" | "auth_denied" | "auth_no_window" | "auth_waiting";
/** The email check's own reasons a run did not work (mail-runner FAIL_CODES), plus "failed" / "no_record" when it said none. */
const MAIL_FAILS = ["signed_out", "no_gmail", "lock", "quota", "timeout", "other", "failed", "no_record"];
const isMailRow = (it: { action: string; who?: string }) => it.action === "mail_check" || it.action === "mail" || it.who === "mail";
/** The tool's name as the user knows it, from the record's tool code. */
const mailTool = (t: T, tool: string | null | undefined) => tool === "codex" ? "Codex" : tool === "claude" ? "Claude Code" : t("你的 AI 工具", "your AI tool");
/** Why an email check did not run, in the record: the same meaning as on Applications (mail-text.ts failText), without the
 *  buttons that live there. */
export function mailWhyText(t: T, code: string, tool: string | null | undefined): string {
  const n = mailTool(t, tool);
  switch (code) {
    case "mail_api_login": case "api_login": return t(`${n} 是按用量付费的方式登录的，不是订阅；同步邮件只走订阅，这样连不上 Gmail，所以这次没同步。在 ${n} 里退出，再用订阅账号登录就行。`,
      `${n} is signed in to pay per use, not with your subscription. Email sync runs on your subscription only and can't reach Gmail this way, so it didn't sync. In ${n}, sign out and sign in again with your subscription account.`);
    case "signed_out": return t(`${n} 退出登录了，所以这次没同步。打开它登录一次就行。`, `${n} was signed out, so it didn't sync. Open it and sign in once.`);
    case "no_gmail": return t(`${n} 里没接上 Gmail，或者断开了，所以这次没同步。在 ${n} 的设置里把 Gmail 连上就行。`, `Gmail wasn't connected in ${n}, so it didn't sync. Connect Gmail in ${n}'s settings.`);
    case "lock": return t("为了安全这次没有读信：只能看邮件的限制没生效。", "For safety, no email was read: the read-only limit wasn't in place.");
    case "quota": return t(`${n} 的额度用完了，所以这次没同步。额度恢复后会照常同步。`, `Your ${n} plan had run out, so it didn't sync. It syncs as usual once the plan is back.`);
    case "timeout": return t("同步了 10 分钟还没完，先停了。", "It stopped after 10 minutes.");
    case "skipped": return t("你跳过了这一次。下次照常同步。", "You skipped this one. The next one runs as usual.");
    default: return t("没同步成，原因不明。你的资料没受影响。", "It didn't sync, for an unknown reason. Your data is fine.");
  }
}
/** Why a line was not done, from its `why` code (lib/guard README, "Log page data"); null when it was done. An unknown code
 *  falls back on the result: never shown as it is. */
export function failReason(it: Pick<LogItem, "action" | "result" | "blockedKind"> & { why?: string | null }): Reason | null {
  if (it.action === "stop" || it.action === "resume" || it.action === "save_text" || it.action === "stop_file" || it.action === "log_file" || it.action === "file_flag") return null;
  if (it.result === "blocked" && isLeakBlock(it)) return null;
  if (it.action === "undo" || it.action === "undo_cancel") return null;
  if (!["refused", "stopped", "killed", "blocked", "error", "failed"].includes(it.result)) return null;
  const code = (it.why ?? "").split(",")[0];
  if (it.action === "hook" && code in HOOK_OTHER) return HOOK_OTHER[code];
  // the email sync: a pay-per-use login, a skip, or one of its own reasons (never "API billing not allowed")
  if (code === "mail_api_login" || (code === "api_login" && isMailRow(it))) return "mail_login";
  if (code === "skipped" && isMailRow(it)) return "skipped";
  if (code === "app_closed" && isMailRow(it)) return "mail_closed";
  if (isMailRow(it) && MAIL_FAILS.includes(code)) return "mail_fail";
  switch (code) {
    case "stopped": return "stopped";
    // one job paused: said as that (not "AI was stopped"). cut_*: the run was going when the stop came (lib/tailor-run.ts runOne)
    case "card_stopped": return "job_stopped";
    case "cut_all": case "cut_kind": case "cut_job": return code;
    case "ended_here": return "by_user";   // lib/tailor-run.ts runOne
    case "ended_run": return "ended_run";   // the user ended this one run in the list (core.ts stopRun)
    case "restart_needed": return "restart";   // the app was updated under the running server
    case "app_closed": return "closed";
    case "check_failed": return "check";
    case "key_shaped": case "looks_like_key": return "key";
    case "log_failed": return "log";
    case "auth_denied": case "auth_no_window": case "auth_waiting": return code;
    case "api_cap": return "api_cap";
    case "not_subscription": return "api_off";
    case "api_consent_old": return "api_old";
    // a hand-in for a task already done or cancelled (lib/agent.ts claim, closedTask): harmless, nothing changed
    case "task_closed": return "done_before";
    case "error": return "error";
  }
  if (it.result === "stopped" || it.result === "killed") return "stopped";
  if (it.result === "error") return "error";
  // a "denied" line with no code of its own was turned away by a stop
  if (it.result === "blocked" && !code) return "stopped";
  return "refused";
}

/** An email check that ran (result ok) but read no email: "no_jobs" (no job marked as applied yet) or "paused" (the page was not
 *  opened for a long while). Its line never says "checked"; the words mean what Applications says (mail-text.ts noJobsText, lastText). */
export function mailIdle(it: { action: string; who?: string; result: string; why?: string | null }): "no_jobs" | "paused" | null {
  if (!isMailRow(it) || it.result !== "ok") return null;
  const code = (it.why ?? "").split(",")[0];
  return code === "no_jobs" || code === "paused" ? code : null;
}
/** The kinds of saved form answer in the order of lib/answers.ts CATS (a test checks they match): the log keeps only the number (`a3`), this names it.
 *  The name of the kind of question, never what the answer says. */
export const ANSWER_NAMES: { zh: string; en: string }[] = [
  { zh: "期望薪资", en: "Expected salary" }, { zh: "最早到岗时间", en: "Earliest start date" }, { zh: "是否愿意搬家", en: "Willing to relocate" },
  { zh: "是否接受出差", en: "Willing to travel" }, { zh: "是否接受夜班", en: "Night shifts" }, { zh: "是否接受周末上班", en: "Weekends" }, { zh: "实习结束后是否返校", en: "Back to school after the internship" },
  { zh: "能否全职", en: "Available full-time" }, { zh: "能否兼职", en: "Available part-time" }, { zh: "是否接受 on-site", en: "Willing to work on-site" },
  { zh: "是否接受 remote", en: "Open to remote work" }, { zh: "期望工作地点", en: "Preferred work location" }, { zh: "有没有驾照", en: "Has a driver's license" },
  { zh: "有没有车", en: "Has a car" }, { zh: "推荐人", en: "References" },
];
function answerName(part: string | null | undefined): { zh: string; en: string } | null {
  const m = /^a(\d{1,2})$/.exec(part ?? "");
  return m ? ANSWER_NAMES[Number(m[1]) - 1] ?? null : null;
}
/** Which part of the profile interview a skip closed, by its code (e1 is the first experience, p1 the first project, d1 the first education,
 *  or a section's name): never what the user said there. */
function partText(_t: T, part: string | null | undefined): { zh: string; en: string } {
  const m = /^([epd])(\d{1,3})$/.exec(part ?? "");
  if (m) return m[1] === "e" ? { zh: `第 ${m[2]} 段经历`, en: `experience ${m[2]}` } : m[1] === "p" ? { zh: `第 ${m[2]} 个项目`, en: `project ${m[2]}` } : { zh: `第 ${m[2]} 段教育`, en: `education ${m[2]}` };
  const sec: Record<string, { zh: string; en: string }> = { education: { zh: "教育这一块", en: "the education section" }, skills: { zh: "技能这一块", en: "the skills section" },
    extras: { zh: "补充这一块", en: "the extras section" }, motivation: { zh: "求职动机这一块", en: "the part on why this kind of work" }, all: { zh: "剩下的几段", en: "the rest" }, target_check: { zh: "求职目标这一块", en: "the target check" } };
  return sec[part ?? ""] ?? { zh: "一段经历", en: "an experience" };
}
/** One line: what happened, to which job. `job` is the job's name ("" when the line is not about a job);
 *  `target` the line of the run a take-back or "不撤了" is about. */
export function actionText(t: T, it: Pick<LogItem, "action" | "who" | "result" | "blockedKind" | "domain"> & { scope?: LogItem["scope"]; detail?: Detail | null; why?: string | null; restored?: number | null; step?: string | null; part?: string | null }, job: string, target = ""): string {
  const on = (zh: string, en: string) => (job ? t(`${zh}：${job}`, `${en}: ${job}`) : t(zh, en));
  const idle = mailIdle(it);
  if (idle === "no_jobs") return t("这次没同步：还没有标过「已投」的岗位", "Not synced: no job is marked as applied yet");
  // (no 暂停 / pause here: the record has one pair of words for stopping, 停下 / 恢复)
  if (idle === "paused") return t("这次没同步：好久没打开这个网页", "Not synced: this page wasn't opened for a long time");
  const fail = failReason(it);
  if (fail) {
    const w = wantText(t, it.action);
    // the job last, after the title's own words (a removed job's name has brackets of its own)
    const zj = job ? `：${job}` : "", ej = job ? `: ${job}` : "";
    const say = (zh: string, en: string) => t(`想${w}，${zh}${zj}`, `Tried to ${w}, but ${en}${ej}`);
    switch (fail) {
      case "skipped": return t("跳过了这一次同步邮件", "Skipped this email sync");
      // the same words as the tailoring line closed midway ("Open JobHunt 关掉了，没写完"), said of a sync
      case "mail_closed": return t("同步邮件到一半，Open JobHunt 关掉了，没同步完", "Email sync cut short: Open JobHunt was closed before it finished");
      case "mail_fail": return t("这次同步邮件没成", "This email sync didn't work");
      case "mail_login": return say("登录的不是订阅，没让它同步", "it wasn't signed in with your subscription, so it didn't sync");
      // a command of the chat AI that the hook turned away, as what it was (these lines are always the chat AI's)
      case "app_web": return t("拦下了：对话里的 AI 想用命令直接操作本应用的网页", "Blocked: the AI in your chat tried to use this app's web pages straight from a command");
      case "files": return t("拦下了：对话里的 AI 的一条命令点名的文件读不了，没法检查", "Blocked: a command of the AI in your chat named files that could not be read, so it could not be checked");
      case "data_net": return t("拦下了：对话里的 AI 的一条命令既读你的资料又要联网", "Blocked: one command of the AI in your chat both read your data and went on the network");
      case "stopped": return say("被停下拦住", "AI was stopped");
      // one job paused (the extension turned away, or a writing that was not started): said as that
      case "job_stopped": return say("这个岗位暂停了，没让它做", "this job was paused, so it was not allowed");
      // it was running when the stop came: cut off, with the stop's own words
      case "cut_all": return say("被你停下所有 AI 打断，没写完", "it was cut off when all AI was stopped");
      case "cut_kind": return say("被你暂停所有写材料打断，没写完", "it was cut off when all writing was paused");
      case "cut_job": return say("被你暂停这个岗位打断，没写完", "it was cut off when this job was paused");
      // (the Pause of the list, of the page's block and of the job's own row all end up here: no "at the job")
      case "by_user": return say("你暂停或撤销了，没写完", "you paused it or took it back before it finished");
      case "closed": return say("Open JobHunt 关掉了，没写完", "Open JobHunt was closed before it finished");
      case "ended_run": return say("这一次被结束了，没做完", "this run was ended before it finished");
      case "restart": return say("网站要先重启，没让它做", "the app has to be restarted first, so it was not done");
      case "check": return say("没通过检查", "it did not pass the check");
      case "key": return say("里面有像 Key 的内容，没让它做", "it held something shaped like a key, so it was not allowed");
      case "log": return say("记录写不进去，所以没做", "the record could not be written, so it was not done");
      case "api_cap": return say("今天用 API 的份数到了，没让它做", "today's number on the API was used up, so it was not allowed");
      case "api_off": return say("没有允许用 API，没让它做", "API billing is not allowed, so it was not done");
      case "api_old": return say("API 说明更新了，要你重新同意，没让它做", "the API guide changed and needs your yes again, so it was not done");
      case "auth_denied": return say("你在小窗里点了「不允许」，没改", "you pressed Don't allow in the window, so nothing changed");
      case "auth_no_window": return say("小窗没弹出来或没人点，没改", "the window could not be shown or was not answered, so nothing changed");
      case "auth_waiting": return say("上一个小窗还开着，没改", "a window was still open, so nothing changed");
      case "error": return say("出错没做成", "it went wrong and was not done");
      default: return say("没让它做", "it was not allowed");
    }
  }
  if (it.result === "blocked" && isLeakBlock(it)) {
    const kind = it.blockedKind ? blockedKindText(t, it.blockedKind) : t("个人信息", "personal information");
    const to = it.domain ? t(`发到 ${it.domain}`, ` to ${it.domain}`) : t("发到别处", " elsewhere");
    const w = whoText(t, it.who), gap = /[A-Za-z]$/.test(w) ? " " : "";
    return t(`拦下了：${w}${gap}想把你的${kind}${to}`, `Blocked: ${w} tried to send your ${kind}${to}`);
  }
  switch (it.action) {
    case "doctor": return t("检查了网页是否在运行", "Checked that the app is running");
    case "profile_get": return t("读了你的档案（不含联系方式原文）", "Read your profile (without your contact details)");
    case "profile_reveal": return t("读了你的档案，包括联系方式", "Read your profile, including contact details");
    case "facts_get": return t("读了你的经历", "Read your facts");
    case "interview_next": return t("取了下一道建档问题", "Took the next profile question");
    case "interview_note": return t("记下了建档问到哪", "Noted how far the profile questions are");
    case "interview_deep": return t("选定了要细问的经历", "Chose the experience to ask about in depth");
    case "resume_keep": return t("收下了你在对话里给的旧简历，存在这台电脑上", "Kept the old resume you gave in the chat, on this computer");
    case "interview_skip": { const p = partText(t, it.part); return on(`把建档里的${p.zh}标成了「没更多可讲」`, `Marked ${p.en} of the profile interview as having nothing more to say`); }
    case "tasks_list": return t("看了要做的任务", "Looked at the open tasks");
    case "applied_list": return t("看了投过的岗位", "Looked at the jobs you applied to");
    case "task_get": return on("取了写材料的任务", "Took the writing task");
    case "profile_set": {
      const f = profileFields(t, it.detail);
      return f.length ? t(`改了你的档案：${listNames(t, f)}`, `Changed your profile: ${listNames(t, f)}`) : t("改了你的档案", "Changed your profile");
    }
    // the apply permission, said in the chat: which level, and that the user allowed more in the window of the computer
    case "apply_auth": {
      if (it.part === "allowed") return t("投递授权放宽到「生成材料并填表」：你在电脑弹出的小窗里点了「允许」", "Apply permission raised to \"Prepare materials and fill forms\": you pressed Allow in the window on your computer");
      return it.part === "materials" ? t("投递授权定为「只生成材料」：你在对话里选的，由 AI 记下", "Apply permission set to \"Prepare materials only\": chosen in the chat, written down by the AI")
        : t("投递授权定为「生成材料并填表」：你在对话里选的，由 AI 记下", "Apply permission set to \"Prepare materials and fill forms\": chosen in the chat, written down by the AI");
    }
    // the steps of setting up on the web page (lib/setup-run.ts)
    case "setup": {
      const run = it.result === "running";
      switch (it.part) {
        case "read": return run ? t("正在读你的旧简历", "Reading your old resume") : t("读了你的旧简历，把内容记进了档案", "Read your old resume and added what it says to your profile");
        case "questions": return run ? t("正在想要问你什么", "Working out what to ask you") : t("按你的经历想好了要问的问题", "Worked out what to ask about your experience");
        case "digest": return run ? t("正在记下你讲的经历", "Writing down what you told") : t("把你讲的经历记进了档案", "Added what you told to your profile");
        case "base": return run ? t("正在写底稿简历", "Writing the base resume") : t("写了底稿简历", "Wrote the base resume");
        default: return t("帮你建档", "Worked on your profile");
      }
    }
    case "facts_add": {
      const n = added(it.detail, "facts"), f = profileFields(t, it.detail);
      const head = n ? t(`在档案里加了 ${n} 条内容`, `Added ${things(n, "fact", "facts")} to your profile`) : t("在档案里加了内容", "Added facts to your profile");   // (the facts are experiences, education and skills: not all "经历")
      return f.length ? t(`${head}，并填了${listNames(t, f)}`, `${head}, and filled in ${listNames(t, f)}`) : head;
    }
    // the lists of how things are written (lib/writing.ts): the action only, never the words
    case "facts_edit": return on("改了一条经历", "Changed a fact");
    case "facts_remove": return on("删了经历", "Deleted facts");
    case "prefs_list": return t("看了你的写法要求", "Looked at your writing lists");
    case "prefs_add": return on("加了一条写法要求", "Added a writing item");
    case "prefs_edit": return on("改了一条写法要求", "Changed a writing item");
    case "prefs_remove": return on("删了一条写法要求", "Deleted a writing item");
    case "prefs_reset": return on("把写法要求恢复成了默认", "Restored a writing list to the defaults");
    // the saved answers to the common form questions (lib/answers.ts): the action only, never the answer
    case "answers_list": return t("看了你存的申请表答案", "Looked at your saved form answers");
    case "answers_reveal": return t("看了你存的申请表答案，包括期望薪资的数字", "Looked at your saved form answers, including the salary figures");
    case "answers_set": { const n = answerName(it.part); return n ? on(`存了或改了申请表答案「${n.zh}」`, `Saved or changed the form answer "${n.en}"`) : on("存了或改了一条申请表答案", "Saved or changed a form answer"); }
    case "answers_remove": { const n = answerName(it.part); return n ? on(`删了申请表答案「${n.zh}」`, `Deleted the form answer "${n.en}"`) : on("删了一条申请表答案", "Deleted a form answer"); }
    case "task_submit": return job ? t(`给 ${job} 写了材料`, `Wrote materials for ${job}`) : t("交了写好的内容", "Handed in what it wrote");
    case "tailor": {
      if (it.result !== "running") return job ? t(`给 ${job} 写了材料`, `Wrote materials for ${job}`) : t("写了材料", "Wrote materials");
      // still at it: said so, with the step the run is at when the page was drawn (the guard keeps it in memory; it comes in the
      // language the run started in, so an English page leaves a Chinese one out, as runStep does)
      const step = it.step?.trim(), shown = step && !(t("zh", "en") === "en" && hasCjk(step)) ? ` · ${step}` : "";
      return `${job ? t(`正在给 ${job} 写材料`, `Writing materials for ${job}`) : t("正在写材料", "Writing materials")}${shown}`;
    }
    // the user's own "Undo" of a tailoring, on the job's row (the line of the run it ended says "stopped")
    case "tailor_cancel": return on("撤销了这次定制材料", "Took back this tailoring");
    case "jobs_add": return on("加了一个岗位", "Added a job");
    // hands-off applying (lib/pick.ts): the day's jobs picked, one marked to apply to, a mark taken off
    // jobs_pick only reads: it lists the recommended jobs and changes nothing
    case "jobs_pick": return t("看了岗位库里推荐的岗位", "Looked at the jobs the library recommends");
    // one command can touch several jobs: the line says how many, and `job` then holds all their names
    case "jobs_want": { const n = it.detail?.jobIds.length ?? 0; return n > 1 ? on(`把 ${n} 个岗位标成要投`, `Marked ${n} jobs to apply to`) : on("把岗位标成要投", "Marked a job to apply to"); }
    case "jobs_unwant": { const n = it.detail?.jobIds.length ?? 0; return n > 1 ? on(`取消了 ${n} 个要投的岗位`, `Took ${n} jobs off the to-apply list`) : on("取消了一个要投的岗位", "Took a job off the to-apply list"); }
    case "jobs_import": return t("导入了岗位库", "Loaded the job library");
    case "jobs": return on("加了岗位", "Added jobs");
    case "track_submit": {
      const n = it.detail?.jobIds.length ?? 0;
      return n > 1 ? t(`更新了 ${n} 个岗位的投递进度`, `Updated the application status of ${n} jobs`) : on("更新了投递进度", "Updated an application status");
    }
    case "handoff": return job ? t(`把 ${job} 的资料交给插件`, `Handed ${job} to the extension`) : t("把资料交给插件", "Handed a job to the extension");
    case "fill": return on("插件填了申请表", "The extension filled a form");
    // the daily email check logs "mail_check"
    // (the record does not say who started it, by hand or the daily check: the log line has no such field)
    case "mail": case "mail_check": return t("同步了邮件", "Synced your email");
    case "save_text": return t("有一段像 Key 的文字没有保存", "Some text shaped like a key was not saved");
    case "hook": return t("拦下了对话里的 AI 往外发的一步", "Blocked a step of your chat AI that sent something out");
    // who did it is on the line below ("你" / "You"), so these lines start with the verb
    case "stop": case "resume": return stopLine(t, it.action, it.scope, job);
    case "api_on": return t("允许了用 API", "Allowed API billing");
    case "api_off": return t("关掉了用 API", "Turned API billing off");
    case "api_cap_set": return t("改了每天用 API 的份数", "Changed the daily number on the API");
    case "undo": {
      if (undoChangedNothing(it)) {
        const why = it.why ? whyText(t, it.why) : t("一处都没改成", "nothing could be changed");
        return target ? t(`想撤回「${target}」，没撤成：${why}`, `Tried to take back "${target}", but it was not taken back: ${why}`) : t(`想撤回 AI 做的事，没撤成：${why}`, `Tried to take back something AI did, but it was not taken back: ${why}`);
      }
      const part = it.result === "partly";
      return target ? (part ? t(`撤回了「${target}」的一部分`, `Took back part of "${target}"`) : t(`撤回了「${target}」`, `Took back "${target}"`))
        : part ? t("撤回了 AI 做的事的一部分", "Took back part of something AI did") : t("撤回了 AI 做的事", "Took back something AI did");
    }
    case "undo_cancel": {
      if (undoChangedNothing(it)) return target ? t(`点了「不撤了」，但「${target}」没放回`, `Pressed "Put it back", but "${target}" was not put back`) : t("点了「不撤了」，但没放回", "Pressed \"Put it back\", but nothing was put back");
      const part = it.result === "partly";
      return target ? (part ? t(`点了「不撤了」，「${target}」只放回了一部分`, `Put back part of "${target}"`) : t(`点了「不撤了」，放回了「${target}」`, `Put back "${target}"`))
        : t("撤回后又点了「不撤了」", "Put back what was taken back");
    }
    case "backup_restart": return t("重新开始备份记录", "Started a new backup of the record");
    case "log_export": return t("导出了 AI 记录", "Exported the AI activity record");
    case "mail_skip": return t("跳过了一次同步邮件", "Skipped one email sync");
    case "orphan_cleanup": return t("上次没关干净的 AI 程序，这次启动时关掉了", "AI programs left from last time were ended at start-up");
    case "outbound": return t("往外发了一次请求", "Sent one request out");
    case "extra_update": return t("更新了大公司岗位库（只读公开数据，没有发出任何个人信息）", "Updated the big-company job library (public data only; no personal information was sent)");
    case "stop_file": return t("停下的记号被改过，已改回停下", "The stop marker was reset, so it was put back to stopped");
    case "log_file": case "file_flag": return t("记录的备份文件做了一次检查", "The record's backup file was checked");
    // an action with no words of its own yet: never its code as it is (scripts/guard-ui.test.mjs names every command's action)
    default: return on("做了一件事", "Did something");
  }
}

export function blockedKindText(t: T, k: string): string {
  switch (k) {
    case "name": return t("姓名", "name");
    case "email": return t("邮箱", "email");
    case "phone": return t("电话", "phone");
    case "address": return t("地址", "address");
    case "url": case "website": return t("个人主页", "personal website");
    case "visa": case "status": case "sponsor": return t("身份和担保情况", "work status and sponsorship");
    case "voluntary": return t("自愿题答案", "voluntary answers");
    case "fact": case "facts": case "passage": return t("经历", "experience");
    case "answer": return t("档案里的回答", "answers from your profile");
    default: return t("个人信息", "personal information");
  }
}

/** A tool as the user knows it: the email sync's codes ("claude", "codex") by their names; any other name as it is. */
export const toolLabel = (tool: string) => tool === "claude" ? "Claude Code" : tool === "codex" ? "Codex" : tool;
/** An email sync line's starter, short, for the second line ("同步邮件 · 你点的 · …"); "" when the line does not say (older lines). */
export function triggerTag(t: T, trigger: string | null | undefined): string {
  switch (trigger) {
    case "manual": return t("你点的", "by you");
    case "schedule": return t("后台定时", "background check");
    case "catchup": return t("后台定时补的", "background check, made up");
    case "enable": return t("打开定时时的第一次", "first sync of the background check");
    case "retry": return t("你点的再试一次", "you pressed Try again");
    default: return "";
  }
}
/** The same, in full, for the "Started by" row of the opened line; "" when the line does not say. */
export function triggerDetail(t: T, trigger: string | null | undefined): string {
  switch (trigger) {
    case "manual": return t("你点了「同步邮件」", "You pressed Sync email");
    case "schedule": return t("后台定时看，每天到点自己开始", "The background check, at its daily time");
    case "catchup": return t("后台定时看：到点时电脑没开，或好久没打开网页，打开网页后补的", "The background check, made up once you opened the page (the computer was off at its time, or you were away a while)");
    case "enable": return t("你打开「后台定时看邮件」时，先做的第一次同步", "The first sync, done when you turned on Check email in the background");
    case "retry": return t("你点了「再试一次」", "You pressed Try again");
    default: return "";
  }
}

/** The second line: who · what started it (email sync) · tool · usage · which plan. Chat AI usage is not known to the page, so it says nothing about it. */
export function metaText(t: T, it: Pick<LogItem, "who" | "tool" | "tokens" | "billing"> & { trigger?: string | null; started?: string; client?: string | null; model?: string | null }): string {
  // (`started`: the words of log-text.ts startedTag, which knows the runs that are not an email sync; a chat's tool is the one it says it is)
  const tool = it.tool && it.tool !== "oj" ? toolLabel(it.tool) : it.client ? `${it.client === "antigravity" ? "Antigravity" : toolLabel(it.client)}${t("（工具自己说的）", " (as the tool says)")}` : "";
  return [whoText(t, it.who), it.started ?? triggerTag(t, it.trigger), tool, it.model ?? "", it.who === "chat_ai" ? "" : tokensText(t, it.tokens), billingText(t, it.billing)].filter(Boolean).join(" · ");
}

/** What sits at the right of a line when there is no button. */
export function undoStateText(t: T, it: Pick<LogItem, "undo" | "undoWhy" | "result" | "action"> & { blockedKind?: string | null; why?: string | null }): string {
  if (it.result === "blocked" && isLeakBlock({ action: it.action, blockedKind: it.blockedKind ?? null, why: it.why })) return t("没有发出去", "Not sent");
  if (it.undo === "done") return t("已撤回", "Taken back");
  // the reasons are not on the line (you changed it, or it may not be AI's): said in the note at the take-back
  if (it.undo === "partial") return t("撤回了一部分 · 有几处保持原样", "Partly taken back · some places stay as they are");
  if (it.action === "api_on" || it.action === "api_off") return t("到「设置」改 →", "Change it in Settings →");
  if (it.result === "submitted") return t("已经交给公司，撤不回", "Already sent to the company; can't be taken back");
  return "";
}

export function resultText(t: T, r: string): string {
  switch (r) {
    case "ok": return t("做完了", "Done");
    case "running": return t("还在做", "Still running");
    case "refused": return t("没让它做", "Not allowed");
    case "error": return t("没做成", "Did not finish");
    case "killed": case "stopped": return t("被停下", "Stopped");
    case "blocked": return t("拦下了，没有发出去", "Blocked, not sent");
    case "restored": return t("已改回", "Put back");
    case "partly": return t("只做成了一部分", "Done in part");
    case "failed": return t("没做成", "Did not happen");
    case "started": return t("刚开始", "Just started");
    case "submitted": return t("已经交给公司", "Sent to the company");
    // a code the page does not know is never shown as it is
    default: return t("没记下结果", "No result recorded");
  }
}

/** A take-back or "不撤了" line that changed nothing at all (the app says so with `restored: 0` or a failed status). */
export const undoChangedNothing = (it: Pick<LogItem, "action" | "result"> & { restored?: number | null }) =>
  (it.action === "undo" || it.action === "undo_cancel") && (it.result === "failed" || it.restored === 0);

/** The "结果" of a line's details, in words; never a code. */
export function rowResult(t: T, it: Pick<LogItem, "action" | "result" | "blockedKind"> & { why?: string | null; restored?: number | null }): string {
  if (it.action === "undo") return undoChangedNothing(it) ? t("没撤成", "Not taken back") : it.result === "partly" ? t("撤回了一部分", "Partly taken back") : it.result === "ok" ? t("撤回了", "Taken back") : resultText(t, it.result);
  if (it.action === "undo_cancel") return undoChangedNothing(it) ? t("没放回", "Not put back") : it.result === "partly" ? t("只放回了一部分", "Put back in part") : it.result === "ok" ? t("放回了", "Put back") : resultText(t, it.result);
  const idle = mailIdle(it);
  if (idle === "no_jobs") return t("没同步，还没有投的岗位", "Not synced: nothing applied yet");
  if (idle === "paused") return t("没同步，好久没打开网页", "Not synced: page not opened for a while");
  switch (failReason(it)) {
    case null: return resultText(t, it.result);
    case "skipped": return t("你跳过了", "You skipped it");
    case "mail_closed": return t("网页关掉了，没同步完", "The app was closed, not finished");
    case "mail_fail": return t("没同步成", "Didn't sync");
    case "mail_login": return t("没让它同步", "Not synced");
    case "stopped": return t("被停下拦住", "Stopped");
    case "job_stopped": return t("这个岗位暂停了", "This job was paused");
    case "cut_all": return t("被停下所有 AI 打断", "Cut off by stopping all AI");
    case "cut_kind": return t("被暂停所有写材料打断", "Cut off by pausing all writing");
    case "cut_job": return t("被暂停这个岗位打断", "Cut off by pausing this job");
    case "by_user": return t("你暂停或撤销了，没写完", "Paused or taken back by you, not finished");
    case "closed": return t("网页关掉了，没写完", "The app was closed, not finished");
    case "ended_run": return t("这一次被结束了", "This run was ended");
    case "restart": return t("网站要先重启", "The app needs a restart");
    case "check": return t("没通过检查", "Did not pass the check");
    case "log": return t("记录写不进去，没做", "Not recorded, so not done");
    case "done_before": return t("任务已经结束，这次没再收", "Task already over, not taken");
    case "error": return t("出错没做成", "Went wrong, not done");
    default: return t("没让它做", "Not allowed");
  }
}

/** Why a line was not done, as far as the record knows: nothing finer is made up. "" when it was done. */
export function reasonDetail(t: T, it: Pick<LogItem, "action" | "result" | "blockedKind"> & { why?: string | null; restored?: number | null; tool?: string | null }): string {
  if (undoChangedNothing(it)) return it.why ? `${t("没改成的原因：", "Why: ")}${whyText(t, it.why)}${t("。", ".")}` : t("一处都没改成，记录里没有更细的原因。", "Nothing was changed; the record has no finer reason.");
  const code = (it.why ?? "").split(",")[0];
  const idle = mailIdle(it);
  if (idle === "no_jobs") return t("还没有标过「已投」的岗位，所以这次没同步，没读邮件。投了岗位后才会同步。", "No job is marked as applied yet, so it didn't sync and no email was read. It starts once you have applied somewhere.");
  if (idle === "paused") return t("好久没打开这个网页，这次就没同步，没读邮件；下次打开网页时会补上。", "This page wasn't opened for a long time, so it didn't sync and no email was read. It syncs when you open the page.");
  switch (failReason(it)) {
    case null: return "";
    case "skipped": case "mail_fail": case "mail_login": return mailWhyText(t, code, it.tool);
    case "mail_closed": return t("同步到一半时 Open JobHunt 被关掉了（在终端按了 Ctrl+C，或关了终端）。这次没同步完，什么都没改；下次同步会补上。",
      "Open JobHunt was closed partway through this sync (Ctrl+C in the terminal, or the terminal was closed). It didn't finish and nothing was changed; the next sync catches up.");
    case "stopped": return t("当时 AI 是停下的。", "AI was stopped at the time.");
    case "ended_run": return t("你结束了这一次，别的 AI 照常。它不会接着做。", "You ended this run; other AI went on as usual. It will not go on.");
    case "restart": return t("网站开着的时候 Open JobHunt 更新了，要先重启网站，所以没让它做。", "Open JobHunt was updated while the app was running and it has to be restarted first, so this was not done.");
    case "job_stopped": return t("当时这个岗位的 AI 是暂停的。", "AI for this job was paused at the time.");
    // the run had begun: the stop reached it while it was working (not a stop that was already there)
    case "cut_all": return t("这次做到一半时，你点了「停下所有 AI」，就停在那里。写到一半的不会丢；点「恢复 AI」后，到那个岗位点「继续」接着写。", "You stopped all AI while this was being done, and it ended there. Unfinished work is kept: after \"Resume AI\", press \"Resume\" on that job to go on.");
    case "cut_kind": return t("这次做到一半时，所有写材料被暂停了，就停在那里。写到一半的不会丢；点页面上方黄条里写材料那一行的「继续」后，再到那个岗位点「继续」接着写。", "All writing was paused while this was being done, and it ended there. Unfinished work is kept: press \"Resume\" on the writing line of the yellow bar at the top of the page, then \"Resume\" on that job to go on.");
    case "cut_job": return t("这次做到一半时，这个岗位的 AI 暂停了，就停在那里。写到一半的不会丢；点页面上方黄条里的「看是哪几个」，给这个岗位点「继续」接着写。", "AI for this job was paused while this was being done, and it ended there. Unfinished work is kept: press \"Show which\" in the yellow bar at the top of the page, then \"Resume\" for this job to go on.");
    case "app_web": return t("这个网页的地址是给你在浏览器里用的；你的 AI 要做事得走 node oj.mjs，那样每一步都有记录、能撤回。这次什么都没做成，你的资料没有被发到别处。",
      "This app's web addresses are for you, in the browser; your AI works through node oj.mjs, where every step is recorded and can be taken back. Nothing was done this time, and none of your information went anywhere.");
    case "files": return t("这条命令点名的文件读不了，或者太多太大，没法确认里面没有访问本应用、也没有往外发你的资料，所以没让它运行。",
      "The files this command named could not be read, or were too many or too large, so it could not be checked for requests to this app or for your information going out. It was not run.");
    case "data_net": return t("同一条命令里既读了你的资料（档案、经历或数据文件夹里的文件），又要联网。个人信息只用来申请岗位，所以没让它运行。",
      "One command both read your data (your profile, your facts, or files in the data folder) and went on the network. Your personal information is used only to apply for jobs, so it was not run.");
    case "closed": return t("写到一半时 Open JobHunt 被关掉了（在终端按了 Ctrl+C，或关了终端）。写到一半的不会丢：再打开后会从那里接着写，除非那时 AI 是停下的。", "Open JobHunt was closed while this was being written (Ctrl+C in the terminal, or the terminal was closed). Unfinished work is kept: when the app is opened again it goes on from there, unless AI is stopped then.");
    // the job's own buttons are not named here: these screens keep to one pair of words (scripts/guard-ui.test.mjs)
    case "by_user": return t("这次定制是你暂停、撤销或标了不合适的（在清单、材料定制那一栏或岗位那里），就停在那里。写到一半的不会丢；暂停的，回到那个岗位点「继续」就接着写，其他的回到那个岗位再点一次。", "You paused it, took it back or marked the job not a fit (in the list, in the Tailoring block or at the job), and this tailoring ended there. Unfinished work is kept; if you paused it, press \"Resume\" on that job to go on, otherwise open the job and press its button again.");
    case "check": return t("Open JobHunt 在这台电脑上检查你的 AI 交来的内容，这次没通过，所以没存。", "Open JobHunt checks on this computer what your AI hands in; this did not pass, so it was not saved.");
    case "key": return t("交来的内容里有一段像 Key（密钥）的文字，为了安全没存。", "What was handed in held text shaped like a key (a secret), so it was not saved.");
    case "log": return t("这一步没能写进记录；记不下来的事不做。", "This step could not be written to the record, and what can't be recorded is not done.");
    case "api_cap": return t("今天用 API 的份数已经用完。", "Today's number on the API was used up.");
    case "api_off": return t("你没有允许用 API 付费。", "You have not allowed API billing.");
    case "api_old": return t("API 的说明更新了，要你重新同意。", "The API guide changed and needs your yes again.");
    case "done_before": return t("这个任务之前已经结束了（材料已经交过，或任务取消了），这次交来的就没再收。什么都没改。", "This task was already over (its materials were handed in before, or it was cancelled), so this hand-in was not taken. Nothing changed.");
    case "error": return t("做的时候出错了。记录里只有「出错」，没有更细的原因。", "Something went wrong. The record says only that, with no finer reason.");
    default: return t("Open JobHunt 没让它做。记录里没有更细的原因。", "Open JobHunt did not allow it. The record has no finer reason.");
  }
}

export type VerifyAnswer = { ok: boolean; checked: number; firstBad: { id: number; at: string | null; label: string } | null; backupMissing: boolean };
/** The one line under the page's intro. */
export function verifyText(t: T, v: VerifyAnswer | null, when?: string): { tone: "good" | "bad" | "plain"; text: string } {
  if (!v) return { tone: "plain", text: t("这次没核对成。", "The check did not run.") };
  if (v.backupMissing) return { tone: "bad", text: t("记录的备份文件不见了。记录本身还在，但没法再和备份对照，也不会自己重新备份。",
    "The record's backup file is missing. The record itself is still here, but it can no longer be checked against a backup, and no new backup starts by itself.") };
  if (!v.ok) {
    const at = v.firstBad?.at && when ? when : "";
    return { tone: "bad", text: t(`记录对不上：从第 ${v.firstBad?.id ?? "?"} 条${at ? `（${at}）` : ""}开始，和备份不一致，可能被改过或删过。你的资料本身没受影响，新的 AI 动作照常记录。`,
      `The record doesn't match: from entry ${v.firstBad?.id ?? "?"}${at ? ` (${at})` : ""} on, it differs from the backup and may have been changed or deleted. Your information is not affected, and new AI actions are still recorded.`) };
  }
  return { tone: "good", text: t(`✓ 记录核对正常 · 刚才查过 ${v.checked.toLocaleString("en-US")} 条`, `✓ Record checks out · ${v.checked.toLocaleString("en-US")} entries just checked`) };
}

// ------------------------------------------------------------------------------------------------ take-back and its "Undo"

/** What a request came back with (guard-client's Answer): status 0 = no answer at all. */
export type Reply<D> = { ok: boolean; status: number; data: D | null };
export type UndoReply = { records: number; kept: number; done?: number; refused?: { id: number; code: string }[]; partial?: { why: string; table: string; column?: string }[] };

/** What a take-back left as it is, by reason: changed by the user since; not surely made by AI (kept to be safe); already different.
 *  `list` words for the popup's "不会动" list, sentence words for the result note. An answer without reasons counts all as changed. */
export function keptParts(t: T, d: Pick<UndoReply, "kept" | "partial">, form: "list" | "sentence"): string[] {
  // counted as the user sees places: a job's stage and its dates are one
  const by = new Map<string, number>();
  if (d.partial) for (const x of uniquePlaces(t, d.partial)) by.set(x.why, (by.get(x.why) ?? 0) + 1);
  else if (d.kept) by.set("changed_since", d.kept);
  const n = (k: string) => by.get(k) ?? 0;
  const mine = n("changed_since"), unsure = n("not_made_by_run"), work = n("has_later_work"), ai = n("changed_by_later_ai");
  const other = [...by.values()].reduce((a, b) => a + b, 0) - mine - unsure - work - ai;
  const out: string[] = [];
  const s = form === "sentence";
  const pl = (k: number) => (k === 1 ? "One place" : `${k} places`);
  if (mine) out.push(s ? t(`你后来自己改过的 ${mine} 处没动`, `${mine === 1 ? "The one place you changed since stays" : `The ${mine} places you changed since stay`} as you left ${mine === 1 ? "it" : "them"}`)
    : t(`你后来自己改过的 ${mine} 处`, mine === 1 ? "The one place you changed yourself since" : `${mine} places you changed yourself since`));
  if (unsure) out.push(s ? t(`有 ${unsure} 处分不清是不是 AI 加的，为了安全没删`, `${pl(unsure)} may not have been added by AI, so ${unsure === 1 ? "it was" : "they were"} kept to be safe`)
    : t(`分不清是不是 AI 加的 ${unsure} 处：为了安全不删`, `${pl(unsure)} that may not have been added by AI: kept to be safe`));
  if (work) out.push(s ? t(`有 ${work} 处后来有了简历或填表内容，或你在上面做过操作，为了不丢，没删`, `${pl(work)} later got a resume or form answers, or you did something on ${work === 1 ? "it" : "them"}, so ${work === 1 ? "it was" : "they were"} kept so nothing is lost`)
    : t(`后来有了简历或填表内容、或你做过操作的 ${work} 处：为了不丢，不删`, `${pl(work)} that later got a resume or form answers, or that you did something on: kept so nothing is lost`));
  if (ai) out.push(s ? t(`有 ${ai} 处后来又被 AI 改过，没动`, `${pl(ai)} changed by AI again later, so ${ai === 1 ? "it stays" : "they stay"} as ${ai === 1 ? "it is" : "they are"}`)
    : t(`后来又被 AI 改过的 ${ai} 处`, `${pl(ai)} AI changed again later`));
  if (other) out.push(s ? t(`另有 ${other} 处已经不是原来的样子，没动`, `${other === 1 ? "One more place had" : `${other} more places had`} already changed, so ${other === 1 ? "it stays" : "they stay"} as ${other === 1 ? "it is" : "they are"}`)
    : t(`已经不是原来样子的 ${other} 处`, other === 1 ? "One place that had already changed" : `${other} places that had already changed`));
  return out;
}
/** The places of a list of codes, once each (one place, one reason: the first given). */
export function uniquePlaces(t: T, list: { table: string; column?: string | null; why: string }[]): { place: string; why: string }[] {
  const seen = new Map<string, string>();
  for (const x of list) { const p = placeName(t, x.table, x.column); if (!seen.has(p)) seen.set(p, x.why); }
  return [...seen.entries()].map(([place, why]) => ({ place, why }));
}
/** records / leftRecords / expiredRecords count things (as the take-back popup lists them); restored / left / details are places. */
export type CancelReply = {
  restored: number; left: number; expired: boolean; failed?: boolean;
  records?: number; leftRecords?: number; expiredRecords?: number;
  details?: { table: string; column?: string; why: "changed_since" | "gone" | "exists" | string }[];
};
/** good: something really changed back; can: offer "Undo" (only when something was taken back). */
export type Said = { text: string; good: boolean; can: boolean };

/** After "Take back" (one line, or all of today: `line` is the line's words, or "" for today). */
export function undoResultText(t: T, r: Reply<UndoReply>, line: string): Said {
  if (r.status === 0) return { text: t("没连上网页，不知道撤没撤成。刷新这一页，看记录和你的资料现在的样子。", "Couldn't reach the app, so it's not known whether this was taken back. Reload this page and check the record and your information."), good: false, can: false };
  if (r.status === 403) return { text: t("没撤成：只能在这个网页上点。你的资料没变。", "Not taken back: this only works from this page. Nothing changed."), good: false, can: false };
  if (!r.ok || !r.data) return { text: t("没撤成，你的资料没变。再点一次。", "Not taken back; nothing changed. Press again."), good: false, can: false };
  const d = r.data;
  if (d.records === 0) return { text: d.refused?.length
    ? t("这件已经撤不回了（撤回过，或过了保留期），你的资料没变。", "This can't be taken back any more (already taken back, or kept too long). Nothing changed.")
    : t("没有可撤回的了，你的资料没变。", "Nothing left to take back. Nothing changed."), good: false, can: false };
  const parts = keptParts(t, d, "sentence");
  // nothing changed at all: not "taken back", and why
  if (d.done === 0) {
    const why = parts.length ? t(`：${parts.join("；")}`, `: ${parts.join(". ")}`) : t("：一处都没改成", ": nothing could be changed");
    return { text: line ? t(`想撤回「${line}」，没撤成${why}。`, `"${line}" was not taken back${why}.`) : t(`没撤成${why}。`, `Nothing was taken back${why}.`), good: false, can: false };
  }
  const what = line ? t(`已撤回「${line}」`, `Taken back: "${line}"`) : t(`撤回了 ${d.records} 件事`, `${things(d.records, "thing", "things")} taken back`);
  const kept = parts.length ? t(`。${parts.join("；")}`, `. ${parts.join(". ")}`) : "";
  return { text: `${what}${kept}${t("。", ".")}${changeMindHint(t)}`, good: true, can: true };
}
/** Said with every take-back, before the 12 seconds start: the way back, and that it is short. */
export const changeMindHint = (t: T) => t("12 秒内点「不撤了」可以放回去。", " Within 12 seconds, \"Put it back\" restores it.");
/** The note's button that cancels a take-back ("Undo" read like "take back" to people: two words for opposite things). */
export const changeMindLabel = (t: T) => t("不撤了", "Put it back");
export const changeMindBusy = (t: T) => t("正在放回…", "Putting back…");

/** Why one place was not put back. */
export function whyText(t: T, why: string): string {
  switch (why) {
    case "changed_since": return t("你后来改过", "you changed it since");
    case "gone": return t("后来已经不在了", "it is gone since");
    case "exists": return t("那里已经有了新的一条", "something new is in its place");
    case "not_made_by_run": return t("分不清是不是 AI 加的，为了安全没删", "it may not have been added by AI, so it was kept to be safe");
    case "has_later_work": return t("这个岗位后来有了简历或填表内容，或你在上面做过操作，为了不丢，没删", "the job later got a resume or form answers, or you did something on it, so it was kept so nothing is lost");
    case "changed_by_later_ai": return t("后来又被 AI 改过", "AI changed it again later");
    default: return t("没法放回", "could not be put back");
  }
}
/** One place that was not put back, said as the user would: "投递进度没放回，你后来改成了别的". */
export function placeSentence(t: T, place: string, why: string): string {
  const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
  switch (why) {
    case "changed_since": return t(`${place}没放回，你后来改成了别的`, `${cap(place)} was not put back: you changed it since`);
    case "gone": return t(`${place}没放回，它后来已经不在了`, `${cap(place)} was not put back: it is gone since`);
    case "exists": return t(`${place}没放回，那里已经有了新的`, `${cap(place)} was not put back: something new is there now`);
    case "changed_by_later_ai": return t(`${place}没放回，后来又被 AI 改过`, `${cap(place)} was not put back: AI changed it again later`);
    case "not_made_by_run": return t(`${place}留着：分不清是不是 AI 加的，为了安全没删`, `${cap(place)} stays: it may not have been added by AI, so it was kept to be safe`);
    case "has_later_work": return t(`${place}留着：后来有了简历或填表内容，或你在上面做过操作，为了不丢，没删`, `${cap(place)} stays: it later got a resume or form answers, or you did something on it, so nothing is lost`);
    default: return t(`${place}没放回`, `${cap(place)} was not put back`);
  }
}
/** Where things stayed, one sentence per place (a job's stage and its dates once), at most three. */
export function whereText(t: T, details: NonNullable<CancelReply["details"]>): string {
  const u = uniquePlaces(t, details);
  if (!u.length) return t("有几处没放回", "Some places were not put back");
  const head = u.slice(0, 3).map((x) => placeSentence(t, x.place, x.why)), more = u.length - head.length;
  return t(`${head.join("；")}${more ? `；另有 ${more} 处没放回` : ""}`, `${head.join("; ")}${more ? `; ${more} more ${more === 1 ? "place was" : "places were"} not put back` : ""}`);
}

/** What taking back all of today would empty: said above the red button. "" when nothing would be left empty. */
export function clearsText(t: T, o: { profile: boolean; facts: boolean }): string {
  if (o.profile && o.facts) return t("这会把今天建的档案也清空：档案和经历都会变回空的，要重新建档。", "This also empties the profile you set up today: your profile and your experience go back to empty, and you would set them up again.");
  if (o.profile) return t("这会把今天建的档案也清空：档案会变回空的，要重新建档。", "This also empties the profile you set up today: it goes back to empty, and you would set it up again.");
  if (o.facts) return t("这会把你的经历清空：现在的经历都是今天加的，会全部删掉。", "This empties your experience: everything in it was added today and will be removed.");
  return "";
}

/** After "不撤了" on a take-back: say only what really happened. "Put back" only when something was. */
export function cancelResultText(t: T, r: Reply<CancelReply>): Said {
  const no = (zh: string, en: string): Said => ({ text: t(zh, en), good: false, can: false });
  if (r.status === 0) return no("没连上网页，不知道「不撤了」做没做成。刷新这一页，看记录和你的资料现在的样子。", "Couldn't reach the app, so it's not known whether it was put back. Reload this page and check the record and your information.");
  if (r.status === 403) return no("没放回去：「不撤了」只能在这个网页上点。你的资料没变，撤回照旧算数。", "Not put back: this only works from this page. Nothing changed; the take-back stands.");
  const d = r.data;
  if (r.status === 409 || d?.failed) return no("没放回去，你的资料没变：撤回以后，那里又有了新内容（比如你自己又加了同一个岗位）。撤回照旧算数。",
    "Not put back, and nothing changed: since the take-back, something new is in its place (for example, you added the same job again). The take-back stands.");
  if (!r.ok || !d) return no("没放回去。刷新这一页，看你的资料现在的样子。", "Not put back. Reload this page and check your information.");
  if (typeof d.records === "number") {
    // counted in things, as the take-back popup listed them; where something stayed, named with the reason
    const n = d.records, leftN = d.leftRecords ?? 0, late = d.expiredRecords ?? 0;
    const lateZh = late ? `另外 ${late} 件超过 12 秒了，没放回，撤回照旧算数。` : "";
    const lateEn = late ? ` ${late === 1 ? "One more thing was" : `${late} more things were`} past the 12 seconds, so ${late === 1 ? "its" : "their"} take-back stands.` : "";
    if (n === 0 && (late > 0 || d.expired)) return no("超过 12 秒了，撤回已经定下，不能再「不撤了」。要改回来，请自己改。", "More than 12 seconds have passed, so the take-back stays. To change it back, edit it yourself.");
    if (n === 0) return no("没有要放回的，你的资料没变。", "Nothing to put back. Nothing changed.");
    if (leftN === 0 || d.left === 0) {
      const all = n === 1 ? t("不撤了：放回去了。", "Put back.") : t(`不撤了：${n} 件都放回去了。`, `Put back: all ${n} things.`);
      return { text: `${all}${t(lateZh, lateEn)}`, good: true, can: false };
    }
    const where = whereText(t, d.details ?? []);
    // nothing came back: never "put back 1 thing"
    if (d.restored === 0) return no(`没放回去。${where}。${lateZh}`, `Nothing was put back. ${where}.${lateEn}`);
    const whole = n - leftN;
    if (whole === 0) return { text: t(`不撤了：只放回了一部分。${where}。${lateZh}`, `Only part of it was put back. ${where}.${lateEn}`), good: true, can: false };
    return { text: t(`不撤了：${whole} 件都放回去了，另外 ${leftN} 件只放回了一部分。${where}。${lateZh}`,
      `Put back: ${things(whole, "thing", "things")} in full, ${leftN} only in part. ${where}.${lateEn}`), good: true, can: false };
  }
  if (d.restored > 0 && d.left > 0) return { text: t(`不撤了：放回了 ${d.restored} 处；${d.left} 处你后来又改过，没动。`,
    `Put back: ${things(d.restored, "place", "places")}. ${d.left === 1 ? "One place you changed since stays" : `${d.left} places you changed since stay`} as you left ${d.left === 1 ? "it" : "them"}.`), good: true, can: false };
  if (d.restored > 0) return { text: t("不撤了：都放回去了。", "Put back: everything is as it was before the take-back."), good: true, can: false };
  if (d.expired) return no("超过 12 秒了，撤回已经定下，不能再「不撤了」。要改回来，请自己改。", "More than 12 seconds have passed, so the take-back stays. To change it back, edit it yourself.");
  if (d.left > 0) return no(`没放回去，你的资料没变：这 ${d.left} 处你后来又改过。撤回照旧算数。`,
    `Not put back, and nothing changed: you changed ${d.left === 1 ? "that place" : `those ${d.left} places`} since. The take-back stands.`);
  return no("没有要放回的，你的资料没变。", "Nothing to put back. Nothing changed.");
}

/** The button under a missing backup, and what it says when done or not. */
export const backupButton = (t: T) => t("重新开始备份", "Start a new backup");
export const backupNote = (t: T) => t("会用现在的记录重新写一份备份，以后照常对照。丢掉之前是否被改过，这样查不出来。",
  "Writes a new backup from the record as it is now, and checks go on against it. Whether anything was changed before the loss can't be found this way.");
export const backupDone = (t: T, rows: number) => t(`已重新备份，共 ${rows.toLocaleString("en-US")} 条。`, `New backup made: ${rows.toLocaleString("en-US")} entries.`);
export const backupFailed = (t: T) => t("没备份成，再点一次。", "The backup was not made; press again.");

// ------------------------------------------------------------------------------------------------ API billing

export const CAP_OPTIONS = [3, 5, 10, 20, 30] as const;
/** The dialog's main button works only with both boxes ticked and a daily number. */
export const canTurnOnApi = (ackBudget: boolean, ackBilling: boolean, cap: number) => ackBudget && ackBilling && Number.isInteger(cap) && cap >= 1 && cap <= 50;

/** The amber tag in the header, said as it really is; null when API billing is off. */
export function apiBadgeText(t: T, a: ApiState | null | undefined): string | null {
  if (!a) return null;
  if (a.consentOld) return t("API 先不用 · 说明更新了", "API off for now · guide updated");
  if (!a.allowed) return null;
  if (a.usedToday >= a.cap) return t(`API 今天已到 ${a.cap} 份`, `API: ${a.cap} of ${a.cap} today`);
  if (a.lastBilling === "api") return t(`正在用 API 付费 · 今天 ${a.usedToday}/${a.cap} 份`, `Paying by API · ${a.usedToday}/${a.cap} today`);
  if (a.lastBilling === "subscription") return t("已允许用 API · 现在走订阅", "API allowed · using your plan");
  return t("已允许用 API", "API billing allowed");
}

/** What holds the spending down besides the day's number, tool by tool, as it is set when the tool is started (lib/guard/ai-launch.ts:
 *  Claude Code gets a ceiling for each call, Codex has no such setting). Said before the switch is turned on and where it is on. */
export const apiCeilingText = (t: T) => t(
  "Claude Code：每次调用最多花 $0.50（写一份材料要调用几次；按它自己的估算，可能略超）。Codex：没有单次上限，只受这里设的每天份数限制。",
  "Claude Code: at most $0.50 for each call (one set of materials takes several calls; by its own estimate, so it can go slightly over). Codex: no ceiling for a call, only the number a day set here.");

/** The summary on the right of the profile section. */
export function apiSummary(t: T, a: ApiState | null | undefined): string {
  if (a?.consentOld) return t("说明更新了，要再看一遍", "Guide updated, read it again");
  if (!a?.allowed) return t("只用订阅", "Your plan only");
  if (a.usedToday >= a.cap) return t(`API 今天已到 ${a.cap} 份`, `API: ${a.cap} of ${a.cap} today`);
  return t(`允许用 API · 每天最多 ${a.cap} 份`, `API allowed · at most ${a.cap} a day`);
}

/** "上次写材料：走 API …" (only when something ran). */
export function lastRunText(t: T, last: string | null | undefined): string {
  if (last === "api") return t("上次写材料：走 API（你的 AI 工具登录的是 API 账号）。", "Last run: on the API (your AI tool is signed in with an API account).");
  if (last === "subscription") return t("上次写材料：走订阅（你的 AI 工具登录的是订阅账号，所以还在用订阅）。要走 API，按说明第 2 步登录。",
    "Last run: on your plan (your AI tool is signed in to your plan, so that is still used). To use the API, sign in as in step 2 of the guide.");
  return "";
}
