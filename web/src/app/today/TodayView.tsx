"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { SponsorTag } from "@/app/search/SponsorTag";
import { JobDetail } from "@/components/JobDetail";
import { useAddGuard } from "@/components/AddGuard";
import { GoalNote, QuotaLine } from "@/components/Quota";
import { SampleBanner, SampleTag, TailorAll } from "@/components/TailorAll";
import { pick, tFor, type Locale } from "@/lib/i18n";
import { errorText, pay, send, SKIP_REASONS, sponsorKey, type SponsorJob } from "@/lib/labels";
import { Place } from "@/components/Place";
import { SayPick } from "@/components/SayPick";
import type { CardView, Quota } from "@/lib/types";

// The first of the user's target places (states, or "remote") this job is in: shown first in the job's place.
const preferFor = (j: { states?: string[] | null; workplace?: string | null }, targets: string[]) =>
  targets.find((s) => (s === "remote" ? j.workplace === "remote" : (j.states ?? []).includes(s)));

type View = "list" | "swipe";
type Answer = { quota?: Quota };
/** The one message on the page when a request did not go through, and what "try again" does. */
type Fail = { text: string; retry?: () => void };

/** The card with its job's sponsorship status as shown (lib/labels.ts sponsorKey): the job's full view reads the
 *  status from the job, and must not show a positive badge on a job limited to citizens or needing a clearance. */
type ShownJob = NonNullable<CardView["job"]> & SponsorJob;
const shown = (c: CardView): CardView => (c.job ? { ...c, job: { ...c.job, sponsor_status: sponsorKey(c.job as ShownJob) ?? c.job.sponsor_status } } : c);

// Usage events are for our own numbers: when one is lost the user has lost nothing, so it is the one request on
// this page that may fail without a message.
const track = (body: unknown) => { void send("/api/events", body); };

const matchedOf = (c: CardView) => ((c.score_parts as { matched_skills?: string[] } | null)?.matched_skills ?? []);
const insufficientOf = (c: CardView) => !!(c.score_parts as { insufficient?: boolean } | null)?.insufficient;

