"use client";
import { useCallback, useRef, useState } from "react";
import { tFor } from "@/lib/i18n";
import { AiRunning } from "./AiRunning";
import { useLocale } from "./LocaleProvider";
import { btn, focusRing } from "./ui";
import { stopAi } from "./guard-client";
import { countLabel, countText, stopTitle } from "./guard-text";
import { refreshGuard, useGuardState } from "./useGuardState";

// The header's right side (docs/specs/AI底线_设计.md 1.2, 1.3, 1.6): "2 件在做 ▾" (opens the list of what AI is doing,
// to pause one thing) and, set apart by a gap and a line, [■ 停下所有 AI] (one press, no question). The two look
// different on purpose: words without a frame and ▾ against a framed button with ■. Once everything is stopped the
// button leaves the header: the red bar (StoppedBar) holds "Turn AI back on".

export const STOP_BUTTON_ID = "oj-stop-all";
export const STOPPED_MSG_ID = "oj-stopped-msg";

/** "Stop all AI" on its own, for a page (the AI activity page) while the header does not carry it. Works whether or not
 *  anything runs; gone while everything is stopped (the red bar above then holds "Resume AI"). */
export function StopAllButton() {
  const t = tFor(useLocale());
  const s = useGuardState();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (s?.stopped) return null;
  async function stopAll() {
    if (busy) return;
    setBusy(true); setFailed(false);
    const r = await stopAi({}, 3000);
    await refreshGuard();
    setBusy(false);
    if (!r.ok) { setFailed(true); return; }
    window.scrollTo({ top: 0 });
    requestAnimationFrame(() => document.getElementById(STOPPED_MSG_ID)?.focus());
  }
  return (
    <div className="flex flex-col items-stretch gap-1 sm:items-end">
      <button type="button" onClick={stopAll} disabled={busy} aria-busy={busy || undefined} title={stopTitle(t, s?.running.length ?? 0)}
        className={`${btn.secondary} whitespace-nowrap`} data-ai-stop-all>
        <span aria-hidden className="inline-block h-2.5 w-2.5 bg-slate-700" />
        {busy ? t("正在停下…", "Stopping…") : t("停下所有 AI", "Stop all AI")}
      </button>
      {failed && <p role="alert" className="max-w-xs text-sm text-rose-700">{t("没停成，网页没有回答。再点一次；还不行就在终端按 Ctrl+C 关掉网页，AI 也会一起停。", "It didn't stop: the page got no answer. Press again; if that fails, press Ctrl+C in the terminal to close the app, and AI stops with it.")}</p>}
    </div>
  );
}

export function AiStop() {
  const locale = useLocale();
  const t = tFor(locale);
  const s = useGuardState();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const countBtn = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  const back = useCallback(() => countBtn.current?.focus(), []);

  const running = s?.running.length ?? 0;
  const paused = s?.stoppedItems?.length ?? 0;
  const cut = s?.interrupted?.length ?? 0;
  const showCount = running + paused + cut > 0;

  async function stopAll() {
    setBusy(true); setFailed(false);
    const r = await stopAi({}, 3000);
    await refreshGuard();
    setBusy(false);
    if (!r.ok) { setFailed(true); return; }
    // the focus goes to the red bar's sentence, not to its "Turn AI back on": a second Enter must not undo the stop
    requestAnimationFrame(() => document.getElementById(STOPPED_MSG_ID)?.focus());
  }

  return (
    <div className="relative flex items-center" data-ai-stop>
      {showCount && (
        <>
          <button ref={countBtn} type="button" data-ai-count aria-expanded={open} aria-label={countLabel(t, running, paused, cut)} onClick={() => setOpen((o) => !o)}
            className={`inline-flex min-h-10 items-center gap-1 rounded-md px-2 text-sm text-slate-700 hover:bg-slate-100 sm:min-h-8 ${focusRing}`}>
            <span className="hidden whitespace-nowrap sm:inline" aria-hidden>{countText(t, running, paused, false, cut)}</span>
            <span className="whitespace-nowrap sm:hidden" aria-hidden>{countText(t, running, paused, true, cut)}</span>
            <span aria-hidden className={paused && !running ? "text-amber-800" : ""}>{open ? "▴" : "▾"}</span>
          </button>
          {!s?.stopped && <span aria-hidden className="mx-2 h-6 w-px bg-slate-200 sm:mx-3" />}
        </>
      )}
      {!s?.stopped && (
        <button id={STOP_BUTTON_ID} type="button" onClick={stopAll} disabled={busy} aria-busy={busy || undefined} title={stopTitle(t, running)}
          className={`${btn.secondarySm} whitespace-nowrap`} data-ai-stop-all>
          <span aria-hidden className="inline-block h-2.5 w-2.5 bg-slate-700" />
          {busy ? t("正在停下…", "Stopping…") : t("停下所有 AI", "Stop all AI")}
        </button>
      )}
      {failed && (
        <p role="alert" className="absolute right-0 top-full z-30 mt-2 w-72 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900 shadow-lg">
          {t("没停成，网页没有回答。再点一次；还不行就在终端按 Ctrl+C 关掉网页，AI 也会一起停。", "It didn't stop: the page got no answer. Press again; if that fails, press Ctrl+C in the terminal to close the app, and AI stops with it.")}
        </p>
      )}
      {open && s && <AiRunning state={s} onClose={close} returnTo={back} anchor={countBtn} />}
    </div>
  );
}
