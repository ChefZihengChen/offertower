import type { Hint } from "@/lib/form";
import { placeText } from "@/lib/salary-rule";
import type { T } from "@/lib/i18n";
import { f1WorkAsk, VISA } from "@/lib/labels";

// What a job's own page says about its form answers. Why a tailoring was not finished is in components/stage-text.ts.
// Imports nothing from the server, so the client components use it too.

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
      return t(`原帖写的是 ${d[0]}，但不是能直接用的年薪或时薪范围，所以没有替你填数字，请自己定。`, `The posting says ${d[0]}, which is not a yearly or hourly range that can be used, so no number was filled in: decide it yourself.`);
    case "salary_period":
      return t(`原帖写的是 ${d[0]}，和这一题要的单位不一样，所以没有替你换算，请自己填。`, `The posting says ${d[0]}, which is not the unit this question asks for, so nothing was converted for you: fill it in yourself.`);
    case "salary_fit":
      return t(`原帖的薪资范围是 ${d[0]}，但它要求 ${d[1]} 年以上工作经验，你档案里是 ${d[2]} 年，所以没有替你定数字，请自己决定。`,
               `The posted range is ${d[0]}, but the posting asks for ${d[1]}+ years of work and your profile shows ${d[2]}, so no number was picked for you: decide it yourself.`);
    // the user's own saved answers (lib/answers.ts, Settings "你的答案"): why one was not filled in. components/FormQuestions.tsx puts a link
    // to that list after these sentences, so they do not say where it is.
    case "salary_self":
      return t("你设了期望薪资每次都自己填，所以这一题留给你。", "You chose to fill in the expected salary yourself every time, so this one is yours.");
    case "salary_question":
      return t("这一题问的是期望薪资，但不是让你填一个数字（是选项，或是问原帖的范围合不合适），所以没替你答：请自己选。", "This is about your expected salary, but it does not ask for a number (it is a list, or asks whether the posted range suits you), so it was not answered for you: choose it yourself.");
    case "memory_both":
      return t("这一题同时问了夜班和周末（或别的两件事）。你只存了其中一种，或两种答案不一样，所以没替你选：请自己答。", "This asks about two things at once (nights and weekends). You saved only one of them, or the two answers differ, so nothing was chosen for you: answer it yourself.");
    case "memory_shift":
      return t("你存的答案只管夜班和周末。这一题问的是傍晚或节假日（或把它们和别的一起问），你没答过，所以没替你填：请自己答。", "Your saved answers cover only night shifts and weekends. This asks about evenings or holidays (or them together with others), which you have not answered, so nothing was filled in for you: answer it yourself.");
    case "memory_expired":
      return t("你以前答过这类题，但那个答案已经过期，可能不准了，所以这次没填：请自己答。重新确认一下，以后的表就会照常填。", "You answered this kind of question before, but that answer has expired and may no longer be true, so it was not filled in: answer it yourself. Confirm it again and later forms are filled in as usual.");
    case "memory_option":
      return t("你以前答过这类题，但这一题的选项里没有和你的答案对得上的，所以没替你选：请自己选。", "You answered this kind of question before, but none of the options here matches your answer, so nothing was chosen for you: pick one yourself.");
    case "memory_salary_current":
      // lib/form.ts gives it to every such question, whether or not the user saved an expected salary: the sentence holds either way
      return t("这一题问的是你现在或以前的工资，不是期望薪资。只有你知道，所以从不替你填：请自己如实填。", "This asks what you are paid now or were paid before, not what you hope for. Only you know it, so it is never filled in for you: answer it yourself.");
    case "memory_salary_period":
      return t("你存的期望薪资是按年（或按小时）算的，这一题要的是另一种，我们不替你换算：请自己填。", "Your saved expected salary is per year (or per hour), and this question asks for the other one. It is not converted for you: fill it in yourself.");
    case "memory_salary_box":
      return t("这个框只能填一个数字（年薪），而你存的是一个区间或时薪，填不进去：请自己定一个数。", "This box takes one yearly number, and you saved a range or an hourly figure, which does not fit: choose one number yourself.");
    case "salary_rule_floor":
      return t(`原帖写的是 ${d[0]}，和你薪资规则里的「不低于」单位或币种不一样，没法比，所以这次留给你：请自己填。`, `The posting says ${d[0]}, in another unit or currency than the "never below" in your salary rule, so the two cannot be compared: fill it in yourself.`);
    case "visa_option":
      return t("选项里没有一项和你档案里的签证身份完全对得上，请自己选。", "No option matches the visa status in your profile exactly: choose it yourself.");
    case "status_missing":
      return t("这一题问你现在是什么身份（绿卡、F-1、OPT 等）。你在「我的档案 › 求职条件」里还没选身份，或选的是「其他」，档案定不了这一题，所以没替你答：请自己答。还没选的话，去那里选好，这类题以后会自动填。",
        "This asks which status you hold (green card, F-1, OPT ...). Your status in Profile › What you look for is not chosen yet, or it says \"Other\", which does not settle this one, so it was not answered for you: answer it yourself. If you have not chosen it yet, do it there and questions like this are filled in for you.");
    case "wide_opt_no":
      return t("题目括号里把 OPT 延期（或 OPT、CPT）也算作「担保」。你档案里写的是不需要担保，可按你现在的身份，这一项说不准，所以没替你答：请自己答。",
        "The brackets in this question count an OPT extension (or OPT, CPT) as sponsorship too. Your profile says you need no sponsorship, but with your status that does not settle this one, so it was not answered for you: answer it yourself.");
    case "stay_plan":
      return t("这一题问你打算待多久或以后的去留。这是你自己的打算，AI 不会替你编，也不会用你聊天时说过的话：请自己答。", "This asks how long you mean to stay, or what you plan next. That is your own plan: the AI never makes one up or uses something you said in passing. Answer it yourself.");
    case "elsewhere":
      return t("这一题问的是美国以外的工作许可，你的档案只写了美国的情况：请自己回答。", "This asks about working outside the United States, and your profile only covers the United States: answer it yourself.");
    case "limits":
      return t("这一题问的是「没有限制、没有期限」的工作许可，按你档案里的签证身份不能确定，请自己回答。", "This asks about working with no restrictions or end date, which the visa status in your profile does not settle: answer it yourself.");
    case "f1_work":
      return t(f1WorkAsk(h.data, "zh"), f1WorkAsk(h.data, "en"));   // worded by what the student said: data is "not_yet", "unsure" or ""
    case "sponsor_now":
      return t("这一题只问「现在」需不需要担保。你档案里写的是「现在或将来需要」，分不出现在这一刻，所以没替你答：请自己答。",
        "This asks only whether you need sponsorship right now. Your profile says \"now or in the future\", which does not settle that, so it was not answered for you.");
    case "f1_when":
      return t("这一题分不清问的是现在还是以后要不要担保，所以没替你答：请自己读一遍再答。", "This does not make clear whether it asks about sponsorship now or later, so it was not answered for you: read it and answer it yourself.");
    case "cover_none":
      return t("这里要一封求职信，但还没有写。点【重新定制】会写一封，也可以在下面的「求职信」里自己写。", "This asks for a cover letter and none is written yet. \"Tailor again\" writes one, or write your own under \"Cover letter\" below.");
    case "cover_look":
      return t("求职信里有一处要先核对或改好，改好之前不会填：请看下面的「求职信」。", "Something in the cover letter has to be checked or corrected first, and it is not filled in until then: see \"Cover letter\" below.");
    case "legal":
      return t("这是法律身份方面的问题，档案里的信息不足以确定答案：请自己如实回答。", "A legal question your profile does not settle: answer it yourself, truthfully.");
    case "unbacked":
      // a fact under it was changed since: the user may call it still right (components/StillRight.tsx)
      if (h.confirm) return t(`${h.zh}。核对之前插件不会填它；不对就改成真实的说法再用，或点【重新定制】。`, `${h.en}. Until then the extension does not fill it in; if it is not, correct it before you use it, or press "Tailor again".`);
      return t(`AI 写了一份草稿，但其中有你的事实里找不到的内容（${h.zh ?? ""}）。请改成真实的说法后再用：`, `The AI wrote a draft, but it says something your facts do not (${h.en ?? ""}). Correct it before you use it:`);
    case "ai_failed":
      return t("AI 这次没写出这一题，请自己答，或点上面的「再写一次」。", "The AI did not answer this one this time: answer it yourself, or press \"Write them again\" above.");
    case "ai_none":
      return t("这一题档案和事实都定不了，请自己答。", "Neither your profile nor your facts settle this one: answer it yourself.");
    case "someone_else":
      return t("没能确定这是在问你本人，请自己填。", "Not sure this asks about you, so please fill it in yourself.");
    case "ai_left":
      return t("AI 没有代答这一题，留给你自己答（它拿不准，或这题只有你知道答案）。", "Your AI left this one for you to answer (it is not sure, or only you know the answer).");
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
    case "fallback":   // the AI did not get it right, so it is the user's own words (lib/form.ts SAFE_NOTE words it)
      return t(h.zh ?? "", h.en ?? "") || undefined;
    case "undeclared":
      return t("这是 AI 较早写的答案，没有标明题目类型：请先核对再用。", "Written by your AI earlier, without saying what the question is about: check it before you use it.");
    case "salary":
      return t(`原帖写的是 ${d[0]}，这里取四分之一分位再取整；想改就改。`, `Posted: ${d[0]}. This is the first quartile, rounded; change it if you like.`);
    // the user's own rule for the expected salary (lib/salary-rule.ts): the posted range, and which figure their rule makes of it
    case "salary_rule": case "salary_rule_min": {
      const place = placeText({ at: Number(d[1]), adjust: Number(d[2]) });
      // the posting gives one figure, not two ends: there is no place in a range to speak of
      if (d[3] && h.code === "salary_rule") return Number(d[2]) ? t(`原帖只写了一个数 ${d[0]}，按你的规则${Number(d[2]) > 0 ? "加" : "减"} ${Math.abs(Number(d[2]))}%。`, `The posting gives one figure, ${d[0]}; by your own rule, ${Number(d[2]) > 0 ? "plus" : "minus"} ${Math.abs(Number(d[2]))}%.`)
        : t(`原帖只写了一个数 ${d[0]}，照它填。`, `The posting gives one figure, ${d[0]}, and it is used as it is.`);
      if (d[3]) return t(`原帖只写了一个数 ${d[0]}，按你的规则算出来低于你设的「不低于」，所以填了你设的那个数。`, `The posting gives one figure, ${d[0]}; by your own rule it comes out below the least you set, so the figure you set is used.`);
      return h.code === "salary_rule"
        ? t(`原帖写的是 ${d[0]}，按你定的规则取${place.zh}。`, `Posted: ${d[0]}. By your own rule, this is ${place.en}.`)
        : t(`原帖写的是 ${d[0]}。按你定的规则取${place.zh}会低于你设的「不低于」，所以填了你设的那个数。`, `Posted: ${d[0]}. By your own rule, ${place.en} would be below the least you set, so the figure you set is used.`);
    }
    case "salary_rule_own":
      return d[0] ? t(`原帖写的是 ${d[0]}，不是能直接用的年薪或时薪范围，所以填了你自己定的数。`, `The posting says ${d[0]}, which is not a yearly or hourly range that can be used, so your own figure is used.`)
        : t("原帖没写薪资范围，所以填了你自己定的数。", "The posting gives no pay range, so your own figure is used.");
    // F-1 (lib/work-auth.ts sponsorAnswer): why the answer is what it is, whatever the profile's own "need sponsorship" says
    case "f1_sponsor":
      return t(`你的身份是 ${VISA[visa ?? ""]?.zh ?? "F-1"}，所以问「现在或将来要不要担保」一律答需要：OPT、CPT 有期限，到期后想继续做下去一般要雇主担保。你档案里选的「不需要」没有被改，只用来决定岗位库怎么筛。`,
        `Your status is ${VISA[visa ?? ""]?.en ?? "F-1"}, so "now or in the future" is always answered as needing sponsorship: OPT and CPT end, and staying in the job after that usually takes an employer's sponsorship. The "No" in your profile was not changed; it only decides what the job library shows.`);
    case "f1_now":
      return t("这一题只问「现在」：你手上有工作许可，眼下不用雇主担保，所以按现在的情况答。有的公司把 OPT 也算担保，提交前读一遍题目；它若也在问将来，请改成需要担保。",
        "This asks about right now only: you have a work permit in hand, so nothing has to be sponsored today, and it is answered that way. Some companies count OPT as sponsorship: read the question before you submit, and if it asks about later too, change it to needing sponsorship.");
    case "wide_opt_f1":
      return t("这一题把 OPT 或 CPT 也算作担保，你是 F-1，所以按「需要担保」答；提交前请读一遍题目。", "This question counts OPT or CPT as sponsorship and you are on F-1, so it is answered as needing sponsorship; read the question before you submit.");
    case "wide_note_f1":
      return t("这一题下面的说明把 OPT 或 CPT 也算作担保，你是 F-1，所以按「需要担保」答；提交前请读一遍说明。", "The note under this question counts OPT or CPT as sponsorship and you are on F-1, so it is answered as needing sponsorship; read the note before you submit.");
    case "ai_read":
      return t("这一题的问法比较少见，由 AI 判断它问的是哪一类，答案是按你的档案算的。请对着原题看一眼。", "This one is worded unusually: an AI told what kind of question it is, and the answer was worked out from your profile. Please read it against the question.");
    case "worked_yes":
      return t(`你的事实里有这家公司的经历${h?.data ? `（${h.data}）` : ""}，按它填的「在这里工作过」。`, `Your facts have experience at this company${h?.data ? ` (${h.data})` : ""}, so the answer says you worked there.`);
    case "worked_no":
      return t("你的事实里没有在这家公司工作（包括实习和合同工）的记录，所以按「没在这里工作过」填。如果你在它的子公司或改名前的公司待过，请改过来。", "Your facts have no work at this company (internships and contract work included), so the answer says you never worked there. If you worked at one of its subsidiaries, or under an earlier name, change it.");
    case "job_code":
      return t("岗位描述里写着这个编号，照抄过来的。", "The job posting gives this code; it is copied from there.");
    case "adult":
      return t("按你的学历和年份推算你已满 18 岁。", "Worked out from your education and its dates: you are over 18.");
    case "country":
      return t(`按你简历抬头里的所在地（${h?.data ?? ""}）。`, `From the location in your resume header (${h?.data ?? ""}).`);
    case "visa_pick":
      return t(`按你档案里的身份（${VISA[visa ?? ""]?.zh ?? "签证"}）和「需要担保」的回答，选了唯一写着你这类签证的选项；提交前请确认。`,
               `Chosen from your profile (${VISA[visa ?? ""]?.en ?? "your visa"}, and your answer on sponsorship): the one option that names your kind of visa. Check it before you submit.`);
    case "status":
      return t(`按你档案里的身份（${VISA[visa ?? ""]?.zh ?? "签证"}）答的；提交前请核对。`, `From the status in your profile (${VISA[visa ?? ""]?.en ?? "your visa"}). Check it before you submit.`);
    case "wide_opt":
      return t("题目括号里把 OPT 延期也算作「担保」。你档案里写的是需要担保，算上它也还是需要，所以按「需要担保」答；提交前请读一遍题目。", "The brackets in this question count an OPT extension as sponsorship too. Your profile says you need sponsorship, which that does not change, so this is answered as \"needs sponsorship\"; read the question before you submit.");
    case "wide_note":
      return t("这一题下面的说明把「担保」说得更宽（H-1B、O-1、OPT 等都算）。你档案里写的是需要担保，所以答 Yes；提交前请读一遍说明。", "The note under this question widens what \"sponsorship\" covers (H-1B, O-1, OPT and more). Your profile says you need sponsorship, so the answer is Yes; read the note before you submit.");
    case "limits":
      return t(`按你档案里的身份（${VISA[visa ?? ""]?.zh ?? "签证"}），工作许可有期限或条件，所以这一题如实答是 No。`, `Your status in the profile (${VISA[visa ?? ""]?.en ?? "a visa"}) has an end date or conditions, so the truthful answer here is No.`);
    default:
      return undefined;
  }
}
