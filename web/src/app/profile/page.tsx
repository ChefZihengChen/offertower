import Link from "next/link";
import { ensureProfile, requireUser } from "@/lib/auth";
import { getFacts, getProfile } from "@/lib/feed";
import { getT } from "@/lib/locale";
import { MAX_FACTS, missingRequired } from "@/lib/required";
import { quotaOf } from "@/lib/quota";
import { refreshView } from "@/lib/refresh";
import { NoticeLink } from "@/components/FirstUseNotice";
import { BigCompanies } from "./BigCompanies";
import { ApiBilling } from "@/components/ApiBilling";
import { apiSwitchLive } from "@/components/guard-flags";
import { profileLogLine } from "@/components/guard-text";
import { link } from "@/components/ui";
import { guard } from "@/lib/guard";
import { ApplyStyle, Conditions, DailyGoal, Facts, Header } from "./ProfileForms";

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
        <h1 className="text-xl font-semibold">{t("我的档案", "My profile")}</h1>
        <NoticeLink className="ml-auto text-sm text-blue-700 underline" />
        <Link href="/resume" className="text-sm underline">{t("看底稿简历", "Base resume")}</Link>
      </div>
      {missing.length > 0 && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{t(`还差：${missing.map((m) => m.zh).join("、")}。填完才开始推送。`, `Still needed: ${missing.map((m) => m.en).join(", ")}. The feed starts once they are done.`)} <Link href="/onboarding" className="underline">{t("去填写", "Fill them in")}</Link></p>
      )}
      <section>
        <h2 className="mb-3 font-semibold">{t("求职条件", "What you look for")}</h2>
        <Conditions locale={locale} profile={p!} />
      </section>
      <section id="goal">
        <h2 className="mb-3 font-semibold">{t("每天的目标", "Daily goal")}</h2>
        <DailyGoal locale={locale} limit={quota.limit} />
      </section>
      <section id="apply-style">
        <h2 className="mb-3 font-semibold">{t("你想怎么投", "How you want to apply")}</h2>
        <ApplyStyle locale={locale} value={p!.onboarding?.apply_style ?? null} />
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
          "印在你下载的每一份简历的最上面，也用来填申请表。网页自己不会调用任何 AI。你用的 AI 工具（Claude Code、Codex、Antigravity 等）在帮你建档、写底稿简历时，会读到你的整份档案，包括这里的姓名、邮箱、电话等，这部分受该工具自己的条款约束。为某个岗位改写简历时，它拿到的任务里不含邮箱和电话。",
          "Printed at the top of every resume you download and used to fill application forms. The web app itself calls no AI. Your own AI tool (Claude Code, Codex, Antigravity and the like) reads your whole profile, including the resume header here (name, email, phone and so on), when it builds your profile and base resume, under that tool's own terms. When a resume is tailored to a job, the task it receives does not include your email or phone.")}</p>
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
