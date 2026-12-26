import type { T } from "@/lib/i18n";
import type { Auto, Stage } from "@/lib/queue";
import type { Issue } from "@/lib/types";
import { kindStoppedText, stoppedLead } from "./guard-text.ts";

// The words for where a job stands and for why its materials were not made: one place, so the job lists, the job's own
// page, the saved list and "等待投递" say the same thing. Nothing is drawn here (StageTag, TailorButton, SaveButton do that).

/** Saving is offered until the tailoring has begun; after that the job has its own way on, and Undo brings it back. A closed
 *  job can only be taken out of the saved list. */
export const canSave = (stage: Stage | null, saved: boolean) => !stage || stage === "saved" || stage === "idle" || (stage === "closed" && saved);

export function stageWord(t: T, stage: Stage | null, auto: Auto | null): string {
  switch (stage) {
    case "tailoring": return !auto ? t("你的 AI 在对话里做", "Your AI is doing this in a chat") : auto.state === "queued" ? t("排队中", "In line") : t("材料定制中", "Tailoring");
    case "paused": return t("已暂停", "Paused");
    case "ready": return t("等待投递", "Ready to apply");
    case "failed": return t("没做成", "Not finished");
    case "applied": return t("已投", "Applied");
    case "closed": return t("已下架", "Closed");
    default: return "";
  }
}

/** What the run is doing now, or where it stopped. */
export function stepWord(t: T, step: Auto["step"]): string {
  switch (step) {
    case "prepare": return t("正在读这个岗位", "Reading the job");
    case "write": return t("正在写简历和答案", "Writing the resume and answers");
    case "review": return t("正在对照你的经历检查", "Checking against your experience");
    case "fix": return t("有几处没过检查，正在改", "Fixing what did not pass");
    default: return "";
  }
}

/** When the page starts an AI, on whose plan, and what it is given: the same words in the first-use notice, above the
 *  resume header and on the data page. */
export const aiStart = (t: T) => t("只有你点【定制材料】、在网页上建档（交旧简历、聊经历），或者接上邮箱后同步邮件时，才会启动你电脑上的 Claude Code 或 Codex，默认用你自己的订阅额度，随时能停。建档时它拿到你旧简历的文字、你打的话和你想找的方向；定制材料时它拿到你的经历、写法清单、岗位描述和申请表的题目，拿不到简历抬头里的姓名、邮箱和电话。同步邮件时它拿到你投过的岗位名单，能看你的 Gmail。除此之外，它不能读文件、上网或跑命令。",
  "The Claude Code or Codex on your computer is started only when you press \"Tailor materials\", while you set up on the page (handing in your old resume, telling your experience), or to sync email once you connect it. By default it runs on your own plan, and you can stop it any time. While you set up it gets the text of your old resume, what you type and the kind of work you look for; for materials it gets your experience, your writing list, the posting and the form's questions, not the name, email or phone in your resume header; to sync email it gets the list of jobs you applied to and can look in your Gmail. Apart from that it cannot read files, go online or run commands.");

/** What "定制材料" uses, how long it takes, and that it can be stopped: one sentence, the same on every page. ai: the tool's
 *  name, null when none was found. */
export const costLine = (t: T, ai: string | null) => t(`【定制材料】用你的 ${ai ?? "Claude Code 或 Codex"} 额度，一份一般一两分钟，随时能暂停。`,
  `"Tailor materials" uses your ${ai ?? "Claude Code or Codex"} plan, usually a minute or two each. You can pause any time.`);

/** On the button from the press until the server has answered. */
export const starting = (t: T) => t("正在开始…", "Starting…");

/** No tool was found: what to do, and the way for someone whose only tool the page cannot start. again: how to go on here. */
export const noTool = (t: T, again: { zh: string; en: string }) => t(
  `这台电脑上没找到 Claude Code 或 Codex。装好其中一个并登录，${again.zh}。只用 Antigravity 的话，网页启动不了它：在 Antigravity 里打开这个项目文件夹，说「今天帮我投 3 个」就行。`,
  `Claude Code or Codex was not found on this computer. Install one, sign in, then ${again.en}. If you only use Antigravity, the page cannot start it: open this project folder in Antigravity and say "apply to 3 jobs today".`);

