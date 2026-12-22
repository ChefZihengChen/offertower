"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { shortDate } from "@/app/track/track-text";
import { FillDialog } from "@/components/FillDialog";
import { FillProgress, OffConfirm, sendExtra, useFill, useTurnOff, type FillState, type Offer } from "@/components/FillParts";
import { fillText, generalStopNote, okAtShown } from "@/components/fill-text";
import { btn } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText } from "@/lib/labels";
import { EXTRA_DONE_NOTE_MS, extraLine, refreshNote, refreshText, swappedText } from "@/lib/refresh-core.mjs";
import { dialogOpen } from "./dialog-open";
import { useGuardState } from "@/components/useGuardState";
import { nextOffer, pickingUp, resumeDue, stoppedNow, visitDue, type OfferSlot } from "./visit-due";

const TONE = {
  blue: "mb-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900",
  green: "mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900",
  gray: "mb-3 text-xs text-slate-400",
  plain: "mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700",
};
const dayOf = (ms: number) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

/** Is the user in the middle of something (a finger down, a drag, typing, another dialog)? The pop-up then waits. */
const QUIET_MS = 1_000;

type Said = { kind: "skipped" } | { kind: "off"; removed: number } | { kind: "offline" } | { kind: "note"; noPython: boolean };

// The place under the title of the job library: one small line saying when the job library was last updated, or the progress of the
// big-company jobs while they are being added, or how that ended; one thing at a time (docs/specs/大公司岗位_自动补设计.md).
// It also opens the daily pop-up: on opening the page it asks the program whether there is something to download ("visit"),
// and the pop-up waits for the first-use notice, any other dialog, and a user who is dragging or typing.
// When an update that was running has ended, the list is NOT drawn again by itself (the library is ordered by score, and rows
// would jump while the user reads): a green line says so, with a button that orders the list again from page 1 (resort: the
// library's address with no snapshot). The words of the update itself belong to the big-company line.
export function RefreshNote({ locale, initial, resort }: { locale: Locale; initial: FillState; resort: string }) {
  const t = tFor(locale);
  const router = useRouter();
  const [offer, setOffer] = useState<OfferSlot<Offer> | null>(null);   // the pop-up: waiting for its moment, or open
  const [said, setSaid] = useState<Said | null>(null);
  const [stale, setStale] = useState<string | null | undefined>(undefined);            // the source's data is too old (its date)
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [began, setBegan] = useState(false);   // the download of the open pop-up has started
  const open = !!offer?.open;
  const offerRef = useRef(offer);
  const fillingRef = useRef(false);
  const aiStoppedRef = useRef(false);
  const confirmingRef = useRef(false);
  const { s, held, filling, ended, rest, finished, heard, look, lost } = useFill(initial, { fast: open });
  const guardS = useGuardState();
  // "stop all AI" as the page's red bar knows it (every three seconds), not only as the slow update poll does: said and let go at once
  const stoppedEff = stoppedNow(!!s.extra.ai_stopped, guardS?.stopped);
  const x = stoppedEff === !!s.extra.ai_stopped ? s.extra : { ...s.extra, ai_stopped: stoppedEff };
  const [lastWhy, setLastWhy] = useState<string | null>(null);
  const here = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState(0);
  useEffect(() => { if (focus) here.current?.focus(); }, [focus]);
  const toLine = () => setFocus((n) => n + 1);

  // an update ended: say so, and let the user choose when the list is ordered again (n: how many jobs came in, null when not known)
  const [updated, setUpdated] = useState<{ n: number | null } | null>(null);
  const was = useRef(initial.running);
  useEffect(() => {
    // the list is not drawn again by itself: only the green line below says so (a failed or offline run changed nothing)
    if (was.current && !s.running && s.status !== "failed" && s.status !== "offline" && s.status !== "no_python") setUpdated({ n: s.imported ?? null });
    was.current = s.running;
  }, [s.running, s.status, s.imported]);
  // a big-company update that ended well while this page was open
  const [wasFinished, setWasFinished] = useState(finished);
  if (finished !== wasFinished) {
    setWasFinished(finished);
    if (finished) setUpdated({ n: x.last_added ?? x.added ?? null });
  }

  // ---------------------------------------------------------------- the first look of the day
  const visited = useRef<{ day: string; at: number; why: string; again: number | null }>({ day: "", at: 0, why: "", again: null });
  const visit = useCallback(async (force = false) => {
    if (document.hidden) return;
    const v = visited.current;
    if (!force && Date.now() - v.at < 5_000) return;
    v.at = Date.now();
    v.day = dayOf(v.at);
    const r = await sendExtra({ visit: true });
    if (!r.ok) { v.day = ""; return; }
    const got = r.data.visit;
    v.why = got?.why ?? "";
    setLastWhy(v.why);
    v.again = got?.again_at ?? null;
    heard(r.data.extra);
    if (got?.show === "modal" && got.offer) {
      // yesterday's pop-up is still on the page (the page stayed open over midnight): today's replaces it, unless the user is in the
      // middle of the "turn this off" question, which is never taken away; then it is looked at again soon
      const next = nextOffer(offerRef.current, got.offer, Date.now(), got.again_at ?? null, confirmingRef.current, got.day ?? null);
      if (next.retrySoon) v.again = Date.now() + 3_000;
      if (next.slot !== offerRef.current) { if (next.reset) setBegan(false); setOffer(next.slot); }
    }
    if (got?.why === "offline" || got?.why === "peek_failed") setSaid({ kind: "offline" });
    else setSaid((o) => (o?.kind === "offline" ? null : o));
    setStale(got?.why === "stale" ? got.offer?.data_date ?? null : undefined);
  }, [heard]);
  useEffect(() => {
    const first = window.setTimeout(() => void visit(), 0);
    const again = () => { if (!document.hidden) void visit(); };   // looked at again: perhaps a new day, or the first real jobs are in
    document.addEventListener("visibilitychange", again);
    // the page stayed open over midnight, or the first-use notice was in the way and is closed now
    const h = window.setInterval(() => {
      const v = visited.current;
      if (visitDue(v, Date.now(), dayOf(Date.now()), dialogOpen(), fillingRef.current, aiStoppedRef.current)) void visit();
    }, 3_000);
    return () => { document.removeEventListener("visibilitychange", again); window.clearTimeout(first); window.clearInterval(h); };
  }, [visit]);

  // all AI let go on this same page, with today's update cut short (stopped while it ran, or while data waited): look at once and go on
  const wasStopped = useRef(!!initial.extra.ai_stopped);
  useEffect(() => {
    if (resumeDue(wasStopped.current, stoppedEff, { cut_short: x.cut_short, pending: x.pending })) { void look(); void visit(true); }
    wasStopped.current = stoppedEff;
  }, [stoppedEff, x.cut_short, x.pending, look, visit]);

  // the pop-up waits for its moment
  const waiting = !!offer && !offer.open;
  useEffect(() => {
    if (!waiting) return;
    let down = false, last = 0;
    const press = () => { down = true; last = Date.now(); }, lift = () => { down = false; last = Date.now(); }, key = () => { last = Date.now(); };
    document.addEventListener("pointerdown", press, true);
    document.addEventListener("pointerup", lift, true);
    document.addEventListener("pointercancel", lift, true);
    document.addEventListener("keydown", key, true);
    const h = window.setInterval(() => {
      if (filling) return setOffer(null);   // another tab started it: the small bar is enough
      if (document.hidden || down || Date.now() - last < QUIET_MS || dialogOpen()) return;
      setOffer((o) => o && { ...o, open: true });
    }, 250);
    return () => {
      window.clearInterval(h);
      document.removeEventListener("pointerdown", press, true);
      document.removeEventListener("pointerup", lift, true);
      document.removeEventListener("pointercancel", lift, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [waiting, filling]);

  // ---------------------------------------------------------------- what the buttons do
  const close = () => { setOffer(null); setBegan(false); setErr(""); };
  async function shown(wantQuiet?: boolean) {
    // (the key is still called "shown" on the wire; since DEC-020 it is sent when the user presses "Download", not when the pop-up is drawn;
    // the box "update automatically from now on" travels with it, so nothing is kept for a question that was not answered with Download)
    setBusy(true);
    const r = await sendExtra(typeof wantQuiet === "boolean" && wantQuiet !== x.quiet ? { shown: true, quiet: wantQuiet } : { shown: true });
    setBusy(false);
    if (!r.ok) return setErr(errorText(locale, r.code));
    heard(r.data.extra);
    if (r.data.started) return setBegan(true);
    if (r.data.reason === "no_python") setSaid({ kind: "note", noPython: true });
    close();   // another tab was first, or it was stopped meanwhile: the line or the small bar says the rest
  }
  /** One press: the answer's state is shown at once. */
  async function act(body: Parameters<typeof sendExtra>[0], then?: (r: { started?: boolean; reason?: string }) => void) {
    setBusy(true);
    setErr("");
    const r = await sendExtra(body);
    setBusy(false);
    if (!r.ok) { setErr(errorText(locale, r.code)); return; }
    heard(r.data.extra);
    then?.(r.data);
  }
  const skip = () => act({ skipToday: true }, () => { close(); setSaid({ kind: "skipped" }); toLine(); });
  const start = (body: { continue: true } | { retry: true } | { choice: "on" }) => act(body, (r) => {
    setSaid(r.started ? null : { kind: "note", noPython: r.reason === "no_python" || s.status === "no_python" });
    if (!open) toLine();
    void look();
  });
  const quiet = (on: boolean) => act({ quiet: on });
  const off = useTurnOff(locale, {
    onExtra: heard,
    onOff: (removed) => { close(); setSaid({ kind: "off", removed }); toLine(); router.refresh(); },
  });

  // ---------------------------------------------------------------- what is shown
  // "stop all AI": no pop-up for it (it would cover the button that lets the AI go on); the line on the page says it
  if (x.ai_stopped && (offer || began)) { setOffer(null); setBegan(false); }   // (state set while drawing, guarded: React draws again at once)
  useEffect(() => { offerRef.current = offer; confirmingRef.current = !!off.counts; fillingRef.current = filling; aiStoppedRef.current = !!x.ai_stopped; });
  const note = refreshNote(s, s.now);
  const swapped = s.swapped ?? 0;
  const date = (d: string) => shortDate(d, dayOf(s.now));
  // when it was last done: the program's own time, or, for a run this page saw end with nothing to put in, that moment
  const done = { ...x, ok_at: okAtShown(x, s.now, ended, EXTRA_DONE_NOTE_MS) };
  const view = stale !== undefined && !x.problem && x.phase == null ? { ...x, problem: "stale" as const, source_date: stale } : done;
  const big = filling && !x.skipped_today && !x.ai_stopped ? null : extraLine({ note, swapped, extra: view, now: s.now }, t, date);
  const bar = filling && !x.skipped_today && !x.ai_stopped && x.choice === "on";
  const link = (label: string, f: () => void) => <button type="button" disabled={busy || off.busy} onClick={f} className="ml-1 inline-flex min-h-11 items-center font-medium underline disabled:opacity-40 sm:min-h-0">{label}</button>;

  // how it ended, for the pop-up that is still open (a problem with the whole library is named by its own words)
  const python = said?.kind === "note" && said.noPython;
  const over = !began || filling ? null
    : python ? { text: fillText.noPython(t), search: false, action: null }
    : extraLine({ note: null, swapped: 0, extra: done, now: s.now }, t, date) ?? { text: fillText.notStarted(t), search: false, action: "retry" as const };

  let line: ReactNode;
  const wrap = (tone: keyof typeof TONE, body: ReactNode, data: Record<string, string | undefined> = {}, status = true) =>
    <div data-refresh-note className={TONE[tone]} role={status ? "status" : undefined} {...data}>{body}</div>;
  if (bar) {
    line = (
      <section data-fill-bar aria-label={fillText.title(t)} className="mb-4 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-slate-800">
        {off.counts && !open ? <OffConfirm locale={locale} off={off} /> : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-4">
              <h2 className="text-base font-semibold text-slate-900">{rest > 0 ? fillText.titleRest(t) : fillText.title(t)}</h2>
              <div className="-ml-1 flex gap-x-3">{link(fillText.skip(t), skip)}{link(fillText.off(t), off.ask)}</div>
            </div>
            {x.quiet && <p className="mb-1 text-xs text-slate-600">{fillText.from(t, !x.ever_ok, x.last_bytes ? Math.max(1, Math.round(x.last_bytes / 1e6)) : null)}</p>}
            <div className="mt-1.5"><FillProgress locale={locale} held={held} now={s.now} lost={lost} rest={rest} finished={finished} /></div>
          </>
        )}
      </section>
    );
  } else if (updated) {
    line = (
      <p data-refresh-done className={`${TONE.green} flex flex-wrap items-center gap-x-3 gap-y-2`} role="status">
        <span>{updated.n != null && updated.n > 0
          ? t(`岗位库更新好了，新进来 ${updated.n.toLocaleString("en-US")} 个。列表先不动，免得你看到一半顺序变了。`, `The job library is updated: ${updated.n.toLocaleString("en-US")} new job${updated.n === 1 ? "" : "s"}. The list stays as it is so nothing moves while you read.`)
          : t("岗位库更新好了。列表先不动，免得你看到一半顺序变了。", "The job library is updated. The list stays as it is so nothing moves while you read.")}</span>
        <button type="button" onClick={() => { setUpdated(null); router.push(resort); }} className={btn.secondarySm}>{t("按新的岗位库重排", "Re-sort with the new jobs")}</button>
      </p>
    );
  } else if (said?.kind === "off" && x.choice === "off") {
    line = wrap("plain", <>{fillText.turnedOff(t, said.removed)}{said.removed === 0 && link(fillText.undo(t), () => start({ choice: "on" }))}</>, { "data-extra-line": said.removed ? "R5" : "R4" });
  } else if (said?.kind === "skipped" && generalStopNote(x)) {
    line = wrap("plain", <>{fillText.skipped(t)}{link(fillText.resume(t), () => start({ continue: true }))}</>, { "data-extra-line": "R3" });
  } else if (swapped > 0) {
    line = <p data-refresh-swapped className={TONE.green} role="status">{swappedText(swapped, t)}</p>;
  } else if (said?.kind === "note") {
    line = wrap("blue", said.noPython ? fillText.noPython(t) : <>{fillText.notStarted(t)}{link(fillText.retry(t), () => start({ retry: true }))}</>);
  } else if (said?.kind === "offline" && !note?.problem) {
    line = wrap("blue", <>{fillText.offline(t)}{link(fillText.retry(t), () => start({ retry: true }))}</>, { "data-extra-line": "offline" });
  } else if (big && !big.append) {
    line = wrap(big.tone === "gray" ? "plain" : big.tone, (
      <>
        {big.text}
        {big.action === "retry" && link(fillText.retry(t), () => start({ retry: true }))}
        {big.action === "continue" && <> · {link(fillText.resume(t), () => start({ continue: true }))}</>}
      </>
    ), { "data-extra-line": big.id });
  } else if (pickingUp(x, stoppedEff, lastWhy)) {
    line = wrap("blue", fillText.pickingUp(t), { "data-extra-line": "R11" });
  } else {
    const text = [refreshText(note, t), big?.text].filter(Boolean).join(" · ");
    const loud = !!note && (note.running || !!note.problem);
    line = text ? wrap(loud ? "blue" : "gray", text, { "data-extra-line": big?.id }, loud || !!big) : null;
  }
  return (
    <>
      <div ref={here} tabIndex={-1} className="focus:outline-none">
        {line}
        {!open && (err || off.err) && <p className="mb-3 text-sm text-rose-700" role="alert">{err || off.err}</p>}
      </div>
      {open && x.choice === "on" && (
        <FillDialog locale={locale} offer={offer!.offer} companies={x.companies} held={held} now={s.now} lost={lost} off={off} busy={busy} err={err} result={over} quiet={x.quiet} rest={rest} finished={finished}
          began={began} onStart={shown} onClose={close} onSkip={skip} onQuiet={quiet} onRetry={() => start({ retry: true })} />
      )}
    </>
  );
}
