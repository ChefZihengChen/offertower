"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { advance, endedWhole, fillText, holdRest, slowText, stepPercents, stepText, type Held } from "@/components/fill-text";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";
import type { ExtraView, RefreshBoards } from "@/lib/refresh-core.mjs";

// The big-company fill on the pages (docs/specs/大公司岗位_自动补设计.md): what the job library (app/library/RefreshNote.tsx, components/FillDialog.tsx)
// and Settings (app/settings/BigCompanies.tsx) share. The words are in components/fill-text.ts.

/** The well-known names, as people say them, and as the company list writes them. Only those on the list are shown. */
const KNOWN: [string, string][] = [["NVIDIA", "NVIDIA"], ["Amazon", "Amazon.com"], ["Google", "Google"], ["Apple", "Apple"], ["Meta", "Meta Platforms"], ["Tesla", "Tesla"], ["TikTok", "TikTok"]];
const plain = (name: string) => KNOWN.find(([, n]) => n === name)?.[0] ?? name;
/** The first `n` well-known companies that are on the list. */
export const knownNames = (companies: string[], n = KNOWN.length) => KNOWN.filter(([, name]) => companies.includes(name)).slice(0, n).map(([say]) => say);

export function AllCompanies({ locale, companies }: { locale: Locale; companies: string[] }) {
  const t = tFor(locale);
  if (!companies.length) return null;
  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-slate-600 underline">{t("看全部公司", "See all companies")}</summary>
      <p className="mt-1 text-slate-600" data-all-companies>{companies.map(plain).join(t("、", ", "))}</p>
    </details>
  );
}

// ------------------------------------------------------------------------------------------------ the door and the state

type Counts = ExtraView["counts"] & { filling?: boolean };
export type Offer = { need: boolean; first: boolean; pending: boolean; approx_mb: number; last_mb: number | null; data_date: string | null; offline: boolean };
export type FillReply = {
  ok: boolean; extra: ExtraView; started?: boolean; reason?: string; removed?: number; kept?: number; counts?: Counts;
  visit?: { show: "modal" | "bar" | "none"; why: string; offer: Offer | null; again_at?: number | null; day?: string };
};
type Body = { visit: true } | { shown: true; quiet?: boolean } | { skipToday: true } | { continue: true } | { quiet: boolean } | { retry: true } | { counts: true }
  | { choice: "on" } | { choice: "off"; confirm?: true; seen?: number };
export const sendExtra = (body: Body) => send<FillReply>("/api/refresh/extra", body);

export type FillState = { running: boolean; auto?: boolean; lastSuccessAt: number | null; status: string | null; code?: string | null; swapped?: number; now: number; extra: ExtraView;
  /** how many jobs the last import added to the library (new ones only); the library page says it when an update has ended */
  imported?: number;
  /** how far the reading of the career pages is (a background update), and what it waits for */
  boards?: RefreshBoards | null };
const POLL_FAST = 2_000, POLL_SLOW = 30_000;

/** The state of the page, asked again every 2 seconds while jobs are being added (30 otherwise), never while the tab is hidden, at once
 *  when it is looked at again. `held`: the progress to draw, which never goes back. `filling` ends only when two looks in a row say so (a
 *  "continue" ends one run and starts the next a moment later). `ended`: when this page saw it end. `lost`: the program stopped answering. */
