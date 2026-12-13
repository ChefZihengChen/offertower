import Link from "next/link";
import { HandToAi } from "@/components/HandToAi";
import { ResumePreview } from "@/components/ResumePreview";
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
        <ResumeActions locale={locale} has={!!base} facts={facts.length} canPrint={!headerProblem(p?.resume_header)} />
      </div>
      <p className="mb-4 text-sm text-slate-600 print:hidden">{t("通用的一页简历，只用你档案里的事实写成；每个岗位的定制简历以它为起点。灰色小号数字是每一行依据的事实编号，打印时不显示。", "A general one-page resume written only from your facts; each tailored resume starts from it. The small grey numbers are the facts each line rests on and do not print.")}</p>
      {!base ? (
        <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-slate-600 print:hidden">
          {facts.length ? (p?.onboarding?.base_auto
            ? t("第一份底稿简历正在写，大约一分钟。请稍后刷新这个页面；如果几分钟后还没有出现，请点上面的「生成底稿简历」。", "Your first base resume is being written; it takes about a minute. Reload this page shortly. If it is still not here after a few minutes, press “Build it” above.")
            : t("还没有生成过底稿简历。点上面的「生成底稿简历」，大约半分钟。", "No base resume yet. Press “Build it” above; it takes about half a minute.")) : <>{t("档案里还没有事实。", "No facts yet.")} <Link href="/onboarding" className="underline">{t("去建档", "Start onboarding")}</Link></>}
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
