// What the "Applications" page (/track) says: the six stages, the reminders, the record lines, the filters and the dates.
// Imports nothing but types, so the client components use it and a plain Node test can load it (scripts/track-ui.test.mjs).
import type { T } from "@/lib/i18n";
import type { HistoryLine, MailChange, Reminder, Source, Stage, TrackItem } from "@/lib/track-core";

type L = { zh: string; en: string };

/** The six stages in the order of the dropdown, with the line shown when the pointer rests on one. */
export const STAGE_LIST: Stage[] = ["applied", "assessment", "interview", "offer", "rejected", "dropped"];
export const STAGE: Record<Stage, L & { hint: L; tone: string }> = {
  applied: { zh: "已投", en: "Applied", hint: { zh: "投了，还没消息", en: "Sent, no news yet" }, tone: "bg-slate-100 text-slate-800" },
  assessment: { zh: "测评", en: "Assessment", hint: { zh: "让你做在线测评或作业", en: "An online test or take-home" }, tone: "bg-blue-50 text-blue-900" },
  interview: { zh: "面试", en: "Interview", hint: { zh: "约了面试，含电话面", en: "Any interview, phone screens included" }, tone: "bg-blue-50 text-blue-900" },
  offer: { zh: "offer", en: "Offer", hint: { zh: "拿到 offer", en: "You got an offer" }, tone: "bg-emerald-100 text-emerald-900" },
  rejected: { zh: "被拒", en: "Rejected", hint: { zh: "收到拒信", en: "They said no" }, tone: "bg-rose-50 text-rose-900" },
  dropped: { zh: "不跟了", en: "Dropped", hint: { zh: "你撤回了，或者等太久不想等了", en: "You withdrew, or stopped waiting" }, tone: "bg-slate-100 text-slate-500" },
};
export const stageName = (t: T, s: Stage) => t(STAGE[s].zh, STAGE[s].en);
/** A stage name to put right after Chinese words: "改成面试", but "改成 offer" (a space before a Latin word). */
export const stageAfter = (t: T, s: Stage) => t(/^[A-Za-z]/.test(STAGE[s].zh) ? ` ${STAGE[s].zh}` : STAGE[s].zh, STAGE[s].en);
/** The stages still going on; "rejected" and "dropped" are over. */
export const isActive = (s: Stage) => s !== "rejected" && s !== "dropped";
/** The stages with a date of their own (a test's deadline, the interview day, the day to answer an offer). */
export const hasDate = (s: Stage) => s === "assessment" || s === "interview" || s === "offer";
export const dateLabel = (t: T, s: Stage) =>
  s === "assessment" ? t("测评截止", "Assessment due") : s === "interview" ? t("面试日期", "Interview date") : t("答复期限", "Reply by");

// ------------------------------------------------------------------------------------------------ filters

export type Filter = "remind" | "active" | Stage | "all";
export const FILTERS: Filter[] = ["remind", "active", ...STAGE_LIST, "all"];
export type Counts = { all: number; active: number; remind: number } & Record<Stage, number>;
export const filterName = (t: T, f: Filter) =>
  f === "remind" ? t("该跟进", "To follow up") : f === "active" ? t("进行中", "Open") : f === "all" ? t("全部", "All") : stageName(t, f);
export const countOf = (c: Counts, f: Filter) => c[f];

/** The rows a filter and a search show. The search looks in the company and the job title, any case. A job the daily email
 *  check just moved to "rejected" or "dropped" stays under "Open" while its mark shows (7 days), so the user sees what it did. */
export function visible<I extends Pick<TrackItem, "stage" | "reminder" | "company" | "title"> & { mail_change?: unknown }>(items: I[], f: Filter, search: string): I[] {
  const s = search.trim().toLowerCase();
  return items.filter((i) => (f === "all" ? true : f === "active" ? isActive(i.stage) || !!i.mail_change : f === "remind" ? !!i.reminder : i.stage === f)
    && (!s || i.company.toLowerCase().includes(s) || i.title.toLowerCase().includes(s)));
}

