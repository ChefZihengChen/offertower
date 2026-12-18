"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { SponsorTag } from "@/app/search/SponsorTag";
import { JobDetail } from "@/components/JobDetail";
import { useAddGuard } from "@/components/AddGuard";
import { JobButtonsView } from "@/components/JobButtons";
import { GoalNote, QuotaLine } from "@/components/Quota";
import { StageLine } from "@/components/StageLine";
import { StepLink } from "@/components/StepLink";
import { companyWord, realCompany } from "@/components/company";
import { costLine, starting, whyNotMade, type NextStep } from "@/components/stage-text";
import { SampleBanner, SampleTag } from "@/components/TailorAll";
import { btn, focusRing, tag } from "@/components/ui";
import { placed, press, useJob, useLive, useLiveQuota, type Job } from "@/components/useStages";
import { pick, tFor, type Locale } from "@/lib/i18n";
import { errorText, pay, send, SKIP_REASONS, sponsorKey, type SponsorJob } from "@/lib/labels";
import { Place } from "@/components/Place";
import type { CardRow } from "@/lib/cards";
import type { Auto, Stage } from "@/lib/queue";
import type { Quota } from "@/lib/types";
import { cardKey } from "./card-keys";

// The first of the user's target places (states, or "remote") this job is in: shown first in the job's place.
const preferFor = (j: { states?: string[] | null; workplace?: string | null }, targets: string[]) =>
  targets.find((s) => (s === "remote" ? j.workplace === "remote" : (j.states ?? []).includes(s)));

type View = "list" | "swipe";
/** The one message on the page when a request did not go through, what "try again" does, and where else to go. */
type Fail = { text: string; retry?: () => void; links?: Exclude<NextStep, "retry">[] };
/** The last thing done in the deck: named in the line above it, with its own Undo. */
type Last = { card: CardRow; did: "save" | "tailor" | "skip" };

/** The card with its job's sponsorship status as shown (lib/labels.ts sponsorKey): the job's full view reads the
 *  status from the job, and must not show a positive badge on a job limited to citizens or needing a clearance. */
type ShownJob = NonNullable<CardRow["job"]> & SponsorJob;
const shown = (c: CardRow): CardRow => (c.job ? { ...c, job: { ...c.job, sponsor_status: sponsorKey(c.job as ShownJob) ?? c.job.sponsor_status } } : c);

// Usage events are for our own numbers: when one is lost the user has lost nothing, so it is the one request on
// this page that may fail without a message.
const track = (body: unknown) => { void send("/api/events", body); };

const matchedOf = (c: CardRow) => ((c.score_parts as { matched_skills?: string[] } | null)?.matched_skills ?? []);
const insufficientOf = (c: CardRow) => !!(c.score_parts as { insufficient?: boolean } | null)?.insufficient;
const companyOf = (c: CardRow) => realCompany(c.job?.company ?? c.custom?.company);
const titleOf = (c: CardRow) => c.job?.title ?? c.custom?.title ?? "";
const nameOf = (c: CardRow) => companyOf(c) || titleOf(c);
const isSample = (c: CardRow) => c.job?.ats === "sample";
const jobFor = (c: CardRow): Job => ({ cardId: c.id, jobKey: c.job_key, stage: c.stage, auto: c.auto, saved: c.decision === "saved" || !!c.saved_at, made: c.ai === "review", company: companyOf(c), title: titleOf(c) });

