// What the AI activity page says about a run beyond its one line (guard-text.ts actionText): how it ended, how long it took, its steps, what
// started it, why it did not work and what to do next. Codes and numbers come in (lib/guard/log-read.ts), words go out; a code this file
// does not know is never shown as it is. Pure functions, so a plain Node test can run them (scripts/ai-log.test.mjs).
import type { Made, Outcome, Step, Sum } from "../lib/guard/log-read.ts";
import { outcomeOf } from "../lib/guard/log-read.ts";
import { blockedKindText, reasonDetail, tableName, things, tokensText, toolLabel, triggerDetail, triggerTag, type Detail, type LogItem, type T } from "./guard-text.ts";

/** A line of the list with what the record page's second look needs. */
export type RunItem = LogItem & { seq: number; seqTo: number; rows: number[]; ms: number | null; model: string | null; recorded: boolean; client: string | null;
  at_step: string | null; after_step: string | null; made: Made | null; steps: Step[];
  /** kept beside the log (lib/guard/fail-note.ts); absent on rows from before */
  version?: string | null; error?: { state: "saved" | "none" | "withheld" | "unchecked"; text: string | null; removed: string[] } };

/** "272e9f2", with "+" for changes of this computer's own. */
export const versionText = (t: T, i: Pick<RunItem, "version">) =>
  i.version === undefined ? notRecorded(t) : !i.version ? t("没记", "Not recorded") : i.version.endsWith("+") ? `${i.version.slice(0, -1)}${t("（本机有改动）", " (changed on this computer)")}` : i.version;

/** How far a run that did not finish got. "" when it has no steps to speak of. */
export function reachedText(t: T, i: Pick<RunItem, "version" | "at_step" | "after_step" | "steps">): string {
  const last = [...i.steps].reverse().find((s) => s.status !== "ok");
  const at = i.at_step ?? last?.step;
  const done = [...i.steps].reverse().find((s) => s.status === "ok" && s.step !== at)?.step ?? i.after_step;
  const name = (step: string) => stepName(t, { step });
  if (at && done && done !== at) return t(`做完「${name(done)}」，卡在「${name(at)}」`, `Finished "${name(done)}", failed at "${name(at)}"`);
  if (at) return t(`卡在第一步「${name(at)}」`, `Failed at the first step, "${name(at)}"`);
  if (done) return t(`做完「${name(done)}」之后停的`, `Stopped after "${name(done)}"`);
  return i.version === undefined ? notRecorded(t) : "";
}

function removedName(t: T, kind: string): string {
  switch (kind) {
    case "company": return t("公司名", "company name");
    case "title": return t("岗位名", "job title");
    case "path": return t("文件夹路径", "folder path");
    case "key": return t("密钥", "key");
    case "content": return t("经历", "experience");
    default: return blockedKindText(t, kind);
  }
}

/** The error as the record page shows it: `code` the tool's words (marks for what was taken out), `note` a sentence about them. */
export function errorText(t: T, i: Pick<RunItem, "error">): { code: string; note: string } {
  const e = i.error;
  if (!e) return { code: "", note: notRecorded(t) };
  if (e.state === "none") return { code: "", note: t("工具没有给出报错。", "The tool gave no error message.") };
  if (e.state === "unchecked") return { code: "", note: t("没有存：当时没法确认报错里有没有个人信息。", "Not saved: it could not be checked for personal information at the time.") };
  if (e.state === "withheld" || !e.text) return { code: "", note: t("没有存：报错里有个人信息，整条都没留。", "Not saved: it held personal information, so none of it was kept.") };
  return { code: e.text.replace(/\[\[([a-z_]+)\]\]/g, (_, k: string) => t(`［已去掉：${removedName(t, k)}］`, `[removed: ${removedName(t, k)}]`)),
    note: e.removed.length ? t("存下来之前已去掉个人信息和公司名。", "Personal information and company names were removed before this was saved.") : "" };
}

/** What "Copy error details" copies: the error, the step, the version, the run id, the tool and model. No company, no job. */
export function errorReport(t: T, i: RunItem): string {
  const e = errorText(t, i), line = (label: string, v: string) => (v ? `${label}${t("：", ": ")}${v}` : "");
  return [line(t("具体报错", "Error message"), e.code || e.note), line(t("做到哪一步", "Got as far as"), reachedText(t, i)), line(t("代码版本", "Code version"), versionText(t, i)),
    line(t("运行编号", "Run id"), i.id), line(t("用的工具", "Tool"), toolText(t, i)), line(t("模型", "Model"), i.model ?? "")].filter(Boolean).join("\n");
}

/** A line that is a run (it has a beginning and an end), not a single event such as a stop or a take-back. */
export const isRun = (i: Pick<RunItem, "id" | "seq">) => i.id !== `e${i.seq}`;