/** What the list says when a filter or a search shows nothing. */
export function emptyText(t: T, f: Filter, search: string) {
  if (search.trim()) return t(`没找到包含「${search.trim()}」的岗位。`, `No jobs match "${search.trim()}".`);
  if (f === "remind") return t("现在没有要跟进的。", "Nothing to follow up right now.");
  if (f === "active") return t("没有还在进行中的岗位。", "No open applications.");
  if (f === "all") return t("还没有投过的岗位。", "Nothing applied yet.");
  return t(`没有状态是「${stageName(t, f)}」的岗位。`, `No jobs with status ${stageName(t, f)}.`);
}

// ------------------------------------------------------------------------------------------------ dates

/** The calendar day of a database time ("2026-12-13 15:04:05.123+00") in the user's time zone, as YYYY-MM-DD. */
export function dayOf(ts: string | null | undefined, tz: string): string {
  if (!ts) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(ts)) return ts;
  const iso = ts.trim().replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00");
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return ts.slice(0, 10);
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}
/** A short date: 12/13 in this year, 2025/12/13 in another. */
export function shortDate(day: string, today: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  return m[1] === today.slice(0, 4) ? `${m[2]}/${m[3]}` : `${m[1]}/${m[2]}/${m[3]}`;
}

// ------------------------------------------------------------------------------------------------ reminders

/** The one line that says why a job needs the user's eye today. */
export function reminderText(t: T, i: { stage: Stage; due_on: string | null; reminder: Reminder }, today: string): string {
  const r = i.reminder;
  if (!r) return "";
  const date = i.due_on ? shortDate(i.due_on, today) : "";
  const d = r.days;
  if (r.kind === "quiet") return t(`投了 ${d} 天，没有消息`, `Applied ${d} days ago, no news`);
  if (i.stage === "assessment")
    return r.kind === "due_past" ? t(`测评截止日 ${date} 已过：做完了吗？`, `Assessment was due ${date}. Done?`)
      : d === 0 ? t("测评今天截止", "Assessment due today") : t(`测评 ${date} 截止，还有 ${d} 天`, `Assessment due ${date}, ${d} ${d === 1 ? "day" : "days"} left`);
  if (i.stage === "interview")
    return r.kind === "due_past" ? t(`面试（${date}）过了，有结果吗？`, `Interview was on ${date}. Any news?`)
      : d === 0 ? t("面试就在今天", "Interview today") : d === 1 ? t(`面试在明天（${date}）`, `Interview tomorrow (${date})`)
      : t(`面试在 ${date}，还有 ${d} 天`, `Interview on ${date}, in ${d} days`);
  return r.kind === "due_past" ? t(`offer 答复期限 ${date} 已过`, `Offer reply was due ${date}`)
    : d === 0 ? t("offer 今天要答复", "Offer reply due today") : t(`offer ${date} 要答复，还有 ${d} 天`, `Offer reply due ${date}, ${d} ${d === 1 ? "day" : "days"} left`);
}

// ------------------------------------------------------------------------------------------------ the record of a job

/** Where a change came from, said the way a person would. */
function byWhom(t: T, s: Source, first: boolean, auto = false): string {
  if (first && s === "ai_email") return auto ? t("你的 AI 读到投递确认信，自动记的", "your AI found the confirmation email and recorded it")
    : t("你的 AI 读到投递确认信，你选的", "your AI found the confirmation email; you picked the job");
  switch (s) {
    case "extension": return t("浏览器插件在提交成功页记的", "the extension saw the confirmation page");
    case "daily_ask": return t("你在「这几个投了吗」里答的", "your answer to \"did you apply?\"");
    case "ai_email": return auto ? t("你的 AI 读邮件后自动改的", "your AI changed it from your email")
      : t("你的 AI 读邮件建议，你确认的", "your AI suggested it from your email; you confirmed");
    case "ai_chat": return t("你在对话里告诉 AI 的", "you told your AI");
    default: return first ? t("你在网页上标的", "you marked it here") : t("你改的", "by you");
  }
}