/** The two tools' own install pages: written here only (and in the two READMEs). */
/** Where the user lets AI work again after a stop (only they can, on the page), on every page (app/layout.tsx): the red bar at the
 *  bottom of the header for "stop all AI" ("恢复 AI"); right under the header a yellow line for each kind that is paused, with "Resume"
 *  ("继续"); and one yellow line for the jobs paused one by one, which opens their list ("Show which"). The header's list ("N 件已暂停 ▾",
 *  components/AiStop.tsx) has the same Resume too; these sentences send the user to the yellow bar, which says in words what is paused
 *  (the list is shut until opened, and in a narrow window its button only says "3 件 ▾"). */
const resumeAt = (t: T, level: string, kind: "tailor" | "fill" = "tailor") => level === "all" ? t("点页面上方红条里的「恢复 AI」", "press \"Resume AI\" in the red bar at the top of the page")
  : level === "kind" ? t(`点页面上方黄条里${kind === "fill" ? "填表" : "写材料"}那一行的「继续」`, `press "Resume" on the ${kind === "fill" ? "form filling" : "writing"} line of the yellow bar at the top of the page`)
    : t("点页面上方黄条里的「看是哪几个」，再给这个岗位点「继续」", "press \"Show which\" in the yellow bar at the top of the page, then \"Resume\" for this job");
/** The AI activity page: when it was stopped, by whom, and what it cut off. */
export const aiLogLink = (t: T): Exclude<NextStep, "retry"> => ({ href: "/ai-log", text: t("看 AI 记录 →", "See AI activity →"), quiet: true });

/** all: "stop all AI". kind: all form filling. job: this job. any: the app said "stopped" and the page could not read which. */
export type FillStop = { level: "all" | "kind" | "job" | "any"; by: "web" | "ai" | "unreadable" };
/** "自动申请" (or a form opened for the extension) while AI is stopped: the app handed nothing to the extension (lib/guard extStopped:
 *  ai_stopped for everything or all form filling, card_stopped for this job). Which stop, in the stop's own words (the ones the top of
 *  the page says), and where to resume. Never "could not confirm what you allow": the permission was not the reason. */
export function fillStopped(t: T, s: FillStop, o: { time?: string; job?: string } = {}): Why {
  // o.time: when that stop was pressed (clock()); o.job: the one job's name, when only one job is stopped
  const at = o.time ? t(`（${o.time}）`, ` (${o.time})`) : "";
  const lead = s.level === "all" ? stoppedLead(t, s.by, o.time ?? "") : s.level === "kind" ? kindStoppedText(t, "fill", s.by === "ai" ? "ai" : "web", o.time ?? "")
    : s.level === "job" ? (o.job ? t(`「${o.job}」的 AI 已暂停${at}。`, `AI for ${o.job} is paused${at}.`) : t(`这个岗位的 AI 已暂停${at}。`, `AI for this job is paused${at}.`))
      : t("AI 已停下或暂停。", "AI is stopped or paused.");
  const where = s.level === "any" ? t("点页面上方红条里的「恢复 AI」，或黄条里的「继续」", "press \"Resume AI\" in the red bar, or \"Resume\" in the yellow bar, at the top of the page") : resumeAt(t, s.level, "fill");
  return { text: `${lead}${t(`所以没有把资料交给插件，申请表没打开。要自动申请：先${where}，再点一次。`,
    ` So nothing was handed to the extension and the form was not opened. To have it filled: first ${where}, then press again.`)}`, next: [aiLogLink(t)] };
}

/** The user paused the filling of one job's form (the row's or the materials page's "暂停"). The words for coming back are the ones
 *  of `resumeAt` / the yellow bar: one pair, 暂停 / 继续, for one job. */
export const pausedFillText = (t: T, who: string, here: "row" | "page" = "row", time = "") => t(
  `已暂停「${who}」的填表${time ? `（${time}）` : ""}。已填的留在那张表上，没有提交，其他的表照填。要接着填：点${here === "row" ? "这一行" : "这里"}的「继续」，再${here === "row" ? "到「看材料」" : ""}点「自动申请」（会开新标签页从头填）。`,
  `Paused form filling for ${who}${time ? ` (${time})` : ""}. What was filled stays on that form, nothing is submitted, and the other forms go on. To go on: press "Resume" ${here === "row" ? "on this row" : "here"}, then "Auto-fill application"${here === "row" ? " under \"See materials\"" : ""} (it opens a new tab and starts over).`);