/** "2 分 41 秒" / "2 min 41 s"; under a second "不到 1 秒"; "" when it is not known. */
export function durationText(t: T, ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return "";
  if (ms < 1000) return t("不到 1 秒", "under 1 s");
  const s = Math.round(ms / 1000), m = Math.floor(s / 60), h = Math.floor(m / 60);
  if (h) return t(`${h} 小时 ${m % 60} 分`, `${h} h ${m % 60} min`);
  return m ? t(`${m} 分 ${s % 60} 秒`, `${m} min ${s % 60} s`) : t(`${s} 秒`, `${s} s`);
}

export function outcomeText(t: T, o: Outcome): string {
  switch (o) {
    case "done": return t("完成", "Done");
    case "failed": return t("没做成", "Failed");
    case "stopped": return t("停下了", "Stopped");
    case "refused": return t("没让它做", "Not allowed");
    case "running": return t("正在做", "Running");
  }
}
/** With a mark, so that it is not told by colour alone. */
export const outcomeMark = (o: Outcome) => (o === "done" ? "✓ " : o === "failed" ? "✗ " : o === "running" ? "… " : "■ ");

/** What started a run, short, for the second line. The email check's words are its own (guard-text.ts triggerTag). A chat command's
 *  second line already begins with "AI in your chat", so nothing is said twice. */
export function startedTag(t: T, trigger: string | null | undefined): string {
  if (trigger === "button") return t("你点了【定制材料】", "You pressed Tailor");
  if (trigger === "auto") return t("网页自动接着做", "Continued by the app");
  return triggerTag(t, trigger);
}
/** In full, for the "Started by" row. */
export function startedText(t: T, trigger: string | null | undefined): string {
  if (trigger === "button") return t("你点了【定制材料】", "You pressed Tailor");
  if (trigger === "chat") return t("你在对话里让 AI 做的", "You asked in chat");
  if (trigger === "auto") return t("网页自动接着做", "Continued by the app");
  return triggerDetail(t, trigger);
}

export const notRecorded = (t: T) => t("没记（这条是旧记录）", "Not recorded (older entry)");
export const notReported = (t: T) => t("工具没告诉我们", "Not reported by the tool");
/** What stands where a piece is missing: never 0 and never a guess. An older entry never had it; a run whose steps are written down had a
 *  tool that did not say; anything else was simply not written down. */
export function missingText(t: T, i: Pick<RunItem, "who" | "recorded" | "steps" | "model">): string {
  if (i.who === "mail" ? i.model : i.steps.length) return notReported(t);
  return i.recorded && i.who !== "mail" ? t("没记", "Not recorded") : notRecorded(t);
}

/** The tool a run used. A chat command's comes from the tool itself, and says so. */
export function toolText(t: T, i: Pick<RunItem, "tool" | "client">): string {
  if (i.tool !== "oj") return i.tool ? toolLabel(i.tool) : "";
  const via = t("你的 AI 通过 oj.mjs", "Your AI, through oj.mjs");
  return i.client ? `${clientName(i.client)}${t("（工具自己说的）", " (as the tool says)")} · ${via}` : via;
}
export const clientName = (c: string) => (c === "antigravity" ? "Antigravity" : toolLabel(c));

export function stepName(t: T, s: { step: string; round?: number | null }): string {
  const again = (s.round ?? 1) > 1;
  switch (s.step) {
    case "prepare": return t("读岗位", "Read the job");
    case "sort": return t("看懂少见的身份题在问什么", "Work out what unusual work-status questions ask");
    case "write": return t("写简历和答案", "Write the resume and answers");
    case "review": return again ? t(`再检查一遍（第 ${s.round} 遍）`, `Check again (round ${s.round})`) : t("对照经历检查", "Check against your experience");
    case "check": return again ? t(`网页自己再核对一遍（第 ${s.round} 遍）`, `The app's own check again (round ${s.round})`) : t("网页自己核对", "The app's own check");
    case "fix": return again ? t(`改没过的地方（第 ${s.round} 遍）`, `Fix what did not pass (round ${s.round})`) : t("改没过的地方", "Fix what did not pass");
    case "save": return t("保存", "Save");
    default: return t("其他一步", "Another step");
  }
}
/** When a step began, to the second: its row is written when it ends. */
export function stepClock(locale: "zh" | "en", s: Pick<Step, "at" | "ms">, timeZone: string): string {
  const d = new Date(Date.parse(s.at) - (s.ms ?? 0));
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(locale === "en" ? "en-US" : "zh-CN", { hour: "numeric", minute: "2-digit", second: "2-digit", hour12: locale === "en", timeZone });
}
export function stepResult(t: T, s: Pick<Step, "step" | "status" | "left">): string {
  if (s.left) return t(`${s.left} 处没过`, `${things(s.left, "place", "places")} did not pass`);
  if (s.status === "ok") return s.step === "review" || s.step === "check" ? t("通过", "Passed") : t("完成", "Done");
  return s.status === "stopped" ? t("停下了", "Stopped") : t("没做成", "Failed");
}