export function TodayView({ locale, initial, decided: decided0, initialView, local, fedToday, quota: quota0, waiting: waiting0, refresh, targets = [], canPick = false }: {
  /** the job table holds real jobs, so the user's AI has something to pick from */
  canPick?: boolean;
  refresh?: { auto: boolean; status: string | null; code?: string | null }; locale: Locale; initial: CardView[]; decided: CardView[]; initialView: View; local: boolean; fedToday: number; quota: Quota; waiting: number;
  /** the user's target places (profile), so a job's place lists the one they want first */
  targets?: string[];
}) {
  const t = tFor(locale);
  const router = useRouter();
  const [view, setView] = useState<View>(initialView);
  const [cards, setCards] = useState(() => initial.map(shown));
  const [decided, setDecided] = useState(decided0);
  const [history, setHistory] = useState<CardView[]>([]);
  // The card just passed on and where it stood in the list, so "why not?" can be asked in its place.
  const [reasonFor, setReasonFor] = useState<{ card: CardView; at: number } | null>(null);
  const [fail, setFail] = useState<Fail | null>(null);
  // The day's counter: counted at once on a want, then set from the server's answer, which is the truth. At the goal a
  // want asks first (components/AddGuard.tsx); it is never refused.
  const [quota, setQuota] = useState(quota0);
  const { guard, dialog } = useAddGuard(locale);
  const closeReasons = useCallback(() => setReasonFor(null), []);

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

  /** Put a card back on top, undecided: what the page shows must be what the server holds. */
  const putBack = (c: CardView) => {
    setDecided((d) => d.filter((x) => x.id !== c.id));
    setHistory((h) => h.filter((x) => x.id !== c.id));
    setCards((cs) => [c, ...cs.filter((x) => x.id !== c.id)]);
    setReasonFor((r) => (r?.card.id === c.id ? null : r));
  };

  const decide = async (c: CardView, dir: "want" | "skip") => {
    let force = false;
    if (dir === "want") {
      const g = await guard(quota);
      if (!g) { track({ kind: "quota_block", cardId: c.id, view }); return; }
      force = g.force;
    }
    setFail(null);
    if (dir === "want") setQuota((q) => ({ ...q, used: q.used + 1, left: Math.max(0, q.left - 1), queued: q.queued + 1 }));
    const at = cards.findIndex((x) => x.id === c.id);
    setCards((cs) => cs.filter((x) => x.id !== c.id));
    setDecided((d) => [{ ...c, decision: dir, prep: dir === "want" && c.prep === "none" ? "running" : c.prep }, ...d]);
    setHistory((h) => [c, ...h].slice(0, 20));
    setReasonFor(dir === "skip" ? { card: c, at: Math.max(0, at) } : null);
    setSettling((n) => n + 1);
    void send<Answer>(`/api/cards/${c.id}`, { action: dir, view, ...(force ? { force: true } : {}) }).finally(settle).then((r) => {
      if (r.ok) { if (r.data.quota) setQuota(r.data.quota); return; }
      const q = r.data?.quota as Quota | undefined;
      if (q) setQuota(q);
      else if (dir === "want") setQuota((x) => ({ ...x, used: Math.max(0, x.used - 1), left: x.left + 1, queued: Math.max(0, x.queued - 1) }));
      if (r.code === "job_closed") {
        // The job closed after it was picked: the card leaves for good (it is not wanted, not passed on, and there is
        // nothing to try again), and the page says why. The place in today's limit was never taken.
        setDecided((d) => d.filter((x) => x.id !== c.id));
        setHistory((h) => h.filter((x) => x.id !== c.id));
        setFail({ text: `${c.job?.company ?? c.custom?.company ?? ""} · ${c.job?.title ?? c.custom?.title ?? ""}${t("：", ": ")}${errorText(locale, "job_closed")}` });
        return;
      }
      // Not saved: the card comes back. A full limit (used up in another tab) explains itself through the limit
      // note; anything else gets the one message with a retry.
      putBack(c);
      if (r.status !== 429) setFail({
        text: (dir === "want" ? t("「想投」没有保存，卡片放回来了。", "\"Want\" was not saved, so the card is back.") : t("「不合适」没有保存，卡片放回来了。", "\"Not a fit\" was not saved, so the card is back.")) + " " + errorText(locale, r.code),
        retry: () => decide(c, dir),
      });
    });
  };

  const undo = (c?: CardView) => {
    const target = c ?? history[0];
    if (!target) return;
    const was = decided.find((x) => x.id === target.id);
    setFail(null);
    setHistory((h) => h.filter((x) => x.id !== target.id));
    setDecided((d) => d.filter((x) => x.id !== target.id));
    setCards((cs) => [{ ...target, decision: "pending", skip_reasons: [] }, ...cs.filter((x) => x.id !== target.id)]);
    setReasonFor(null);
    setSettling((n) => n + 1);
    void send<Answer>(`/api/cards/${target.id}`, { action: "undo", view }).finally(settle).then((r) => {
      if (r.ok) { if (r.data.quota) setQuota(r.data.quota); return; }
      // Not undone: the card goes back to where it was, with the decision the server still holds.
      setCards((cs) => cs.filter((x) => x.id !== target.id));
      if (was) setDecided((d) => [was, ...d.filter((x) => x.id !== target.id)]);
      setHistory((h) => [target, ...h.filter((x) => x.id !== target.id)].slice(0, 20));
      setFail({ text: t("没能撤销，这个岗位还是原来的决定。", "The undo did not go through, so the job keeps its earlier decision.") + " " + errorText(locale, r.code), retry: () => undo(target) });
    });
  };

  const wanted = decided.filter((d) => d.decision === "want").length;
  // The box says how many wanted jobs still wait for the AI: the one count the server gives everywhere (all wanted jobs
  // with no passed AI pack, not applied; pasted ones too). After a change it is hidden until the server has answered,
  // so it never shows a number that was only guessed here.
  const [waiting, setWaiting] = useState(waiting0);
  const [settling, setSettling] = useState(0);
  const askWaiting = useCallback(async () => {
    try {
      const r = await fetch("/api/apply/status");
      const j = r.ok ? await r.json() : null;
      if (typeof j?.waiting === "number") setWaiting(j.waiting);
    } catch { /* offline for a moment: the next tick asks again */ }
  }, []);
  const settle = useCallback(() => { void askWaiting().finally(() => setSettling((n) => Math.max(0, n - 1))); }, [askWaiting]);
  useEffect(() => {
    const h = window.setInterval(() => { if (!document.hidden) void askWaiting(); }, 5000);
    return () => window.clearInterval(h);
  }, [askWaiting]);
  const hasSample = cards.some((c) => c.job?.ats === "sample");
  const sheet = reasonFor && (
    <ReasonSheet key={reasonFor.card.id} locale={locale} card={reasonFor.card} view={view} onClose={closeReasons} onUndo={() => undo(reasonFor.card)}
      onSaved={(id, reasons) => setDecided((d) => d.map((x) => (x.id === id ? { ...x, skip_reasons: reasons } : x)))} />
  );

  // Where the message stands depends on the view: over the top of the deck (so the buttons stay on screen), or
  // above the list, staying in sight under the header while the list scrolls.
  const notice = fail && (
    <div role="alert" className="rounded-md border border-rose-300 bg-rose-50 p-3 text-sm text-rose-900 shadow-md">
      <p>{fail.text}</p>
      <div className="mt-2 flex gap-4">
        {fail.retry && <button onClick={() => { const again = fail.retry!; setFail(null); again(); }} className="font-medium underline">{t("再试一次", "Try again")}</button>}
        <button onClick={() => setFail(null)} className="text-rose-700 underline">{t("知道了", "Dismiss")}</button>
      </div>
    </div>
  );
  const swiping = view === "swipe" && cards.length > 0;

  return (
    <div>
      <p className="-mt-3 mb-3 text-sm text-slate-500 sm:mb-4">
        <span className="max-sm:hidden">{t(`今天推了 ${fedToday} 个，已处理 ${decided.length} 个，想投 ${wanted} 个`, `${fedToday} today, ${decided.length} decided, ${wanted} wanted`)}</span>
        {/* a phone has room for one line above the cards: the count that matters there is what is left */}
        <span className="sm:hidden">{t(`已处理 ${decided.length}/${fedToday}`, `${decided.length} of ${fedToday} decided`)}</span>
        <span className="mx-1.5 text-slate-300">·</span>
        <QuotaLine locale={locale} quota={quota} />
      </p>
      <div className="mb-3 flex items-center gap-2 sm:mb-4">
        <div className="inline-flex rounded-md border border-slate-300 p-0.5 text-sm">
          {(["swipe", "list"] as View[]).map((v) => (
            <button key={v} onClick={() => switchView(v)}
              className={`rounded px-3 py-1 ${view === v ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
              {v === "swipe" ? t("滑卡片", "Swipe") : t("列表", "List")}
            </button>
          ))}
        </div>
        {wanted > 0 && <Link href="/apply" className="ml-auto text-sm text-blue-700 underline">{t(`要投的清单（${wanted} 个今天加的）`, `To-apply list (${wanted} added today)`)}</Link>}
      </div>

      <GoalNote locale={locale} quota={quota} className="mb-3" />
      {hasSample && <SampleBanner locale={locale} auto={!!refresh?.auto} status={refresh?.status ?? null} code={refresh?.code ?? null} />}
      {settling === 0 && waiting > 0 && <div className="mb-4"><TailorAll locale={locale} count={waiting} today /></div>}
      {/* one sentence to copy at a time: not while the box above asks for another one */}
      {canPick && settling === 0 && waiting === 0 && <SayPick locale={locale} n={quota.limit - quota.applied - quota.queued} line />}
      {dialog}

      {notice && !swiping && <div className="sticky top-24 z-10 mb-3 md:top-16">{notice}</div>}

      {cards.length === 0 ? (
        <Done locale={locale} wanted={wanted} local={local} onRefresh={() => router.refresh()} />
      ) : view === "swipe" ? (
        <SwipeDeck locale={locale} cards={cards} onDecide={decide} onUndo={() => undo()} canUndo={history.length > 0} sheet={sheet} notice={notice} />
      ) : (
        <ListView locale={locale} cards={cards} onDecide={decide} sheet={sheet} sheetAt={reasonFor?.at ?? 0} targets={targets} />
      )}

      {decided.length > 0 && (
        <details className="mt-8 rounded-lg border border-slate-200">
          <summary className="cursor-pointer px-4 py-2 text-sm text-slate-600">{t(`今天已处理的 ${decided.length} 个`, `${decided.length} decided today`)}</summary>
          <ul className="divide-y divide-slate-100">
            {decided.map((c) => (
              <li key={c.id} className="flex items-center gap-3 px-4 py-2 text-sm">
                <span className={`rounded px-1.5 py-0.5 text-xs ${c.decision === "want" ? "bg-blue-100 text-blue-800" : "bg-slate-100 text-slate-600"}`}>
                  {c.decision === "want" ? t("想投", "Want") : t("不合适", "Pass")}
                </span>
                <span className="min-w-0 flex-1 truncate">{c.job?.ats === "sample" && <SampleTag locale={locale} className="mr-1.5" />}{c.job?.company ?? c.custom?.company} · {c.job?.title ?? c.custom?.title}</span>
                {c.skip_reasons?.length > 0 && <span className="hidden text-xs text-slate-500 sm:inline">{c.skip_reasons.map((r) => SKIP_REASONS[r]?.[locale]).join("、")}</span>}
                <button onClick={() => undo(c)} className="text-xs text-slate-500 underline">{t("撤销", "Undo")}</button>
              </li>
            ))}
          </ul>
        </details>
      )}

      {/* the last card was passed on: there is no deck or list left to hold the question, so it stands here */}
      {cards.length === 0 && sheet && <div className="mx-auto mt-4 max-w-md">{sheet}</div>}
    </div>
  );
}

function Done({ locale, wanted, local, onRefresh }: { locale: Locale; wanted: number; local: boolean; onRefresh: () => void }) {
  const t = tFor(locale);
  return (
    <div className="rounded-lg border border-slate-200 p-8 text-center">
      <p className="text-lg font-medium">{t("今天的都看完了", "You are through today's jobs")}</p>
      <p className="mt-2 text-sm text-slate-600">
        {wanted ? t("想投的岗位正在准备简历和申请表答案。", "Resumes and answers for the jobs you want are being prepared.") : t("明天早上会有新的一批。", "A new batch comes tomorrow morning.")}
      </p>
      <div className="mt-4 flex justify-center gap-3 text-sm">
        <Link href="/apply" className="rounded-md bg-blue-700 px-4 py-2 text-white">{t("去要投的清单", "Go to the to-apply list")}</Link>
        <Link href="/search" className="rounded-md border border-slate-300 px-4 py-2">{t("再搜搜别的", "Search for more")}</Link>
      </div>
      {local && <button onClick={onRefresh} className="mt-4 text-xs text-slate-500 underline">{t("刷新", "Refresh")}</button>}
    </div>
  );
}

// ---------------------------------------------------------------- swipe

// Room under the deck for the three buttons with their labels, and the least a card may shrink to. The least is what
// a 360x640 phone has left while "why not?" stands above the deck: the score, the reason and the job title still fit.
const UNDER_DECK = 104;
const DECK_MIN = 150;
const DECK_MAX = 640;

function SwipeDeck({ locale, cards, onDecide, onUndo, canUndo, sheet, notice }: {
  locale: Locale; cards: CardView[]; onDecide: (c: CardView, d: "want" | "skip") => void; onUndo: () => void; canUndo: boolean;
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
    if (!top || leaving) return;
    setLeaving(dir);
    setDx(dir * (typeof window !== "undefined" ? window.innerWidth : 800));
    window.setTimeout(() => {
      onDecide(top, dir === 1 ? "want" : "skip");
      setDx(0);
      setLeaving(0);
    }, 180);
  }, [top, leaving, onDecide]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest("input,textarea,select")) return;
      if (e.key === "ArrowRight") commit(1);
      else if (e.key === "ArrowLeft") commit(-1);
      else if ((e.key === "z" || e.key === "Backspace") && canUndo) onUndo();
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [commit, onUndo, canUndo]);

  const topId = top?.id;
  useEffect(() => {
    if (topId != null) track({ kind: "open_card", cardId: topId, view: "swipe" });
  }, [topId]);

  if (!top) return null;
  const onDown = (e: React.PointerEvent) => { start.current = { x: e.clientX, y: e.clientY, lock: null, id: e.pointerId }; };
  const onMove = (e: React.PointerEvent) => {
    const s = start.current;
    if (!s || leaving) return;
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
  const hint = dx > 40 ? "want" : dx < -40 ? "skip" : null;

  return (
    <div className="mx-auto max-w-md select-none">
      {/* "why not?" about the card that just left stands above the deck, in the page: it covers neither the next card
          nor the buttons, names the job it asks about and carries its own Undo (P1-11) */}
      {sheet ? <div className="mb-2">{sheet}</div>
        : <p className="mb-2 text-center text-xs text-slate-500">{t(`还剩 ${cards.length} 个 · 卡片里可以上下滑动，看完整信息`, `${cards.length} left · scroll inside the card to read everything`)}</p>}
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
            <div className={`pointer-events-none absolute top-4 z-10 rounded-md border-2 px-2 py-0.5 text-sm font-bold ${hint === "want" ? "left-4 border-blue-600 text-blue-700" : "right-4 border-slate-500 text-slate-600"}`}>
              {hint === "want" ? t("想投", "WANT") : t("不合适", "PASS")}
            </div>
          )}
          <JobDetail job={top.job} custom={top.custom} score={top.score} reason={top.reason} matched={matchedOf(top)} locale={locale} insufficient={insufficientOf(top)} />
        </div>
        {/* a request that failed: said over the top of the card that came back, so nothing below moves off screen */}
        {notice && <div className="absolute inset-x-2 top-2 z-10">{notice}</div>}
      </div>
      {/* the buttons say what they do: a first-time user cannot be expected to guess what ✕ and ♥ mean */}
      <div data-deck-buttons className="mt-3 flex items-start justify-center gap-6 text-xs text-slate-600">
        <button onClick={() => commit(-1)} className="flex flex-col items-center gap-1">
          <span aria-hidden className="grid h-14 w-14 place-items-center rounded-full border border-slate-300 bg-white text-2xl text-slate-600 shadow-sm">✕</span>
          {t("不合适", "Not a fit")}
        </button>
        <button onClick={onUndo} disabled={!canUndo} className="flex flex-col items-center gap-1 pt-2 disabled:opacity-30">
          <span aria-hidden className="grid h-10 w-10 place-items-center rounded-full border border-slate-300 bg-white text-lg text-slate-500">↶</span>
          {t("撤销", "Undo")}
        </button>
        <button onClick={() => commit(1)} className="flex flex-col items-center gap-1">
          <span aria-hidden className="grid h-14 w-14 place-items-center rounded-full bg-blue-700 text-2xl text-white shadow-sm">♥</span>
          {t("想投", "Want")}
        </button>
      </div>
      <p className="mt-2 hidden text-center text-xs text-slate-500 md:block">{t("也可以左右拖动卡片。键盘：← 不合适，→ 想投，Z 撤销", "You can also drag the card left or right. Keys: ← not a fit, → want, Z undo")}</p>
    </div>
  );
}

// How long "why not?" stays when it is left alone (P1-12). Every tap on a reason starts the wait again.
const REASON_MS = 4000;

/** The optional "why not?" after a pass. It is part of the page, never a layer over a card or the buttons. Its first
 *  line is the job it is about, marked as passed on, with an Undo for exactly that job; the question comes under it.
 *  It leaves by itself: after four quiet seconds, or as soon as the user does the next thing (the parent drops it). */
function ReasonSheet({ locale, card, view, onClose, onUndo, onSaved }: {
  locale: Locale; card: CardView; view: View; onClose: () => void; onUndo: () => void; onSaved: (id: number, r: string[]) => void;
}) {
  const t = tFor(locale);
  const [sel, setSel] = useState<string[]>(card.skip_reasons ?? []);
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
  const job = [card.job?.company ?? card.custom?.company, card.job?.title ?? card.custom?.title].filter(Boolean).join(" · ");
  return (
    <div data-reason-sheet className="rounded-xl border border-slate-300 bg-slate-50 px-3 pb-2.5 pt-2 text-left">
      <div className="flex items-center gap-2">
        <p data-reason-job className="min-w-0 flex-1 truncate text-sm text-slate-900">
          <span className="mr-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-700">{t("已标为不合适", "Passed")}</span>
          <span className="font-medium">{job}</span>
        </p>
        <button onClick={onUndo} className="shrink-0 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-sm text-slate-800">{t("撤销", "Undo")}</button>
      </div>
      <div className="mt-1.5 flex items-baseline gap-2 text-xs text-slate-600">
        <span className="min-w-0 flex-1">{t("为什么不合适？可以不选。", "Why is it not a fit? You may skip this.")}</span>
        <button onClick={onClose} className="shrink-0 underline">{t("关闭", "Close")}</button>
      </div>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {Object.entries(SKIP_REASONS).map(([k, v]) => (
          <button key={k} onClick={() => toggle(k)} aria-pressed={sel.includes(k)}
            className={`rounded-full border px-2.5 py-1 text-[13px] leading-5 ${sel.includes(k) ? "border-slate-900 bg-slate-900 text-white" : "border-slate-300 bg-white text-slate-700"}`}>
            {v[locale]}
          </button>
        ))}
      </div>
      {err && <p role="alert" className="mt-2 text-sm text-rose-700">{err}</p>}
    </div>
  );
}

// ---------------------------------------------------------------- list

function ListView({ locale, cards, onDecide, sheet, sheetAt, targets }: {
  locale: Locale; cards: CardView[]; onDecide: (c: CardView, d: "want" | "skip") => void; sheet: React.ReactNode; sheetAt: number; targets: string[];
}) {
  const t = tFor(locale);
  const [open, setOpen] = useState<number | null>(null);
  // "why not?" stands in the row the job just left, so it covers no other row's buttons
  const at = Math.min(sheetAt, cards.length);
  return (
    <ul className="space-y-3">
      {cards.map((c, i) => {
        const j = c.job;
        const isOpen = open === c.id;
        return (
          <Fragment key={c.id}>
          {sheet && i === at && <li>{sheet}</li>}
          <li className="rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-start">
              <button className="min-w-0 flex-1 text-left" onClick={() => {
                setOpen(isOpen ? null : c.id);
                if (!isOpen) track({ kind: "open_card", cardId: c.id, view: "list" });
              }}>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  {c.score != null && <span className="text-lg font-semibold text-blue-700">{c.score}</span>}
                  {insufficientOf(c) && <span className="text-xs text-slate-500">{t("匹配分：信息不足", "Match: not enough info")}</span>}
                  <span className="font-medium">{j?.company ?? c.custom?.company}</span>
                  {j?.ats === "sample" && <SampleTag locale={locale} />}
                  <span className="text-slate-800">{j?.title ?? c.custom?.title}</span>
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-600">
                  {j && <span>{pay(locale, j.salary_min, j.salary_max, j.salary_period) || t("未写薪资", "Pay not stated")}</span>}
                  {j ? <Place job={j} locale={locale} prefer={preferFor(j, targets)} className="max-w-xs truncate" />
                    : c.custom?.location ? <Place job={{ board_location: c.custom.location }} locale={locale} className="max-w-xs truncate" /> : null}
                  <SponsorTag job={(j as ShownJob | null) ?? c.custom} locale={locale} />
                </div>
                {c.reason && <p className="mt-1.5 text-sm text-blue-900">{pick(locale, c.reason)}</p>}
                <span className="mt-1 inline-block text-xs text-slate-500">{isOpen ? t("收起", "Less") : t("展开全部信息", "Show everything")}</span>
              </button>
              <div className="flex shrink-0 gap-2">
                <button onClick={() => onDecide(c, "skip")} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">{t("不合适", "Pass")}</button>
                <button onClick={() => onDecide(c, "want")}
                  className="rounded-md bg-blue-700 px-3 py-1.5 text-sm text-white hover:bg-blue-800">{t("想投", "Want")}</button>
              </div>
            </div>
            {isOpen && (
              <div className="border-t border-slate-100 p-4">
                <JobDetail job={c.job} custom={c.custom} score={c.score} reason={c.reason} matched={matchedOf(c)} locale={locale} insufficient={insufficientOf(c)} />
              </div>
            )}
          </li>
          </Fragment>
        );
      })}
      {sheet && at >= cards.length && <li>{sheet}</li>}
    </ul>
  );
}
