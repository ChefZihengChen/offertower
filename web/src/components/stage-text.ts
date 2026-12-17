import type { T } from "@/lib/i18n";
import type { Auto, Stage } from "@/lib/queue";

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
export const aiStart = (t: T) => t("只有你点【定制材料】时，网页才启动你电脑上的 Claude Code 或 Codex 来写，用你自己的订阅额度，随时能暂停。它拿到你的经历和岗位描述，拿不到简历抬头里的姓名、邮箱和电话，也不能读文件、上网或跑命令。",
  "The page starts the Claude Code or Codex on your computer only when you press \"Tailor materials\", on your own plan, and you can pause it any time. It gets your experience and the posting, not the name, email or phone in your resume header, and cannot read files, go online or run commands.");

/** retry: the same button again. Links: where the user can do something about it. */
export type NextStep = "retry" | { href: string; text: string; away?: true };
export type Why = { text: string; next: NextStep[] };

/** Why the materials were not made (the codes of lib/tailor-run-core.ts), in one sentence, and what to do, the first one
 *  first. ai: the tool's name ("Claude Code"). posting: the posting's address, when there is one. Null for a code that is not
 *  about tailoring (no connection, too many jobs ...): the caller has a sentence for those (lib/labels.ts errorText). */
export function whyNotMade(t: T, code: string | null | undefined, o: { ai?: string | null; posting?: string | null } = {}): Why | null {
  const x = o.ai || t("你的 AI 工具", "your AI tool");
  const cap = x.charAt(0).toUpperCase() + x.slice(1), zh = o.ai ? `${o.ai} ` : "你的 AI 工具";   // a space only after a name in English letters
  const post: NextStep[] = o.posting ? [{ href: o.posting, text: t("看招聘帖 ↗", "View the posting ↗"), away: true }] : [];
  switch (code) {
    case "no_tool": return { text: t("这台电脑上没找到 Claude Code 或 Codex。装好其中一个并登录，再点一次。", "Claude Code or Codex was not found on this computer. Install one, sign in, then press again."), next: ["retry"] };
    case "no_facts": return { text: t("档案里还没有经历，写不出简历。", "Your profile has no experience yet, so there is nothing to write from."), next: [{ href: "/onboarding", text: t("去补经历", "Add my experience") }] };
    case "signed_out": return { text: t(`${zh}没登录，已经全部暂停。打开它登录一下，再继续。`, `${cap} is signed out, so everything is paused. Open it, sign in, then resume.`), next: [] };
    case "not_subscription": return { text: t(`${zh}现在用的不是订阅账号，已经全部暂停。用订阅账号登录后再继续。`, `${cap} is not signed in with a subscription, so everything is paused. Sign in with your subscription, then continue.`), next: [] };
    case "quota": return { text: t(`${zh}的订阅额度用完了，已经全部暂停。额度恢复后再继续，写到一半的不会丢。`, `${o.ai ? `Your ${o.ai} plan` : "Your AI plan"} has run out, so everything is paused. Resume when it resets; unfinished work is kept.`), next: [] };
    case "timeout": return { text: t("这一份太久没写完，已经停了。", "This one took too long and was stopped."), next: ["retry"] };
    case "lock": return { text: t("AI 想做写材料以外的事，已经拦下。这份招聘帖里可能夹着写给 AI 的话。", "The AI tried to do something other than writing and was stopped. The posting may contain text aimed at AI."), next: [...post, "retry"] };
    case "check_failed": return { text: t("改了 4 轮，还有内容对不上你的经历，没有采用。", "After 4 rounds some lines still did not match your experience, so it was not used."), next: ["retry", { href: "/profile#facts", text: t("去补经历", "Add experience") }] };
    case "no_pack": return { text: t("没读到这个岗位的内容，所以没开始写。", "The job's details could not be read, so writing did not start."), next: ["retry"] };
    case "other": return { text: t("这次没做成，你的资料没有受影响。", "That did not work. Your information is not affected."), next: ["retry"] };
    default: return null;
  }
}
