import Link from "next/link";
import { HandToAi } from "@/components/HandToAi";
import { ResumePreview } from "@/components/ResumePreview";
import { btn, empty, link } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { latestBase } from "@/lib/base";
import { getFacts, getProfile } from "@/lib/feed";
import { pick } from "@/lib/i18n";
import { getT } from "@/lib/locale";
import { headerProblem } from "@/lib/resume";
import { ResumeActions } from "./ResumeActions";

// The base resume (PRD F21): the general one-page resume, what each line rests on, and printing it.
export default async function BaseResume() {
  const user = await requireUser();
  const { locale, t } = await getT();
  const [base, p, facts] = await Promise.all([latestBase(user.id), getProfile(user.id), getFacts(user.id)]);
  return (
    <div className="mx-auto max-w-5xl px-4 py-5">
      <div className="mb-4 flex flex-wrap items-center gap-3 print:hidden">
        <h1 className="text-xl font-semibold">{t("底稿简历", "Base resume")}</h1>
        {base && <span className="text-sm text-slate-500">{t(`第 ${base.version} 版`, `Version ${base.version}`)} · {new Date(base.content.made_at).toLocaleDateString("en-CA", { timeZone: p?.timezone ?? "America/New_York" })}</span>}
        {base && <ResumeActions locale={locale} place="header" canPrint={!headerProblem(p?.resume_header)} />}
      </div>
      <p className="mb-4 text-sm text-slate-600 print:hidden">{t("通用的一页简历，只用你档案里的事实写成；每个岗位的定制简历以它为起点。灰色小号数字是每一行依据的事实编号，打印时不显示。", "A general one-page resume written only from your facts; each tailored resume starts from it. The small grey numbers are the facts each line rests on and do not print.")}</p>
      {!base ? (
        // Nothing to show yet: say why and put the one next step right here (设计规范 4.7). "事实（你讲过的经历）" is
        // a stopgap until the site settles on one word for facts.
        <div className={`${empty.frame} print:hidden`}>
          {facts.length ? (
            <>
              <h2 className={empty.title}>{t("还没有底稿简历", "No base resume yet")}</h2>
              <p className={empty.text}>
                {t(`你的档案里有 ${facts.length} 条事实。点下面的按钮，马上把它们原样排成一页简历（不改写）。`,
                  `Your profile has ${facts.length === 1 ? "1 fact" : `${facts.length} facts`}. Press the button below to lay them out as a one-page resume right away, as written.`)}
              </p>
              <div className="mt-4"><ResumeActions locale={locale} place="empty" /></div>
              <p className="mx-auto mt-4 max-w-xl text-sm text-slate-600">
                {t("想要改写过的正式版本：在 Claude Code、Codex 或 Antigravity 里打开这个项目文件夹，对你的 AI 说「开始」。",
                  "For a properly written version, open this project folder in Claude Code, Codex or Antigravity and say “start” to your AI.")}
              </p>
            </>
          ) : (
            <>
              <h2 className={empty.title}>{t("还没有可以写进简历的经历", "Nothing to put on a resume yet")}</h2>
              <p className={empty.text}>
                {/* onboarding opens at the first step not finished (Onboarding.tsx): 1 Basics, 2 Resume header, 3 Your experience */}
                {t("底稿简历只用你档案里的「事实」（你讲过的经历）来写，现在一条都还没有。点下面的按钮去建档，它会打开你还没填完的那一步：第 1 步「求职条件」、第 2 步「简历抬头」还没填的话先填好；到第 3 步「你的经历」时，把旧简历交给你的 AI，它会帮你整理出来。",
                  "Your base resume is written only from the facts in your profile (the experience you described), and there are none yet. The button below opens onboarding where you left off: if step 1, “Basics”, or step 2, “Resume header”, is not done yet, fill it in first; then at step 3, “Your experience”, hand your old resume to your AI and it will record them.")}
              </p>
              <div className="mt-4"><Link href="/onboarding" className={btn.primary}>{t("去补经历", "Add my experience")}</Link></div>
              <p className="mt-3 text-sm"><Link href="/profile#facts" className={link}>{t("也可以在「我的档案」里手动加 →", "Or add them by hand in your Profile →")}</Link></p>
            </>
          )}
        </div>
      ) : (
        <>
          {base.content.mode === "no_ai" && (
            <HandToAi locale={locale} phrase={t("开始", "start")}
              why={t("这一版只是把你的事实原句排进了简历版式，没有经过改写。让你自己的 AI 写一份正式的底稿简历。", "This version is your facts as written, laid out, not rewritten. Let your own AI write a proper base resume.")} />
          )}
          {base.content.mode === "agent" && <p className="mb-3 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900 print:hidden">{t("这份由你的 AI 写，已按你的事实检查通过。", "Written by your AI and checked against your facts.")}</p>}
          {base.content.issues.length > 0 && (
            <div className="mb-3 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900 print:hidden">
              <p className="font-medium">{t("这些地方在事实里找不到依据：", "Not backed by your facts:")}</p>
              <ul className="mt-1 list-disc pl-5">{base.content.issues.map((x, i) => <li key={i}><b>{x.where}</b>：{pick(locale, x.problem)}</li>)}</ul>
            </div>
          )}
          <ResumePreview resume={base.content} header={p?.resume_header ?? {}} facts={facts} locale={locale} />
          {base.content.gaps.length > 0 && (
            <div className="mx-auto mt-4 max-w-[8.5in] text-sm print:hidden">
              <p className="font-medium">{t("还可以补强的地方", "What would make it stronger")}</p>
              <ul className="mt-1 list-disc pl-5 text-slate-700">{base.content.gaps.map((g, i) => <li key={i}>{g}</li>)}</ul>
            </div>
          )}
        </>
      )}
    </div>
  );
}
