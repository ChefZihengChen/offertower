// What email sync says (docs/specs/每天自动看邮件_设计.md section 5, changed by Zane 2026-12-17: a "Sync email" button, and the
// daily check as its own switch in the settings): the button and its line on Applications, the settings block, the reasons a sync
// did not work, the pop-up. Imports nothing but types, so the client components use it and a plain Node test can load it
// (scripts/track-ui.test.mjs). Every sentence is written in both languages here.
import type { T } from "@/lib/i18n";
import type { DetectedTool, LastRun as CoreRun, MailState as CoreState } from "@/lib/mail-auto-core";

export type { DetectedTool };
export type FailReason = "signed_out" | "no_gmail" | "lock" | "quota" | "timeout" | "api_login" | "other";
/** The last run as the page reads it. updated: how many jobs it changed by itself (does not drop when one is undone); undone: how
 *  many of those were taken back; toPick: emails it left for the user to pick. Optional: older answers do not carry them. */
export type LastRun = CoreRun & { updated?: number; undone?: number; toPick?: number; picked?: number; toPickRun?: number; skipped?: boolean; closed?: boolean };
/** The last run was skipped by the user (not cut by "Stop all AI"): the answer says so with `skipped` or the reason "skipped".
 *  A run cut short because the app was closed is never a skip (`closed`, below). */
export const skippedRun = (r: LastRun) => r.closed !== true && (r.skipped === true || (r.reason as string | null) === "skipped");
/** The app was closed (Ctrl+C, the terminal closed) while this run was going: not the user's skip, not a failure. Only when the
 *  answer says so (`closed: true`); an older answer without it keeps the words it had. */
export const closedRun = (r: LastRun) => r.closed === true;
/** What a sync cut short by closing the app means, the same on Applications, in the settings and in the AI record (guard-text.ts). */
export const closedRunText = (t: T) => t("同步到一半时 Open JobHunt 被关掉了，这次没同步完，什么都没改；下次同步会补上",
  "Open JobHunt was closed partway through, so this sync didn't finish and nothing changed; the next sync catches up");
/** caughtUp: why the last run was a catch-up ("missed": the computer was off at the time; "paused": the page was not opened
 *  for a long while). A plain true from an older answer means one of the two.
 *  connected: a tool was picked and its first sync worked; schedule: the daily background check is on. Optional until the
 *  answer carries them: before that, "enabled" meant both. */
export type MailState = Omit<CoreState, "lastRun" | "caughtUp"> & { lastRun: LastRun | null; caughtUp: boolean | "missed" | "paused" | null; connected?: boolean; schedule?: boolean };
export const connectedOf = (s: Pick<MailState, "enabled"> & { connected?: boolean }) => s.connected ?? s.enabled;
export const scheduleOf = (s: Pick<MailState, "enabled"> & { schedule?: boolean }) => s.schedule ?? s.enabled;

/**
 * Where the background switch is: "Settings", section "Email tracking" (the address opens that section). If the block moves,
 * change these three and every pointer to it follows. (/profile#email-alerts still lands here: profile/MovedHash.tsx.)
 */
export const SETTINGS_PLACE = { href: "/settings#email-alerts", zh: "设置", en: "Settings" } as const;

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
/** How long ago: "刚刚", "5 分钟前", "2 小时前", "3 天前". */
export function agoText(t: T, ms: number, nowMs: number): string {
  const min = Math.max(0, Math.floor((nowMs - ms) / 60000));
  if (min < 1) return t("刚刚", "just now");
  if (min < 60) return t(`${min} 分钟前`, `${min} ${min === 1 ? "minute" : "minutes"} ago`);
  const h = Math.floor(min / 60);
  if (h < 24) return t(`${h} 小时前`, `${h} ${h === 1 ? "hour" : "hours"} ago`);
  const d = Math.floor(h / 24);
  return t(`${d} 天前`, `${d} ${d === 1 ? "day" : "days"} ago`);
}
/** The next daily check: today at that time if it is still ahead, else tomorrow. */
export function nextRunText(t: T, time: string, nowMs: number): string {
  const m = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  const n = new Date(nowMs);
  const at = new Date(n.getFullYear(), n.getMonth(), n.getDate(), Number(m?.[1] ?? 7), Number(m?.[2] ?? 0)).getTime();
  return at > nowMs ? t(`今天 ${clockText(time)}`, `today ${clockText(time)}`) : t(`明天 ${clockText(time)}`, `tomorrow ${clockText(time)}`);
}

