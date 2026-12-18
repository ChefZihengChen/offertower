import Link from "next/link";
import { SampleTag } from "@/components/TailorAll";
import { JobButtons } from "@/components/JobButtons";
import { LiveQuota } from "@/components/LiveQuota";
import { costLine } from "@/components/stage-text";
import { btn } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { stagesFor } from "@/lib/cards";
import { q } from "@/lib/db";
import { getT } from "@/lib/locale";
import { daysAgo, EMPLOYMENT, FUNCTION, lab, pay, SENIORITY, SPONSOR, SPONSOR_ORDER } from "@/lib/labels";
import type { Locale } from "@/lib/i18n";
import { companyKey } from "@/lib/company-names";
import { companyMatch, IN_US_SQL, searchQuery, type MatchJob } from "@/lib/match";
import { cityKnown } from "@/lib/place-core.mjs";
import { placeParam, readPlaceText } from "@/lib/place-input-core.mjs";
import { placeText, STATE_NAMES, stateLabel } from "@/lib/place";
import { isRegion, REGIONS, regionCitiesFirst, regionLabel } from "@/lib/place-region-core.mjs";
import { placeSuggestions } from "@/lib/place-search-core.mjs";
import { quotaOf } from "@/lib/quota";
import { backParam, clip, jobHref, LIMITS } from "@/lib/search-back";
import { aiTools } from "@/lib/tailor-run";
import { listedOn } from "@/components/JobSource";
import { Dots, Place } from "@/components/Place";
import { PlaceBox } from "./PlaceBox";
import { SearchForm } from "./SearchForm";
import { SponsorTag } from "./SponsorTag";

// The place box sends a suggestion's value ("CA", "remote", "Chicago, IL") or, when nothing was picked, what was typed
// ("chicago", "加州", "Chic"). Typed text is read here: a state or "remote" by name, else the suggestion that is the
// same place ("chicago" is "Chicago, IL"), else the first suggestion with a note saying so, else any place with a note.
type Resolved = { value: string; label: string; note?: "guessed" | "unknown" | "nocity" | "nojobs"; state?: string };
// States are written in English in both languages ("New Jersey (NJ)"), like the cities.
const placeLabel = (value: string, locale: Locale) =>
  value === "remote" ? (locale === "zh" ? "远程" : "Remote") : isRegion(value) ? regionLabel(value) : STATE_NAMES[value] ? stateLabel(value) : value;
async function resolvePlace(raw: string, locale: Locale): Promise<Resolved> {
  const text = clip(raw, LIMITS.place);
  // the one reading of typed text, shared with the place box's suggestions (lib/place-input-core.mjs)
  const read = readPlaceText(text);
  if (read.kind === "any") return { value: "", label: "" };
  if (read.kind === "city" && !read.alias) {
    let v = read.value;
    // a city the table lacks is matched to the way the jobs write it, in any capitals ("burlington, ma" is "Burlington, MA")
    if (!cityKnown(v)) {
      const spelled = await q(`select c from jobs j, unnest(j.cities) c where j.status = 'open' and ${IN_US_SQL} and lower(c) = lower($1) limit 1`, [v]);
      if (spelled[0]) v = String(spelled[0].c);
    }
    // a city with no open job: say so, with the way out to the whole state. A city that has jobs at some level is just
    // searched (a level or sponsor filter that leaves nothing is the filters' doing, not a missing city).
    const has = (await q(`select 1 from jobs j where j.status = 'open' and ${IN_US_SQL} and j.cities @> array[$1]::text[] limit 1`, [v])).length > 0;
    if (has) return { value: v, label: v };
    return { value: v, label: v, note: cityKnown(v) ? "nojobs" : "nocity", state: v.slice(-2) };
  }
  if (read.kind === "city") return { value: read.value, label: read.value, note: "guessed" };   // a short form: "sf"
  if (read.kind !== "none") return { value: read.value, label: placeLabel(read.value, locale) };
  let hits: { value: string; label: string }[] = [];
  try { hits = await placeSuggestions({ query: (s, p) => q(s, p) }, text, locale, { inUsSql: IN_US_SQL }); } catch (e) { console.error("place suggestions failed", e); }
  // the first suggestion is what the box shows first, so it is what Enter searches
  if (hits[0]) {
    const flat = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, "");   // "burlington ma" is "Burlington, MA"
    const same = [hits[0].value, hits[0].label, hits[0].value.split(",")[0]].some((x) => flat(x) === flat(text));
    const v = readPlaceText(hits[0].value).value || hits[0].value;   // "Louisiana (LA)" is searched as the state code
    return { value: v, label: placeLabel(v, locale), ...(same ? {} : { note: "guessed" as const }) };
  }
  // a city the table knows ("san jose", "virginia beach") with no job now: say so, not "not recognized"
  if (read.bare) return { value: read.bare, label: read.bare, note: "nojobs", state: read.bare.slice(-2) };
  return { value: "", label: text, note: "unknown" };
}

