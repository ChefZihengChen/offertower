import Link from "next/link";
import { Fragment } from "react";
import { redirect } from "next/navigation";
import { DailyAsk } from "@/components/DailyAsk";
import { AppliedToday } from "@/components/Quota";
import { StageLine } from "@/components/StageLine";
import { listedOn } from "@/components/JobSource";
import { SampleBanner } from "@/components/TailorAll";
import { box, btn, empty, link, page } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { liveCards, stagesFor } from "@/lib/cards";
import { logEvent } from "@/lib/events";
import { getProfile } from "@/lib/feed";
import { daysAgo, FUNCTION, lab, SPONSOR } from "@/lib/labels";
import { libraryPage, type LibraryResult } from "@/lib/library";
import { joinPlaces, libraryQs, NO_FILTERS, NO_LIMITS, PAGE_SIZE, placeParts, readLibraryQuery, type LibraryFilters } from "@/lib/library-core";
import { companyKey } from "@/lib/company-names";
import { getT } from "@/lib/locale";
import { companyMatch } from "@/lib/match";
import { placeParam } from "@/lib/place-input-core.mjs";
import { stateLabel } from "@/lib/place";
import { titled } from "@/lib/page-title";
import { quotaOf } from "@/lib/quota";
import { refreshView } from "@/lib/refresh";
import { aiTools } from "@/lib/tailor-run";
import { clockOf, track } from "@/lib/track";
import { Filters, type Change, type Mine } from "./Filters";
import { scoreFit } from "@/lib/score-fit";
import { LibraryList, type Row } from "./LibraryList";
import { LibraryNav, Waiting } from "./LibraryNav";
import { resolvePlace } from "./place";
import { RefreshNote } from "./RefreshNote";
import { Skipped } from "./Skipped";
import { TodoOnly } from "./TodoOnly";

export const generateMetadata = () => titled("岗位库", "Jobs");

/** The job came into the library in the last 3 days (its first_seen): the blue "新" mark. */
function cameLately(firstSeen: string | null | undefined, days = 3) {
  const seen = firstSeen ? Date.parse(`${String(firstSeen).slice(0, 10)}T00:00:00Z`) : NaN;
  return Number.isFinite(seen) && Date.now() - seen <= days * 86_400_000;
}
const FILTER_KEYS = ["q", "company", "place", "sponsor", "fn", "level"] as const;