/** "Stop all AI" while forms were open (a batch, or one form): the extension dropped everything it held (so the batch card is gone), and the
 *  forms stay open as they were. This is said where the card was, and stays (the guard keeps them in `interrupted`) until the form is
 *  handed over again or the user closes it, so that nobody thinks they went on. n: how many were not sent. stopped: AI is still stopped.
 *  The page lists each job and when it was stopped between the two sentences. */
export const batchCutLead = (t: T, n: number) => t(`停下所有 AI 时，有 ${n} 份申请表填到一半被打断了：`,
  `${n === 1 ? "1 application form was" : `${n} application forms were`} cut off when all AI was stopped:`);
export const batchCutText = (t: T, n: number, stopped = true) => t(
  `已填的留在各自的标签页上，没有提交，插件也不会再填。要接着做：${stopped ? "先点红条里的「恢复 AI」，再" : ""}到各岗位的「看材料」点「自动申请」（会开新标签页从头填），也可以照材料页的答案自己填。`,
  `What was filled stays in ${n === 1 ? "its" : "their"} tab${n === 1 ? "" : "s"}, nothing was submitted, and the extension fills nothing more. To go on: ${stopped ? "press \"Resume AI\" in the red bar, then " : ""}press "Auto-fill application" under "See materials" for each job (it opens a new tab and starts over), or fill ${n === 1 ? "it" : "them"} in yourself with the answers there.`);

export const installLinks = (t: T): Exclude<NextStep, "retry">[] => [
  { href: "https://code.claude.com/docs/en/quickstart", text: t("安装 Claude Code ↗", "Install Claude Code ↗"), away: true, quiet: true },
  { href: "https://developers.openai.com/codex/cli", text: t("安装 Codex ↗", "Install Codex ↗"), away: true, quiet: true },
];

// ---- what the check refused (Issue: the line's name as the check gives it, and the reason)