export function TodayView({ locale, initial, decided: decided0, initialView, local, fedToday, quota: quota0, rows, ai, refresh, targets = [] }: {
  refresh?: { auto: boolean; status: string | null; code?: string | null }; locale: Locale; initial: CardRow[]; decided: CardRow[]; initialView: View; local: boolean; fedToday: number; quota: Quota;
  /** where all of the user's jobs stand, and the name of the AI tool that does the writing: the line at the top right */
  rows: { stage: Stage | null; auto: Auto | null }[]; ai: string | null;
  /** the user's target places (profile), so a job's place lists the one they want first */
  targets?: string[];
}) {
  const t = tFor(locale);
  const router = useRouter();
  const [view, setView] = useState<View>(initialView);
  // Every job of today that was open when the page opened, in that order. A job stays here after "save" or "tailor": in the
  // list its row stays where it is; the deck shows only the ones nothing was decided about. Only "not a fit" takes one out.
  const [cards, setCards] = useState(() => initial.map(shown));
  const [decided, setDecided] = useState(decided0);
  const [last, setLast] = useState<Last[]>([]);
  // The card just passed on and where it stood in the list, so "why not?" can be asked in its place.
  const [reasonFor, setReasonFor] = useState<{ card: CardRow; at: number } | null>(null);
  const [fail, setFail] = useState<Fail | null>(null);
  const [adding, setAdding] = useState(false);   // the deck waits for the answer to "tailor"
  const quota = useLiveQuota(quota0);
  const live = useLive();
  const { guard, dialog } = useAddGuard(locale);
  const closeReasons = useCallback(() => setReasonFor(null), []);

  const stageOf = (c: CardRow) => live.rows.find((r) => r.id === c.id)?.stage ?? null;
  const left = cards.filter((c) => !stageOf(c));
  const handled = cards.filter((c) => stageOf(c));

  async function rememberView(v: View) {
    const r = await send("/api/profile", { pref_view: v });
    if (!r.ok) setFail({
      text: t("已经切换了，但没能记住这个选择，下次打开还是原来的样子。", "The view is switched, but the choice could not be saved, so next time the page opens the old way.") + " " + errorText(locale, r.code),
      retry: () => rememberView(v),
    });
  }
  function switchView(v: View) {
    setView(v);
    setFail(null);
    setReasonFor(null);
    void rememberView(v);
    track({ kind: "view_switch", view: v });
  }

  const order = (cs: CardRow[]) => {
    const at = (c: CardRow) => initial.findIndex((x) => x.id === c.id);   // -1 (passed on before this page opened): on top
    return [...cs].sort((a, b) => at(a) - at(b));
  };
  const did = (x: Last) => setLast((l) => [x, ...l.filter((y) => y.card.id !== x.card.id)].slice(0, 20));
  const forget = (c: CardRow) => setLast((l) => l.filter((y) => y.card.id !== c.id));

  async function skip(c: CardRow) {
    setFail(null);
    const at = Math.max(0, (view === "list" ? cards : left).findIndex((x) => x.id === c.id));
    const wasSaved = stageOf(c) === "saved";
    setCards((cs) => cs.filter((x) => x.id !== c.id));
    setDecided((d) => [{ ...c, decision: "skip", skip_reasons: [] }, ...d]);
    did({ card: c, did: "skip" });
    setReasonFor({ card: c, at });
    const r = await press({ cardId: c.id }, "skip", { view });
    if (r.ok) return;
    // Not saved: the card comes back, undecided as before.
    if (wasSaved) placed({ cardId: c.id }, { stage: "saved", auto: null });
    setDecided((d) => d.filter((x) => x.id !== c.id));
    forget(c);
    setCards((cs) => order([c, ...cs.filter((x) => x.id !== c.id)]));
    setReasonFor((x) => (x?.card.id === c.id ? null : x));
    setFail({ text: t("「不合适」没有保存，卡片放回来了。", "\"Not a fit\" was not saved, so the card is back.") + " " + errorText(locale, r.code), retry: () => void skip(c) });
  }
  async function unskip(c: CardRow) {
    const was = decided.find((x) => x.id === c.id);
    setFail(null);
    forget(c);
    setReasonFor(null);
    setDecided((d) => d.filter((x) => x.id !== c.id));
    setCards((cs) => order([{ ...c, decision: "pending", skip_reasons: [] }, ...cs.filter((x) => x.id !== c.id)]));
    // finished materials are there: back to "Ready to apply" with them, nothing is written again
    const r = await press({ cardId: c.id }, c.ai === "review" ? "restore" : "undo", { view });
    if (r.ok) return;
    setCards((cs) => cs.filter((x) => x.id !== c.id));
    if (was) setDecided((d) => [was, ...d.filter((x) => x.id !== c.id)]);
    setFail({ text: t("没能撤销，这个岗位还是原来的决定。", "The undo did not go through, so the job keeps its earlier decision.") + " " + errorText(locale, r.code), retry: () => void unskip(c) });
  }

  /** The deck's "save": the card leaves at once. (In the list the row's own buttons do all this: useJob.) */
  async function save(c: CardRow) {
    setFail(null);
    setReasonFor(null);
    placed({ cardId: c.id }, { stage: "saved", auto: null });
    did({ card: c, did: "save" });
    const r = await press({ cardId: c.id }, "save", { view });
    if (r.ok) return;
    placed({ cardId: c.id }, { stage: null, auto: null });
    forget(c);
    if (r.code === "job_closed") return gone(c);
    setFail({ text: t("没能收藏，卡片放回来了。", "It was not saved, so the card is back.") + " " + errorText(locale, r.code), retry: () => void save(c) });
  }
  /** The deck's "tailor": it uses the user's AI plan, so the card leaves only once the server has said yes. */
  async function tailor(c: CardRow) {
    if (adding) return;
    setFail(null);
    const again = c.ai === "review";   // its materials are finished already: only put back on the list
    let force = false;
    if (!again) {
      const g = await guard(quota);
      if (!g) { track({ kind: "quota_block", cardId: c.id, view }); return; }
      force = g.force;
    }
    setAdding(true);
    let r = await press({ cardId: c.id }, again ? "restore" : "tailor", { view, ...(force ? { force } : {}) });
    if (!r.ok && r.status === 429) {   // full since the page was drawn (another tab): asked now
      const g = await guard((r.data?.quota as Quota | undefined) ?? { ...quota, queued: quota.limit });
      if (!g) { setAdding(false); return; }
      r = await press({ cardId: c.id }, "tailor", { view, force: true });
    }
    setAdding(false);
    if (r.ok) { setReasonFor(null); did({ card: c, did: "tailor" }); return; }
    if (r.code === "job_closed") return gone(c);
    const why = whyNotMade(t, r.code);
    setFail({ text: why?.text ?? t("没能开始定制。", "Tailoring did not start.") + " " + errorText(locale, r.code), retry: !why || why.next.includes("retry") ? () => void tailor(c) : undefined,
      links: why?.next.filter((n) => n !== "retry") });
  }
  /** It closed after it was picked: the card leaves for good, and the page says why. */
  function gone(c: CardRow) {
    setCards((cs) => cs.filter((x) => x.id !== c.id));
    setFail({ text: `${[companyOf(c), titleOf(c)].filter(Boolean).join(" · ")}${t("：", ": ")}${errorText(locale, "job_closed")}` });
  }
  /** Take back the last thing done in the deck. */
  async function undoLast() {
    const x = last[0];
    if (!x) return;
    if (x.did === "skip") return unskip(x.card);
    setFail(null);
    forget(x.card);
    const was = live.rows.find((r) => r.id === x.card.id);
    placed({ cardId: x.card.id }, { stage: null, auto: null });
    const r = await press({ cardId: x.card.id }, x.did === "save" ? "unsave" : x.card.ai === "review" ? "remove" : "undo", { view });
    if (r.ok) return;
    if (was) placed({ cardId: x.card.id }, was);
    did(x);
    setFail({ text: t("没能撤销，这个岗位还是原来的决定。", "The undo did not go through, so the job keeps its earlier decision.") + " " + errorText(locale, r.code), retry: () => void undoLast() });
  }

  const reviewed = decided.length + handled.length;
  const hasSample = cards.some(isSample);
  const sheet = reasonFor && (
    <ReasonSheet key={reasonFor.card.id} locale={locale} card={reasonFor.card} view={view} onClose={closeReasons} onUndo={() => void unskip(reasonFor.card)}
      onSaved={(id, reasons) => setDecided((d) => d.map((x) => (x.id === id ? { ...x, skip_reasons: reasons } : x)))} />
  );

  // Where the message stands depends on the view: over the top of the deck (so the buttons stay on screen), or
  // above the list, staying in sight under the header while the list scrolls.
  const notice = fail && (
    <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900 shadow-md">
      <p>{fail.text}</p>
      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
        {fail.links?.map((x) => <StepLink key={x.href} to={x} look={btn.secondarySm} />)}
        {fail.retry && <button type="button" onClick={() => { const again = fail.retry!; setFail(null); again(); }} className={btn.secondarySm}>{t("再试一次", "Try again")}</button>}
        <button type="button" onClick={() => setFail(null)} className={`min-h-10 sm:min-h-8 ${btn.text}`}>{t("知道了", "Dismiss")}</button>
      </div>
    </div>
  );
  const swiping = view === "swipe" && left.length > 0;
  const before = view === "swipe" ? [...handled.map((c) => ({ ...c, stage: stageOf(c) })), ...decided] : decided;

  return (
    <div>
      {/* no pull upwards: the line about the job library (RefreshNote, the big-company jobs' progress) stands right above */}
      <p className="mb-2 text-sm text-slate-600 sm:mb-3">
        {t(`今天推了 ${fedToday} 个，看过 ${reviewed} 个`, `${fedToday} today, ${reviewed} reviewed`)}
        <span className="mx-1.5 text-slate-400" aria-hidden>·</span>
        <QuotaLine locale={locale} quota={quota} />
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 sm:mb-4">
        <div className="inline-flex rounded-md border border-slate-300 p-0.5 text-sm" role="group" aria-label={t("怎么看", "How to look at them")}>
          {(["swipe", "list"] as View[]).map((v) => (
            <button key={v} type="button" onClick={() => switchView(v)} aria-pressed={view === v}
              className={`min-h-9 rounded px-3 py-1 sm:min-h-0 ${focusRing} ${view === v ? "bg-slate-200 font-medium text-slate-900" : "text-slate-600 hover:bg-slate-100"}`}>
              {v === "swipe" ? t("滑卡片", "Swipe") : t("列表", "List")}
            </button>
          ))}
        </div>
        <StageLine locale={locale} rows={rows} ai={ai} className="sm:ml-auto" />
      </div>
      {left.some((c) => !isSample(c)) && <p data-cost className="mb-3 text-sm text-slate-600">{costLine(t, ai)}</p>}

      <GoalNote locale={locale} quota={quota} className="mb-3" />
      {hasSample && <SampleBanner locale={locale} auto={!!refresh?.auto} status={refresh?.status ?? null} code={refresh?.code ?? null} />}
      {dialog}

      {notice && !swiping && <div className="sticky top-2 z-10 mb-3 md:top-16">{notice}</div>}

      {swiping ? (
        <SwipeDeck locale={locale} cards={left} last={last[0] ?? null} adding={adding} sheet={sheet} notice={notice}
          onSkip={(c) => void skip(c)} onSave={(c) => void save(c)} onTailor={(c) => void tailor(c)} onUndo={() => void undoLast()} />
      ) : view === "list" && cards.length > 0 ? (
        <ListView locale={locale} cards={cards} quota={quota} onSkip={(c) => void skip(c)} sheet={sheet} sheetAt={reasonFor?.at ?? 0} targets={targets} />
      ) : null}
      {/* under the list, so that no row moves when the last one is decided */}
      {left.length === 0 && <Done locale={locale} stages={[...cards.map(stageOf), ...decided.map((c) => c.stage)]} local={local} onRefresh={() => router.refresh()} />}

      {before.length > 0 && (
        <details className="mt-8 rounded-lg border border-slate-200">
          <summary className={`min-h-10 cursor-pointer px-4 py-2 text-sm text-slate-600 ${focusRing} rounded-lg`}>{t(`今天已处理的 ${before.length} 个`, `${before.length} decided today`)}</summary>
          <ul className="divide-y divide-slate-100">
            {before.map((c) => <DecidedRow key={c.id} locale={locale} card={c} quota={quota} onUnskip={() => void unskip(c)} />)}
          </ul>
        </details>
      )}

      {/* the last card was passed on: there is no deck or list left to hold the question, so it stands here */}
      {!swiping && sheet && !(view === "list" && cards.length > 0) && <div className="mx-auto mt-4 max-w-md">{sheet}</div>}
    </div>
  );
}

