import Link from "next/link";
import { QuotaLine } from "@/components/Quota";
import { requireUser } from "@/lib/auth";
import { q } from "@/lib/db";
import { getT } from "@/lib/locale";
import { daysAgo, EMPLOYMENT, FUNCTION, lab, pay, PLACES, SENIORITY, SPONSOR, SPONSOR_ORDER } from "@/lib/labels";
import { CITIZENS_SQL, IN_US_SQL, JOB_COLS_J, searchGroupSql, SPONSOR_KEY_SQL, STARTER_SQL, type MatchJob } from "@/lib/match";
import { quotaOf } from "@/lib/quota";
import { searchPlan } from "@/lib/vocab";
import { SponsorTag } from "./SponsorTag";
import { WantButton } from "./WantButton";

// "搜岗位" (PRD F17): the whole job pool by keyword, place, sponsorship and direction; "想投" on any of them.
// Always: open jobs in the United States only. The keyword may be Chinese or English: lib/vocab.ts searchPlan reads
// both through one word list (shared/vocab.json "search_zh"), so "金融实习" and "finance intern" are the same search;
// every part of the keyword must match.
const PAGE = 30;

export default async function Search({ searchParams }: PageProps<"/search">) {
  const user = await requireUser();
  const { locale, t } = await getT();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const kw = one("q").trim().slice(0, 80), place = one("place"), sponsor = one("sponsor"), fn = one("fn"), level = one("level");
  const page = Math.max(0, Number(one("p")) || 0);
  const searched = !!(kw || place || sponsor || fn);

  let rows: (MatchJob & { mine: string | null })[] = [];
  if (searched) {
    const where = ["j.status = 'open'", IN_US_SQL];
    const params: unknown[] = [user.id];
    const arg = (v: unknown) => `$${params.push(v)}`;
    const add = (sql: string, v: unknown) => { const n = arg(v); where.push(sql.replaceAll("$?", n)); };
    for (const g of searchPlan(kw)) where.push(searchGroupSql(g, arg));
    if (place === "remote") where.push("j.workplace = 'remote'");
    else if (place && place !== "anywhere") add("j.states && array[$?]::text[]", place);
    // the status as shown (lib/match.ts SPONSOR_KEY_SQL): a job needing a clearance counts as citizens-only here too
    if (sponsor === "ok") where.push(`coalesce(${SPONSOR_KEY_SQL}, '') not in ('jd_no', 'citizens_only')`);
    // the posting says OPT/CPT students are welcome (sponsor_detail.opt, read by rules), on a job not closed to them
    else if (sponsor === "opt") where.push(`coalesce((j.sponsor_detail->>'opt')::boolean, false) and not ${CITIZENS_SQL}`);
    else if (sponsor) add(`${SPONSOR_KEY_SQL} = $?`, sponsor);
    if (fn) add("j.function = $?", fn);
    // The same level rules as the daily feed (lib/match.ts STARTER_SQL): not mid or senior by label or by title, and
    // not a job that pays like an experienced hire without saying it is for starters. "All levels" still finds those.
    if (level !== "all") where.push(STARTER_SQL);
    rows = await q(`select ${JOB_COLS_J}, c.decision as mine from jobs j left join cards c on c.user_id = $1 and c.job_key = j.job_key
                     where ${where.join(" and ")} order by coalesce(j.posted, j.first_seen) desc, j.job_key
                     limit ${PAGE + 1} offset ${page * PAGE}`, params);
  }
  const more = rows.length > PAGE;
  const qs = (p: number) => new URLSearchParams({ q: kw, place, sponsor, fn, level, p: String(p) }).toString();
  const sel = "rounded-md border border-slate-300 px-2 py-2 text-sm";
  return (
    <div className="mx-auto max-w-5xl px-4 py-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold">{t("搜岗位", "Search jobs")}</h1>
        <QuotaLine locale={locale} quota={await quotaOf(user.id)} className="text-sm" />
      </div>
      <form className="mt-3 flex flex-wrap gap-2">
        <input name="q" defaultValue={kw} placeholder={t("职位或公司关键词", "Title or company")} className="min-w-48 flex-1 rounded-md border border-slate-300 px-3 py-2" />
        <select name="place" defaultValue={place} className={sel}>
          <option value="">{t("地点不限", "Any place")}</option>
          {Object.entries(PLACES).filter(([k]) => k !== "anywhere").map(([k, v]) => <option key={k} value={k}>{v[locale]}</option>)}
        </select>
        <select name="sponsor" defaultValue={sponsor} className={sel}>
          <option value="">{t("担保不限", "Any sponsorship")}</option>
          <option value="ok">{t("排除不担保和限公民", "Exclude no-sponsor and citizens-only")}</option>
          <option value="opt">{t("JD 写明欢迎 OPT/CPT", "Posting welcomes OPT/CPT")}</option>
          {SPONSOR_ORDER.map((k) => <option key={k} value={k}>{SPONSOR[k][locale]}</option>)}
        </select>
        <select name="fn" defaultValue={fn} className={sel}>
          <option value="">{t("方向不限", "Any direction")}</option>
          {Object.entries(FUNCTION).filter(([k]) => k !== "other").map(([k, v]) => <option key={k} value={k}>{v[locale]}</option>)}
        </select>
        <select name="level" defaultValue={level} className={sel}>
          <option value="">{t("实习和新人岗", "Intern and entry level")}</option>
          <option value="all">{t("所有级别", "All levels")}</option>
        </select>
        <button className="rounded-md bg-slate-900 px-4 text-sm text-white">{t("搜索", "Search")}</button>
      </form>
      {!searched ? (
        <p className="mt-8 text-center text-sm text-slate-500">{t("输入关键词或选个条件开始搜。", "Type a keyword or pick a filter.")}</p>
      ) : rows.length === 0 ? (
        <p className="mt-8 text-center text-sm text-slate-500">{t("没有搜到。换个关键词或放宽条件试试。", "Nothing found. Try another keyword or fewer filters.")}</p>
      ) : (
        <>
          <ul className="mt-4 divide-y divide-slate-200 rounded-lg border border-slate-200">
            {rows.slice(0, PAGE).map((j) => (
              // On a phone the row is two lines: the job, then the badge on the left and the button on the right.
              // From 640 px up it is one line again.
              <li key={j.job_key} data-search-row className="flex flex-col gap-2.5 px-4 py-4 sm:flex-row sm:items-center sm:gap-4 sm:py-3">
                <Link href={`/jobs/${encodeURIComponent(j.job_key)}`} className="block min-w-0 sm:flex-1">
                  <p className="font-medium leading-snug">{j.title}</p>
                  <p className="mt-0.5 text-sm text-slate-700">{j.company}</p>
                  <p className="mt-1 text-sm leading-relaxed text-slate-500">
                    {[lab(locale, j.employment_type === "internship" ? EMPLOYMENT : SENIORITY, j.employment_type === "internship" ? "internship" : j.seniority === "unclear" ? null : j.seniority),
                      lab(locale, FUNCTION, j.function), pay(locale, j.salary_min, j.salary_max, j.salary_period), j.board_location,
                      daysAgo(locale, j.posted || j.first_seen)].filter(Boolean).join(" · ")}
                  </p>
                </Link>
                <div className="flex items-center justify-between gap-3 sm:shrink-0 sm:justify-end">
                  <SponsorTag job={j} locale={locale} className="min-w-0 sm:max-w-[16rem]" />
                  <span className="ml-auto shrink-0"><WantButton jobKey={j.job_key} locale={locale} state={j.mine} inline /></span>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex justify-between text-sm">
            {page > 0 ? <Link href={`/search?${qs(page - 1)}`} className="underline">{t("上一页", "Previous")}</Link> : <span />}
            {more && <Link href={`/search?${qs(page + 1)}`} className="underline">{t("下一页", "Next")}</Link>}
          </div>
        </>
      )}
    </div>
  );
}