// ------------------------------------------------------------------------------------------------ the sync button (both places)

/** One name for the button on both pages (Applications and the settings), and in every sentence that names it. */
export const syncLabel = (t: T) => t("同步邮件", "Sync email");
export const syncingLabel = (t: T) => t("正在同步…", "Syncing…");
/** The small words next to either button: the same action, the same words. Before the first sync, what the first one reads. */
export const syncHint = (t: T, connected = true) => connected
  ? t("只查上次同步到现在的邮件", "Only checks email since the last sync")
  : t("第一次会查最近 30 天的邮件", "The first sync checks the last 30 days");

// ------------------------------------------------------------------------------------------------ connecting (the first sync)

export const connectTitle = (t: T) => t("先连上你的邮箱", "Connect your email first");
export const connectText = (t: T, tool: string) => t(`同步时，你的 ${tool} 去 Gmail 看投过的岗位有没有回音，状态自动改好。`,
  `When you sync, your ${tool} checks Gmail for replies about jobs you applied to and updates their status.`);
export const privacyText = (t: T) => t("邮件内容会经过你的 AI 服务商；它只能看，不能发、删、改你的邮件。用的是你自己的订阅额度。",
  "Your email passes through your AI provider. It can only read: it can't send, delete or change anything. It uses your own AI plan.");
export const costText = (t: T) => t("第一次查最近 30 天的邮件，用的额度多一些；以后每次只查上次同步到现在的。",
  "The first sync reads the last 30 days and uses more of your plan; after that, each sync reads only what came since the last one.");
export const startSyncLabel = (t: T) => t("开始同步", "Start sync");
export const startScheduleLabel = (t: T) => t("同步一次并打开", "Sync once and turn on");
export const noJobsText = (t: T) => t("投了岗位后才会去看。", "It starts once you have applied somewhere.");
export const usingText = (t: T, tool: string) => t(`用 ${tool}`, `Using ${tool}`);
export const enablingText = (t: T) => t("正在查最近 30 天的邮件…", "Reading the last 30 days of email…");
export const enablingHint = (t: T) => t("一般一两分钟，好了这里会自动更新，你可以先去别的页面。", "Usually a minute or two. This updates by itself; feel free to go elsewhere.");
/**
 * The first sync worked. Only what was read and changed: the emails to pick are said by the line above it (lastText), which follows
 * every pick, so the two never disagree. picks: the run brought emails to pick (then it is not "no news");
 * noJobs: nothing applied yet, so nothing was read ("Connected." only).
 */
export function firstDoneText(t: T, read: number, k: number, picks = false, noJobs = false) {
  if (noJobs) return t("连上了。", "Connected.");
  const zh = [`看了 ${read} 封`], en = [`Read ${read} ${read === 1 ? "email" : "emails"}`];
  if (k > 0) { zh.push(`改了 ${k} 个岗位`); en.push(`updated ${k} ${k === 1 ? "job" : "jobs"}`); }
  else if (!picks) { zh.push("暂时没有新进展"); en.push("no news yet"); }
  return t(`连上了。${zh.join("，")}。`, `Connected. ${en.join(", ")}.`);
}
export const noToolText = (t: T) => t("这台电脑上没找到 Claude Code 或 Codex。装好其中一个并登录，回到这页就能同步邮件。",
  "No Claude Code or Codex found on this computer. Install one and sign in, then sync your email here.");
export const notMacText = (t: T) => t("同步邮件目前只支持 Mac。", "Email sync works on Mac only for now.");
/** A sync (or the switch) refused before it started (not a run that failed). */
export const enableRefusedText = (t: T, code: string) => code === "network"
  ? t("网络不通，请检查网络后再试一次。", "No connection. Check your network and try again.")
  : t("没开始，你的资料没受影响。请再试一次。", "It didn't start. Your data is fine. Please try again.");

// ------------------------------------------------------------------------------------------------ the line on Applications

export const runningText = (t: T) => t("正在同步邮件…", "Syncing email…");
/** Under the line: where the daily switch is (only a pointer: it is switched there, not here). */
export const scheduleWhereText = (t: T, sched: boolean, time: string) => sched
  ? t(`后台每天 ${clockText(time)} 自动同步，在「${SETTINGS_PLACE.zh}」里改 →`, `Background sync daily at ${clockText(time)}; change it in ${SETTINGS_PLACE.en} →`)
  : t(`每天自动同步在「${SETTINGS_PLACE.zh}」里开 →`, `Daily sync can be turned on in ${SETTINGS_PLACE.en} →`);