/** One job under "decided today": passed on, with its reasons and Undo; or where it stands now, with the same buttons as
 *  everywhere, so an AI at work can be stopped from here too. */
function DecidedRow({ locale, card: c, quota, onUnskip }: { locale: Locale; card: CardRow; quota: Quota; onUnskip: () => void }) {
  const t = tFor(locale);
  const job = jobFor(c);
  const s = useJob(job, { locale, quota, view: "list" });
  const passed = c.decision === "skip";
  return (
    <li className="flex flex-col gap-2 px-4 py-2.5 text-sm sm:flex-row sm:items-center sm:gap-4">
      <span className="min-w-0 flex-1 break-words">{isSample(c) && <SampleTag locale={locale} className="mr-1.5" />}<b className="font-medium">{companyWord(t, companyOf(c))}</b> · {titleOf(c)}</span>
      {passed ? (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={tag.neutral}>{t("不合适", "Not a fit")}</span>
          {c.skip_reasons?.length > 0 && <span className="text-xs text-slate-600">{c.skip_reasons.map((r) => SKIP_REASONS[r]?.[locale]).join(t("、", ", "))}</span>}
          <button type="button" onClick={onUnskip} aria-label={t(`撤销：${nameOf(c)}`, `Undo: ${nameOf(c)}`)} className={`min-h-10 sm:min-h-8 ${btn.text}`}>{t("撤销", "Undo")}</button>
        </span>
      ) : <JobButtonsView locale={locale} job={job} s={s} sample={isSample(c)} tone="secondary" />}
    </li>
  );
}