// "岗位库" (DEC-017, docs/specs/岗位库和设置页_设计.md): every open job that fits the user's conditions, best match first, one
// page of 30 at a time, with the search and the six conditions on top. Replaces the day's page and the search page (/today and
// /search lead here). The order is kept while the user pages (lib/library-core.ts libraryQs): an address without `s` is a new
// visit, the list is worked out once and the page goes to the same address with the list's id.
export default async function Library({ searchParams }: PageProps<"/library">) {
  const user = await requireUser();
  const { locale, t } = await getT();
  const sp = await searchParams;
  const query = readLibraryQuery(sp);
  const f = query.filters;
  const p = await getProfile(user.id);
  const onboarded = !!p?.onboarded_at;

  // the typed places are read here ("chicago" is "Chicago, IL"); an empty condition is the profile's, or anything without a profile.
  // Several places may be chosen (a job in any one of them); a text that is not a place is left out, with a note, and when nothing is
  // left the search is anywhere, as it was for one such text.
  const wheres = await Promise.all(placeParts(f.place).map((x) => resolvePlace(x, locale)));
  // two texts can be one place ("chicago" and "Chicago, IL"): each place once
  const known = wheres.filter((w, i) => w.note !== "unknown" && wheres.findIndex((x) => x.note !== "unknown" && x.value === w.value) === i);
  const unknownPlaces = wheres.filter((w) => w.note === "unknown").map((w) => w.label);
  const placeValue = !wheres.length ? "" : !known.length || known.some((w) => w.value === "any") ? "any" : joinPlaces(known.map((w) => w.value));
  const placeWords = known.some((w) => w.value === "any") ? (known.find((w) => w.value === "any")?.label ?? "") : known.map((w) => w.label).join(locale === "zh" ? "、" : ", ");
  // the company box: text with no letter or digit in it is not a name (searched as if empty, and a line says so); a company with
  // jobs is looked up by its names; a job box holding a company's name ("tiktok") offers that company's own jobs
  const companyJunk = !!f.company && !companyKey(f.company);
  const co = f.company && !companyJunk ? await companyMatch(f.company) : null;
  const hintName = !f.company || companyJunk ? (f.q ? (await companyMatch(f.q)).label : "") : "";
  const asked: LibraryFilters = { ...f, place: placeValue };
  const effective: LibraryFilters = onboarded ? asked
    : { ...asked, place: asked.place || NO_LIMITS.place, sponsor: asked.sponsor || NO_LIMITS.sponsor, fn: asked.fn || NO_LIMITS.fn, level: asked.level || NO_LIMITS.level };

  let result: LibraryResult | null = null;
  try {
    result = await libraryPage({ userId: user.id, filters: effective, sort: query.sort, page: query.page, view: query.view, fresh: !query.snap, snapshot: query.snap || undefined });
  } catch (e) {
    console.error("the job library could not be read", e);
  }
  // a new visit: the list is kept, and the address gets its id, so paging, back and reload keep the same order
  if (result && query.view === "list" && !query.snap && result.snapshot.id) {
    await logEvent(user.id, sp.from === "email" ? "open_email" : "open_library", { data: { total: result.total } });
    // `from` (the daily email's link, by way of /today) stays in the address; the visit was counted above, once, and a
    // reload of the address with the list's id is not a new visit
    redirect(`/library?${libraryQs(query, { snap: result.snapshot.id })}${sp.from === "email" ? "&from=email" : ""}`);
  }

  const [quota, ai, all, ask, refresh] = await Promise.all([quotaOf(user.id), aiTools(user.id), liveCards(user.id),
    // "did you apply to these?": asked here first, the page a returning user opens (docs/specs/投递跟进_设计.md section 4)
    clockOf(user.id).then((c) => track.askToday(user.id, c)).catch(() => null), refreshView()]);
  const asking = !!ask && !ask.closed && ask.cards.length > 0;
  const sep = t("、", ", ");
  const short = (xs: string[], n: number) => xs.slice(0, n).join(sep) + (xs.length > n ? t(" 等", " and more") : "");
  const mine: Mine = onboarded ? {
    places: (p?.target_places ?? []).includes("anywhere") ? "" : short((p?.target_places ?? []).map((x) => (x === "remote" ? "Remote" : x)), 4),
    dirs: short((p?.target_roles ?? []).map((x) => lab(locale, FUNCTION, x)).filter(Boolean), 2),
    sponsor: p?.needs_sponsor === true,
    noSponsorToo: p?.show_no_sponsor === true,
  } : null;

  // what is not at its default: the blue frames, "清除全部", the small labels of a narrow window, and the count's words
  const sponsorWord = (v: string) => v === "any" ? t("不限", "any") : v === "ok" ? t("去掉写明不担保和限公民的", "hide no-sponsor and citizens-only") : v === "opt" ? t("JD 写明欢迎 OPT/CPT", "welcomes OPT/CPT") : SPONSOR[v]?.[locale] ?? v;
  const words: Record<(typeof FILTER_KEYS)[number], (v: string) => string> = {
    q: (v) => t(`职位：${v}`, `Title: ${v}`),
    company: (v) => t(`公司：${v}`, `Company: ${v}`),
    place: () => t(`地点：${placeWords || unknownPlaces.join("、") || f.place}`, `Place: ${placeWords || unknownPlaces.join(", ") || f.place}`),
    sponsor: (v) => t(`担保：${sponsorWord(v)}`, `Sponsorship: ${sponsorWord(v)}`),
    fn: (v) => t(`方向：${v === "any" ? "不限" : lab(locale, FUNCTION, v)}`, `Direction: ${v === "any" ? "any" : lab(locale, FUNCTION, v)}`),
    level: () => t("级别：所有级别", "Level: all levels"),
  };
  const qsOf = (change: Parameters<typeof libraryQs>[1]) => { const s = libraryQs(query, change); return s ? `/library?${s}` : "/library"; };
  const changes: Change[] = FILTER_KEYS.filter((k) => f[k]).map((k) => ({ key: k, text: words[k](f[k]), href: qsOf({ filters: { [k]: "" } }) }));
  if (f.todo) changes.push({ key: "todo", text: t("只看还没处理的", "Only jobs I haven't handled"), href: qsOf({ filters: { todo: false } }) });
  const changed = changes.length > 0;
  const clear = qsOf({ filters: NO_FILTERS });

  const n = (x: number) => x.toLocaleString("en-US");
  const total = result?.total ?? 0;
  const skippedView = query.view === "skipped";
  const count = !result || skippedView ? "" : changed ? t(`找到 ${n(total)} 个`, `${n(total)} found`) : onboarded ? t(`${n(total)} 个符合你的求职条件`, `${n(total)} fit what you look for`) : t(`最新的 ${n(total)} 个岗位`, `${n(total)} newest jobs`);
  // the pages follow the list's full order (a page keeps its jobs; one marked "not a fit" only leaves its page): the server counts them
  const pages = result?.pages ?? 1;
  // the day a job was applied to, in this computer's own calendar: "已投 · 12月15日"
  const thisYear = new Date().getFullYear();
  const appliedOn = (at: string | null) => {
    // the database's text ("2026-12-15 10:04:05.123+00") as a time JavaScript reads
    const d = at ? new Date(at.replace(" ", "T").replace(/([+-]\d\d)$/, "$1:00")) : null;
    if (!d || Number.isNaN(d.getTime())) return "";
    const year = d.getFullYear() !== thisYear;
    return locale === "zh" ? `${year ? `${d.getFullYear()}年` : ""}${d.getMonth() + 1}月${d.getDate()}日`
      : d.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}) });
  };

  // the rows: where each stands for the user, how old, and "new" (came into the library in the last 3 days)
  const stages = result ? await stagesFor(user.id, result.rows.map((r) => r.job_key)) : {};
  const rows: Row[] = (result?.rows ?? []).map((r) => {
    const at = stages[r.job_key];
    // the page gets the shown score and words, never the points (lib/score-fit.ts)
    const parts = { matched_skills: r.score_parts.matched_skills, fit: scoreFit(r.score_parts as Parameters<typeof scoreFit>[0], r, p) };
    return { ...r, score_parts: parts, stage: at?.stage ?? null, auto: at?.auto ?? null, chat: !!at?.chat, saved: !!at?.saved, cardId: at?.cardId ?? r.cardId,
      // a job from outside data may have no posting date: then it has no age, and it is never "new" (the day it was first seen is
      // only the day the data was downloaded)
      age: daysAgo(locale, listedOn(r)), isNew: r.ats !== "sample" && !r.source && cameLately(r.first_seen), appliedOn: appliedOn(r.applied_at) };
  });
  const samples = rows.length > 0 && rows.every((r) => r.ats === "sample");
  const resort = qsOf({ page: 0, snap: "" });

  // ---- what stands under the filters when there is no list
  const notes = (
    <>
      {/* the notes about the company box, one line each, before the place notes */}
      {companyJunk && (
        <p className="mt-3 text-sm text-amber-800" role="status" data-company-note>{t(`没认出「${f.company}」这个公司名，已按公司不限搜索。`, `Didn't recognize “${f.company}” as a company name, so any company is shown.`)}</p>
      )}
      {hintName && (
        <p className="mt-3 text-sm text-slate-600" role="status" data-company-hint>
          {t(`想找「${hintName}」这家公司自己的岗位？`, `Looking for jobs at the company ${hintName} itself?`)}{" "}
          <Link className="underline" href={qsOf({ filters: { q: "", company: hintName } })}>{t(`只看 ${hintName} 的岗位`, `Show only ${hintName} jobs`)}</Link>
        </p>
      )}
      {known.map((where) => (
        <Fragment key={where.value}>
          {where.note === "guessed" && <p className="mt-3 text-sm text-slate-600" role="status" data-place-note>{t(`按「${where.label}」搜的。`, `Searched ${where.label}.`)}</p>}
          {(where.note === "nocity" || where.note === "nojobs") && where.state && (
            <p className="mt-3 text-sm text-amber-800" role="status" data-place-note>
              {where.note === "nojobs" ? t(`${where.label} 现在没有岗位。`, `No jobs in ${where.label} right now.`) : t(`没有「${where.label}」这个城市的岗位，检查一下拼写。`, `No jobs in “${where.label}”: check the spelling.`)}{" "}
              <Link className="underline" href={qsOf({ filters: { place: joinPlaces(known.map((w) => placeParam(w === where ? where.state! : w.value))) } })}>{t(`搜整个 ${stateLabel(where.state)}`, `Search all of ${stateLabel(where.state)}`)}</Link>
            </p>
          )}
        </Fragment>
      ))}
      {unknownPlaces.length > 0 && <p className="mt-3 text-sm text-amber-800" role="status" data-place-note>{known.length
        ? t(`没认出「${unknownPlaces.join("、")}」这个地点，已经不算它。`, `Didn't recognize “${unknownPlaces.join(", ")}” as a place, so it is left out.`)
        : t("没认出这个地点，已按地点不限搜索。", "Didn't recognize that place, so any place is shown.")}</p>}
    </>
  );
  const libraryEmpty = !!result && !skippedView && total === 0 && !changed && (!onboarded || result.elsewhere === 0);
  const nothing = !result ? (
    <div role="alert" className={`mt-5 ${box.error}`} data-library-failed>
      <p>{t("没能读出岗位列表。你的收藏和材料都还在，没有受影响。一般是网页刚重启，过几秒再试就好。", "The job list could not be read. Your saved jobs and materials are all still there. This usually means the page just restarted; try again in a few seconds.")}</p>
      <a href={qsOf({})} className={`mt-3 ${btn.secondarySm}`}>{t("再试一次", "Try again")}</a>
    </div>
  ) : skippedView || total > 0 ? null : libraryEmpty ? (
    <div className={`mt-5 ${empty.frame}`} data-library-empty>
      <p className={empty.title}>{t("岗位库还是空的", "The job library is empty")}</p>
      <p className={empty.text}>{t("打开「大公司岗位」或者跟你的 AI 说「刷新岗位」，抓到后会出现在这里。", "Turn on big-company jobs, or tell your AI \"refresh jobs\"; new jobs show up here.")}</p>
      <Link href="/settings#big-companies" className={`mt-4 ${btn.primary}`}>{t("去打开大公司岗位", "Turn on big-company jobs")}</Link>
    </div>
  ) : !changed ? (
    <div className={`mt-5 ${empty.frame}`} data-default-empty>
      <p className={empty.title}>{t("按你的求职条件，现在没有对口的岗位", "Nothing fits what you look for right now")}</p>
      <p className={empty.text}>{t("不会拿不合适的来凑数。可以放宽方向或地点，或者先看看不按条件的全部岗位。", "The list is never padded. Widen your directions or places, or look at every job without your conditions.")}</p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm">
        <Link href="/profile#conditions" className={btn.primary}>{t("改求职条件", "Edit what you look for")}</Link>
        <Link href={qsOf({ filters: NO_LIMITS })} className={link}>{t("看全部岗位（不按条件）", "See all jobs (ignore my conditions)")}</Link>
      </div>
    </div>
  ) : (
    <div className={`mt-5 ${empty.frame}`} data-no-match>
      <p className={empty.title}>{t("没找到符合这些条件的岗位", "No jobs match these filters")}</p>
      <p className={empty.text}>
        {co && !co.all.length && refresh.extra.phase
          // the big companies' jobs are still coming in: "none" would not be true yet
          ? <span data-no-company-yet>{t(`大公司的岗位还在下载，下载完再搜「${f.company}」。`, `Big-company jobs are still downloading. Search “${f.company}” again when that is done.`)}</span>
          : co && !co.all.length
          ? <span data-no-company>{t(`岗位库里现在没有「${f.company}」这家公司的美国岗位。`, `There are no US jobs at a company called “${f.company}” in the job library right now.`)}</span>
          : t("试试放宽一个条件。", "Try loosening one of them.")}{" "}
        {!!result.elsewhere && <span data-elsewhere>{t(`不限地点、担保、方向和级别的话，有 ${n(result.elsewhere)} 个。`, ` With any place, sponsorship, direction and level, there are ${n(result.elsewhere)}.`)}</span>}
      </p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm">
        <Link href={clear} className={btn.primary}>{mine ? t("清除全部，回到我的条件", "Clear all, back to my settings") : t("清除全部", "Clear all")}</Link>
        {!!result.elsewhere && <Link href={qsOf({ filters: NO_LIMITS })} className={link}>{t("看这些", "Show them")}</Link>}
      </div>
    </div>
  );

  return (
    <div className={page.work}>
      <LibraryNav>
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="text-xl font-semibold">{skippedView ? t("不合适的岗位", "Jobs marked not a fit") : t("岗位库", "Job library")}</h1>
          {count && <span className="text-sm text-slate-500" role="status" data-library-count>{count}</span>}
          {!skippedView && (
            <span className="flex w-full flex-wrap items-center gap-x-2 text-sm sm:ml-auto sm:w-auto">
              <AppliedToday locale={locale} quota={quota} />
              <StageLine locale={locale} rows={all.map((c) => ({ stage: c.stage, auto: c.auto }))} ai={ai.tool?.name ?? null} className="relative ml-4 before:absolute before:-left-3 before:text-slate-400 before:content-['·']" />
            </span>
          )}
        </div>
        {skippedView ? (
          result && <Skipped key={`${query.page}`} locale={locale} query={query} pages={Math.max(1, Math.ceil(result.skippedTotal / PAGE_SIZE))} back={qsOf({ view: "list" })}
            rows={result.rows.map((r) => ({ key: r.job_key, company: r.company ?? "", title: r.title ?? "", reasons: r.skip_reasons }))} />
        ) : (
          <>
            <div className="mt-2"><RefreshNote locale={locale} initial={refresh} resort={resort} /></div>
            <DailyAsk locale={locale} ask={ask} />
            {!onboarded ? (
              asking ? <p className="mb-2 text-sm text-slate-600" data-no-profile>{t("这些是最新的岗位，还没按你排。", "These are the newest jobs, not sorted for you yet.")} <Link href="/onboarding" className={link}>{t("开始建档", "Set up your profile")}</Link></p>
                : (
                  <div className={`mb-2 ${box.info}`} data-no-profile>
                    <p>{samples ? t("这些是虚构的样例岗位，按最新排，还没按你排。", "These are made-up sample jobs, newest first, not sorted for you yet. ")
                      : t("这些是最新的岗位，还没按你排。", "These are the newest jobs, not sorted for you yet. ")}
                    {t("建好档案后，岗位库只放符合你条件的岗位，最对口的排最前。经历和简历交给你自己的 AI。", "Once your profile is set up, the library shows only jobs that fit you, best match first. Your own AI does the experience and the resume.")}</p>
                    <Link href="/onboarding" className={`mt-3 ${btn.primary}`}>{t("开始建档", "Set up your profile")}</Link>
                  </div>
                )
            ) : result?.insufficient ? (
              <p className="mb-2 text-sm text-amber-800" data-no-skills>
                {t("档案里还没有技能和经历，算不出匹配分，先按最新发布排。补好后会自动按匹配度排。", "Your profile has no skills or experience yet, so there are no match scores; newest first for now. Once they're added, the list sorts by match.")}{" "}
                <Link href="/onboarding" className={link}>{t("去补经历", "Add my experience")}</Link>
              </p>
            ) : samples && !asking ? <SampleBanner locale={locale} auto={refresh.auto} status={refresh.status} code={refresh.code} /> : null}
            {/* keyed by the address's conditions, so after back/forward the whole form shows what the address says */}
            <Filters key={JSON.stringify([f, query.sort])} locale={locale} filters={f} sort={query.sort} mine={mine} changes={changes} clear={clear}
              places={!f.place || !known.length ? [] : placeValue === "any" ? [{ value: "any", label: placeWords || t("不限地点", "Anywhere") }] : known.map((w) => ({ value: placeParam(w.value), label: w.label }))}
              typed={joinPlaces(unknownPlaces)} />
            {notes}
            {nothing ? <Waiting>{nothing}</Waiting> : result && (
              <LibraryList key={`${result.snapshot.id}:${result.page}`} locale={locale} query={{ ...query, page: result.page }} rows={rows} total={total} from={result.from} to={result.to} pages={pages}
                insufficient={result.insufficient} skippedTotal={result.skippedTotal} quota={quota} ai={ai.tool?.name ?? null} targets={p?.target_places ?? []} reasons={onboarded} />
            )}
            {nothing && result && f.todo && <div className="mt-4 flex justify-center"><TodoOnly locale={locale} query={query} /></div>}
            {nothing && result && result.skippedTotal > 0 && (
              <p className="mt-4 text-center text-sm"><Link href={qsOf({ view: "skipped" })} className={link}>{t(`看不合适的（${result.skippedTotal}）`, `Not a fit (${result.skippedTotal})`)}</Link></p>
            )}
          </>
        )}
      </LibraryNav>
    </div>
  );
}
