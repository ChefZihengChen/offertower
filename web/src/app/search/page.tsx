import Link from "next/link";
import { SampleTag } from "@/components/TailorAll";
import { QuotaLine } from "@/components/Quota";
import { requireUser } from "@/lib/auth";
import { q } from "@/lib/db";
import { getT } from "@/lib/locale";
import { daysAgo, EMPLOYMENT, FUNCTION, lab, pay, SENIORITY, SPONSOR, SPONSOR_ORDER } from "@/lib/labels";
import type { Locale } from "@/lib/i18n";
import { IN_US_SQL, searchQuery, type MatchJob } from "@/lib/match";
import { canonicalCity, cityKnown } from "@/lib/place-core.mjs";
import { placeText, STATE_NAMES, stateFromText, stateLabel } from "@/lib/place";
import { isRegion, REGIONS, regionCitiesFirst, regionFromText, regionLabel } from "@/lib/place-region-core.mjs";
import { placeSuggestions } from "@/lib/place-search-core.mjs";
import { quotaOf } from "@/lib/quota";
import { Dots, Place } from "@/components/Place";
import { PlaceBox } from "./PlaceBox";
import { SponsorTag } from "./SponsorTag";
import { WantButton } from "./WantButton";

// The place box sends a suggestion's value ("CA", "remote", "Chicago, IL") or, when nothing was picked, what was typed
// ("chicago", "加州", "Chic"). Typed text is read here: a state or "remote" by name, else the suggestion that is the
// same place ("chicago" is "Chicago, IL"), else the first suggestion with a note saying so, else any place with a note.
type Resolved = { value: string; label: string; note?: "guessed" | "unknown" | "nocity"; state?: string };
// States are written in English in both languages ("New Jersey (NJ)"), like the cities.
const placeLabel = (value: string, locale: Locale) =>
  value === "remote" ? (locale === "zh" ? "远程" : "Remote") : isRegion(value) ? regionLabel(value) : STATE_NAMES[value] ? stateLabel(value) : value;
async function resolvePlace(raw: string, locale: Locale): Promise<Resolved> {
  const text = raw.trim().slice(0, 60), lq = text.toLowerCase();
  if (!text || text === "anywhere") return { value: "", label: "" };
  if (STATE_NAMES[text] || text === "remote" || isRegion(text)) return { value: text, label: placeLabel(text, locale) };
  if (lq === "remote" || text === "远程") return { value: "remote", label: placeLabel("remote", locale) };
  const region = regionFromText(text);
  if (region) return { value: region, label: placeLabel(region, locale) };
  const state = stateFromText(text);
  if (state) return { value: state, label: placeLabel(state, locale) };
  // "Chicago, IL" in any capitals, or "Newark (NJ)": a city and its state, written the way the jobs have it
  const cityState = /^(.{1,50}?)\s*(?:,\s*|\()([A-Za-z .]{2,20})\)?$/.exec(text);
  const inState = cityState ? stateFromText(cityState[2]) : null;
  if (cityState && inState) {
    const v = canonicalCity(cityState[1], inState);
    // a city neither the table nor any job knows ("Chcago, IL") says so, with the way out to the whole state
    const known = cityKnown(v) || (await q("select 1 from jobs where cities @> array[$1]::text[] limit 1", [v])).length > 0;
    return known ? { value: v, label: v } : { value: v, label: v, note: "nocity", state: inState };
  }
  let hits: { value: string; label: string }[] = [];
  try { hits = await placeSuggestions({ query: (s, p) => q(s, p) }, text, locale, { inUsSql: IN_US_SQL }); } catch (e) { console.error("place suggestions failed", e); }
  const same = hits.find((h) => [h.value, h.label, h.value.split(",")[0]].some((x) => x.toLowerCase() === lq));
  if (same) return { value: same.value, label: placeLabel(same.value, locale) };
  if (hits[0]) return { value: hits[0].value, label: placeLabel(hits[0].value, locale), note: "guessed" };
  return { value: "", label: text, note: "unknown" };
}

// "搜岗位" (PRD F17): the whole job pool by keyword, place, sponsorship and direction; "想投" on any of them.
// Always: open jobs in the United States only. The keyword may be Chinese or English: lib/vocab.ts searchPlan reads
// both through one word list (shared/vocab.json "search_zh"), so "金融实习" and "finance intern" are the same search;
// every part of the keyword must match.
const PAGE = 30;