// "搜岗位" (PRD F17): the whole job pool by keyword, place, sponsorship and direction; "定制材料" and "收藏" on any of them.
// Always: open jobs in the United States only. The keyword may be Chinese or English: lib/vocab.ts searchPlan reads
// both through one word list (shared/vocab.json "search_zh"), so "金融实习" and "finance intern" are the same search;
// every part of the keyword must match, in the job's title. The company has its own box (name "company"): it matches the
// company's name only (lib/match.ts companyMatch), never the title; both boxes filled means both must hold.
const PAGE = 30;

export default async function Search({ searchParams }: PageProps<"/search">) {
  const user = await requireUser();
  const [quota, ai] = await Promise.all([quotaOf(user.id), aiTools(user.id)]);
  const { locale, t } = await getT();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const kw = clip(one("q"), LIMITS.q), sponsor = one("sponsor"), fn = one("fn"), level = one("level");
  // a company text with no letter or digit in it ("  ", "-") counts as not filled
  const companyText = clip(one("company"), LIMITS.company);
  const company = companyKey(companyText) ? companyText : "";
  // typed, but nothing that can be a name: searched as if empty, the box keeps what was typed, and a line says so
  const companyJunk = !!companyText && !company;
  const where = await resolvePlace(one("place"), locale);
  const place = where.value;
  const page = Math.max(0, Number(one("p")) || 0);
  const searched = !!(kw || company || place || where.note || sponsor || fn);

  const co = await companyMatch(company);
  let rows: (MatchJob & { mine: string | null })[] = [];
  if (searched) {
    const { sql, params } = searchQuery({ userId: user.id, kw, company, place, sponsor, fn, level, page, size: PAGE }, co);
    rows = await q(sql, params);
  }
  // nothing at the default level (intern and entry): how many there are at every level, with the same other filters
  let allLevels = 0;
  if (searched && rows.length === 0 && page === 0 && level !== "all" && !(company && !co.all.length)) {
    const { sql, params } = searchQuery({ userId: user.id, kw, company, place, sponsor, fn, level: "all", page: 0, size: 5000 }, co);
    allLevels = (await q(sql, params)).length;
  }
  const stages = await stagesFor(user.id, rows.slice(0, PAGE).map((j) => j.job_key));
  // the job box holds the name of a company that has open jobs ("tiktok"), the company box is empty: offer the company's own jobs
  // (called by the name the jobs use: "tiktok" is TikTok, "meta" is Meta Platforms, "谷歌" is Google LLC; that name, put in the
  // company box, finds the same companies)
  const hintName = !company && kw ? (await companyMatch(kw)).label : "";
  const more = rows.length > PAGE;
  // what goes in the address: Louisiana is "Louisiana (LA)", because a typed "LA" is Los Angeles
  const placeParam_ = placeParam(place);
  const qs = (p: number) => new URLSearchParams({ q: kw, company, place: placeParam_, sponsor, fn, level, p: String(p) }).toString();
  // the job's link carries these conditions and this page, so "← Search" on the job comes back to the same list (lib/search-back.ts);
  // as typed in the address: a place or a company text that was not recognized is kept too
  const back = backParam({ q: kw, company: companyText, place: one("place"), sponsor, fn, level, p: page });
  const sel = "rounded-md border border-slate-300 px-2 py-2 text-sm";
  return (
    <div className="mx-auto max-w-5xl px-4 py-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold">{t("搜岗位", "Search jobs")}</h1>
        <LiveQuota locale={locale} quota={quota} className="text-sm" />
      </div>
      {/* keyed by the address's conditions, so after a link or back/forward the whole form shows what the address says
          (defaultValue alone is not updated by a client-side move); a page number does not reset it */}
      <SearchForm key={JSON.stringify([kw, companyText, one("place"), sponsor, fn, level])} className="mt-3 flex flex-wrap gap-2">
        <input name="q" defaultValue={kw} aria-label={t("职位关键词", "Job title")} placeholder={t("职位关键词", "Job title")} className="min-w-48 flex-1 rounded-md border border-slate-300 px-3 py-2" />
        <input name="company" defaultValue={companyText} aria-label={t("公司", "Company")} placeholder={t("公司", "Company")} className="min-w-48 flex-1 rounded-md border border-slate-300 px-3 py-2" />
        {/* keyed by what was searched, so the box shows the place of this page after every search */}
        <PlaceBox key={`${place}|${where.label}`} name="place" value={where.note === "unknown" ? where.label : placeParam_} label={where.label} locale={locale} />
        <select name="sponsor" aria-label={t("担保", "Sponsorship")} defaultValue={sponsor} className={sel}>
          <option value="">{t("担保不限", "Any sponsorship")}</option>
          <option value="ok">{t("排除不担保和限公民", "Exclude no-sponsor and citizens-only")}</option>
          <option value="opt">{t("JD 写明欢迎 OPT/CPT", "Posting welcomes OPT/CPT")}</option>
          {SPONSOR_ORDER.map((k) => <option key={k} value={k}>{SPONSOR[k][locale]}</option>)}
        </select>
        <select name="fn" aria-label={t("方向", "Direction")} defaultValue={fn} className={sel}>
          <option value="">{t("方向不限", "Any direction")}</option>
          {Object.entries(FUNCTION).filter(([k]) => k !== "other").map(([k, v]) => <option key={k} value={k}>{v[locale]}</option>)}
        </select>
        <select name="level" aria-label={t("级别", "Level")} defaultValue={level} className={sel}>
          <option value="">{t("实习和新人岗", "Intern and entry level")}</option>
          <option value="all">{t("所有级别", "All levels")}</option>
        </select>
        <button className={btn.primary}>{t("搜索", "Search")}</button>
      </SearchForm>
      {where.note === "guessed" && (
        <p className="mt-3 text-sm text-slate-600" role="status" data-place-note>{t(`按「${where.label}」搜的。`, `Searched ${where.label}.`)}</p>
      )}
      {(where.note === "nocity" || where.note === "nojobs") && where.state && (
        <p className="mt-3 text-sm text-amber-800" role="status" data-place-note>
          {where.note === "nojobs" ? t(`${where.label} 现在没有岗位。`, `No jobs in ${where.label} right now.`) : t(`没有「${where.label}」这个城市的岗位，检查一下拼写。`, `No jobs in “${where.label}”: check the spelling.`)}{" "}
          <Link className="underline" href={`/search?${new URLSearchParams({ q: kw, company, place: placeParam(where.state), sponsor, fn, level }).toString()}`}>{t(`搜整个 ${stateLabel(where.state)}`, `Search all of ${stateLabel(where.state)}`)}</Link>
        </p>
      )}
      {where.note === "unknown" && (
        <p className="mt-3 text-sm text-amber-800" role="status" data-place-note>{t("没认出这个地点，已按地点不限搜索。", "Didn't recognize that place, so any place is shown.")}</p>
      )}
      {companyJunk && (
        <p className="mt-3 text-sm text-amber-800" role="status" data-company-note>{t(`没认出「${companyText}」这个公司名，已按公司不限搜索。`, `Didn't recognize “${companyText}” as a company name, so any company is shown.`)}</p>
      )}
      {hintName && (
        <p className="mt-3 text-sm text-slate-600" role="status" data-company-hint>
          {t(`想找「${hintName}」这家公司自己的岗位？`, `Looking for jobs at the company ${hintName} itself?`)}{" "}
          <Link className="underline" href={`/search?${new URLSearchParams({ q: "", company: hintName, place: placeParam_, sponsor, fn, level }).toString()}`}>{t(`只看 ${hintName} 的岗位`, `Show only ${hintName} jobs`)}</Link>
        </p>
      )}
      {!searched ? (
        <p className="mt-8 text-center text-sm text-slate-500">{t("输入关键词或选个条件开始搜。", "Type a keyword or pick a filter.")}</p>
      ) : rows.length === 0 ? (
        <div className="mt-8 text-center text-sm text-slate-500">
          {company && !co.all.length ? (
            <p data-no-company>{t(`岗位库里现在没有「${company}」这家公司的美国岗位。`, `There are no US jobs at a company called “${company}” in the job pool right now.`)}</p>
          ) : (
            <p>{t("没有搜到。换个关键词或放宽条件试试。", "Nothing found. Try another keyword or fewer filters.")}</p>
          )}
          {allLevels > 0 && (
            <p className="mt-2" data-all-levels>
              {t(`所有级别有 ${allLevels} 个。`, `${allLevels} at all levels.`)}{" "}
              <Link className="underline" href={`/search?${new URLSearchParams({ q: kw, company, place: placeParam_, sponsor, fn, level: "all" }).toString()}`}>{t("看所有级别", "Show all levels")}</Link>
            </p>
          )}
        </div>
      ) : (
        <>
          {rows.some((j) => j.ats !== "sample") && <p data-cost className="mt-4 text-sm text-slate-600">{costLine(t, ai.tool?.name ?? null)}</p>}
          <ul className="mt-3 divide-y divide-slate-200 rounded-lg border border-slate-200">
            {rows.slice(0, PAGE).map((j) => (
              // In a narrow window the job stands on top, then the badge, then the two buttons, half the width each.
              // From 640 px up it is one line again.
              <li key={j.job_key} data-search-row className="flex flex-col gap-2.5 px-4 py-4 sm:flex-row sm:items-center sm:gap-4 sm:py-3">
                <Link href={jobHref(j.job_key, back)} className="block min-w-0 sm:flex-1">
                  <p className="font-medium leading-snug">{j.title}{j.ats === "sample" && <SampleTag locale={locale} className="ml-2" />}</p>
                  <p className="mt-0.5 text-sm text-slate-700">{j.company}</p>
                  <p className="mt-1 text-sm leading-relaxed text-slate-500">
                    <Dots parts={[lab(locale, j.employment_type === "internship" ? EMPLOYMENT : SENIORITY, j.employment_type === "internship" ? "internship" : j.seniority === "unclear" ? null : j.seniority),
                      lab(locale, FUNCTION, j.function), pay(locale, j.salary_min, j.salary_max, j.salary_period),
                      placeText(j, locale) && <Place job={j} locale={locale} prefer={place} preferCities={isRegion(place) ? regionCitiesFirst(place, j.cities).filter((c) => REGIONS[place].cities.includes(c)) : undefined} />,
                      daysAgo(locale, listedOn(j))]} />
                  </p>
                </Link>
                <div className="flex flex-col gap-3 sm:shrink-0 sm:flex-row sm:items-center sm:justify-end">
                  <SponsorTag job={j} locale={locale} className="min-w-0 max-sm:self-start sm:max-w-[12rem] lg:max-w-[16rem]" />
                  <JobButtons locale={locale} quota={quota} sample={j.ats === "sample"} className="sm:max-w-xs"
                    job={{ jobKey: j.job_key, cardId: stages[j.job_key]?.cardId, stage: stages[j.job_key]?.stage ?? null, auto: stages[j.job_key]?.auto ?? null, saved: !!stages[j.job_key]?.saved, company: j.company ?? "", title: j.title ?? "" }} />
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
