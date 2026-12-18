import Link from "next/link";
import { ensureProfile, requireUser } from "@/lib/auth";
import { getFacts, getProfile } from "@/lib/feed";
import { getT } from "@/lib/locale";
import { MAX_FACTS, missingRequired } from "@/lib/required";
import { quotaOf } from "@/lib/quota";
import { refreshView } from "@/lib/refresh";
import { NoticeLink } from "@/components/FirstUseNotice";
import { applyAuth, applyAuthChosen } from "@/lib/apply-auth";
import { f1Work, f1WorkMissing } from "@/lib/work-auth";
import { legalFillOf } from "@/app/apply/form-pack";
import { ApplyAuthForm } from "@/components/ApplyAuthChoice";
import { voluntaryOf } from "@/lib/voluntary";
import { BigCompanies } from "./BigCompanies";
import { ApiBilling } from "@/components/ApiBilling";
import { apiSwitchLive } from "@/components/guard-flags";
import { profileLogLine } from "@/components/guard-text";
import { link } from "@/components/ui";
import { guard } from "@/lib/guard";
import { Conditions, DailyGoal, Facts, Header } from "./ProfileForms";
import { StandardAnswers } from "./StandardAnswers";

/** Things AI did in the last 7 days, and how many of them were a blocked attempt to send personal information out. */
async function weekOfLog() {
  let page = 1, blocked = 0, total = 0;
  for (; page <= 20; page++) {
    const r = await guard.listRuns({ days: 7, page });
    total = r.total;
    blocked += r.items.filter((i) => i.result === "blocked").length;
    if (page * r.pageSize >= r.total) break;
  }
  return { total, blocked };
}