export function useFill(initial: FillState, { fast = false }: { fast?: boolean } = {}) {
  const [{ s, held, filling, ended, rest, settling }, set] = useState<{ s: FillState; held: Held | null; filling: boolean; settling: boolean; ended: number | null; rest: number }>(() => ({
    s: initial, held: advance(null, initial.extra.progress), filling: initial.extra.phase != null, settling: false, ended: null, rest: holdRest(0, initial.extra, false) }));
  const [misses, setMisses] = useState(0);
  const asking = useRef(false);
  const take = useCallback((patch: Partial<FillState>) => set((o) => {
    const next = { ...o.s, ...patch };
    if (next.extra.phase != null) return { s: next, held: advance(o.held, next.extra.progress) ?? o.held, filling: true, settling: false, ended: null, rest: holdRest(o.rest, next.extra, false) };
    const settling = o.filling && !o.settling && next.extra.choice === "on" && !next.extra.skipped_today;
    // (while settling the program already says the run ended: the rest words stay as they were, the picture does not flash back to "starting")
    return { s: next, held: settling ? o.held : null, filling: settling, settling, ended: o.filling && !settling ? next.now : o.ended, rest: settling ? o.rest : 0 };
  }), []);
  /** The state a button's answer brought. */
  const heard = useCallback((extra: ExtraView) => take({ extra, now: Date.now() }), [take]);
  const look = useCallback(async () => {
    if (document.hidden || asking.current) return;
    asking.current = true;
    try {
      const r = await fetch("/api/refresh/status", { cache: "no-store" });
      if (!r.ok) throw new Error(String(r.status));
      take((await r.json()) as FillState);
      setMisses(0);
    } catch { setMisses((n) => n + 1); }
    asking.current = false;
  }, [take]);
  const quick = fast || filling;
  useEffect(() => {
    const h = window.setInterval(look, quick ? POLL_FAST : POLL_SLOW);
    const seen = () => { if (!document.hidden) void look(); };
    document.addEventListener("visibilitychange", seen);
    return () => { window.clearInterval(h); document.removeEventListener("visibilitychange", seen); };
  }, [look, quick]);
  // (the moment between "the program says it ended" and the page letting go of the bar: shown as 100, 100, 100 if it ended well)
  return { s, held, filling, ended, rest, finished: settling && endedWhole(s.extra), heard, look, lost: quick && misses >= 3 };
}

// ------------------------------------------------------------------------------------------------ the bar

/** Download / sort / add to the library, side by side: each fills by its own real count and says its percent. */
export function FillProgress({ locale, held, now, lost, rest = 0, finished = false }: { locale: Locale; held: Held | null; now: number; lost: boolean; rest?: number; finished?: boolean }) {
  const t = tFor(locale);
  const p = held?.p ?? null;
  const at = held?.at ?? 0;
  const step = finished ? 3 : Math.min(2, p ? { download: 0, sort: 1, import: 2 }[p.step] : 0);
  const pcts = stepPercents(step, at, finished);
  const text = finished ? fillText.allDone(t) : p ? stepText(t, p, pcts[Math.min(2, step)]) : "";
  const slow = lost ? fillText.lost(t) : p ? slowText(t, p, now) : "";
  const names = fillText.steps(t);
  return (
    <div data-fill-progress data-rest={rest > 0 ? "" : undefined} data-step={p?.step} data-part={p?.part} data-at={at.toFixed(3)}>
      <div className="flex gap-1.5">
        {names.map((name, i) => {
          const done = i < step;
          const here = i === step;
          // a real number for every step (fill-text.ts position): finished 100, under way at most 99, to come 0; the bar is as long as the number
          const pct = pcts[i];
          return (
            <div key={name} className="min-w-0 flex-1">
              <div className="relative h-2.5 overflow-hidden rounded-full bg-slate-300"
                {...(here ? { role: "progressbar", "aria-label": name, "aria-valuetext": `${text} · ${pct}%`, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pct } : { "aria-hidden": true })}>
                <div className="absolute inset-y-0 left-0 bg-sky-700" style={{ width: `${pct}%` }} data-fill-pct={pct} />
              </div>
              <p className={`mt-0.5 text-xs ${done || here ? "font-semibold text-sky-800" : "text-slate-600"}`} data-fill-label={i}>
                {done && <span aria-hidden>✓ </span>}{name} {pct}%{done && <span className="sr-only">{fillText.done(t)}</span>}
              </p>
            </div>
          );
        })}
      </div>
      {rest > 0 && <p className="mt-1.5 text-xs text-slate-700" data-fill-rest>{fillText.rest(t, rest)}</p>}
      <p className="mt-1.5 min-h-10 font-medium text-slate-900 sm:min-h-5" data-fill-step>{text}{slow && <span className="block text-sm font-normal text-amber-800" data-fill-slow>{slow}</span>}</p>
      {/* read out when the step changes or it stops moving, not at every number */}
      <p className="sr-only" role="status">{lost || slow ? slow : finished ? text : names[step]}</p>
    </div>
  );
}

