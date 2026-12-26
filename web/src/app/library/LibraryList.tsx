"use client";
import Link from "next/link";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { JobButtonsView } from "@/components/JobButtons";
import { JobDetail } from "@/components/JobDetail";
import type { ScoreFit } from "@/lib/score-fit";
import { Place } from "@/components/Place";
import { SponsorTag } from "@/components/SponsorTag";
import { companyWord, realCompany } from "@/components/company";
import { costLine } from "@/components/stage-text";
import { SampleTag } from "@/components/TailorAll";
import { announce, toast } from "@/components/Toast";
import { btn, focusRing, tag } from "@/components/ui";
import { press, useJob, type Job } from "@/components/useStages";
import { pick, tFor, type Locale } from "@/lib/i18n";
import { errorText, pay, send, SKIP_REASONS } from "@/lib/labels";
import { libraryQs, type LibraryQuery } from "@/lib/library-core";
import type { LibraryRow } from "@/lib/library";
import type { Auto, Stage } from "@/lib/queue";
import type { Quota } from "@/lib/types";
import { takeHead, useLibraryNav, Waiting } from "./LibraryNav";
import { Pager } from "./Pager";
import { TodoOnly } from "./TodoOnly";

/** A row of the library as the page draws it: the job, the user's card (where it stands now), and two things the server
 *  worked out so the browser does not count days itself: how old it is, and whether it came into the library in the last 3 days. */
export type Row = LibraryRow & { stage: Stage | null; auto: Auto | null; chat?: boolean; saved: boolean; age: string; isNew: boolean; appliedOn: string };
/** "Not a fit" said on this page: the row stays where it was as a dashed grey bar until the next page or search.
 *  height: the row's own height when it was pressed, so the bar takes the same room and nothing under it moves up.
 *  wasSaved: it was in the saved list, which it leaves with this (said on the bar; Undo puts it back). */
type Bar = { cardId: number | null; reasons: string[]; err: string; undoing: boolean; height: number; wasSaved: boolean };
type Fail = { text: string; retry?: () => void };

const without = <T,>(o: Record<string, T>, key: string) => Object.fromEntries(Object.entries(o).filter(([k]) => k !== key));
const nameOf = (r: Row) => realCompany(r.company) || r.title || "";
const aboutOf = (r: Row) => [realCompany(r.company), r.title].filter(Boolean).join(" · ");
// the first of the user's target places (states, or "remote") this job is in: shown first in the job's place
/** the "·" in front of a part of a card's second line, in the middle of its 20px margin (see the line itself) */
const dot = "relative before:absolute before:-left-3 before:text-slate-400 before:content-['·']";
const preferFor = (j: Row, targets: string[]) => targets.find((s) => (s === "remote" ? j.workplace === "remote" : (j.states ?? []).includes(s)));

