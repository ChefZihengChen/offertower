"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { shortDate } from "@/app/track/track-text";
import { FillDialog } from "@/components/FillDialog";
import { FillProgress, OffConfirm, sendExtra, useFill, useTurnOff, type FillState, type Offer } from "@/components/FillParts";
import { fillText } from "@/components/fill-text";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText } from "@/lib/labels";
import { extraLine, refreshNote, refreshText, swappedText } from "@/lib/refresh-core.mjs";

const TONE = {
  blue: "mb-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900",
  green: "mb-3 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-900",
  gray: "mb-3 text-xs text-slate-400",
  plain: "mb-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700",
};
const dayOf = (ms: number) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

// What this tab remembers while the user goes to other pages: a fill was under way when last seen, and when one was seen to end.
const SEEN = "oj-fill-seen", ENDED = "oj-fill-ended";
const keep = (k: string, v: string | null) => { try { if (v == null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v); } catch { /* private mode: only this page knows */ } };
const kept = (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } };

/** Is the user in the middle of something (a finger down, a drag, typing, another dialog)? The pop-up then waits. */
const QUIET_MS = 1_000;
const otherDialog = () => !!document.querySelector('[role="dialog"]');

type Said = { kind: "skipped" } | { kind: "off"; removed: number } | { kind: "offline" } | { kind: "note"; text: string };