/** undo: this is the change "Undo" on the record takes back (the newest stage change still standing). */
/** undo: this line can be taken back. unapply: the applied line the user's AI recorded from the chat; its "Undo" is the
 *  row's "I didn't apply" (same confirm). */
export type RecordLine = { id: number | string; text: string; evidence: string | null; undone: boolean; undo: boolean; unapply?: boolean };

/** The record under an opened row: the day it was applied, then every change the user made or confirmed. The applied line
 *  carries the day of applying (for an answer to the daily question: the day the apply page was opened), the others the
 *  day they were made. Suggestions still waiting are shown in "To confirm", not here. */
export function recordLines(t: T, history: HistoryLine[], item: { applied_at: string }, tz: string, today: string): RecordLine[] {
  const applied = shortDate(dayOf(item.applied_at, tz), today);
  const out: RecordLine[] = [];
  const kept = history.filter((h) => h.status === "confirmed");
  // the newest "applied" line: a job taken back and applied again keeps the old one in its history
  const first = kept.filter((h) => !h.from_stage).at(-1);
  out.push({ id: first?.id ?? "applied", text: `${applied} ${t("投了", "applied")}${first ? t(`（${byWhom(t, first.source, true, first.auto)}）`, ` (${byWhom(t, first.source, true, first.auto)})`) : ""}`,
    evidence: first?.source === "ai_email" ? evidenceText(t, first, today) : null, undone: false, undo: false,
    unapply: first?.source === "ai_chat" || first?.source === "ai_email" });
  // the same change the page's "undo" takes back (the newest one still standing)
  const last = kept.filter((h) => h.from_stage && !h.undone).reduce<number | null>((m, h) => (m === null || h.id > m ? h.id : m), null);
  for (const h of kept) {
    if (!h.from_stage) continue;
    const day = shortDate(dayOf(h.created_at, tz), today);
    out.push({
      id: h.id,
      text: t(`${day} 改成${stageAfter(t, h.to_stage)}（${byWhom(t, h.source, false, h.auto)}）`, `${day} changed to ${stageName(t, h.to_stage)} (${byWhom(t, h.source, false, h.auto)})`),
      evidence: h.source === "ai_email" ? evidenceText(t, h, today) : null,
      undone: h.undone,
      undo: h.id === last,
    });
  }
  return out;
}

/** What a suggestion from an email rests on (DEC-007): the email's date, its subject when there is one, the AI's one sentence. */
export function evidenceText(t: T, h: { email_date: string | null; email_subject: string | null; summary: string | null }, today: string): string {
  const date = h.email_date ? shortDate(h.email_date, today) : "";
  const head = h.email_subject
    ? (date ? t(`依据：${date} 的邮件「${h.email_subject}」`, `From the email of ${date}: "${h.email_subject}"`) : t(`依据：邮件「${h.email_subject}」`, `From the email "${h.email_subject}"`))
    : date ? t(`依据：${date} 的一封邮件`, `From an email of ${date}`) : t("依据：一封邮件", "From an email");
  return h.summary ? `${head} · “${h.summary}”` : head;
}

// ------------------------------------------------------------------------------------------------ what emails did (DEC-013)

