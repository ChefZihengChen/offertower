import Link from "next/link";
import { ResumeActions } from "@/app/resume/ResumeActions";
import { ResumePreview } from "@/components/ResumePreview";
import { box, btn, empty, link } from "@/components/ui";
import type { Base } from "@/lib/base";
import { tFor, type Locale } from "@/lib/i18n";
import { asKept, educationGaps, headerProblem } from "@/lib/resume";
import { DateGaps } from "./DateGaps";
import type { Fact, Issue, Profile, Resume } from "@/lib/types";
import { agreedLines, markIssues } from "@/components/bullets";
import { onlyToLook } from "@/components/stage-text";
import { KeptList } from "@/components/StillRight";
import { WrongList } from "@/components/WrongList";

// The resume section of "我的档案": the general one-page resume (PRD F21), what each line rests on, and printing it.
// Printing the page prints only this resume; everything else here is print:hidden.
// check: what of a resume does not match the facts as they are now, every time it is shown (lib/resume.ts issuesNow).
export function BaseResume({ locale, base, profile: p, facts, check }: { locale: Locale; base: Base | null; profile: Profile; facts: Fact[]; check: (r: Resume) => Issue[] }) {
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
  const content = asKept(base.content, facts, p), wrong = markIssues(content, check(content), check), agent = content.mode === "agent", maybe = onlyToLook(wrong);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-start gap-3 print:hidden">
        <div className="min-w-0 max-w-xl text-sm text-slate-600">
          <p>{intro} {t("灰色小号数字是每一行依据的事实编号，打印时不显示。", "The small grey numbers are the facts each line rests on; they do not print.")}</p>
          {agent && !base.stale && !wrong.length && <p className="mt-1 text-emerald-800">{t("这份由你的 AI 写，已按你的事实检查通过。", "Written by your AI and checked against your facts.")}</p>}
          {content.mode === "no_ai" && <ByYourAi locale={locale} />}
        </div>
        {/* lg:-mt-2.5: beside the text (from 1024px), the 40px buttons centred on its first 20px line */}
        <div className="w-full sm:ml-auto sm:w-auto lg:-mt-2.5"><ResumeActions locale={locale} place="header" canPrint={!headerProblem(p.resume_header) && !wrong.length} /></div>
      </div>
      {base.stale && (
        <div data-base-stale={wrong.length ? "wrong" : "fits"} className={`mb-4 ${wrong.length ? box.attention : box.neutral} print:hidden`}>
          <p className="font-medium">{wrong.length ? t("档案改过了，这份底稿是按改之前写的。", "Your profile changed after this base resume was written.")
            : t("档案改过了。这份还能用，不用重做；想把新内容写进去，再重新生成。", "Your profile changed. This one can still be used as it is; make it again only if you want the new parts in it.")}</p>
          <p className="mt-1">{agent
            ? t(`新岗位会直接从你现在的事实写，不用这份。${wrong.length ? "想更新它" : "想重新生成"}：在 Claude Code、Codex 或 Antigravity 里打开这个项目文件夹，对你的 AI 说「开始」，写好后刷新这一页。也可以点【按最新档案重新生成】，马上把现在的事实原样排成一页（不改写）。`,
              `New jobs do not use it: they are written from your facts as they are now. To ${wrong.length ? "update it" : "make it again"}, open this project folder in Claude Code, Codex or Antigravity, say “start” to your AI, and refresh this page when it is done. Or press “Rebuild from my facts” to lay out your facts as they are now right away, without rewording.`)
            : t("点【按最新档案重新生成】，会按你现在的事实重新排一份。", "Press “Rebuild from my facts”: it is then laid out from your facts as they are now.")}</p>
        </div>
      )}
      {wrong.length > 0 && (
        <div data-base-wrong className={`mb-4 ${box.error} print:hidden`}>
          <p className="font-medium">{maybe ? t("你的档案改过了，下面这几句请核对（标红），核对完才能打印：", "Your profile changed. Please check these lines (in red); it can be printed once you have:")
            : base.stale ? t("你的档案改过了，下面这些地方和现在的事实对不上（标红），所以不能打印：", "Your profile changed, and these no longer match your facts (in red), so it cannot be printed:")
            : t("下面这些地方和你的事实对不上（标红），所以不能打印：", "These do not match your facts (in red), so it cannot be printed:")}</p>
          <WrongList locale={locale} list={wrong} url="/api/resume/confirm" />
          {maybe && <p className="mt-2">{t("还对就点【这句还对】，不花额度。不对就按上面说的重新生成。", "If a line is still right, press “Still right”; it costs nothing. If it is not, make the resume again as described above.")}</p>}
          {!base.stale && !maybe && <p className="mt-2">{t("点【按最新档案重新生成】，会按你现在的事实重新排一份。如果是真的但档案里没写，先在上面的「事实」里补上。", "Press “Rebuild from my facts”: it is then laid out from your facts as they are now. If a line is true but missing from your profile, add it under Facts above first.")}</p>}
        </div>
      )}
      <KeptList locale={locale} url="/api/resume/confirm" list={agreedLines(content, wrong)} className="print:hidden" />
      <DateGaps locale={locale} gaps={educationGaps(content, facts)} base />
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