// The place under the title of Today: one small line saying when the job library was last updated, or the progress of the
// big-company jobs while they are being added, or how that ended; one thing at a time (docs/specs/大公司岗位_自动补设计.md).
// It also opens the daily pop-up: on opening the page it asks the program whether there is something to download ("visit"),
// and the pop-up waits for the first-use notice, any other dialog, and a user who is dragging or typing. When an update that
// was running has ended, the page's data is read again, so new jobs show without a reload.
export function RefreshNote({ locale, initial }: { locale: Locale; initial: FillState }) {
  const t = tFor(locale);
  const router = useRouter();
  const [offer, setOffer] = useState<{ offer: Offer; open: boolean } | null>(null);   // the pop-up: waiting for its moment, or open
  const [said, setSaid] = useState<Said | null>(null);
  const [stale, setStale] = useState<string | null | undefined>(undefined);            // the source's data is too old (its date)
  const [ended, setEnded] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [began, setBegan] = useState(false);   // the download of the open pop-up has started
  const open = !!offer?.open;
  const { s, held, filling, heard, look, lost } = useFill(initial, { fast: open });
  const x = s.extra;
  const here = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState(0);
  useEffect(() => { if (focus) here.current?.focus(); }, [focus]);
  const toLine = () => setFocus((n) => n + 1);

  // an update ended: read the page's data again
  const was = useRef(initial.running);
  useEffect(() => {
    if (was.current && !s.running) router.refresh();
    was.current = s.running;
  }, [s.running, router]);

  // a fill ended, here or while the user was on another page of this tab: remembered, so the line can say how it went
  useEffect(() => {
    if (filling) { keep(SEEN, "1"); return; }
    const h = window.setTimeout(() => {
      if (kept(SEEN)) { keep(SEEN, null); keep(ENDED, String(Date.now())); }
      const at = Number(kept(ENDED));
      setEnded(at > 0 ? at : null);
    }, 0);
    return () => window.clearTimeout(h);
  }, [filling]);

  // ---------------------------------------------------------------- the first look of the day
  const visited = useRef({ day: "", at: 0, why: "" });
  const visit = useCallback(async () => {
    if (document.hidden) return;
    const v = visited.current;
    if (Date.now() - v.at < 5_000) return;
    v.at = Date.now();
    v.day = dayOf(v.at);
    const r = await sendExtra({ visit: true });
    if (!r.ok) { v.day = ""; return; }
    const got = r.data.visit;
    v.why = got?.why ?? "";
    heard(r.data.extra);
    if (got?.show === "modal" && got.offer) setOffer((o) => o ?? { offer: got.offer!, open: false });
    if (got?.why === "offline" || got?.why === "peek_failed") setSaid({ kind: "offline" });
    else setSaid((o) => (o?.kind === "offline" ? null : o));
    setStale(got?.why === "stale" ? got.offer?.data_date ?? null : undefined);
  }, [heard]);
  useEffect(() => {
    const first = window.setTimeout(visit, 0);
    const again = () => { if (!document.hidden) void visit(); };   // looked at again: perhaps a new day, or the first real jobs are in
    document.addEventListener("visibilitychange", again);
    // the page stayed open over midnight, or the first-use notice was in the way and is closed now
    const h = window.setInterval(() => {
      const v = visited.current;
      if (v.day !== dayOf(Date.now()) || (v.why === "notice" && !otherDialog())) void visit();
    }, 3_000);
    return () => { document.removeEventListener("visibilitychange", again); window.clearTimeout(first); window.clearInterval(h); };
  }, [visit]);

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
      if (document.hidden || down || Date.now() - last < QUIET_MS || otherDialog()) return;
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
  async function shown() {
    const r = await sendExtra({ shown: true });
    if (!r.ok) return setErr(errorText(locale, r.code));
    heard(r.data.extra);
    if (r.data.started) setBegan(true);
    else close();   // another tab was first, or it was stopped meanwhile: the line or the small bar says the rest
  }
  /** One press: the answer's state is shown at once. */
  async function act(body: Parameters<typeof sendExtra>[0], then?: (r: { started?: boolean }) => void) {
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
    setSaid(r.started ? null : { kind: "note", text: s.status === "no_python" ? fillText.noPython(t) : fillText.notStarted(t) });
    if (!open) toLine();
    void look();
  });
  const quiet = (on: boolean) => act({ quiet: on });
  const off = useTurnOff(locale, {
    onExtra: heard,
    onOff: (removed) => { close(); setSaid({ kind: "off", removed }); toLine(); router.refresh(); },
  });

  // ---------------------------------------------------------------- what is shown
  const note = refreshNote(s, s.now);
  const swapped = s.swapped ?? 0;
  const date = (d: string) => shortDate(d, dayOf(s.now));
  const view = stale !== undefined && !x.problem && x.phase == null ? { ...x, problem: "stale" as const, source_date: stale } : x;
  const big = filling && !x.skipped_today ? null : extraLine({ note, swapped, extra: view, now: s.now, ended }, t, date);
  const bar = filling && !x.skipped_today && x.choice === "on";
  const link = (label: string, f: () => void) => <button type="button" disabled={busy || off.busy} onClick={f} className="ml-1 inline-flex min-h-11 items-center font-medium underline disabled:opacity-40 sm:min-h-0">{label}</button>;

  // how it ended, for the pop-up that is still open (a problem with the whole library is named by its own words)
  const over = began && !filling ? extraLine({ note: null, swapped: 0, extra: x, now: s.now, ended: ended ?? s.now }, t, date) ?? { text: fillText.notStarted(t), search: false, action: "retry" as const } : null;

  let line: ReactNode;
  const wrap = (tone: keyof typeof TONE, body: ReactNode, data: Record<string, string | undefined> = {}, status = true) =>
    <div data-refresh-note className={TONE[tone]} role={status ? "status" : undefined} {...data}>{body}</div>;
  if (bar) {
    line = (
      <section data-fill-bar aria-label={fillText.title(t)} className="mb-4 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-slate-800">
        {off.counts && !open ? <OffConfirm locale={locale} off={off} /> : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-x-4">
              <h2 className="text-base font-semibold text-slate-900">{fillText.title(t)}</h2>
              <div className="-ml-1 flex gap-x-3">{link(fillText.skip(t), skip)}{link(fillText.off(t), off.ask)}</div>
            </div>
            {x.quiet && <p className="mb-1 text-xs text-slate-600">{fillText.from(t, !x.ever_ok)}</p>}
            <div className="mt-1.5"><FillProgress locale={locale} held={held} now={s.now} lost={lost} /></div>
          </>
        )}
      </section>
    );
  } else if (said?.kind === "off" && x.choice === "off") {
    line = wrap("plain", <>{fillText.turnedOff(t, said.removed)}{said.removed === 0 && link(fillText.undo(t), () => start({ choice: "on" }))}</>, { "data-extra-line": said.removed ? "R5" : "R4" });
  } else if (said?.kind === "skipped" && x.skipped_today) {
    line = wrap("plain", <>{fillText.skipped(t)}{link(fillText.resume(t), () => start({ continue: true }))}</>, { "data-extra-line": "R3" });
  } else if (swapped > 0) {
    line = <p data-refresh-swapped className={TONE.green} role="status">{swappedText(swapped, t)}</p>;
  } else if (said?.kind === "note") {
    line = wrap("blue", <>{said.text}{link(fillText.retry(t), () => start({ retry: true }))}</>);
  } else if (said?.kind === "offline" && !note?.problem) {
    line = wrap("blue", <>{fillText.offline(t)}{link(fillText.retry(t), () => start({ retry: true }))}</>, { "data-extra-line": "offline" });
  } else if (big && !big.append) {
    line = wrap(big.tone === "gray" ? "plain" : big.tone, (
      <>
        {big.text}{big.search && <>{" "}<Link href="/search" className="font-medium underline">{fillText.search(t)}</Link></>}
        {big.action === "retry" && link(fillText.retry(t), () => start({ retry: true }))}
        {big.action === "continue" && <> · {link(fillText.resume(t), () => start({ continue: true }))}</>}
      </>
    ), { "data-extra-line": big.id });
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
        <FillDialog locale={locale} offer={offer!.offer} companies={x.companies} held={held} now={s.now} lost={lost} off={off} busy={busy} err={err} result={over} quiet={x.quiet}
          onShown={shown} onClose={close} onSkip={skip} onQuiet={quiet} onRetry={() => start({ retry: true })} />
      )}
    </>
  );
}
