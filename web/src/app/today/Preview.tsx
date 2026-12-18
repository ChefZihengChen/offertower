import Link from "next/link";
import { SponsorTag } from "@/app/search/SponsorTag";
import { NoticeLink } from "@/components/FirstUseNotice";
import { SampleBanner, SampleTag } from "@/components/TailorAll";
import { q } from "@/lib/db";
import type { Locale } from "@/lib/i18n";
import { daysAgo, EMPLOYMENT, FUNCTION, lab, pay, SENIORITY } from "@/lib/labels";
import { IN_US_SQL, JOB_COLS_J, SORT_DATE_SQL, type MatchJob } from "@/lib/match";
import { placeText } from "@/lib/place";
import { listedOn } from "@/components/JobSource";
import { Dots, Place } from "@/components/Place";

// Before a profile exists there is nothing to match against, so /today shows the newest open jobs as they are and
// says how to get jobs picked for you. On a new install these are the fictional sample jobs (shared/sample).
export async function Preview({ locale, t, auto = false }: { locale: Locale; t: (zh: string, en: string) => string; auto?: boolean }) {
  const rows = await q<MatchJob & { ats: string }>(
    `select ${JOB_COLS_J}, j.ats from jobs j where j.status = 'open' and ${IN_US_SQL}
      order by ${SORT_DATE_SQL} desc, j.job_key limit 12`);
  const sample = rows.length > 0 && rows.every((j) => j.ats === "sample");
  return (
    <div>
      {sample && <SampleBanner locale={locale} auto={auto} onboarded={false} />}
      <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-slate-800" data-preview-note>
        <p className="font-medium">
          {t("这些是最新的岗位，还没按你推荐。", "These are the newest jobs, not picked for you yet.")}
        </p>
        <p className="mt-1">
          {t("建好档案后，这里每天只放对你口径的岗位。", "Once you have a profile, this page shows only jobs that fit you, every day.")}{" "}
          <Link href="/onboarding" className="font-medium underline">{t("开始建档", "Set up your profile")}</Link>
          {t("：在网页上填几项基本信息，经历和简历交给你自己的 AI（在 Claude Code、Codex 或 Antigravity 里打开这个项目文件夹，说“开始”）。",
             ": a few basics on the page, and your own AI does the experience and the resume (open this project folder in Claude Code, Codex or Antigravity and say “start”).")}
        </p>
        <p className="mt-2"><NoticeLink className="text-blue-700 underline" /></p>
      </div>
      {rows.length === 0 ? (
        <p className="mt-8 text-center text-sm text-slate-500">{t("岗位库是空的。", "There are no jobs yet.")}</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200" data-preview-list>
          {rows.map((j) => (
            <li key={j.job_key} className="flex flex-col gap-2.5 px-4 py-4 sm:flex-row sm:items-center sm:gap-4 sm:py-3">
              <Link href={`/jobs/${encodeURIComponent(j.job_key)}`} className="block min-w-0 sm:flex-1">
                <p className="font-medium leading-snug">{j.title}{j.ats === "sample" && <SampleTag locale={locale} className="ml-2" />}</p>
                <p className="mt-0.5 text-sm text-slate-700">{j.company}</p>
                <p className="mt-1 text-sm leading-relaxed text-slate-500">
                  <Dots parts={[lab(locale, j.employment_type === "internship" ? EMPLOYMENT : SENIORITY, j.employment_type === "internship" ? "internship" : j.seniority === "unclear" ? null : j.seniority),
                    lab(locale, FUNCTION, j.function), pay(locale, j.salary_min, j.salary_max, j.salary_period),
                    placeText(j, locale) && <Place job={j} locale={locale} />,
                    daysAgo(locale, listedOn(j))]} />
                </p>
              </Link>
              <SponsorTag job={j} locale={locale} className="min-w-0 sm:max-w-[16rem]" />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
