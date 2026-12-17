import type { Hint } from "@/lib/form";
import type { T } from "@/lib/i18n";
import { VISA } from "@/lib/labels";

// What the page says when a pack failed. The card keeps a short code (lib/tailor.ts failCode; "timeout" also for a
// run that never reported back, lib/cards.ts); the error itself stays in the server log. Imports nothing from the
// server, so the client components use it too.

/** The job closed and its text is gone: no pack can ever be made, so there is no retry. */
export const isClosed = (code: string | null | undefined) => code === "job_closed";

export function prepErrorText(t: T, code: string | null | undefined): string {
  switch (code) {
    case "job_closed":
      return t("这个岗位已经下架，材料没有生成，也不占你今天的名额。", "This job has closed, so nothing was prepared. It does not count toward today's limit.");
    case "no_facts":
      return t("档案里还没有经历，所以写不出简历。先去建档，或在「我的档案」里加几条经历，再点「重试」。",
               "Your profile has no experience yet, so there is nothing to write a resume from. Finish onboarding or add a few facts in your profile, then retry.");
    case "timeout":
      return t("这次生成花的时间太长，中途停了。点「重试」再来一次，一般一两分钟就好。", "Preparing this took too long and was stopped. Retry; it usually takes a minute or two.");
    default:
      return t("材料没能生成，这次没有成功。点「重试」再来一次；如果还是不行，请过几分钟再试。", "The materials could not be prepared this time. Retry; if it fails again, try in a few minutes.");
  }
}

/** What the page says when the answers to a form's open questions could not be written (form_drafts.error, set by
 *  app/apply/form-pack.ts). The resume is not affected, and writing the answers again never uses an application. */
export function draftErrorText(t: T, code: string | null | undefined): string {
  switch (code) {
    case "timeout":
      return t("AI 写这些回答花的时间太长，中途停了，所以下面有几题还空着。", "Writing these answers took too long and was stopped, so some questions below are still open.");
    case "cut_off":
      return t("这张表的问题太多，AI 的回答没写完就到了长度上限，所以下面有几题还空着。", "This form has many questions and the AI reply hit its length limit before it finished, so some questions below are still open.");
    default:
      return t("AI 这次没能写出这些回答，所以下面有几题还空着。", "The AI could not write these answers this time, so some questions below are still open.");
  }
}

// lib/form.ts writes a posted range in English ("$80,000–$100,000 per year"); the unit in a Chinese sentence
const UNIT_ZH: Record<string, string> = { year: "/年", hour: "/小时", month: "/月", week: "/周" };
export const rangeText = (t: T, range: string) => t(range.replace(/ per (year|hour|month|week)$/, (_, u: string) => UNIT_ZH[u]), range);

