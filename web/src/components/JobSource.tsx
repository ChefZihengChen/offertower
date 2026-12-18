import { shortDate } from "@/app/track/track-text";
import { tFor, type Locale } from "@/lib/i18n";
import type { Job } from "@/lib/types";

// What a page says about a job that came from outside data (the big-company jobs (on by default, can be turned off), docs/specs/大公司岗位_设计.md
// section 6): where it came from, how old that data is, and "check the company site first". Jobs the program read
// itself have no source and show nothing here. A plain component: used in the job library's rows and on server pages alike.

type Sourced = Pick<Job, "source" | "source_date" | "url" | "status">;

/** The date to print as "posted ... ago". Outside data may have no posting date: then there is none, because the day we
 *  first saw the job is only the day the data was downloaded. */
export const listedOn = (j: { posted?: string | null; first_seen?: string | null; source?: string | null }) =>
  j.posted || (j.source ? null : j.first_seen ?? null);

/** Data older than this many days gets the louder wording (the same 3 days after which it is no longer imported). */
const OLD_DAYS = 3;
const localToday = () => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** The data's date as shown, and its age in whole days. The source counts days in UTC, so in a US evening its date can be
 *  "tomorrow": never shown later than today. */
export function sourceAge(day: string | null | undefined, today = localToday()) {
  if (!day || !/^\d{4}-\d{2}-\d{2}/.test(day)) return { date: "", days: 0 };
  const d = day.slice(0, 10) > today ? today : day.slice(0, 10);
  return { date: shortDate(d, today), days: Math.round((Date.parse(today) - Date.parse(d)) / 86_400_000) };
}

const link = (url: string | null | undefined) => (/^https?:\/\//i.test(url ?? "") ? url! : null);

function SiteLink({ url, locale }: { url: string; locale: Locale }) {
  return <a href={url} target="_blank" rel="noreferrer" className="inline-block whitespace-nowrap font-medium text-blue-700 underline">{tFor(locale)("去官网看 ↗", "Open company site ↗")}</a>;
}

/** The block under the sponsorship badges of a job's details. off: the user has switched the big-company jobs off, and this
 *  one was kept. applied: there is nothing left to check, only the source is said. */
export function SourceNote({ job, locale, off = false, applied = false }: { job: Sourced; locale: Locale; off?: boolean; applied?: boolean }) {
  if (!job.source) return null;
  const t = tFor(locale);
  const { date, days } = sourceAge(job.source_date);
  const from = <p className="text-xs text-slate-500">{t("来自 Stapply 公开数据", "From Stapply's public data")}{date && t(` · 数据日期 ${date}`, ` · data from ${date}`)}</p>;
  if (applied || job.status !== "open") return <div data-job-source="quiet">{from}</div>;
  const old = off || days > OLD_DAYS;
  const url = link(job.url);
  return (
    <div data-job-source={off ? "off" : old ? "old" : "fresh"} className={`rounded-md px-3 py-2 text-sm ${old ? "bg-amber-50 text-amber-900" : "bg-slate-50 text-slate-700"}`}>
      {from}
      <p className="mt-1">
        {off ? t("大公司岗位已关掉，这条不再更新。先打开官网确认。", "Big-company jobs are off, so this one no longer updates. Check the company site first.")
          : old ? t(`数据已经 ${days} 天没更新，岗位可能关了。先打开官网确认。`, `This data is ${days} days old and the job may have closed. Check the company site first.`)
          : t("投之前先打开官网，确认岗位还在。", "Before you apply, open the company site and check the job is still there.")}
        {url && <>{" "}<SiteLink url={url} locale={locale} /></>}
      </p>
    </div>
  );
}

/** The one line at the top of an application page, where the job's details are folded away. A plain link: opening the site to
 *  check does not count as opening the application (the next day's "did you apply?" would ask about it). */
export function SourceCheck({ job, locale }: { job: Sourced; locale: Locale }) {
  if (!job.source || job.status !== "open") return null;
  const t = tFor(locale);
  const { date } = sourceAge(job.source_date);
  const url = link(job.url);
  return (
    <p data-source-check className="mt-3 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700">
      {t(`这个岗位来自 Stapply 公开数据${date ? `（${date}）` : ""}。投之前先打开官网，确认还在。`,
        `This job comes from Stapply's public data${date ? ` (${date})` : ""}. Check it is still on the company site before you apply.`)}
      {url && <>{" "}<SiteLink url={url} locale={locale} /></>}
    </p>
  );
}
