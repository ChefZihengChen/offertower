"use client";
import { ResumeActions } from "@/app/resume/ResumeActions";
import { box, btn, link } from "@/components/ui";
import { starting, whyNotMade } from "@/components/stage-text";
import { useJob, type Job } from "@/components/useStages";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText } from "@/lib/labels";
import type { DateGap } from "@/lib/resume";

// Said right above a resume (the base one on "我的档案", a job's on /apply/[id]) when a degree's dates are not whole (lib/resume.ts
// educationGaps). Outside the paper and not printed; it blocks neither the download nor the application.
// job: the job of a tailored resume, so that it can be written again from here. base: the base resume. Neither: words only.
export function DateGaps({ locale, gaps, job, base = false }: { locale: Locale; gaps: DateGap[]; job?: Job; base?: boolean }) {
  const t = tFor(locale);
  if (!gaps.length) return null;
  const of = (kind: DateGap["kind"]) => {
    const list = gaps.filter((g) => g.kind === kind), names = [...new Set(list.map((g) => g.school))];
    return list.length ? { names: names.join(t("、", ", ")), one: names.length === 1, id: list[0].id, said: list.find((g) => g.said)?.said,
      lacks: list.every((g) => g.lacks === list[0].lacks) ? list[0].lacks : undefined } : null;
  };
  const month = of("month"), date = of("date"), stale = of("stale");
  const lead = t("这份简历的教育时间不全：", "Education dates on this resume are incomplete: ");
  const again = base ? t("【按最新档案重新生成】", "\"Rebuild from my facts\"") : t("【重新定制】", "\"Tailor again\"");
  const to = (id: number, word: string) => <a href={`/profile#dates-${id}`} className={`whitespace-nowrap ${link}`}>{word}</a>;
  return (
    <div data-date-gaps data-resume-undated={base ? "" : undefined} className={`mb-4 space-y-2 break-words ${box.attention} print:hidden`}>
      {month && (
        <p data-date-gap="month">{lead}{t(`${month.names} 缺月份。补上后这里会自动更新，不用重新定制。`,
          `${month.names} ${month.one ? "has" : "have"} no month. Once you add it, this resume updates by itself; no need to tailor again.`)}{" "}
          {to(month.id, t("去补月份 →", "Add the month →"))}</p>
      )}
      {month?.said && (
        <p data-date-said>{t(`你的原话里写的是：“${month.said}”。看不出它是不是入学或毕业时间，所以没有自动填。`,
          `Your own words say: “${month.said}”. It is not clear that this is when you started or graduated, so it was not filled in.`)}</p>
      )}
      {date && (
        <p data-date-gap="date">{lead}{t(`${date.names} 缺${date.lacks === "start" ? "入学" : date.lacks === "end" ? "毕业" : ""}时间。补上后点${again}才会写进来。`,
          `${date.names} ${date.one ? "has" : "have"} no ${date.lacks === "start" ? "start date" : date.lacks === "end" ? "graduation date" : "date"}. After adding it, press ${again} to include it.`)}{" "}
          {to(date.id, t("去补时间 →", "Add the date →"))}</p>
      )}
      {stale && (
        <div data-date-gap="stale">
          <p>{t(`档案里已经有月份了，但这份简历是之前写的，${stale.names} 只印了年份。`,
            `Your profile has the month now, but this resume was written earlier and shows only the year for ${stale.names}.`)}</p>
          {base ? <div className="mt-2"><ResumeActions locale={locale} place="header" canPrint={false} /></div>
            : job && <TailorAgain locale={locale} job={job} />}
        </div>
      )}
    </div>
  );
}

function TailorAgain({ locale, job }: { locale: Locale; job: Job }) {
  const t = tFor(locale);
  const s = useJob(job, { locale });
  // in line, being written, paused or failed: the line under the job's title says so and has the buttons (RetailorLine)
  if (s.stage !== "ready" || s.auto) return null;
  return (
    <div className="mt-2">
      <button type="button" data-date-again disabled={s.busy} aria-busy={s.busy} onClick={() => void s.tailor()} className={btn.secondarySm}>
        {s.starting ? starting(t) : t("重新定制（用 AI 额度）", "Tailor again (uses your AI plan)")}
      </button>
      {s.refused && <p role="alert" className="mt-1 text-rose-800">{whyNotMade(t, s.refused)?.text ?? errorText(locale, s.refused)}</p>}
    </div>
  );
}
