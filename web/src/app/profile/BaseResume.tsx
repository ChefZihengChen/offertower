import Link from "next/link";
import { ResumeActions } from "@/app/resume/ResumeActions";
import { ResumePreview } from "@/components/ResumePreview";
import { box, btn, empty, link } from "@/components/ui";
import type { Base } from "@/lib/base";
import { pick, tFor, type Locale } from "@/lib/i18n";
import { check, headerProblem } from "@/lib/resume";
import type { Fact, Profile, Resume } from "@/lib/types";
import { skillsIn } from "@/lib/vocab";
import { markIssues } from "@/components/bullets";

// The resume section of "我的档案": the general one-page resume (PRD F21), what each line rests on, and printing it.
// Printing the page prints only this resume; everything else here is print:hidden.
export function BaseResume({ locale, base, profile: p, facts }: { locale: Locale; base: Base | null; profile: Profile; facts: Fact[] }) {
  const t = tFor(locale);
  const intro = t("通用的一页简历。每个岗位的定制简历从它改起。", "A general one-page resume. Each tailored resume starts from it.");
  if (!base) {
    return (
      <>
        <p className="hidden print:block">{t("还没有可以打印的简历。", "There is no resume to print yet.")}</p>
        <div className={`${empty.frame} print:hidden`}>
          {facts.length ? (
            <>
              <h3 className={empty.title}>{t("还没有简历", "No resume yet")}</h3>
              <p className={empty.text}>{intro}{" "}
                {t(`点下面的按钮，马上把你的 ${facts.length} 条事实原样排成一页（不改写）。`,
                  `Press the button below to lay out your ${facts.length === 1 ? "1 fact" : `${facts.length} facts`} on one page right away, as written.`)}
              </p>
              <div className="mt-4"><ResumeActions locale={locale} place="empty" /></div>
            </>
          ) : (
            <>
              <h3 className={empty.title}>{t("还没有可以写进简历的经历", "Nothing to put on a resume yet")}</h3>
              <p className={empty.text}>
                {t("简历只用你讲过的经历来写，现在一条都还没有。去建档，把旧简历交给你的 AI，它会帮你整理出来。",
                  "Your resume is written only from the experience you described, and there is none yet. Go to onboarding and hand your old resume to your AI: it will record your experience.")}
              </p>
              <div className="mt-4"><Link href="/onboarding" className={btn.primary}>{t("去补经历", "Add my experience")}</Link></div>
              <p className="mt-3 text-sm"><a href="#facts" className={link}>{t("也可以在上面的「事实」里手动加 ↑", "Or add it by hand under Facts above ↑")}</a></p>
            </>
          )}
        </div>
        {facts.length > 0 && <ByYourAi locale={locale} />}
      </>
    );
  }
  const { content } = base;
  // every line again, each time, against the facts as they are now: a number corrected since is not called checked, nor printed
  const again = (r: Resume) => check(r, facts, p, { skillsIn });
  const wrong = markIssues(content, again(content), again);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-start gap-3 print:hidden">
        <div className="min-w-0 max-w-xl text-sm text-slate-600">
          <p>{intro} {t("灰色小号数字是每一行依据的事实编号，打印时不显示。", "The small grey numbers are the facts each line rests on; they do not print.")}</p>
          {content.mode === "agent" && !base.stale && !wrong.length && <p className="mt-1 text-emerald-800">{t("这份由你的 AI 写，已按你的事实检查通过。", "Written by your AI and checked against your facts.")}</p>}
          {content.mode === "no_ai" && <ByYourAi locale={locale} />}
        </div>
        <ResumeActions locale={locale} place="header" canPrint={!headerProblem(p.resume_header) && !wrong.length} />
      </div>
      {base.stale && (
        <div data-base-stale className={`mb-4 ${box.attention} print:hidden`}>
          <p className="font-medium">{t("档案改过了，这份底稿是按改之前写的。", "Your profile changed after this base resume was written.")}</p>
          <p className="mt-1">{content.mode === "agent"
            ? t("新岗位不会用它，会直接从你现在的事实写。想更新它：在 Claude Code、Codex 或 Antigravity 里打开这个项目文件夹，对你的 AI 说「开始」，写好后刷新这一页。也可以点【按最新档案重新生成】，马上把现在的事实原样排成一页（不改写）。",
              "New jobs do not use it: they are written from your facts as they are now. To update it, open this project folder in Claude Code, Codex or Antigravity, say “start” to your AI, and refresh this page when it is done. Or press “Rebuild from my facts” to lay out your facts as they are now right away, without rewording.")
            : t("点【按最新档案重新生成】就会更新。", "Press “Rebuild from my facts” to update it.")}</p>
        </div>
      )}
      {wrong.length > 0 && (
        <div data-base-wrong className={`mb-4 ${box.error} print:hidden`}>
          <p className="font-medium">{t("这些地方和你现在的事实对不上（下面标红），所以不能打印：", "These do not match your facts as they are now (red below), so it cannot be printed:")}</p>
          <ul className="mt-1 list-disc pl-5">{wrong.map((x, i) => <li key={i}><b>{x.where}</b>{t("：", ": ")}{pick(locale, x.problem)}</li>)}</ul>
        </div>
      )}
      <ResumePreview resume={content} header={p.resume_header ?? {}} facts={facts} locale={locale} wrong={wrong} />
      {content.gaps.length > 0 && (
        <div className="mx-auto mt-4 max-w-[8.5in] text-sm print:hidden">
          <p className="font-medium">{t("还可以补强的地方", "What would make it stronger")}</p>
          <ul className="mt-1 list-disc pl-5 text-slate-700">{content.gaps.map((g, i) => <li key={i}>{g}</li>)}</ul>
        </div>
      )}
    </>
  );
}

/** How to get a properly written one: one line that opens, for who wants it. */
function ByYourAi({ locale }: { locale: Locale }) {
  const t = tFor(locale);
  return (
    <details className="mt-2 text-sm text-slate-700 print:hidden">
      <summary className="min-h-10 cursor-pointer py-2 sm:min-h-0 sm:py-0">{t("想要改写过的正式版本？", "Want a properly written version?")}</summary>
      <p className="mt-1">{t("在 Claude Code、Codex 或 Antigravity 里打开这个项目文件夹，对你的 AI 说「开始」。写好后刷新这一页。",
        "Open this project folder in Claude Code, Codex or Antigravity and say “start” to your AI. Refresh this page when it is done.")}</p>
    </details>
  );
}