// The list of the job library (设计 2.6–2.11): its head (how many, the sort, "看不合适的"), the rows, and the pages.
// Each row: the match score, company and title, pay, place, age and sponsorship, why it is offered, "详情" that opens in
// place, and the same buttons as everywhere ("收藏", "定制材料", what they turn into). A row never moves or leaves while the
// user is on this page: "不合适" turns it into a dashed bar with the reasons and Undo, until the next page or search.
export function LibraryList({ locale, query, rows: given, total, from, to, pages, insufficient, skippedTotal, quota, ai, targets, reasons = true }: {
  locale: Locale; query: LibraryQuery; rows: Row[]; total: number; from: number; to: number; pages: number; insufficient: boolean; skippedTotal: number;
  quota: Quota; ai: string | null; targets: string[]; reasons?: boolean;
}) {
  const t = tFor(locale);
  const { go, pending } = useLibraryNav();
  const head = useRef<HTMLParagraphElement>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [bars, setBars] = useState<Record<string, Bar>>({});
  const [fail, setFail] = useState<Fail | null>(null);
  const skipping = useRef<Record<string, Promise<number | null>>>({});
  // The rows as they were first drawn, in that order, each with its newest data. When the page is drawn again by the server
  // while the user is on it (an answer to "这个你投了吗"), a job just marked "not a fit" is no longer in the server's page; its
  // bar must still stand where the row was, so nothing under it moves.
  const [first] = useState(given);
  const rows = first.map((r) => given.find((g) => g.job_key === r.job_key) ?? r);
  // "看不合适的（N）": the number from when the page was drawn, plus what was marked here since (a bar that is undone, or
  // whose press did not go through, is gone from `bars`)
  const [skippedAtFirst] = useState(skippedTotal);
  const skippedNow = skippedAtFirst + Object.keys(bars).length;

  // after a move to another page: the keyboard and the eye on the list head (it reads "第 31–60 个，…")
  useLayoutEffect(() => {
    if (!takeHead()) return;
    head.current?.focus({ preventScroll: true });
    head.current?.scrollIntoView({ block: "start" });
  }, []);

  const byMatch = query.sort === "match" && !insufficient;
  // a page with no job left (the list itself is not empty): its jobs were marked "not a fit", or closed since the list was made;
  // said so that both are true, with the pages under it
  const blank = rows.length === 0 && total > 0;
  const headText = pending ? t("正在读…", "Loading…")
    : blank ? t("这一页没有岗位了", "No jobs are left on this page")
    : total === 0 || !from ? "" : byMatch ? t(`第 ${from}–${to} 个，匹配度从高到低`, `${from}–${to}, best match first`) : t(`第 ${from}–${to} 个，最新发布在前`, `${from}–${to}, newest first`);
  const sortTo = (sort: "match" | "new") => `/library?${libraryQs(query, { sort })}`;
  const skippedHref = `/library?${libraryQs(query, { view: "skipped" })}`;
  // the keyboard goes to a button that is drawn by the change just asked for (Undo on the bar, 不合适 on the row again): it is
  // focused once the list is drawn with it, whenever that is
  const focusWanted = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = focusWanted.current ? document.querySelector<HTMLElement>(focusWanted.current) : null;
    if (el) { el.focus(); focusWanted.current = null; }
  });
  const focusOn = (sel: string) => {
    focusWanted.current = sel;
    window.requestAnimationFrame(() => { const el = focusWanted.current === sel ? document.querySelector<HTMLElement>(sel) : null; if (el) { el.focus(); focusWanted.current = null; } });
  };

  async function skip(r: Row, wasSaved: boolean) {
    setFail(null);
    const key = r.job_key;
    const height = document.querySelector<HTMLElement>(`[data-job-row="${CSS.escape(key)}"]`)?.getBoundingClientRect().height ?? 0;
    setBars((b) => ({ ...b, [key]: { cardId: null, reasons: [], err: "", undoing: false, height, wasSaved } }));
    announce(t(`已标为不合适：${nameOf(r)}`, `Marked not a fit: ${nameOf(r)}`));
    focusOn(`[data-undo="${CSS.escape(key)}"]`);
    const sent = press({ jobKey: key }, "skip", { view: "library" });
    skipping.current[key] = sent.then((x) => (x.ok ? (x.data.cardId ?? x.data.id ?? null) : null));
    const res = await sent;
    if (res.ok) {
      const cardId = res.data.cardId ?? res.data.id ?? null;
      setBars((b) => (b[key] ? { ...b, [key]: { ...b[key], cardId } } : b));
      return;
    }
    // not saved: the row comes back as it was, and the page says why
    setBars((b) => without(b, key));
    setFail({ text: `${t("「不合适」没有保存，岗位放回来了。", "\"Not a fit\" was not saved, so the job is back.")} ${errorText(locale, res.code)}`, retry: () => void skip(r, wasSaved) });
  }
  async function unskip(r: Row) {
    const key = r.job_key;
    setBars((b) => (b[key] ? { ...b, [key]: { ...b[key], undoing: true, err: "" } } : b));
    await skipping.current[key];
    const res = await press({ jobKey: key }, "unskip", { view: "library" });
    if (res.ok) {
      setBars((b) => without(b, key));
      focusOn(`[data-skip="${CSS.escape(key)}"]`);
      return;
    }
    setBars((b) => (b[key] ? { ...b, [key]: { ...b[key], undoing: false, err: `${t("没能撤销。", "The undo did not go through.")} ${errorText(locale, res.code)}` } } : b));
  }
  async function reason(r: Row, k: string) {
    const key = r.job_key, bar = bars[key];
    if (!bar) return;
    const before = bar.reasons;
    const next = before.includes(k) ? before.filter((x) => x !== k) : [...before, k];
    setBars((b) => (b[key] ? { ...b, [key]: { ...b[key], reasons: next, err: "" } } : b));
    const id = bar.cardId ?? (await skipping.current[key]);
    const res = id ? await send(`/api/cards/${id}`, { action: "reasons", reasons: next, view: "library" }) : null;
    if (res?.ok) return;
    setBars((b) => (b[key] ? { ...b, [key]: { ...b[key], reasons: before, err: `${t("这个原因没有保存。", "This reason was not saved.")} ${res ? errorText(locale, res.code) : ""}`.trim() } } : b));
  }

  return (
    <section aria-labelledby="list-head" className="mt-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p id="list-head" ref={head} tabIndex={-1} role="status" className={`text-sm text-slate-600 scroll-mt-4 md:scroll-mt-20 rounded-sm ${focusRing}`}>{headText}</p>
        {skippedNow > 0 && (
          <a href={skippedHref} onClick={(e) => { e.preventDefault(); go(skippedHref); }} className={`inline-flex min-h-10 items-center text-sm sm:min-h-8 ${btn.text}`} data-skipped-link>
            {t(`看不合适的（${skippedNow}）`, `Not a fit (${skippedNow})`)}
          </a>
        )}
        <TodoOnly locale={locale} query={query} />
        {total > 0 && (
          <label className="flex items-center gap-2 text-sm text-slate-600 max-sm:w-full sm:ml-auto">
            <span className="shrink-0">{t("排序", "Sort")}</span>
            <select value={byMatch ? "match" : "new"} onChange={(e) => go(sortTo(e.target.value === "new" ? "new" : "match"))}
              className={`min-h-10 min-w-0 rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 max-sm:flex-1 sm:min-h-9 ${focusRing}`}>
              <option value="match" disabled={insufficient}>{t("匹配度从高到低", "Best match first")}{insufficient ? t("（建档、补技能后才有）", " (needs a profile with skills)") : ""}</option>
              <option value="new">{t("最新发布在前", "Newest first")}</option>
            </select>
          </label>
        )}
      </div>
      {rows.some((r) => r.ats !== "sample") && <p data-cost className="mt-2 text-sm text-slate-600">{costLine(t, ai)}{t("【收藏】不花额度。", " \"Save\" uses nothing.")}</p>}

      {fail && (
        <div role="alert" className="sticky top-2 z-10 mt-3 rounded-md border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900 shadow-md md:top-16">
          <p>{fail.text}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
            {fail.retry && <button type="button" onClick={() => { const again = fail.retry!; setFail(null); again(); }} className={btn.secondarySm}>{t("再试一次", "Try again")}</button>}
            <button type="button" onClick={() => setFail(null)} className={`min-h-10 sm:min-h-8 ${btn.text}`}>{t("知道了", "Dismiss")}</button>
          </div>
        </div>
      )}

      <Waiting>
        {blank ? (
          <p className="mt-3 rounded-lg border border-dashed border-slate-300 px-4 py-6 text-center text-sm text-slate-600" data-page-blank>
            {t("这一页的岗位，要么你都标成了不合适，要么已经下架了。翻到别的页看看；想放回哪一个，去「看不合适的」。", "The jobs on this page were all marked not a fit by you, or have closed since the list was made. Try another page; to put one back, open \"Not a fit\".")}
          </p>
        ) : (
          <ul className="mt-3 space-y-3" data-library-list>
            {rows.map((r) => (
              <LibraryRowView key={r.job_key} locale={locale} row={r} quota={quota} targets={targets} back={libraryQs(query)} reasons={reasons}
                open={open.has(r.job_key)} onOpen={() => setOpen((o) => { const n = new Set(o); if (n.has(r.job_key)) n.delete(r.job_key); else n.add(r.job_key); return n; })}
                bar={bars[r.job_key] ?? null} onSkip={(wasSaved) => void skip(r, wasSaved)} onUndo={() => void unskip(r)} onReason={(k) => void reason(r, k)} />
            ))}
          </ul>
        )}
        <Pager locale={locale} query={query} pages={pages} />
      </Waiting>
    </section>
  );
}