/** The line as the user knows it: the check names an answer or a translation by a code. */
export function whereWord(t: T, where: string): string {
  if (!where || where === "resume") return t("整份简历", "The whole resume");
  if (where === "why_company") return t("「为什么想加入这家公司」的答案", "The answer to \"Why this company?\"");
  if (where === "why_role") return t("「为什么想做这个岗位」的答案", "The answer to \"Why this role?\"");
  if (where === "cover_letter") return t("求职信（cover letter）", "The cover letter");
  if (where === "skills") return t("技能栏", "The skills section");
  if (where.startsWith("answers.")) return t("申请表上一道题的答案", "An answer on the application form");
  const en = /^english\.(\d+)$/.exec(where);
  if (en) return t(`事实 #${en[1]} 的英文写法`, `The English of fact #${en[1]}`);
  return where.replace(/ · $/, "");
}
/** The reason without the advice the check puts after it: that is written for whoever edits the resume. */
export function reasonWord(t: T, p: Issue["problem"]): string {
  const s = t(p.zh.replace(/(。(如果属实，请到「我的档案」|这句可能属实，但你还没说过)|，请写短一些。)[\s\S]*$/, ""), p.en.replace(/(\. (If it is true, add it|It may be true but you have not said it)|: write it shorter\.)[\s\S]*$/, "")).trim();
  return /[。.!！?？]$/.test(s) ? s : s + t("。", ".");
}
/** What the check refused, with the line itself when it was kept (older failures have none). */
export type Refused = Issue & { text?: string };
/** The refused line itself, for under the reason; "" when it was not kept. short: for a row, where a long line is cut. */
export function quoteOf(t: T, p: Refused, short = false): string {
  const s = (p.text ?? "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  const x = short && s.length > 140 ? `${s.slice(0, 139).trimEnd()}…` : s;
  return t(`原句：「${x}」`, `It said: “${x}”`);
}
/** What the facts under a line say now that the user has changed them, for under the line; "" when that is not what is wrong with it. */
export const nowLine = (t: T, now: string[] | undefined) => (now?.length ? t(`现在的事实：${now.map((s) => `「${s}」`).join("")}`, `Your fact now: ${now.map((s) => `“${s}”`).join(" ")}`) : "");
/** Only lines to be looked at again, nothing the check refuses for certain. */
export const onlyToLook = (list: Issue[]) => list.length > 0 && list.every((x) => !!x.confirm);
/** Something the user could add to their experience; false when the reason is about the resume as a whole (too long, not readable). */
export const canAdd = (list: Issue[]) => list.some((p) => !!p.where && p.where !== "resume");
export const addWhat = (t: T) => t("如果是真的，去补一条写清这一点的经历，再试一次；不是真的，直接再试一次。", "If it is true, add a line to your experience that says so, then try again. If it is not, just try again.");

/** retry: the same button again. Links: where the user can do something about it. away: someone else's site, in a new tab.
 *  quiet: a plain link, never a button (components/StepLink.tsx draws them). */
export type NextStep = "retry" | { href: string; text: string; away?: true; quiet?: true };
/** lead / rest (only for work a stop paused): the same sentence in two halves, for a place that lists the paused jobs between
 *  them (app/apply/TailoringBlock.tsx): "why, so these were paused:" and "to go on: ...". */
export type Why = { text: string; next: NextStep[]; lead?: string; rest?: string };

/** Why the materials were not made (the codes of lib/tailor-run-core.ts), in one sentence, and what to do, the first one
 *  first. ai: the tool's name ("Claude Code"). posting: the posting's address, when there is one.
 *  page: the job's own page, for a place that has no room for the list of what did not pass. whole: it was refused as a
 *  whole (too long, not readable), not for a line that says too much. Null for a code that is not
 *  about tailoring (no connection, too many jobs ...): the caller has a sentence for those (lib/labels.ts errorText). */
export function whyNotMade(t: T, code: string | null | undefined, o: { ai?: string | null; posting?: string | null; page?: string | null; whole?: boolean; count?: number } = {}): Why | null {
  const x = o.ai || t("你的 AI 工具", "your AI tool");
  const cap = x.charAt(0).toUpperCase() + x.slice(1), zh = o.ai ? `${o.ai} ` : "你的 AI 工具";   // a space only after a name in English letters
  const post: NextStep[] = o.posting ? [{ href: o.posting, text: t("看招聘帖 ↗", "View the posting ↗"), away: true }] : [];
  switch (code) {
    case "no_tool": return { text: noTool(t, { zh: "再点一次", en: "press again" }), next: ["retry", ...installLinks(t)] };
    case "no_facts": return { text: t("档案里还没有经历，写不出简历。", "Your profile has no experience yet, so there is nothing to write from."), next: [{ href: "/onboarding", text: t("去补经历", "Add my experience") }] };
    case "signed_out": return { text: t(`${zh}没登录，已经全部暂停。打开它登录一下，再继续。`, `${cap} is signed out, so everything is paused. Open it, sign in, then resume.`), next: [] };
    case "not_subscription": return { text: t(`${zh}现在用的不是订阅账号，已经全部暂停。用订阅账号登录后再继续。`, `${cap} is not signed in with a subscription, so everything is paused. Sign in with your subscription, then continue.`), next: [] };
    case "quota": return { text: t(`${zh}的订阅额度用完了，已经全部暂停。额度恢复后再继续，写到一半的不会丢。`, `${o.ai ? `Your ${o.ai} plan` : "Your AI plan"} has run out, so everything is paused. Resume when it resets; unfinished work is kept.`), next: [] };
    case "api_cap": return { text: t("今天用 API 付费的份数到上限了，已经全部暂停。明天再继续，或到「设置」改上限。", "Today's number of materials paid by API is used up, so everything is paused. Resume tomorrow, or raise the number in Settings."),
      next: [{ href: "/settings#billing", text: t("去看上限", "See the limit") }] };
    // "Tailor materials" or "Resume" pressed while AI is stopped (lib/guard): nothing was started. The first sentence is the one the top of
    // the page says (guard-text.ts), then where to let AI work again: only the user can, there.
    case "stopped_all": case "stopped_kind": case "stopped_job": {
      const level = code.slice(8);
      const lead = level === "all" ? stoppedLead(t, "web", "") : level === "kind" ? kindStoppedText(t, "tailor", "web", "") : t("这个岗位的 AI 已暂停。", "AI for this job is paused.");
      return { text: `${lead}${t(`所以没有开始。先${resumeAt(t, level)}，再点一次。`, ` So nothing was started. First ${resumeAt(t, level)}, then press again.`)}`, next: [aiLogLink(t)] };
    }
    // paused by a stop: which one, and whose. It stays paused after AI is resumed: nothing goes on by itself, the user presses Resume here
    case "cut_all": case "cut_all_ai": case "cut_kind": case "cut_kind_ai": case "cut_job": case "cut_job_ai": {
      const ai = code.endsWith("_ai"), level = code.split("_")[1];
      const who = ai ? t("你的 AI 按你的话", "your AI, as you asked,") : t("你", "you");
      const what = level === "all" ? t("停下了所有 AI", "stopped all AI") : level === "kind" ? t("暂停了所有写材料", "paused all writing") : t("暂停了这个岗位的 AI", "paused AI for this job");
      const n = Math.max(1, o.count ?? 1);
      // the pause of one kind or one job is the writing's own pause: its "继续" in the yellow bar goes on writing at once. After "stop
      // all AI" the red bar's "恢复 AI" only lets AI work again; each job is then continued by its own "继续" here
      const go = level === "all" ? t(`先${resumeAt(t, level)}（已经恢复了就跳过这步），再回这里点「继续」。`, `First ${resumeAt(t, level)} (skip this if AI is resumed already), then press Resume here.`)
        : t(`${resumeAt(t, level)}，这里就会接着写。`, `${resumeAt(t, level)}, and it goes on writing here.`);
      return { text: t(`${who}${what}，这${n > 1 ? ` ${n} ` : ""}份也跟着暂停了。要接着写：${go}写到一半的不会丢，也不会自己接着写。`,
        `${n > 1 ? `These ${n} were` : "This one was"} paused when ${who} ${what}. To go on: ${go} Unfinished work is kept, and nothing goes on by itself.`), next: [aiLogLink(t)],
        lead: t(`${who}${what}，这${n > 1 ? ` ${n} ` : ""}份跟着暂停了：`, `${n > 1 ? `These ${n} were` : "This one was"} paused because ${who} ${what}:`),
        rest: t(`要接着写：${go}写到一半的不会丢，也不会自己接着写。`, `To go on: ${go} Unfinished work is kept, and nothing goes on by itself.`) };
    }
    // Open JobHunt was updated while the website was running (lib/guard/code-version.ts): held, not failed; the page's top says how to restart
    case "restart_needed": return { text: t("网站开着的时候 Open JobHunt 更新了，要先重启网站，所以已经全部暂停，没有开始写。按页面最上面黄条的步骤重启网站，再回这里点「继续」。写到一半的不会丢。",
      "Open JobHunt was updated while the website was running, so everything is paused until it is restarted; nothing was written. Restart the website as the yellow bar at the top says, then come back and press Resume. Unfinished work is kept."), next: [] };
    case "timeout": return { text: t("这一份太久没写完，已经停了。", "This one took too long and was stopped."), next: ["retry"] };
    case "lock": return { text: t("AI 想做写材料以外的事，已经拦下。这份招聘帖里可能夹着写给 AI 的话。", "The AI tried to do something other than writing and was stopped. The posting may contain text aimed at AI."), next: [...post, "retry"] };
    case "check_failed": return { text: o.whole ? t("改了 4 轮还是不能用，没有采用。", "After 4 rounds it still could not be used.") : t("改了 4 轮，还有内容对不上你的经历，没有采用。", "After 4 rounds some lines still did not match your experience, so it was not used."), next: ["retry", o.page ? { href: o.page, text: t("看是哪几处", "See which ones") } : { href: "/profile#facts", text: t("去补经历", "Add experience") }] };
    case "no_pack": return { text: t("没读到这个岗位的内容，所以没开始写。", "The job's details could not be read, so writing did not start."), next: ["retry"] };
    case "other": return { text: t("这次没做成，你的资料没有受影响。", "That did not work. Your information is not affected."), next: ["retry"] };
    default: return null;
  }
}