/**
 * The line about the last run, in parts: text, then the companies changed (list), then after ("，你选好了 1 封"), then the link
 * "，2 封要你选一下" (pick). Example: 上次同步：今天 7:02，看了 3 封，改了 1 个：Quillstone，你选好了 1 封，1 封要你选一下.
 * (With nothing marked as applied yet the check still reads: it looks for emails that confirm an application. noJobs is only set by a runner of an older version.)
 */
export function lastText(t: T, r: LastRun, nowMs: number): { text: string; list: boolean; after: string; pick: number; old: number } {
  const when = whenText(t, r.finishedAt || r.startedAt, nowMs);
  const plain = (text: string) => ({ text, list: false, after: "", pick: 0, old: 0 });
  // the app was closed during it: not a failure and not a skip
  if (closedRun(r)) return plain(t(`上次同步：${when}，${closedRunText(t)}`, `Last sync: ${when}. ${closedRunText(t)}`));
  // skipped (here or in "What AI is doing") or cut by "Stop all AI": not a failure, and nothing of it was kept
  if (r.stopped) return plain(skippedRun(r)
    ? t(`上次同步：${when}，你跳过了这一次，什么都没改`, `Last sync: ${when}, you skipped this one; nothing changed`)
    : t(`上次同步：${when}，这次中途停了，什么都没改`, `Last sync: ${when}, stopped partway; nothing changed`));
  if (r.paused) return plain(t("好久没打开这个网页，后台定时看先停了；下次打开时会补同步", "The background check held off: this page wasn't opened for a long time. It syncs again when you open it"));
  if (r.noJobs) return plain(noJobsText(t));
  const { updated, undone, toPick, picked, toPickRun } = runCounts(r);
  const base = t(`上次同步：${when}，看了 ${r.read} 封`, `Last sync: ${when}, ${r.read} read`);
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
/** The last run was a catch-up of the daily check, and why (only while the daily check is on). */
export const caughtUpText = (t: T, why: boolean | "missed" | "paused" | null) => why === "missed"
  ? t("到点时电脑没开，刚补同步了一次。", "The computer was off at the time, so it just synced now.")
  : why === "paused" ? t("好久没来，刚补同步了一次。", "You were away a while, so it just synced again.")
  : t("到点时没同步成（电脑没开，或好久没打开这个网页），刚补同步了一次。", "It missed its time (the computer was off, or you were away a while), so it just synced again.");
/** The tool was changed after a run that did not work: that reason is about the old tool. */
export const switchedText = (t: T, tool: string, time: string, sched = true) => sched
  ? t(`已换成 ${tool}，明天 ${clockText(time)} 会用它同步。`, `Switched to ${tool}. It syncs with it tomorrow at ${clockText(time)}.`)
  : t(`已换成 ${tool}，下次同步会用它。`, `Switched to ${tool}. The next sync uses it.`);
export const alreadyDoneText = (t: T) => t("这封已经选过了。", "This one was already picked.");
export const offAlreadyText = (t: T) => t("邮箱已经断开了，再同步一次会重新连上。", "Your email was already disconnected; syncing again connects it again.");
export const twiceText = (t: T) => t("上次多看了一遍，用了两次额度。", "The last check ran twice, so it used your plan twice.");
/** "Skip this run" here: the same words as the same button in "What AI is doing", plus that nothing changed. */
export const stoppedToast = (t: T) => t("已跳过这次同步，什么都没改。", "This sync was skipped; nothing changed.");
/** "Stop" on the first sync (email not connected yet): it ends the connecting, and the switch it may turn on (sched). */
export const firstStoppedToast = (t: T, sched = false) => sched
  ? t("已停下：邮箱没连上，后台定时看也没打开。什么都没改。", "Stopped: email isn't connected and the background check didn't turn on. Nothing changed.")
  : t("已停下：邮箱没连上，什么都没改。", "Stopped: email isn't connected. Nothing changed.");
/** Where the stop that holds email sync is taken off: "Resume AI", or the email sync line's own "Resume" (both at the top). */
const resumeWhere = (t: T, which: "all" | "mail") => which === "all"
  ? t("点页顶的「恢复 AI」", "press \"Resume AI\" at the top")
  : t("点页顶说同步邮件暂停了的那一行里的「继续」", "press \"Resume\" on the line about email sync at the top");
const stopWhat = (t: T, which: "all" | "mail") => which === "all" ? t("AI 停着", "AI is stopped") : t("同步邮件单独暂停着", "Email sync is paused");
/** Turning the daily switch on, turned away by a stop (the 409's scope): it can't be turned on now, and what to do first. */
export function scheduleStoppedText(t: T, scope: "all" | "mail" | null | undefined): string {
  const w = scope === "mail" ? "mail" : "all";
  return t(`${stopWhat(t, w)}，后台定时看现在打不开。先${resumeWhere(t, w)}，再回来打开。`,
    `${stopWhat(t, w)}, so the background check can't be turned on now. First ${resumeWhere(t, w)}, then come back and turn it on.`);
}
/** A sync turned away because AI is stopped; scope (the 409's) says by which stop. The email check's own stop can only be made
 *  by the user's AI for now (no button on the page), so these words only say where to resume. */
export function stoppedRefusedText(t: T, scope: "all" | "mail" | null | undefined): string {
  return scope === "mail"
    ? t(`暂停的只是同步邮件，所以这次没同步。要接着同步，${resumeWhere(t, "mail")}。`, `Only email sync is paused, so nothing was synced. To go on, ${resumeWhere(t, "mail")}.`)
    : t(`AI 停着，这次没同步。要同步，先${resumeWhere(t, "all")}。`, `AI is stopped, so nothing was synced. To sync, first ${resumeWhere(t, "all")}.`);
}
/**
 * AI is stopped ("all": the whole stop, resumed by "Resume AI" at the top; "mail": the email check's own stop, resumed on its
 * line at the top). connected: email is connected, so it just can't sync for the moment; else it can't be connected now. sched: the daily
 * check is on (it is held too, and a check missed while stopped is not made up).
 */
export function aiStoppedText(t: T, which: "all" | "mail", connected: boolean, sched = false): string {
  const where = resumeWhere(t, which);
  const what = stopWhat(t, which);
  if (!connected) return t(`${what}，现在连不上邮箱。先${where}，再回来同步。`, `${what}, so email can't be connected now. First ${where}, then come back and sync.`);
  return sched
    ? t(`${what}，所以现在同步不了，后台定时看也停着。要接着同步，${where}。恢复后不会补上停着时错过的那次；想马上同步，恢复后再点一次同步。`,
      `${what}, so email can't be synced now and the background check is held too. To go on, ${where}. A sync missed while stopped isn't made up; to sync right away, sync once after resuming.`)
    : t(`${what}，所以现在同步不了。要接着同步，${where}。`, `${what}, so email can't be synced now. To go on, ${where}.`);
}
export const retryToast = (t: T) => t("正在重新同步，一般一两分钟，好了在「投递跟进」看结果。", "Syncing again. Usually a minute or two; see Applications for the result.");
/** kept: emails of that run still waiting for the user to pick (undo does not touch them). */
export function undoRunToast(t: T, undone: number, skipped: number, kept = 0): string {
  const a = undone > 0 ? t(`已改回 ${undone} 个`, `${undone} changed back`) : t("没有能改回的", "Nothing to change back");
  const b = skipped > 0 ? t(`，${skipped} 个后来又变过，没动`, `; ${skipped} changed again since, left as is`) : "";
  const c = kept > 0 ? t(`，还有 ${kept} 封要你选，没动`, `; ${kept} still need you to pick, left as is`) : "";
  return `${a}${b}${c}${t("。", ".")}`;
}

// ------------------------------------------------------------------------------------------------ the settings block

export const scheduleLabel = (t: T) => t("后台定时看邮件", "Check email in the background");
export const scheduleOnText = (t: T, time: string, tool: string, next: string) =>
  t(`开着：每天 ${clockText(time)} 用 ${tool} 同步一次，下次是${next}。`, `On: syncs daily at ${clockText(time)} with ${tool}. Next: ${next}.`);
/** The switch was turned on before email was connected: the first sync is going, the daily check comes once it works. */
export const schedulePendingText = (t: T, time: string) =>
  t(`第一次同步好了就会打开，之后每天 ${clockText(time)} 同步一次。同步完之前开关按不了；不想开了，点下面的「停下」。`,
    `It turns on once the first sync works; then it syncs daily at ${clockText(time)}. The switch can't be pressed until then; to cancel, press "Stop" below.`);
export const scheduleOffText = (t: T) => t("关着：不会自己同步。想同步时点「同步邮件」。", "Off: email isn't synced on its own. Press Sync email when you want to sync.");
export const scheduleOnToast = (t: T, time: string) => t(`已打开后台定时看，每天 ${clockText(time)} 同步一次。`, `Background check on: it syncs daily at ${clockText(time)}.`);
/** stopped: AI (or email sync alone) is stopped, so syncing by hand does not work either until it is resumed. */
export const scheduleOffToast = (t: T, stopped: "all" | "mail" | null = null) => stopped
  ? t(`已关掉后台定时看。${stopWhat(t, stopped)}，手动同步也要等恢复后才能用。`, `Background check off. ${stopWhat(t, stopped)}, so syncing by hand waits until it's resumed too.`)
  : t("已关掉后台定时看。手动同步照常能用。", "Background check off. You can still sync by hand.");
/** connected false: not connected now (never, or disconnected: the answer can't tell, so it says neither). */
/** When the last sync was (by hand or in the background): one source for "上次同步" in the settings block and beside its title. */
export const lastSyncAt = (r: LastRun | null | undefined): number | null => (r ? r.finishedAt || r.startedAt || null : null);
export const lastSyncLine = (t: T, r: LastRun | null, nowMs: number, connected = true) => {
  if (!connected) return t("现在没连着邮箱。", "Email isn't connected now.");
  const at = lastSyncAt(r);
  if (!r || at === null) return t("上次同步：还没同步过", "Last sync: not yet");
  return closedRun(r)
    ? t(`上次同步：${whenText(t, at, nowMs)}，${closedRunText(t)}。`, `Last sync: ${whenText(t, at, nowMs)}. ${closedRunText(t)}.`)
    : t(`上次同步：${whenText(t, at, nowMs)}`, `Last sync: ${whenText(t, at, nowMs)}`);
};
export const goTrackText = (t: T) => t("去投递跟进看结果 →", "See results in Applications →");
export const disconnectLabel = (t: T) => t("断开邮箱", "Disconnect email");
export const disconnectText = (t: T, tool: string) => t(`断开后：后台定时看会关掉，正在进行的同步会停下，这台电脑上为同步存的设置会删掉。投递状态、邮件改过的记录和 AI 记录都留着。以后想再同步，重新连上就行。${tool} 里接的 Gmail 不会跟着断开；要断，去 ${tool} 里断。`,
  `Disconnecting turns off the background check, stops a sync that is going, and deletes what this computer keeps for syncing. Your application statuses, the changes made from email and the AI record all stay. To sync again later, just connect again. Gmail stays connected in ${tool}; to disconnect it there, do it in ${tool}.`);
export const offToast = (t: T) => t("已断开，不会再看你的邮件。投递状态和 AI 记录都留着。", "Disconnected. Your email won't be read again. Your application statuses and the AI record stay.");

/**
 * The one-line summary of the settings item (the settings page shows it next to "Email tracking"): kind, the last sync time
 * (null when none worked yet) and the words. not_connected is amber and opens the item by itself.
 */
export function mailSummary(t: T, s: Pick<MailState, "supported" | "tools" | "enabled" | "lastRun"> & { connected?: boolean; schedule?: boolean } | null, nowMs: number):
  { kind: "on" | "off" | "not_connected" | "unsupported"; lastAt: number | null; text: string; attention: boolean } {
  if (!s) return { kind: "off", lastAt: null, text: t("后台定时看：没开", "Background check: off"), attention: false };
  if (!s.supported) return { kind: "unsupported", lastAt: null, text: notMacText(t), attention: false };
  // the same time as "上次同步：…" in the block below (lastSyncLine), by hand or in the background; email is connected only after a
  // sync worked, so "not synced yet" is said only when there is no sync at all
  const lastAt = lastSyncAt(s.lastRun);
  if (!connectedOf(s)) return { kind: "not_connected", lastAt, text: t("! 还没连邮箱", "! Email not connected"), attention: true };
  if (!scheduleOf(s)) return { kind: "off", lastAt, text: t("后台定时看：没开", "Background check: off"), attention: false };
  const when = lastAt ? t(`上次同步 ${agoText(t, lastAt, nowMs)}`, `last synced ${agoText(t, lastAt, nowMs)}`) : t("还没同步过", "not synced yet");
  return { kind: "on", lastAt, text: t(`后台定时看：开着 · ${when}`, `Background check: on · ${when}`), attention: false };
}

// ------------------------------------------------------------------------------------------------ why a run did not work

/** One sentence each (the pop-up, the red line, the box after a first sync that did not work), ending in what to do.
 *  first: the first sync, so email is not connected yet (no "tomorrow as usual"). sched: the daily check is on. */
export function failText(t: T, reason: string | null | undefined, tool: string, time: string, first = false, sched = true): string {
  if (first && reason === "quota")
    return t(`${tool} 的额度用完了，所以还没连上。额度恢复后回来点「再试一次」。`, `Your ${tool} plan has run out for now, so email isn't connected yet. Press Try again once it's back.`);
  if (first && !["signed_out", "no_gmail", "lock", "timeout", "api_login"].includes(reason ?? ""))
    return t("没同步成，原因不明，所以还没连上。点「再试一次」。", "It didn't sync, for an unknown reason, so email isn't connected yet. Press Try again.");
  switch (reason as FailReason) {
    case "signed_out": return t(`${tool} 退出登录了。打开它登录一次，再点「再试一次」。`, `${tool} is signed out. Open it, sign in, then press Try again.`);
    case "no_gmail": return t(`${tool} 里还没接上 Gmail，或者断开了。在 ${tool} 的设置里把 Gmail 连上，再点「再试一次」。`,
      `Gmail isn't connected in ${tool}. Connect Gmail in ${tool}'s settings, then press Try again.`);
    case "lock": return t("为了安全这次没有读信：只能看邮件的限制没生效。点「再试一次」会重新设好。",
      "For safety, no email was read: the read-only limit wasn't in place. Try again sets it up again.");
    case "quota": return sched
      ? t(`${tool} 的额度用完了。不用管，明天 ${clockText(time)} 会照常同步；额度恢复后也可以点「再试一次」。`,
        `Your ${tool} plan has run out for now. Nothing to do: it syncs again tomorrow at ${clockText(time)}, or press Try again once it's back.`)
      : t(`${tool} 的额度用完了。额度恢复后点「再试一次」。`, `Your ${tool} plan has run out for now. Press Try again once it's back.`);
    case "timeout": return t("同步了 10 分钟还没完，先停了。点「再试一次」。", "It stopped after 10 minutes. Press Try again.");
    // the tool is signed in to pay per use, not the subscription: that has no Gmail, so nothing was read (subscription only).
    case "api_login": return t(`你的 ${tool} 现在是按用量付费的方式登录的，不是订阅，这样连不上 Gmail，所以这次没同步。在 ${tool} 里退出，再用订阅账号登录就行。`,
      `Your ${tool} is signed in to pay per use, not with your subscription, so it can't reach Gmail and this sync didn't work. In ${tool}, sign out and sign in again with your subscription account.`);
    default: return t(`没同步成，原因不明。你的资料没受影响。点「再试一次」；还不行就在「${SETTINGS_PLACE.zh}」里断开邮箱，再同步一次。`,
      `It didn't sync, for an unknown reason. Your data is fine. Press Try again; if that fails, disconnect email in ${SETTINGS_PLACE.en} and sync again.`);
  }
}
/** The red line's start: when the run that did not work was. */
export const failedWhen = (t: T, ms: number, nowMs: number) => t(`${whenText(t, ms, nowMs)} 没同步成：`, `Didn't sync ${whenText(t, ms, nowMs)}: `);
/** The pop-up's title (only for the daily check). */
export function dialogTitle(t: T, ms: number, nowMs: number): string {
  const today = new Date(ms).toDateString() === new Date(nowMs).toDateString();
  const morning = new Date(ms).getHours() < 12;
  if (today) return morning ? t("今天早上没同步成", "This morning's sync didn't work") : t("今天没同步成", "Today's sync didn't work");
  const w = whenText(t, ms, nowMs).split(" ")[0];
  return t(`${w} 没同步成`, `The sync ${/^\d/.test(w) ? `on ${w}` : w} didn't work`);
}

/** Which of the states the area is in (one at a time). "off": not connected yet (a tool is there to connect). */
export type View = "not_mac" | "no_tool" | "off" | "enabling" | "running" | "failed" | "switched" | "on";
export function viewOf(s: Pick<MailState, "supported" | "tools" | "enabled" | "enabling" | "running" | "lastRun" | "tool"> & { connected?: boolean }): View {
  if (!s.supported) return "not_mac";
  if (s.enabling) return "enabling";
  if (!connectedOf(s)) return usableTools(s.tools).length ? "off" : "no_tool";
  if (s.running) return "running";
  const r = s.lastRun;
  // a run that did not work, with the tool in use now; after a change of tool its reason no longer applies
  // (a run cut short by closing the app is not one: no red line, no "Try again")
  if (r && !r.ok && !r.stopped && !r.paused && !closedRun(r)) return r.tool && s.tool && r.tool !== s.tool ? "switched" : "failed";
  return "on";
}