/** Why a tailoring on the page did not get done (lib/tailor-run-core.ts FAIL_CODES), in one sentence; "" for any other code. */
function tailorWhy(t: T, code: string, tool: string): string {
  switch (code) {
    case "quota": return t(`${tool} 的额度用完了。`, `Your ${tool} plan had run out.`);
    case "signed_out": return t(`${tool} 没登录。`, `${tool} was signed out.`);
    case "not_subscription": return t(`${tool} 用的不是订阅账号。`, `${tool} was not signed in with a subscription.`);
    case "no_tool": return t("这台电脑上没找到能用的 AI 工具。", "No AI tool was found on this computer.");
    case "no_facts": return t("档案里还没有经历。", "Your profile had no experience yet.");
    case "no_pack": return t("没读到这个岗位的内容。", "The job's details could not be read.");
    case "timeout": return t("太久没做完，已经停了。", "It took too long and was stopped.");
    case "lock": return t("AI 想做写材料以外的事，已经拦下。", "The AI tried to do something other than writing and was stopped.");
    case "check_failed": return t("有内容对不上你的经历，没有采用。", "Some lines did not match your experience, so it was not used.");
    default: return "";
  }
}
/** The reason a run did not finish, with the step it was at when the record says it: `卡在「…」：原因` / `Failed at "…": reason`. "" when it is done. */
export function failedText(t: T, i: RunItem): string {
  const o = outcomeOf(i);
  if (o === "done" || o === "running") return "";
  const code = (i.why ?? "").split(",")[0];
  const why = (i.who === "background_ai" && tailorWhy(t, code, i.tool ? toolLabel(i.tool) : t("你的 AI 工具", "your AI tool"))) || reasonDetail(t, i);
  const last = [...i.steps].reverse().find((s) => s.status !== "ok");
  const at = i.at_step ?? last?.step;
  if (at) {
    const name = stepName(t, { step: at, round: last?.step === at ? last.round : null });
    return o === "stopped" ? t(`停在「${name}」：${why}`, `Stopped at "${name}": ${why}`) : t(`卡在「${name}」：${why}`, `Failed at "${name}": ${why}`);
  }
  if (i.after_step) return t(`做完「${stepName(t, { step: i.after_step })}」之后停的：${why}`, `Stopped after "${stepName(t, { step: i.after_step })}": ${why}`);
  return why;
}

/** What to do about it: a place to press (href), or words when the way on is in the chat or at the top of the page. */
export type Way = { text: string; href?: string; away?: true };
/** One for every reason a run did not work; null for what worked, still runs, or was held back on purpose (nothing to do then).
 *  job: the job is still there. aiStopped: AI is stopped right now, so nothing can be started before it is resumed. */
export function nextWay(t: T, i: RunItem, o: { job: boolean; aiStopped: boolean }): Way | null {
  const end = outcomeOf(i);
  if (end === "done" || end === "running" || !isRun(i)) return null;
  const code = (i.why ?? "").split(",")[0];
  if (o.aiStopped) return { text: t("先点页面上方红条里的「恢复 AI」", "First press \"Resume AI\" in the red bar at the top") };
  const signIn: Way = i.tool === "codex" ? { href: "https://developers.openai.com/codex/cli", text: t("怎么登录 Codex ↗", "How to sign in to Codex ↗"), away: true }
    : { href: "https://code.claude.com/docs/en/quickstart", text: t("怎么登录 Claude Code ↗", "How to sign in to Claude Code ↗"), away: true };
  switch (code) {
    case "signed_out": case "not_subscription": case "mail_api_login": case "api_login": return i.who === "chat_ai" ? { href: "/settings#billing", text: t("看 AI 怎么付费", "See how AI is paid for") } : signIn;
    case "no_tool": return { href: "/settings#ai", text: t("设置 › 定制用的 AI", "Settings › AI for tailoring") };
    case "no_facts": return { href: "/onboarding", text: t("去补经历", "Add my experience") };
    case "api_cap": case "api_consent_old": return { href: "/settings#billing", text: t("去看 API 设置", "See the API settings") };
    case "skipped": return null;
  }
  if (i.who === "mail") return { href: "/track#mail", text: t("再同步一次", "Sync again") };
  if (i.who === "background_ai") {
    if (!o.job || !i.jobId) return { href: "/library", text: t("去岗位库", "Go to the job library") };
    const href = `/apply/${i.jobId}`;
    if (code === "check_failed") return { href, text: t("看是哪几处", "See which lines") };
    if (code === "quota") return { href, text: t("额度恢复后重新定制", "Tailor again once the plan is back") };
    return end === "stopped" ? { href, text: t("回到这个岗位接着做", "Go on at this job") } : { href, text: t("再试一次", "Try again") };
  }
  if (i.action === "extra_update") return { href: "/settings#big-companies", text: t("再试一次", "Try again") };
  if (i.who === "chat_ai") return end === "refused" ? null : { text: code === "check_failed" ? t("在对话里让 AI 按检查结果改了再交", "Ask your AI in the chat to fix it and hand it in again") : t("在对话里让 AI 再做一次", "Ask your AI in the chat to do it again") };
  return null;
}

