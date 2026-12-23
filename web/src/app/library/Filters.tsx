"use client";
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { btn, focusRing } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { SPONSOR, SPONSOR_ORDER } from "@/lib/labels";
import { libraryQs, type LibraryFilters, type LibrarySort } from "@/lib/library-core";
import { useLibraryNav } from "./LibraryNav";
import { DirBox } from "./DirBox";
import { PlaceBox, type Picked } from "./PlaceBox";
import { SearchForm } from "./SearchForm";

const KEPT = "oj-library-filters";

/** What "my conditions" are, in words, for the default of each filter. null: the user has no profile (every default is "any"). */
export type Mine = { places: string; dirs: string; sponsor: boolean; noSponsorToo?: boolean } | null;
/** One condition that is not at its default: its words and the address without it (the small labels of a narrow window). */
export type Change = { key: string; text: string; href: string };

// The six conditions of the job library (设计 2.5): three boxes to type in (they count when searched: Enter or "搜索"), three
// lists (they count as soon as one is picked). Their default is the user's own conditions, said in the list or the box, so
// it is clear why the list has the jobs it has. A condition that is not at its default has a thicker blue frame. Narrower
// than 640px only the keyword and "搜索" stand on the page; the rest folds into "筛选", with the changed ones as small labels.
export function Filters({ locale, filters, sort, places, typed, mine, changes, clear }: {
  locale: Locale; filters: LibraryFilters; sort: LibrarySort; places: Picked[]; typed: string; mine: Mine; changes: Change[]; clear: string;
}) {
  const t = tFor(locale);
  const id = useId();
  const { go } = useLibraryNav();
  const toggle = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const n = changes.length;

  // The list is read again for every change, and this form is drawn again with it (it is keyed by the conditions). A change of one of
  // the three lists must not fold the panel away or take the keyboard off the list that was changed: both are remembered for the
  // next drawing, which restores them (only when they were written a moment ago).
  useEffect(() => {
    let kept: { at: number; open: boolean; focus: string } | null = null;
    try { kept = JSON.parse(sessionStorage.getItem(KEPT) ?? "null"); sessionStorage.removeItem(KEPT); } catch { kept = null; }
    if (!kept || Date.now() - kept.at > 10_000) return;
    const k = kept;
    window.requestAnimationFrame(() => {
      if (k.open) setOpen(true);
      window.requestAnimationFrame(() => { if (k.focus) document.querySelector<HTMLElement>(`form[role="search"] [data-focus-key="${k.focus}"]`)?.focus(); });
    });
  }, []);

  function send(form: HTMLFormElement | null, list?: string) {
    if (!form) return;
    if (list) { try { sessionStorage.setItem(KEPT, JSON.stringify({ at: Date.now(), open, focus: list })); } catch { /* the panel just folds, as before */ } }
    const d = new FormData(form);
    const v = (k: string) => String(d.get(k) ?? "");
    const f: LibraryFilters = { q: v("q").trim(), company: v("company").trim(), place: v("place").trim(), sponsor: v("sponsor"), fn: v("fn"), level: v("level") === "all" ? "all" : "", todo: filters.todo };
    const qs = libraryQs({ filters: f, sort, page: 0, view: "list", snap: "" });
    go(qs ? `/library?${qs}` : "/library");
  }
  // Esc folds the panel away and puts the keyboard back on "筛选". In the place box Esc first closes its suggestions, then
  // clears what is typed (PlaceBox takes those presses itself, with preventDefault); the next Esc folds the panel.
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape" || !open || e.defaultPrevented) return;
    e.preventDefault();
    setOpen(false);
    toggle.current?.focus();
    window.requestAnimationFrame(() => { if (document.activeElement !== toggle.current) toggle.current?.focus(); });
  };

  const ring = (on: boolean) => (on ? "border-2 border-blue-600" : "border border-slate-300");
  const box = (on: boolean) => `block min-h-10 w-full rounded-md bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-blue-600 ${ring(on)}`;
  const sel = (on: boolean) => `min-h-10 w-full rounded-md bg-white px-2 py-2 text-sm text-slate-900 sm:w-auto sm:max-w-full ${ring(on)} ${focusRing}`;
  const label = "mb-1 block text-sm font-medium text-slate-700";
  // the folded part: always shown from 640px; narrower only while "筛选" is open
  const fold = open ? "" : "max-sm:hidden";
  const sponsorMine = !!mine?.sponsor;

  return (
    <SearchForm role="search" aria-label={t("搜索和筛选岗位", "Search and filter jobs")} action="/library" method="get" onKeyDown={onKey} className="mt-4 rounded-xl border border-slate-200 bg-white p-4 shadow-[0_1px_2px_rgb(16_24_40/0.04)]"
      onSubmit={(e: FormEvent<HTMLFormElement>) => { e.preventDefault(); send(e.currentTarget); }}>
      {sort !== "match" && <input type="hidden" name="sort" value={sort} />}
      <div className="flex flex-wrap items-end gap-2">
        <div className="order-1 min-w-0 flex-1 basis-48 sm:basis-full md:basis-0 md:flex-[1.6]">
          <label htmlFor={`${id}-q`} className={`${label} max-sm:sr-only`}>{t("职位关键词", "Job title")}</label>
          <input id={`${id}-q`} name="q" defaultValue={filters.q} enterKeyHint="search" placeholder={t("例如 数据分析、software intern", "e.g. data analyst, software intern")} className={box(!!filters.q)} />
        </div>
        {/* The order in the page is the order of the keyboard: keyword, company, place, "搜索", then the three lists. Where they
            stand on the screen is set by `order`: in a narrow window "搜索" sits beside the keyword and "筛选" opens the rest. */}
        <button ref={toggle} type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-controls={`${id}-fold ${id}-lists`}
          className={`${btn.secondary} order-3 sm:hidden`}>
          {open ? t("收起筛选", "Hide filters") : n ? t(`筛选（已改 ${n} 项）`, `Filters (${n} changed)`) : t("筛选", "Filters")}<span aria-hidden>{open ? " ▴" : " ▾"}</span>
        </button>
        {/* the folded part starts here for a narrow window: company and place, then (after "搜索") the three lists */}
        <div id={`${id}-fold`} className={`order-4 flex w-full flex-wrap items-end gap-2 sm:contents ${fold}`}>
          <div className="w-full sm:order-3 sm:min-w-0 sm:flex-1 md:w-48 md:flex-none lg:w-52">
            <label htmlFor={`${id}-co`} className={label}>{t("公司", "Company")}</label>
            {/* the notes about the company box ("没认出这个公司名", "只看 X 的岗位") stand under the filters (page.tsx) */}
            <input id={`${id}-co`} name="company" defaultValue={filters.company} enterKeyHint="search" placeholder={t("例如 Northwind", "e.g. Northwind")} className={box(!!filters.company)} />
          </div>
          <div className="w-full sm:order-4 sm:min-w-0 sm:flex-1 md:w-64 md:flex-none lg:w-80">
            <label htmlFor={`${id}-place`} className={label}>{t("地点", "Place")}</label>
            {/* keyed by what was searched, so the box shows the places of this page after every search; several can be picked */}
            <PlaceBox key={places.map((p) => `${p.value}|${p.label}`).join(";") + `|${typed}`} id={`${id}-place`} name="place" places={places} typed={typed} locale={locale} changed={!!filters.place} className="w-full"
              placeholder={mine?.places ? t(`我的地点：${mine.places}`, `My places: ${mine.places}`) : t("城市、州或 remote","City, state or remote")} />
          </div>
        </div>
        <button className={`${btn.primary} order-2 sm:order-5 sm:w-full md:w-auto`}>{t("搜索", "Search")}</button>
        <div id={`${id}-lists`} className={`order-5 flex w-full flex-wrap items-end gap-2 sm:contents ${fold}`}>
          <div className="flex w-full flex-wrap items-end gap-2 sm:order-6 sm:mt-1">
            {/* each list has its name above it, so its options are only the choices themselves ("不限", not "担保：不限") */}
            <div className="w-full sm:w-auto">
              <label htmlFor={`${id}-sponsor`} className={label}>{t("担保", "Sponsorship")}</label>
              {/* "my setting" is what the profile says: without "also show jobs that say no", it leaves out the same jobs as "ok",
                  so "ok" is not offered a second time under another name */}
              <select id={`${id}-sponsor`} name="sponsor" data-focus-key="sponsor" defaultValue={filters.sponsor} onChange={(e) => send(e.currentTarget.form, "sponsor")} className={sel(!!filters.sponsor)}>
                <option value="">{!sponsorMine ? t("不限", "Any")
                  : mine?.noSponsorToo ? t("只去掉限公民的（我的条件）", "Hide citizens-only (my setting)")
                  : t("去掉写明不担保和限公民的（我的条件）", "Hide no-sponsor and citizens-only (my setting)")}</option>
                {sponsorMine && <option value="any">{t("不限", "Any")}</option>}
                {(!sponsorMine || mine?.noSponsorToo || filters.sponsor === "ok") && <option value="ok">{t("去掉写明不担保和限公民的", "Hide no-sponsor and citizens-only")}</option>}
                <option value="opt">{t("JD 写明欢迎 OPT/CPT", "Welcomes OPT/CPT")}</option>
                {SPONSOR_ORDER.map((k) => <option key={k} value={k}>{SPONSOR[k][locale]}</option>)}
              </select>
            </div>
            <div className="w-full sm:w-60">
              <label htmlFor={`${id}-fn`} className={label}>{t("方向", "Direction")}</label>
              <DirBox id={`${id}-fn`} name="fn" value={filters.fn} mine={mine?.dirs ?? ""} locale={locale} changed={!!filters.fn} onPick={(form) => send(form, "fn")} />
            </div>
            <div className="w-full sm:w-auto">
              <label htmlFor={`${id}-level`} className={label}>{t("级别", "Level")}</label>
              <select id={`${id}-level`} name="level" data-focus-key="level" defaultValue={filters.level} onChange={(e) => send(e.currentTarget.form, "level")} className={sel(!!filters.level)}>
                <option value="">{mine ? t("实习和新人岗", "Intern and entry") : t("所有级别", "All levels")}</option>
                {mine && <option value="all">{t("所有级别", "All levels")}</option>}
              </select>
            </div>
            {n > 0 && <a href={clear} onClick={(e) => { e.preventDefault(); go(clear); }} className={`inline-flex min-h-10 items-center self-end text-sm ${btn.text}`}>
              {mine ? t("清除全部，回到我的条件", "Clear all, back to my settings") : t("清除全部", "Clear all")}</a>}
          </div>
        </div>
      </div>
      {/* narrow and folded: what is changed, as small labels that each take one condition away */}
      {!open && n > 0 && (
        <ul className="mt-2 flex flex-wrap gap-1.5 sm:hidden" data-changed-filters>
          {changes.map((c) => (
            <li key={c.key}>
              <a href={c.href} onClick={(e) => { e.preventDefault(); go(c.href); }} aria-label={t(`去掉这个条件：${c.text}`, `Remove this filter: ${c.text}`)}
                className={`inline-flex min-h-10 items-center gap-1 rounded-full border border-blue-300 bg-blue-50 px-3 text-sm text-blue-900 ${focusRing}`}>
                {c.text}<span aria-hidden>×</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </SearchForm>
  );
}