// "我的档案": what the user looks for, the resume header, every fact (see, edit, delete, add).
export default async function Profile() {
  const user = await requireUser();
  await ensureProfile(user.id);
  const { locale, t } = await getT();
  const [p, facts, quota, refresh] = await Promise.all([getProfile(user.id), getFacts(user.id), quotaOf(user.id), refreshView()]);
  const missing = missingRequired(p!);
  // the AI activity line under "Your data": how many things AI did in 7 days and how many were blocked (codes only, nothing personal)
  const log = await weekOfLog().catch(() => null);
  return (
    <div className="mx-auto max-w-4xl space-y-8 px-4 py-5">
      <div className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-xl font-semibold">{t("我的档案", "Profile")}</h1>
        <NoticeLink className="ml-auto text-sm text-blue-700 underline" />
        <Link href="/resume" className="text-sm underline">{t("看底稿简历", "Base resume")}</Link>
      </div>
      {missing.length > 0 && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{t(`还差：${missing.map((m) => m.zh).join("、")}。填完才开始推送。`, `Still needed: ${missing.map((m) => m.en).join(", ")}. The feed starts once they are done.`)} <Link href="/onboarding" className="underline">{t("去填写", "Fill them in")}</Link></p>
      )}
      {f1WorkMissing(p!.visa_status, p!.onboarding) && (
        <p data-f1-work-notice className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
          {t("你选的是「F-1 在读」，还差一题：你的 CPT 或 OPT 已经批下来了吗？没答之前，申请表上「现在能合法在美国工作吗」会留给你自己填。", "You are set as an F-1 student and one question is open: has your CPT or OPT been approved? Until you answer, the form question \"legally authorized to work\" is left for you to fill in.")}{" "}
          <a href="#f1-work" className="underline">{t("去回答", "Answer it")}</a>
        </p>
      )}
      <section id="conditions" className="scroll-mt-28 md:scroll-mt-20">
        <h2 className="mb-3 font-semibold">{t("求职条件", "What you look for")}</h2>
        <Conditions locale={locale} profile={p!} />
      </section>
      <section id="goal">
        <h2 className="mb-3 font-semibold">{t("每天的目标", "Daily goal")}</h2>
        <DailyGoal locale={locale} limit={quota.limit} />
      </section>
      <section id="apply-auth" className="scroll-mt-28 md:scroll-mt-20">
        {/* the earlier name of this place: old links still land here */}
        <span id="apply-style" className="block scroll-mt-28 md:scroll-mt-20" />
        <h2 className="mb-1 font-semibold">{t("投递授权", "What you let us do")}</h2>
        <p className="mb-3 text-sm text-slate-500">{t("你允许我们替你做到哪一步？随时能改，马上生效。只有你能在这里改，你的 AI 改不了。", "How far may we go for you? Change it any time; it takes effect at once. Only you can change it here, not your AI.")}</p>
        <ApplyAuthForm locale={locale} value={applyAuth(p!.onboarding)} chosen={applyAuthChosen(p!.onboarding)} />
      </section>
      <section id="form-answers" className="scroll-mt-28 md:scroll-mt-20">
        <h2 className="mb-1 font-semibold">{t("申请表固定答案", "Standard form answers")}</h2>
        <p className="mb-3 text-sm text-slate-500">{t("很多申请表都会问这几题。在这里定一次，以后每张表都按它准备答案，并且每次都标黄，让你提交前核对。选项对不上时不会硬选，会留空给你。",
          "Many application forms ask these. Set them once: every form's answers are prepared from them and marked in yellow for you to check before you submit. When no option matches, the question is left blank for you.")}</p>
        <StandardAnswers locale={locale} legal={legalFillOf(p!)} visa={p!.visa_status ?? null} f1Work={f1Work(p!.onboarding)} needsSponsor={p!.needs_sponsor ?? null} voluntary={voluntaryOf(p!.onboarding)} />
      </section>
      <section id="big-companies">
        <h2 className="mb-3 font-semibold">{t("大公司岗位", "Big-company jobs")}</h2>
        <BigCompanies locale={locale} onboarded={!!p!.onboarded_at} initial={refresh} />
      </section>
      <section id="email-alerts">
        {/* the earlier "tell me when it's built / no / later" choice stays saved (profiles.onboarding.email_alerts); it is not shown any more */}
        <h2 className="mb-1 font-semibold">{t("邮件跟踪", "Email tracking")}</h2>
        <p className="text-sm text-slate-600" data-email-tracking>
          {t("你可以让自己的 AI 工具读邮件，帮你发现测评、面试、拒信。怎么做见「投递跟进」页底部。", "Your own AI tool can read your email and spot tests, interviews and rejections. See the bottom of Applications for how.")}{" "}
          <Link href="/track#email" className="text-blue-700 underline">{t("去看 →", "Show me →")}</Link>
        </p>
      </section>
      <section id="header">
        <h2 className="mb-1 font-semibold">{t("简历抬头", "Resume header")}</h2>
        <p className="mb-3 text-sm text-slate-500">{t(
          "印在你下载的每一份简历的最上面，也用来填申请表。网页自己不会调用任何 AI。你用的 AI 工具（Claude Code、Codex、Antigravity 等）在帮你建档、写底稿简历时，会读到你的整份档案（自愿回答的题除外），包括这里的姓名、邮箱、电话等，这部分受该工具自己的条款约束。为某个岗位改写简历时，它拿到的任务里不含邮箱和电话。",
          "Printed at the top of every resume you download and used to fill application forms. The web app itself calls no AI. Your own AI tool (Claude Code, Codex, Antigravity and the like) reads your whole profile except your voluntary answers, including the resume header here (name, email, phone and so on), when it builds your profile and base resume, under that tool's own terms. When a resume is tailored to a job, the task it receives does not include your email or phone.")}</p>
        <Header locale={locale} header={p!.resume_header ?? {}} />
      </section>
      <section id="facts">
        <h2 className="mb-1 font-semibold">{t(`事实（${facts.length} 条，最多 ${MAX_FACTS} 条）`, `Facts (${facts.length} of at most ${MAX_FACTS})`)}</h2>
        <p className="mb-3 text-sm text-slate-500">{t("简历只能用这些事实。改过或手动加的会标成「已确认」；改完后下一次生成的简历用新的。", "Resumes may use only these. Facts you edit or add are marked confirmed; the next resume uses them.")}</p>
        <Facts locale={locale} facts={facts} />
      </section>
      <section id="billing" className="scroll-mt-20">
        <h2 className="mb-1 font-semibold">{t("AI 怎么付费", "How AI is paid for")}</h2>
        <ApiBilling live={apiSwitchLive()} />
      </section>
      <section className="border-t border-slate-200 pt-6">
        <h2 className="mb-1 font-semibold">{t("数据", "Your data")}</h2>
        <p className="mb-3 text-sm text-slate-500">{t("所有内容只存在这台电脑上。想全部清空，停掉网页后删掉项目里的 web/.devdata/ 文件夹。", "Everything is kept on this computer only. To erase it all, stop the app and delete the web/.devdata/ folder in the project.")} <Link href="/privacy" className="underline">{t("数据说明", "Details")}</Link></p>
        <p className="mb-3 text-sm text-slate-600" data-ai-log-line>
          {profileLogLine(t, log)}{" "}
          <Link href="/ai-log" className={link}>{t("看 AI 记录 →", "See AI activity →")}</Link>
        </p>
      </section>
    </div>
  );
}