function Done({ locale, stages, local, onRefresh }: { locale: Locale; stages: (Stage | null)[]; local: boolean; onRefresh: () => void }) {
  const t = tFor(locale);
  const going = stages.some((s) => s === "tailoring" || s === "paused" || s === "ready" || s === "failed");
  const saved = stages.some((s) => s === "saved" || s === "idle");
  return (
    <div data-done className="mt-4 rounded-lg border border-slate-200 px-6 py-8 text-center">
      <p className="text-base font-semibold">{t("今天的都看完了", "You are through today's jobs")}</p>
      <p className="mt-1 text-sm text-slate-600">
        {going ? t("点过【定制材料】的，写好后都在「等待投递」里。", "The ones you are tailoring show up in Ready to apply when they are done.")
          : saved ? t("收藏的都在收藏夹里，想好了再定制。明天早上会有新的一批。", "The ones you saved are in Saved jobs. A new batch comes tomorrow morning.")
          : t("明天早上会有新的一批。", "A new batch comes tomorrow morning.")}
      </p>
      <div className="mt-4 flex flex-wrap justify-center gap-3">
        {going ? <Link href="/apply" className={btn.primary}>{t("去等待投递", "Go to Ready to apply")}</Link>
          : saved && <Link href="/saved" className={btn.primary}>{t("去收藏夹", "Go to Saved jobs")}</Link>}
        <Link href="/search" className={going || saved ? btn.secondary : btn.primary}>{t("再搜搜别的", "Search for more")}</Link>
      </div>
      {local && <button type="button" onClick={onRefresh} className={`mt-4 min-h-10 text-sm sm:min-h-0 ${btn.text}`}>{t("刷新", "Refresh")}</button>}
    </div>
  );
}

