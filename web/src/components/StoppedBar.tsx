"use client";
import Link from "next/link";
import { useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { tFor } from "@/lib/i18n";
import { STOP_BUTTON_ID, STOPPED_MSG_ID } from "./AiStop";
import { useLocale } from "./LocaleProvider";
import { Toast, toastKey, type ToastMsg } from "./Toast";
import { resumeAi } from "./guard-client";
import { clock, resumedText, stoppedLead, stoppedRest } from "./guard-text";
import { refreshGuard, useGuardState } from "./useGuardState";

// The red bar while all AI is stopped (docs/specs/AI底线_设计.md 1.2, 1.3), with "Resume AI". For now it sits at the top of
// every page's content (GuardBanner, from app/template.tsx); once the header carries it, it goes inside <header>. A thin
// bar also stays at the bottom of a narrow window, where the top scrolls away.

export function StoppedBar() {
  const locale = useLocale();
  const t = tFor(locale);
  const s = useGuardState();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const done = useCallback(() => setToast(null), []);

  async function resume() {
    setBusy(true); setFailed(false);
    const r = await resumeAi();
    await refreshGuard();
    setBusy(false);
    if (!r.ok) { setFailed(true); return; }
    // what still waits: single pauses (they stay) and work the stop cut short (listed until closed; "continue these" comes
    // with the background writing, so there is no button for it yet)
    setToast({ key: toastKey(), text: resumedText(t, s?.stoppedItems?.length ?? 0, s?.interrupted?.length ?? 0) });
    // back to a "Stop all AI" button: the header's once it is there, else the one on this page (the AI activity page has one)
    requestAnimationFrame(() => (document.getElementById(STOP_BUTTON_ID) ?? document.querySelector<HTMLElement>("[data-ai-stop-all]"))?.focus());
  }

  const toastEl = <Toast msg={toast} onDone={done} />;
  if (!s?.stopped) return toastEl;
  const time = clock(locale, s.stoppedAt);
  const resumeBtn = (full: boolean) => (
    <button type="button" onClick={resume} disabled={busy} aria-busy={busy || undefined} title={t("只能在这里恢复，你的 AI 恢复不了。", "Only you can resume AI, here; your AI can't.")} data-resume-all
      className={`inline-flex min-h-10 items-center justify-center rounded-md bg-white px-3 text-sm font-medium text-slate-900 hover:bg-rose-50 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:min-h-8 ${full ? "w-full sm:w-auto" : ""}`}>
      {busy ? t("正在恢复…", "Resuming…") : t("恢复 AI", "Resume AI")}
    </button>
  );
  return (
    <>
      <div className="bg-rose-700 text-white print:hidden" role="status" aria-live="polite" data-stopped-bar>
        <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-2 text-sm sm:flex-row sm:items-center sm:gap-4">
          <p className="min-w-0 flex-1 break-words">
            <span id={STOPPED_MSG_ID} tabIndex={-1} className="font-semibold focus:outline-none focus-visible:outline-2 focus-visible:outline-white"><span aria-hidden>■ </span>{stoppedLead(t, s.stoppedBy, time)}</span>{" "}
            {stoppedRest(t)}{" "}
            <Link href="/ai-log" className="inline-flex min-h-10 items-center rounded-sm underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-white sm:min-h-0">{t("看停下了什么 →", "What was stopped →")}</Link>
          </p>
          {resumeBtn(true)}
        </div>
        {failed && <p role="alert" className="mx-auto max-w-6xl px-4 pb-2 text-sm">{t("没恢复成，再点一次。", "Not resumed; press again.")}</p>}
      </div>
      {/* below 768px: a thin bar that stays at the bottom (on <body>: the header's blur would hold a fixed bar inside it) */}
      {createPortal(
        <div className="fixed inset-x-0 bottom-0 z-30 flex min-h-10 items-center gap-3 bg-rose-700 px-4 text-sm text-white md:hidden print:hidden" data-stopped-strip>
          {/* the red bar scrolls away with the header here, so a failed resume is said on this bar too */}
          <span className="min-w-0 flex-1" role={failed ? "alert" : undefined}>{failed ? t("没恢复成，再点一次", "Not resumed; press again") : t("AI 已停下", "AI stopped")}</span>
          <button type="button" onClick={resume} disabled={busy} className="inline-flex min-h-10 items-center rounded-sm font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-white">{t("恢复 AI", "Resume AI")}</button>
        </div>, document.body)}
      {toastEl}
    </>
  );
}

/** Room at the end of the page for the bottom bar below 768px (goes after the footer). */
export function StoppedSpacer() {
  const s = useGuardState();
  return s?.stopped ? <div aria-hidden className="h-10 md:hidden" /> : null;
}