function LibraryRowView({ locale, row: r, quota, targets, back, reasons, open, onOpen, bar, onSkip, onUndo, onReason }: {
  locale: Locale; row: Row; quota: Quota; targets: string[]; back: string; reasons: boolean; open: boolean; onOpen: () => void;
  bar: Bar | null; onSkip: (wasSaved: boolean) => void; onUndo: () => void; onReason: (k: string) => void;
}) {
  const t = tFor(locale);
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);
  const sample = r.ats === "sample";
  const company = realCompany(r.company);
  const job: Job = { cardId: r.cardId, jobKey: r.job_key, stage: r.stage, auto: r.auto, chat: r.chat, saved: r.saved, company, title: r.title ?? "" };
  const s = useJob(job, { locale, quota, view: "library" });
  // materials finished while the user is on this page: said once at the bottom of the window
  const was = useRef(s.stage);
  useEffect(() => {
    if (was.current !== s.stage && s.stage === "ready" && was.current) toast({ text: t(`「${nameOf(r)}」的材料写好了，在「等待投递」里。`, `${nameOf(r)}: materials are done, in Ready to apply.`), actions: [{ text: t("去看", "Open"), href: "/apply" }] });
    was.current = s.stage;
  }, [s.stage, r, t]);

  if (bar) return (
    <li data-job-row={r.job_key} data-skipped-bar style={bar.height ? { minHeight: `${bar.height}px` } : undefined} className="rounded-lg border-2 border-dashed border-slate-300 bg-slate-50 px-4 py-3">
      {/* items-start and the button pulled up: "撤销" stays on the first 20px line when the words wrap (a phone) */}
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 text-sm text-slate-900">
          <span className={`${tag.neutral} mr-2`}>{t("已标为不合适", "Marked not a fit")}</span>
          {/* a no-break space before the "·": when the line breaks, the dot stays with the company instead of starting the next line */}
          <span className="font-medium">{companyWord(t, company)}</span>{"\u00a0·"} {r.title}
          {bar.wasSaved && <span className="text-slate-600" data-left-saved>{t("。也从收藏夹里拿掉了，撤销就回去。", ". Also taken out of Saved; Undo puts it back.")}</span>}
        </p>
        <button type="button" data-undo={r.job_key} onClick={onUndo} disabled={bar.undoing} aria-busy={bar.undoing} aria-label={t(`撤销：${aboutOf(r)}`, `Undo: ${aboutOf(r)}`)} className={`${btn.secondarySm} -mt-2.5 sm:-mt-1.5`}>{t("撤销", "Undo")}</button>
      </div>
      <div role="group" aria-label={t("为什么不合适？可以不选", "Why is it not a fit? You may skip this")} className="mt-2 flex flex-wrap items-center gap-1.5">
        <span aria-hidden className="mr-1 text-xs text-slate-600">{t("为什么不合适？可以不选：", "Why is it not a fit? You may skip this:")}</span>
        {Object.entries(SKIP_REASONS).map(([k, v]) => (
          <button key={k} type="button" onClick={() => onReason(k)} aria-pressed={bar.reasons.includes(k)}
            className={`min-h-10 rounded-full border px-2.5 text-[13px] leading-5 sm:min-h-8 ${focusRing} ${bar.reasons.includes(k) ? "border-slate-700 bg-slate-700 text-white" : "border-slate-300 bg-white text-slate-700"}`}>
            {v[locale]}
          </button>
        ))}
      </div>
      {bar.err && <p role="alert" className="mt-2 text-sm text-rose-700">{bar.err}</p>}
    </li>
  );

  const undecided = !sample && (!s.stage || s.stage === "saved" || s.stage === "idle");
  const salary = pay(locale, r.salary_min, r.salary_max, r.salary_period);
  const matched = (r.score_parts as { matched_skills?: string[] } | null)?.matched_skills ?? [];
  const detail = `${id}-detail`;
  const ownPage = `/jobs/${encodeURIComponent(r.job_key)}${back ? `?back=${encodeURIComponent(back)}` : ""}`;
  return (
    <li data-job-row={r.job_key} data-job-key={r.job_key} data-card={r.cardId ?? undefined} className="rounded-lg border border-slate-200 bg-white transition-[border-color,box-shadow] duration-150 hover:border-slate-300 hover:shadow-[0_1px_2px_rgb(16_24_40/0.04),0_8px_20px_-8px_rgb(16_24_40/0.14)] motion-reduce:transition-none">
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 gap-x-3 gap-y-1 max-sm:flex-col sm:items-center">
          {!sample && (
            <div className="shrink-0 sm:w-12 sm:text-center" data-score>
              {r.score != null && !r.insufficient ? (
                <p className="flex items-baseline gap-1.5 sm:block">
                  <span aria-hidden className="text-2xl font-semibold leading-none text-blue-700">{r.score}</span>
                  <span aria-hidden className="text-xs text-slate-500 sm:mt-1 sm:block">{t("匹配分", "match")}</span>
                  <span className="sr-only">{t(`匹配分 ${r.score}，满分 100`, `Match score ${r.score} out of 100`)}</span>
                </p>
              ) : <p className="text-xs leading-tight text-slate-500">{t("信息不足", "Not enough info")}</p>}
            </div>
          )}
          <button ref={toggle} type="button" data-details={r.job_key} aria-expanded={open} aria-controls={detail} onClick={onOpen} className={`min-w-0 flex-1 rounded-sm text-left ${focusRing}`}>
            <span className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1">
              <span className="font-semibold text-slate-900">{companyWord(t, company)}</span>
              <span aria-hidden className="hidden text-slate-400 sm:inline">·</span>
              <span className="text-slate-800">{r.title}</span>
              {/* -top-0.5: on the baseline the small pill sat 2px under the middle of the 24px line */}
              {sample ? <SampleTag locale={locale} /> : r.isNew && <span className={`${tag.info} relative -top-0.5`} data-new>{t("新", "New")}</span>}
            </span>
            {/* every part keeps 20px in front of it (ml-5), the "·" drawn in the middle of that room; the line is pulled 20px left
                inside a clipping box, so a part that wraps to the start of a line has its "·" cut off instead of leading the line */}
            <span className="mt-1 block overflow-hidden text-sm text-slate-600">
              <span className="-ml-5 flex flex-wrap items-center gap-y-1 *:ml-5">
                <span>{salary || t("未写薪资", "Pay not stated")}</span>
                <span className={`min-w-0 empty:hidden ${dot}`}><Place job={r} locale={locale} prefer={preferFor(r, targets)} className="block max-w-xs truncate" /></span>
                {r.age && <span className={dot}>{r.age}</span>}
                <SponsorTag job={r} locale={locale} />
              </span>
            </span>
            {/* no profile yet: there is nothing of the user's to say why ("符合你的求职条件" would not be true) */}
            {reasons && r.reason && pick(locale, r.reason) && <span className="mt-1.5 block text-sm text-slate-600">{pick(locale, r.reason)}</span>}
            <span className="mt-1 inline-block text-sm text-blue-700 underline underline-offset-2">{open ? t("收起 ▴", "Less ▴") : t("详情 ▾", "Details ▾")}</span>
          </button>
        </div>
        {/* from sm up the score, the text and the buttons share one middle line: the row centres all three in the card's
            height (Zane 12-25), not on the first line of text. "不合适" stands to the buttons' left with its top level with
            theirs, so the three stay on one line also when the buttons' side grows taller (the reason a press was refused, "你的 AI
            在做" with its own line under): then the group is centred as a whole. A sentence under the buttons keeps them in a column */}
        <div className={`flex shrink-0 flex-col gap-1 ${undecided ? "sm:max-w-[22rem] sm:flex-row-reverse sm:items-start sm:gap-4 lg:max-w-md" : "sm:max-w-sm sm:items-end"}`}>
          <JobButtonsView locale={locale} job={job} s={s} sample={sample} className="sm:justify-end" appliedOn={r.appliedOn} />
          {s.stage === "ready" && <p className="text-sm text-slate-600 sm:text-right" data-ready-note>{t("材料写好了，去检查后投递", "Materials are done: check them, then apply")}</p>}
          {undecided && (
            <button type="button" data-skip={r.job_key} onClick={() => onSkip(s.saved)} aria-label={t(`不合适：${aboutOf(r)}`, `Not a fit: ${aboutOf(r)}`)}
              className={`min-h-10 self-start whitespace-nowrap text-sm sm:min-h-8 ${btn.text}`}>{t("不合适", "Not a fit")}</button>
          )}
        </div>
      </div>
      {open && (
        <div id={detail} className="border-t border-slate-100 bg-slate-50 p-4 sm:pl-[4.75rem]">
          <JobDetail job={r} inRow matched={matched} locale={locale} insufficient={r.insufficient || r.score == null} fit={sample ? null : (r.score_parts as { fit?: ScoreFit }).fit} />
          <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm">
            <Link href={ownPage} className={`inline-flex min-h-10 items-center sm:min-h-0 ${btn.text}`}>{t("在单独的页面打开", "Open on its own page")}</Link>
            {/* the button goes away with the details: the keyboard goes back to the row's own "详情" */}
            <button type="button" data-less={r.job_key} onClick={() => { onOpen(); window.requestAnimationFrame(() => toggle.current?.focus()); }} className={`min-h-10 sm:min-h-0 ${btn.text}`}>{t("收起", "Less")}</button>
          </p>
        </div>
      )}
    </li>
  );
}