/** The mark under a row the daily email check changed: "邮件自动改的：已投 → 面试 · 依据 12/16 的邮件「…」". */
export function mailChangeText(t: T, c: Pick<MailChange, "from" | "to" | "date" | "subject">, today: string): string {
  // an email that confirms an application marked the job as applied (or added it): there was no step before
  const first = !c.from && c.to === "applied";
  const move = first ? stageName(t, c.to) : c.from ? `${stageName(t, c.from)} → ${stageName(t, c.to)}` : t(`改成${stageAfter(t, c.to)}`, `to ${stageName(t, c.to)}`);
  const date = c.date ? shortDate(c.date, today) : "";
  const from = c.subject
    ? (date ? t(`依据 ${date} 的邮件「${c.subject}」`, `email of ${date}: "${c.subject}"`) : t(`依据邮件「${c.subject}」`, `email: "${c.subject}"`))
    : date ? t(`依据 ${date} 的一封邮件`, `an email of ${date}`) : "";
  return `${first ? t("按投递确认信自动记的：", "Recorded from a confirmation email: ") : t("邮件自动改的：", "Changed from email: ")}${move}${from ? ` · ${from}` : ""}`;
}
/** The move alone, for the card of updates: "已投 → 面试" (a confirmation letter: "已投"). */
export function mailMoveText(t: T, c: Pick<MailChange, "from" | "to">): string {
  return c.from && c.from !== c.to ? `${stageName(t, c.from)} → ${stageName(t, c.to)}` : stageName(t, c.to);
}
/** What it rests on, short, for the card of updates: "12/16 的邮件「…」". Empty when the email left no date and no subject. */
export function mailFromText(t: T, c: Pick<MailChange, "date" | "subject">, today: string): string {
  const date = c.date ? shortDate(c.date, today) : "";
  if (c.subject) return date ? t(`${date} 的邮件「${c.subject}」`, `email of ${date}: "${c.subject}"`) : t(`邮件「${c.subject}」`, `email: "${c.subject}"`);
  return date ? t(`${date} 的一封邮件`, `an email of ${date}`) : "";
}
/** The card of updates folded to one line ("收起"): a cookie, so the page is drawn folded at once (no jump open, then shut). */
export const UPDATES_COOKIE = "oj_track_updates";
export const foldCookie = (folded: boolean) => `${UPDATES_COOKIE}=${folded ? "folded" : "open"}; path=/; max-age=31536000; samesite=lax`;
export const isFolded = (value: string | null | undefined) => value === "folded";
/** The event that opens a tab of the card of updates (detail: "pick" | "mail" | "remind") and brings it into view. */
export const UPDATES_JUMP = "oj-track-updates";
export const unsureTag = (t: T) => t("AI 拿不准", "AI unsure");
export const unsureHint = (t: T) => t("看一眼那封邮件；不对就点撤销。", "Have a look at that email; if it's wrong, press Undo.");
export const mailUndoneText = (t: T) => t("已撤销，以后这封信不会再改它。", "Undone. That email won't change it again.");

/** What an email looks like, as a noun: "Lumenfield 的邮件像是面试邀请". */
export function emailKind(t: T, s: Stage): string {
  switch (s) {
    case "interview": return t("面试邀请", "an interview invite");
    case "assessment": return t("测评邀请", "an assessment");
    case "offer": return t(" offer", "an offer");
    case "rejected": return t("拒信", "a rejection");
    case "applied": return t("投递回执", "a receipt for your application");
    default: return t("不用再跟了", "a reason to stop following it");
  }
}
/** The heading of the box of emails the program would not decide alone. */
export const pickTitle = (t: T, n: number) => n === 1 ? t("这封邮件要你选一下", "This email needs you to pick") : t(`这 ${n} 封邮件要你选一下`, `${n} emails need you to pick`);

/** The job title on a row: a job made from a confirmation email may have none (cards.source 'mail'; every other job has one). */
export const titleWord = (t: T, title: string) => title.trim() || t("（邮件里没写岗位名）", "(the email doesn't name the job)");
/** The question about a confirmation email the program would not place alone. `n`: how many waiting jobs it could be. */
export function receiptQuestion(t: T, job: { company: string; title: string }, n: number): string {
  const what = job.title ? `${job.company} · ${job.title}` : job.company;
  return n > 0 ? t(`${what} 发来投递确认信。它说的是下面哪个岗位？`, `${what} confirmed an application. Which of these jobs is it about?`)
    : t(`这封像是 ${what} 的投递确认信。要新建一条跟进吗？`, `This looks like a confirmation of an application: ${what}. Add it as a new job?`);
}

/** A copy of a record without one key (the page's small per-job states). */
export function without<V>(o: Record<number, V>, id: number): Record<number, V> {
  const n = { ...o };
  delete n[id];
  return n;
}