/** Why a question was left to the user (lib/form.ts gives a code; the sentence is made here). */
export function hintText(t: T, h: Hint | undefined): string | null {
  const d = (h?.data ?? "").split("|");
  d[0] = rangeText(t, d[0]);
  switch (h?.code) {
    case "secret":
      return t("这是密码或登录信息，我们不会替你填，请自己输入。", "A password or login: we never fill these in. Type it yourself.");
    case "history":
      return t("这是关于你个人经历的问题，档案里没有，只有你知道：请自己如实回答。", "This is about your own history, which your profile does not hold. Only you know it: answer it yourself.");
    case "heard_open":
      return t("请自己写你是从哪里看到这个岗位的。（你是在Open JobHunt 这个职位汇总工具上看到的。）", "Say in your own words where you found this job. (You found it through Open JobHunt, a tool that lists jobs.)");
    case "salary_none":
      return t("原帖没写薪资范围，数字请你自己定。", "The posting gives no pay range: decide the number yourself.");
    case "salary_unit":
      return t(`原帖写的是 ${d[0]}，但没写清是年薪还是时薪（或币种），所以没有替你填数字，请自己定。`, `The posting says ${d[0]} without a clear unit (per year or per hour) or currency, so no number was filled in: decide it yourself.`);
    case "salary_period":
      return t(`原帖写的是 ${d[0]}，和这一题要的单位不一样，所以没有替你换算，请自己填。`, `The posting says ${d[0]}, which is not the unit this question asks for, so nothing was converted for you: fill it in yourself.`);
    case "salary_fit":
      return t(`原帖的薪资范围是 ${d[0]}，但它要求 ${d[1]} 年以上工作经验，你档案里是 ${d[2]} 年，所以没有替你定数字，请自己决定。`,
               `The posted range is ${d[0]}, but the posting asks for ${d[1]}+ years of work and your profile shows ${d[2]}, so no number was picked for you: decide it yourself.`);
    case "visa_option":
      return t("选项里没有一项和你档案里的签证身份完全对得上，请自己选。", "No option matches the visa status in your profile exactly: choose it yourself.");
    case "elsewhere":
      return t("这一题问的是美国以外的工作许可，你的档案只写了美国的情况：请自己回答。", "This asks about working outside the United States, and your profile only covers the United States: answer it yourself.");
    case "limits":
      return t("这一题问的是「没有限制、没有期限」的工作许可，按你档案里的签证身份不能确定，请自己回答。", "This asks about working with no restrictions or end date, which the visa status in your profile does not settle: answer it yourself.");
    case "f1_work":
      return t("你是 F-1 在读，还没确认 CPT 或 OPT 已批，请自己答这一题", "You are on F-1 and have not confirmed that your CPT or OPT is approved: please answer this one yourself");
    case "legal":
      return t("这是法律身份方面的问题，档案里的信息不足以确定答案：请自己如实回答。", "A legal question your profile does not settle: answer it yourself, truthfully.");
    case "unbacked":
      return t(`AI 写了一份草稿，但其中有你的事实里找不到的内容（${h.zh ?? ""}）。请改成真实的说法后再用：`, `The AI wrote a draft, but it says something your facts do not (${h.en ?? ""}). Correct it before you use it:`);
    case "ai_failed":
      return t("AI 这次没写出这一题，请自己答，或点上面的「再写一次」。", "The AI did not answer this one this time: answer it yourself, or press \"Write them again\" above.");
    case "ai_none":
      return t("这一题档案和事实都定不了，请自己答。", "Neither your profile nor your facts settle this one: answer it yourself.");
    case "someone_else":
      return t("没能确定这是在问你本人，请自己填。", "Not sure this asks about you, so please fill it in yourself.");
    case "ai_declared":
      return t("AI 判断这一题问的不是工作内容（身份、法律、签名或拿不准），所以没有代答，请自己答。", "Your AI judged this is not about the work itself (identity, legal, signature, or unsure), so it left it for you: answer it yourself.");
    default:
      return null;
  }
}

/** What a pre-filled answer rests on, when that is worth saying. */
export function hintNote(t: T, h: Hint | undefined, visa?: string | null): string | undefined {
  const d = (h?.data ?? "").split("|");
  d[0] = rangeText(t, d[0]);
  switch (h?.code) {
    case "heard":
      return t("你是在Open JobHunt（一个职位汇总工具）上看到这个岗位的，所以选了这个中性的选项；如果你最早是从别处听说的，请改。", "You found this job through Open JobHunt, a tool that lists jobs, so this neutral option is the true one. Change it if you first heard of the job elsewhere.");
    case "review":
      return t(`AI 按你的事实答的。「${h?.zh ?? ""}」你的事实里没有，说的若是公司就不用管。`,
               `Answered by AI from your facts. "${h?.en ?? ""}" is not in your facts: nothing to do if it is about the company.`);
    case "undeclared":
      return t("这是 AI 较早写的答案，没有标明题目类型：请先核对再用。", "Written by your AI earlier, without saying what the question is about: check it before you use it.");
    case "salary":
      return t(`原帖写的是 ${d[0]}，这里取四分之一分位再取整；想改就改。`, `Posted: ${d[0]}. This is the first quartile, rounded; change it if you like.`);
    case "country":
      return t(`按你简历抬头里的所在地（${h?.data ?? ""}）。`, `From the location in your resume header (${h?.data ?? ""}).`);
    case "visa_pick":
      return t(`按你档案里的身份（${VISA[visa ?? ""]?.zh ?? "签证"}）和「需要担保」的回答，选了唯一写着你这类签证的选项；提交前请确认。`,
               `Chosen from your profile (${VISA[visa ?? ""]?.en ?? "your visa"}, and your answer on sponsorship): the one option that names your kind of visa. Check it before you submit.`);
    case "limits":
      return t(`按你档案里的身份（${VISA[visa ?? ""]?.zh ?? "签证"}），工作许可有期限或条件，所以这一题如实答是 No。`, `Your status in the profile (${VISA[visa ?? ""]?.en ?? "a visa"}) has an end date or conditions, so the truthful answer here is No.`);
    default:
      return undefined;
  }
}