/** What a run changed, for the line under it: the version it made, and how many things in which place. "" when it changed nothing. */
export function changedText(t: T, i: Pick<RunItem, "detail" | "made">): string {
  const out: string[] = [];
  if (i.made) {
    const { from, to, kind } = i.made, n = t(kind === "pack" ? "简历和答案" : "底稿简历", kind === "pack" ? "resume and answers" : "base resume");
    out.push(from ? t(`${n}第 ${from} → ${to} 版`, `${n}, version ${from} → ${to}`) : t(`${n}第 ${to} 版`, `${n}, version ${to}`));
  }
  for (const x of (i.detail as Detail | null | undefined)?.tables ?? []) {
    if (HOUSEKEEPING.includes(x.table) || (i.made && x.table === (i.made.kind === "pack" ? "packs" : "base_resumes"))) continue;
    const parts = [x.added && t(`加了 ${x.added} 处`, `${x.added} added`), x.changed && t(`改了 ${x.changed} 处`, `${x.changed} changed`), x.removed && t(`删了 ${x.removed} 处`, `${x.removed} removed`)].filter(Boolean);
    if (parts.length) out.push(`${tableName(t, x.table)}${t("", " ")}${t(parts.join("、"), parts.join(", "))}`);
  }
  return out.length ? t(`改了：${out.join("，")}`, `Changed: ${out.join("; ")}`) : "";
}
/** Tables that follow a change by themselves: not named as a change of their own. */
export const HOUSEKEEPING = ["tasks", "form_drafts", "onboarding_turns"];

export function sumText(t: T, s: Sum, capped = false): string {
  if (!s.runs) return "";
  const parts = [t(`${s.runs} 次运行`, things(s.runs, "run", "runs")), s.done && t(`${s.done} 次完成`, `${s.done} done`), s.failed && t(`${s.failed} 次没做成`, `${s.failed} failed`),
    s.stopped && t(`${s.stopped} 次停下`, `${s.stopped} stopped`), s.refused && t(`${s.refused} 次没让它做`, `${s.refused} not allowed`), s.running && t(`${s.running} 次正在做`, `${s.running} running`),
    s.counted && t(`有用量记录的 ${s.counted} 次共 ${tokensText(t, s.tokens)}`, `${tokensText(t, s.tokens)} in the ${things(s.counted, "run", "runs")} that reported usage`)].filter(Boolean);
  return `${t("这个范围：", "In this range: ")}${parts.join(" · ")}${capped ? t("（记录太多，只算了最近的一部分；缩短时间再看更早的）", " (too many entries: only the most recent are counted; pick a shorter time to see others)") : ""}`;
}

export const lookedText = (t: T, n: number) => t(`对话里的 AI 看了 ${n} 次资料和岗位，什么都没改`, `AI in your chat looked at your data and jobs ${n} times and changed nothing`);
export const rowsText = (t: T, i: Pick<RunItem, "seq" | "seqTo">) => (i.seqTo > i.seq ? `#${i.seq}–#${i.seqTo}` : `#${i.seq}`);
export const nothingFound = (t: T) => t("没有找到。旧记录里没有的信息（比如模型）搜不出来。", "Nothing found. What older entries never recorded (such as the model) can't be searched.");
/** `period`: an export of a period of time (not of one run). */
export const exportNote = (t: T, period: boolean) => (period ? t("只按时间导出，不看页面上的其他筛选。", "Exports by time only; the page's other filters are not used. ") : "")
  + t("姓名、邮箱、电话、简历内容永远不会放进文件。文件只存到这台电脑。", "Your name, email, phone and resume content are never in the file. It is saved to this computer only.");
export const exportNamesNote = (t: T, on: boolean) => (on ? t("文件里会看出你投了哪些公司，发给别人前想一下。", "The file will show which companies you applied to. Think before you share it.")
  : t("不勾的话，岗位只写编号，比如 #12。", "If not ticked, a job is only a number, such as #12."));
export const exportedText = (t: T, n: number, names: boolean) => t(`已导出 ${n} 条，在浏览器的下载文件夹里。${names ? "里面有公司名和岗位名。" : "没有公司名。"}`,
  `Exported ${n} ${n === 1 ? "entry" : "entries"} to your browser's downloads folder. ${names ? "It includes company names and job titles." : "No company names."}`);