// ---------------------------------------------------------------- swipe

// Room under the deck for the three buttons with their labels, and the least a card may shrink to. The least is what
// a 360x640 phone has left while "why not?" stands above the deck: the score, the reason and the job title still fit.
const UNDER_DECK = 104;
const DECK_MIN = 150;
const DECK_MAX = 640;

/** One job at a time. Left is "not a fit", right is "save": both are free and can be taken back. "Tailor" uses the user's AI
 *  plan, so it is a button in the middle (or the T key) and no swipe ever starts it. */
function SwipeDeck({ locale, cards, last, adding, onSkip, onSave, onTailor, onUndo, sheet, notice }: {
  locale: Locale; cards: CardRow[]; last: Last | null; adding: boolean;
  onSkip: (c: CardRow) => void; onSave: (c: CardRow) => void; onTailor: (c: CardRow) => void; onUndo: () => void;
  sheet: React.ReactNode; notice: React.ReactNode;
}) {
  const t = tFor(locale);
  const top = cards[0];
  const next = cards[1];
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState<0 | 1 | -1>(0);
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; y: number; lock: "h" | "v" | null; id: number } | null>(null);
  const deck = useRef<HTMLDivElement>(null);

  // The deck takes exactly the height left on the screen between what stands above it (two header rows on a phone,
  // the counts, a limit note, "why not?" after a pass) and the buttons, so the buttons are always on screen without
  // scrolling and stay where they were when "why not?" comes and goes (P1-11). Measured after every render because any of those can appear or wrap; it writes the style
  // directly, so it costs no extra render.
  useLayoutEffect(() => {
    const fit = () => {
      const el = deck.current;
      if (!el) return;
      const topInPage = el.getBoundingClientRect().top + window.scrollY;
      el.style.height = `${Math.round(Math.max(DECK_MIN, Math.min(DECK_MAX, window.innerHeight - topInPage - UNDER_DECK)))}px`;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  });

  const commit = useCallback((dir: 1 | -1) => {
    if (!top || leaving || adding) return;
    const go = () => { (dir === 1 ? onSave : onSkip)(top); setDx(0); setLeaving(0); };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return go();
    setLeaving(dir);
    setDx(dir * window.innerWidth);
    window.setTimeout(go, 180);
  }, [top, leaving, adding, onSave, onSkip]);

  const sample = !!top && isSample(top);
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      // which key means what, and when none does (a dialog open, typing, the browser's own shortcut): card-keys.ts
      const canUndo = !!last && !leaving && !adding;
      const what = cardKey(e, canUndo);   // nothing while a dialog is open
      if (what === "want") commit(1);     // right: the job is kept (saved)
      else if (what === "skip") commit(-1);
      else if (what === "tailor") { if (top && !sample && !leaving && !e.repeat) onTailor(top); }
      else if (what === "undo") onUndo();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [commit, onUndo, onTailor, last, top, sample, leaving, adding]);

  const topId = top?.id;
  useEffect(() => {
    if (topId != null) track({ kind: "open_card", cardId: topId, view: "swipe" });
  }, [topId]);

  if (!top) return null;
  const onDown = (e: React.PointerEvent) => { start.current = { x: e.clientX, y: e.clientY, lock: null, id: e.pointerId }; };
  const onMove = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s || leaving || adding) return;
    const mx = e.clientX - s.x, my = e.clientY - s.y;
    if (!s.lock && Math.abs(mx) + Math.abs(my) > 8) {
      s.lock = Math.abs(mx) > Math.abs(my) ? "h" : "v";
      if (s.lock === "h") { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); setDragging(true); }
    }
    if (s.lock === "h") setDx(mx);
  };
  const onUp = () => {
    const s = start.current;
    start.current = null;
    setDragging(false);
    if (s?.lock !== "h") return;
    if (Math.abs(dx) > 110) commit(dx > 0 ? 1 : -1);
    else setDx(0);
  };
  const tilt = Math.max(-12, Math.min(12, dx / 20));
  const hint = dx > 40 ? "save" : dx < -40 ? "skip" : null;
  const lastName = last && nameOf(last.card);
  const round = "grid h-14 w-14 place-items-center rounded-full border border-slate-300 bg-white text-2xl shadow-sm";
  const side = `flex w-20 flex-col items-center gap-1 rounded-md ${focusRing}`;

  return (
    <div className="mx-auto max-w-md select-none">
      {/* "why not?" about the card that just left stands above the deck, in the page: it covers neither the next card
          nor the buttons, names the job it asks about and carries its own Undo (P1-11). Otherwise the line names the last
          thing done, which is what Undo takes back. */}
      {sheet ? <div className="mb-2">{sheet}</div> : last ? (
        <p data-deck-last className="mb-2 flex items-baseline justify-center gap-1 text-sm text-slate-600">
          <span role="status" className="min-w-0 truncate">{last.did === "save" ? t(`已收藏「${lastName}」`, `Saved ${lastName}`) : last.did === "tailor" ? t(`正在定制「${lastName}」`, `Tailoring for ${lastName}`) : t(`「${lastName}」不合适`, `${lastName}: not a fit`)}</span>
          <span aria-hidden>·</span>
          <button type="button" onClick={onUndo} className={`shrink-0 ${btn.text}`}>{t("撤销", "Undo")}</button>
        </p>
      ) : <p className="mb-2 text-center text-xs text-slate-500">{t(`还剩 ${cards.length} 个 · 卡片里可以上下滑动，看完整信息`, `${cards.length} left · scroll inside the card to read everything`)}</p>}
      <div ref={deck} className="relative h-[52dvh]">
        {next && (
          <div className="pointer-events-none absolute inset-0 translate-y-2 scale-[0.97] overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" aria-hidden>
            <div className="p-5 opacity-60"><JobDetail job={next.job} custom={next.custom} score={next.score} reason={next.reason} locale={locale} compact /></div>
          </div>
        )}
        <div
          key={top.id} data-deck-card
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}
          style={{ transform: `translateX(${dx}px) rotate(${tilt}deg)`, transition: dragging ? "none" : "transform 180ms ease-out", touchAction: "pan-y" }}
          className="absolute inset-0 overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-5 shadow-md"
        >
          {hint && (
            <div aria-hidden className={`pointer-events-none absolute top-4 z-10 rounded-md border-2 bg-white px-2 py-0.5 text-sm font-bold ${hint === "save" ? "left-4 border-amber-600 text-amber-700" : "right-4 border-slate-500 text-slate-600"}`}>
              {hint === "save" ? t("收藏", "SAVE") : t("不合适", "NOT A FIT")}
            </div>
          )}
          <JobDetail job={top.job} custom={top.custom} score={top.score} reason={top.reason} matched={matchedOf(top)} locale={locale} insufficient={insufficientOf(top)} />
        </div>
        {/* a request that failed: said over the top of the card that came back, so nothing below moves off screen */}
        {notice && <div className="absolute inset-x-2 top-2 z-10">{notice}</div>}
      </div>
      {/* the buttons say what they do: a first-time user cannot be expected to guess what ✕ and ★ mean */}
      <div data-deck-buttons className="mt-3 flex items-start justify-between gap-2 px-1 text-xs text-slate-600">
        <button type="button" onClick={() => commit(-1)} className={side}>
          <span aria-hidden className={`${round} text-slate-600`}>✕</span>
          {t("不合适", "Not a fit")}
        </button>
        <span className="flex h-14 min-w-0 flex-1 items-center justify-center">
          {sample ? <span data-stage="sample" className="text-sm text-slate-600">{t("样例，不定制", "Sample, not tailored")}</span>
            : <button type="button" data-tailor disabled={adding} aria-busy={adding} onClick={() => onTailor(top)} className={`${btn.primary} min-h-12 w-full max-w-48`}>
                {adding ? starting(t) : top.ai === "review" ? t("放回等待投递", "Back to Ready to apply") : t("定制材料", "Tailor materials")}
              </button>}
        </span>
        <button type="button" data-save onClick={() => commit(1)} className={side}>
          <span aria-hidden className={`${round} text-amber-600`}>★</span>
          {t("收藏", "Save")}
        </button>
      </div>
      <p className="mt-2 hidden text-center text-xs text-slate-500 md:block">{t("也可以左右拖动卡片。键盘：← 不合适，→ 收藏，T 定制材料，Z 撤销", "You can also drag the card left or right. Keys: ← not a fit, → save, T tailor, Z undo")}</p>
    </div>
  );
}

