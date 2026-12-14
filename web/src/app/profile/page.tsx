import Link from "next/link";
import { ensureProfile, requireUser } from "@/lib/auth";
import { getFacts, getProfile } from "@/lib/feed";
import { getT } from "@/lib/locale";
import { MAX_FACTS, missingRequired } from "@/lib/required";
import { quotaOf } from "@/lib/quota";
import { NoticeLink } from "@/components/FirstUseNotice";
import { ApplyStyle, Conditions, DailyGoal, EmailAlerts, Facts, Header } from "./ProfileForms";

// "我的档案": what the user looks for, the resume header, every fact (see, edit, delete, add).
export default async function Profile() {
  const user = await requireUser();
  await ensureProfile(user.id);
  const { locale, t } = await getT();
  const [p, facts, quota] = await Promise.all([getProfile(user.id), getFacts(user.id), quotaOf(user.id)]);
  const missing = missingRequired(p!);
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
      <section id="email-alerts">
        <h2 className="mb-3 flex flex-wrap items-center gap-2 font-semibold">{t("邮件跟踪", "Email tracking")}
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-normal text-slate-600">{t("还没做好", "Not built yet")}</span></h2>
        <EmailAlerts locale={locale} value={p!.onboarding?.email_alerts ?? null} />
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
      <section className="border-t border-slate-200 pt-6">
        <h2 className="mb-1 font-semibold">{t("数据", "Your data")}</h2>
        <p className="mb-3 text-sm text-slate-500">{t("所有内容只存在这台电脑上。想全部清空，停掉网页后删掉项目里的 web/.devdata/ 文件夹。", "Everything is kept on this computer only. To erase it all, stop the app and delete the web/.devdata/ folder in the project.")} <Link href="/privacy" className="underline">{t("数据说明", "Details")}</Link></p>
      </section>
    </div>
  );
}