export default async function Search({ searchParams }: PageProps<"/search">) {
  const user = await requireUser();
  const quota = await quotaOf(user.id);
  const { locale, t } = await getT();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const kw = one("q").trim().slice(0, 80), sponsor = one("sponsor"), fn = one("fn"), level = one("level");
  const where = await resolvePlace(one("place"), locale);
  const place = where.value;
  const page = Math.max(0, Number(one("p")) || 0);
  const searched = !!(kw || place || where.note || sponsor || fn);

  let rows: (MatchJob & { mine: string | null })[] = [];
  if (searched) {
    const { sql, params } = searchQuery({ userId: user.id, kw, place, sponsor, fn, level, page, size: PAGE });
    rows = await q(sql, params);
  }
  const more = rows.length > PAGE;
  const qs = (p: number) => new URLSearchParams({ q: kw, place, sponsor, fn, level, p: String(p) }).toString();
  const sel = "rounded-md border border-slate-300 px-2 py-2 text-sm";
  return (
    <div className="mx-auto max-w-5xl px-4 py-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold">{t("搜岗位", "Search jobs")}</h1>
        <QuotaLine locale={locale} quota={quota} className="text-sm" />
      </div>
      <form className="mt-3 flex flex-wrap gap-2">
        <input name="q" defaultValue={kw} placeholder={t("职位或公司关键词", "Title or company")} className="min-w-48 flex-1 rounded-md border border-slate-300 px-3 py-2" />
        {/* keyed by what was searched, so the box shows the place of this page after every search */}
        <PlaceBox key={`${place}|${where.label}`} name="place" value={where.note === "unknown" ? where.label : place} label={where.label} locale={locale} />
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
        <button className="rounded-md bg-slate-900 px-4 py-2 text-sm text-white">{t("搜索", "Search")}</button>
      </form>
      {where.note === "guessed" && (
        <p className="mt-3 text-sm text-slate-600" role="status" data-place-note>{t(`按「${where.label}」搜的。`, `Searched ${where.label}.`)}</p>
      )}
      {where.note === "nocity" && where.state && (
        <p className="mt-3 text-sm text-amber-800" role="status" data-place-note>
          {t(`没有「${where.label}」这个城市的岗位，检查一下拼写。`, `No jobs in “${where.label}”: check the spelling.`)}{" "}
          <Link className="underline" href={`/search?${new URLSearchParams({ q: kw, place: where.state, sponsor, fn, level }).toString()}`}>{t(`搜整个 ${stateLabel(where.state)}`, `Search all of ${stateLabel(where.state)}`)}</Link>
        </p>
      )}
      {where.note === "unknown" && (
        <p className="mt-3 text-sm text-amber-800" role="status" data-place-note>{t("没认出这个地点，已按地点不限搜索。", "Didn't recognize that place, so any place is shown.")}</p>
      )}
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
                  <p className="font-medium leading-snug">{j.title}{j.ats === "sample" && <SampleTag locale={locale} className="ml-2" />}</p>
                  <p className="mt-0.5 text-sm text-slate-700">{j.company}</p>
                  <p className="mt-1 text-sm leading-relaxed text-slate-500">
                    <Dots parts={[lab(locale, j.employment_type === "internship" ? EMPLOYMENT : SENIORITY, j.employment_type === "internship" ? "internship" : j.seniority === "unclear" ? null : j.seniority),
                      lab(locale, FUNCTION, j.function), pay(locale, j.salary_min, j.salary_max, j.salary_period),
                      placeText(j, locale) && <Place job={j} locale={locale} prefer={place} preferCities={isRegion(place) ? regionCitiesFirst(place, j.cities).filter((c) => REGIONS[place].cities.includes(c)) : undefined} />,
                      daysAgo(locale, j.posted || j.first_seen)]} />
                  </p>
                </Link>
                <div className="flex items-center justify-between gap-3 sm:shrink-0 sm:justify-end">
                  <SponsorTag job={j} locale={locale} className="min-w-0 sm:max-w-[16rem]" />
                  <span className="ml-auto shrink-0"><WantButton jobKey={j.job_key} locale={locale} state={j.mine} quota={quota} inline /></span>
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