// How long "why not?" stays when it is left alone (P1-12). Every tap on a reason starts the wait again.
const REASON_MS = 4000;

/** The optional "why not?" after a pass. It is part of the page, never a layer over a card or the buttons. Its first
 *  line is the job it is about, marked as passed on, with an Undo for exactly that job; the question comes under it.
 *  It leaves by itself: after four quiet seconds, or as soon as the user does the next thing (the parent drops it). */
function ReasonSheet({ locale, card, view, onClose, onUndo, onSaved }: {
  locale: Locale; card: CardRow; view: View; onClose: () => void; onUndo: () => void; onSaved: (id: number, r: string[]) => void;
}) {
  const t = tFor(locale);
  const [sel, setSel] = useState<string[]>([]);
  const [err, setErr] = useState("");
  useEffect(() => {
    if (err) return; // a message that the reason was not saved must stay until it has been read
    const id = window.setTimeout(onClose, REASON_MS);
    return () => window.clearTimeout(id);
  }, [sel, err, onClose]);
  async function toggle(k: string) {
    const before = sel;
    const nx = sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k];
    setSel(nx);
    setErr("");
    onSaved(card.id, nx);
    const r = await send(`/api/cards/${card.id}`, { action: "reasons", reasons: nx, view });
    if (r.ok) return;
    setSel(before);
    onSaved(card.id, before);
    setErr(t("这个原因没有保存。", "This reason was not saved.") + " " + errorText(locale, r.code));
  }
  const job = [companyOf(card), titleOf(card)].filter(Boolean).join(" · ");
  return (
    <div data-reason-sheet className="rounded-xl border border-slate-300 bg-slate-50 px-3 pb-2.5 pt-2 text-left">
      <div className="flex items-center gap-2">
        <p data-reason-job className="min-w-0 flex-1 truncate text-sm text-slate-900">
          <span className="mr-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-700">{t("已标为不合适", "Passed")}</span>
          <span className="font-medium">{job}</span>
        </p>
        <button type="button" onClick={onUndo} className={`shrink-0 ${btn.secondarySm}`}>{t("撤销", "Undo")}</button>
      </div>
      <div className="mt-1.5 flex items-baseline gap-2 text-xs text-slate-600">
        <span className="min-w-0 flex-1">{t("为什么不合适？可以不选。", "Why is it not a fit? You may skip this.")}</span>
        <button type="button" onClick={onClose} className="shrink-0 underline">{t("关闭", "Close")}</button>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {Object.entries(SKIP_REASONS).map(([k, v]) => (
          <button key={k} type="button" onClick={() => toggle(k)} aria-pressed={sel.includes(k)}
            className={`rounded-full border px-2.5 py-1 text-[13px] leading-5 ${focusRing} ${sel.includes(k) ? "border-slate-700 bg-slate-700 text-white" : "border-slate-300 bg-white text-slate-700"}`}>
            {v[locale]}
          </button>
        ))}
      </div>
      {err && <p role="alert" className="mt-2 text-sm text-rose-700">{err}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- list

function ListView({ locale, cards, quota, onSkip, sheet, sheetAt, targets }: {
  locale: Locale; cards: CardRow[]; quota: Quota; onSkip: (c: CardRow) => void; sheet: React.ReactNode; sheetAt: number; targets: string[];
}) {
  const [open, setOpen] = useState<number | null>(null);
  // "why not?" stands in the row the job just left, so it covers no other row's buttons
  const at = Math.min(sheetAt, cards.length);
  return (
    <ul className="space-y-3">
      {cards.map((c, i) => (
        <Fragment key={c.id}>
          {sheet && i === at && <li>{sheet}</li>}
          <ListRow locale={locale} card={c} quota={quota} targets={targets} open={open === c.id} onSkip={() => onSkip(c)} onOpen={() => {
            setOpen(open === c.id ? null : c.id);
            if (open !== c.id) track({ kind: "open_card", cardId: c.id, view: "list" });
          }} />
        </Fragment>
      ))}
      {sheet && at >= cards.length && <li>{sheet}</li>}
    </ul>
  );
}

function ListRow({ locale, card: c, quota, targets, open, onOpen, onSkip }: { locale: Locale; card: CardRow; quota: Quota; targets: string[]; open: boolean; onOpen: () => void; onSkip: () => void }) {
  const t = tFor(locale);
  const job = jobFor(c);
  const s = useJob(job, { locale, quota, view: "list" });
  const j = c.job;
  const undecided = !s.stage || s.stage === "saved" || s.stage === "idle";
  return (
    <li data-job-row={c.id} className="rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
        <button type="button" aria-expanded={open} className={`min-w-0 flex-1 rounded-sm text-left ${focusRing}`} onClick={onOpen}>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            {c.score != null && <span className="text-lg font-semibold text-blue-700">{c.score}</span>}
            {insufficientOf(c) && <span className="text-xs text-slate-500">{t("匹配分：信息不足", "Match: not enough info")}</span>}
            <span className="font-medium">{companyWord(t, companyOf(c))}</span>
            {isSample(c) && <SampleTag locale={locale} />}
            <span className="text-slate-800">{titleOf(c)}</span>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600">
            {j && <span>{pay(locale, j.salary_min, j.salary_max, j.salary_period) || t("未写薪资", "Pay not stated")}</span>}
            {j ? <Place job={j} locale={locale} prefer={preferFor(j, targets)} className="max-w-xs truncate" />
              : c.custom?.location ? <Place job={{ board_location: c.custom.location }} locale={locale} className="max-w-xs truncate" /> : null}
            <SponsorTag job={(j as ShownJob | null) ?? c.custom} locale={locale} />
          </div>
          {c.reason && <p className="mt-1.5 text-sm text-blue-900">{pick(locale, c.reason)}</p>}
          <span className="mt-1 inline-block text-xs text-slate-600">{open ? t("收起", "Less") : t("展开全部信息", "Show everything")}</span>
        </button>
        {/* from 640px: "not a fit" first, then the two buttons. Narrower: the two buttons side by side, "not a fit" under them. */}
        <div className="flex shrink-0 flex-col items-stretch gap-x-4 gap-y-1 sm:max-w-sm sm:flex-row-reverse sm:items-start">
          <JobButtonsView locale={locale} job={job} s={s} sample={isSample(c)} />
          {undecided && <button type="button" onClick={onSkip} aria-label={t(`不合适：${nameOf(c)}`, `Not a fit: ${nameOf(c)}`)} className={`min-h-10 self-start whitespace-nowrap text-sm sm:min-h-8 ${btn.text}`}>{t("不合适", "Not a fit")}</button>}
        </div>
      </div>
      {open && (
        <div className="border-t border-slate-100 p-4">
          <JobDetail job={c.job} custom={c.custom} score={c.score} reason={c.reason} matched={matchedOf(c)} locale={locale} insufficient={insufficientOf(c)} />
        </div>
      )}
    </li>
  );
}