// ------------------------------------------------------------------------------------------------ turn this off

/** "Turn this off": the live numbers first; with nothing to remove it is off at once, else only after the user confirmed the
 *  numbers they saw (the program answers confirm_needed when they changed meanwhile). */
export function useTurnOff(locale: Locale, { onOff, onExtra }: { onOff: (removed: number) => void; onExtra: (x: ExtraView) => void }) {
  const [counts, setCounts] = useState<Counts | null>(null);
  const [again, setAgain] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function off(seen: number, confirmed: boolean) {
    const r = await sendExtra(confirmed ? { choice: "off", confirm: true, seen } : { choice: "off" });
    if (r.ok) {
      setCounts(null);
      onExtra(r.data.extra);
      onOff(r.data.removed ?? 0);
      return;
    }
    const fresh = r.status === 409 ? (r.data?.counts as Counts | undefined) : undefined;
    if (!fresh) return setErr(errorText(locale, r.code));
    setAgain(confirmed);
    setCounts(fresh);
  }
  async function ask() {
    setBusy(true); setErr(""); setAgain(false);
    const r = await sendExtra({ counts: true });
    if (!r.ok || !r.data.counts) setErr(errorText(locale, r.ok ? "failed" : r.code));
    else if (r.data.counts.will_remove > 0) setCounts(r.data.counts);
    else await off(0, false);
    setBusy(false);
  }
  async function confirm() {
    if (!counts) return;
    setBusy(true); setErr("");
    await off(counts.will_remove, true);
    setBusy(false);
  }
  return { counts, again, busy, err, ask, confirm, cancel: () => { if (busy) return; setCounts(null); setErr(""); } };
}
export type TurnOff = ReturnType<typeof useTurnOff>;

const BTN = "min-h-11 rounded-md px-4 py-1.5 disabled:opacity-40 sm:min-h-0";
export const PRIMARY = `${BTN} bg-blue-700 text-white hover:bg-blue-800`;
export const SECOND = `${BTN} border border-slate-300 bg-white text-slate-900 hover:bg-slate-100`;

export function OffConfirm({ locale, off, children, titleId }: { locale: Locale; off: TurnOff; children?: ReactNode; titleId?: string }) {
  const t = tFor(locale);
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);
  const c = off.counts;
  if (!c) return null;
  return (
    <div data-off-confirm>
      <h3 id={titleId} ref={title} tabIndex={-1} className="font-semibold text-slate-900 focus:outline-none">{fillText.offTitle(t)}</h3>
      {off.again && <p className="mt-1 text-amber-800" role="alert">{fillText.offAgain(t)}</p>}
      <p className="mt-1">{fillText.offRemove(t, c.will_remove)}</p>
      {c.will_keep > 0 && <p className="mt-1">{fillText.offKeep(t, c.will_keep)}</p>}
      {c.filling && <p className="mt-1">{fillText.offStop(t)}</p>}
      {children}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <button type="button" disabled={off.busy} onClick={off.confirm} className={`${BTN} bg-slate-900 text-white hover:bg-slate-700`}>{off.busy ? fillText.removing(t) : fillText.offYes(t)}</button>
        <button type="button" data-autofocus disabled={off.busy} onClick={off.cancel} className={SECOND}>{fillText.offNo(t)}</button>
      </div>
      {off.err && <p className="mt-2 text-rose-700" role="alert">{off.err}</p>}
    </div>
  );
}
