"use client";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type MouseEvent } from "react";
import { FillProgress, knownNames, OffConfirm, PRIMARY, SECOND, type Offer, type TurnOff } from "@/components/FillParts";
import { fillText, sizeText, type Held } from "@/components/fill-text";
import { useDialog } from "@/components/useDialog";
import { tFor, type Locale } from "@/lib/i18n";
import type { ExtraLine } from "@/lib/refresh-core.mjs";

/** A click this soon after the dialog appeared was meant for the page under it. */
const GRACE_MS = 500;

/**
 * The daily pop-up (docs/specs/大公司岗位_自动补设计.md): what is being added, from where, how big, the progress, and three ways on.
 * onShown is called once it has been drawn: only then does the download start. Esc, the dimmed page and the blue button are
 * all "continue in the background". result: how it ended, when it ended while this was open.
 */
export function FillDialog({ locale, offer, companies, held, now, lost, off, busy, err, result, quiet, rest, finished, onShown, onClose, onSkip, onQuiet, onRetry }: {
  locale: Locale; offer: Offer; companies: string[]; held: Held | null; now: number; lost: boolean; off: TurnOff; busy: boolean; err: string;
  result: Pick<ExtraLine, "text" | "search" | "action"> | null; quiet: boolean; rest: number; finished: boolean;
  onShown: () => void; onClose: () => void; onSkip: () => void; onQuiet: (on: boolean) => void; onRetry: () => void;
}) {
  const t = tFor(locale);
  const box = useRef<HTMLDivElement>(null);
  const title = useId();
  const [ready, setReady] = useState(false);   // the first half second is over
  const confirming = !!off.counts;
  const leave = () => { if (!ready) return; if (!confirming) onClose(); else if (!off.busy) off.cancel(); };   // while the jobs are being removed it stays
  useDialog(box, leave);

  // drawn: two frames after it was put on the page. Told once, though React runs effects twice in development.
  const told = useRef(false);
  const shownRef = useRef(onShown);
  useEffect(() => { shownRef.current = onShown; });
  useEffect(() => {
    let b = 0;
    const a = requestAnimationFrame(() => { b = requestAnimationFrame(() => { if (!told.current) { told.current = true; shownRef.current(); } }); });
    const h = window.setTimeout(() => setReady(true), GRACE_MS);
    return () => { cancelAnimationFrame(a); cancelAnimationFrame(b); window.clearTimeout(h); };
  }, []);
  // the buttons of another view took the place of the focused one: the focus goes to the first of them
  const view = confirming ? "off" : result ? "result" : "run";
  const was = useRef(view);
  useEffect(() => {
    if (was.current !== view && view !== "off") box.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    was.current = view;
  }, [view]);

  const when = (f: () => void) => (e: MouseEvent) => { e.preventDefault(); if (ready) f(); };
  const row = (label: string, body: string) => (
    <div className="grid grid-cols-[5rem_1fr] gap-2"><dt className="text-slate-600">{label}</dt><dd className="min-w-0">{body}</dd></div>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-3 sm:items-center sm:p-6 print:hidden" data-fill-dialog={view}
      onMouseDown={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); leave(); }}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={title}
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-xl flex-col rounded-xl bg-white text-sm text-slate-800 shadow-xl sm:max-h-[calc(100dvh-3rem)]">
        {confirming ? <div className="overflow-y-auto p-5"><OffConfirm locale={locale} off={off} titleId={title} /></div> : (
          <>
            <div className="overflow-y-auto px-5 pt-5">
              <h2 id={title} className="text-lg font-semibold leading-snug text-slate-900">{result ? fillText.ended(t) : rest > 0 ? fillText.titleRest(t) : fillText.title(t)}</h2>
              {result ? (
                <p className="mt-3" role="status" data-fill-result>{result.text}{result.search && <>{" "}<Link href="/library" className="font-medium underline">{fillText.search(t)}</Link></>}</p>
              ) : (
                <>
                  <dl className="mt-3 space-y-1.5">
                    {row(fillText.what(t), fillText.whatBody(t, knownNames(companies, 3)))}
                    {row(fillText.source(t), fillText.sourceBody(t))}
                    {row(fillText.size(t), offer.approx_mb === 0 ? fillText.sizePending(t) : sizeText(t, offer.first, offer.last_mb))}
                  </dl>
                  <div className="mt-4"><FillProgress locale={locale} held={held} now={now} lost={lost} rest={rest} finished={finished} /></div>
                  <p className="mt-1.5 text-xs text-slate-600">{fillText.small(t)}</p>
                  <label className="mt-2 flex min-h-11 w-fit cursor-pointer items-center gap-2 sm:min-h-8">
                    <input type="checkbox" checked={quiet} onChange={(e) => onQuiet(e.target.checked)} className="h-4 w-4" />{fillText.quiet(t)}
                  </label>
                </>
              )}
            </div>
            <div className="px-5 pb-4 pt-3">
              {(err || off.err) && <p role="alert" className="mb-2 rounded-md bg-rose-50 p-2 text-rose-800">{err || off.err}</p>}
              {result ? (
                <div className="flex gap-2">
                  <button type="button" data-autofocus onClick={onClose} className={`${PRIMARY} flex-1 sm:flex-none`}>{fillText.ok(t)}</button>
                  {result.action === "retry" && <button type="button" disabled={busy} onClick={onRetry} className={`${SECOND} flex-1 sm:flex-none`}>{fillText.retry(t)}</button>}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" data-autofocus onClick={when(onClose)} className={`${PRIMARY} w-full sm:w-auto`}>{fillText.background(t)}</button>
                    <button type="button" disabled={busy || off.busy} onClick={when(onSkip)} className={`${SECOND} flex-1 sm:flex-none`}>{fillText.skip(t)}</button>
                    <button type="button" disabled={busy || off.busy} onClick={when(off.ask)} className={`${SECOND} flex-1 sm:flex-none`}>{fillText.off(t)}</button>
                  </div>
                  <p className="mt-2 text-xs text-slate-600">{fillText.escape(t)}</p>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
