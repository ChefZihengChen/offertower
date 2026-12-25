"use client";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { tFor } from "@/lib/i18n";
import { STOP_BUTTON_ID, STOPPED_MSG_ID } from "./AiStop";
import { useLocale } from "./LocaleProvider";
import { toast } from "./Toast";
import { resumeAi } from "./guard-client";
import { clock, pausedCount, resumedText, stoppedLead, stoppedRest } from "./guard-text";
import { refreshGuard, useGuardState } from "./useGuardState";
import { press } from "./useStages";

// The red bar while all AI is stopped (docs/specs/AI底线_设计.md 1.2, 1.3), with "Resume AI". It is the last part of the
// header on every page (app/layout.tsx), so from 768px it stays at the top with it. A thin bar also stays at the bottom
// of a narrow window, where the header scrolls away.

const noSubscribe = () => () => {};

export function StoppedBar() {
  const locale = useLocale();
  const t = tFor(locale);
  const s = useGuardState();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  // the bottom strip goes onto <body>, which the server has not got: it is drawn once the page is in the browser (the red bar above it is in the server's page)
  const inBrowser = useSyncExternalStore(noSubscribe, () => true, () => false);

  async function resume() {
    setBusy(true); setFailed(false);
    // what this stop paused (writing, draft kept) is told apart from what the user paused on its own (docs/specs/AI底线_设计.md 1.7)
    const cutByStop = (s?.tailorPaused ?? []).filter((p) => p.error?.startsWith("cut_all")).map((p) => p.card);
    const alone = Math.max(0, pausedCount(s) - cutByStop.length);
    // only what this stop cut off counts as cut off: older leftovers are in the list, not in this sentence
    const since = s?.stoppedAt ? Date.parse(s.stoppedAt) - 2000 : 0;
    const cutList = (s?.interrupted ?? []).filter((c) => Date.parse(c.at) >= since);
    const cutNow = cutList.length, formsNow = cutList.filter((c) => c.kind === "fill" && c.card !== null).length;
    const r = await resumeAi();
    await refreshGuard();
    setBusy(false);
    if (!r.ok) { setFailed(true); return; }
    // what still waits, and where it goes on: the writing paused by this stop has "继续" under "Tailoring" on the apply page and in the
    // list at the top right (and the button here); single pauses stay; what the stop cut off is listed until closed
    const n = cutByStop.length;
    // (with its "继续这 N 份" button it stays until the user closes it: a button that vanishes after twenty seconds is no way on; without one, as before)
    toast({ text: resumedText(t, alone, cutNow, n, formsNow), ...(n ? { keep: true } : { ms: 20000 }),
      actions: n ? [{ text: t(`继续这 ${n} 份`, n === 1 ? "Resume this one" : `Resume these ${n}`), busy: t("正在继续…", "Resuming…"),
        run: async () => { await Promise.all(cutByStop.map((card) => press({ cardId: card }, "resume"))); await refreshGuard(); } }] : undefined });
    // back to the header's "Stop all AI": pressing Enter twice at most stops again, the safe way round
    requestAnimationFrame(() => document.getElementById(STOP_BUTTON_ID)?.focus());
  }

  if (!s?.stopped) return null;
  const time = clock(locale, s.stoppedAt, s.timeZone);
  const resumeBtn = (full: boolean) => (
    <button type="button" onClick={resume} disabled={busy} aria-busy={busy || undefined} title={t("只能在这里恢复，你的 AI 恢复不了。", "Only you can resume AI, here; your AI can't.")} data-resume-all
      className={`inline-flex min-h-10 items-center justify-center rounded-md bg-white px-3 text-sm font-medium text-slate-900 hover:bg-rose-50 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white sm:min-h-8 ${full ? "w-full sm:w-auto" : ""}`}>
      {busy ? t("正在恢复…", "Resuming…") : t("恢复 AI", "Resume AI")}
    </button>
  );
  return (
    <>
      <div className="bg-rose-700 text-white print:hidden" role="status" aria-live="polite" data-stopped-bar>
        <div className="mx-auto flex max-w-5xl min-[1440px]:max-w-6xl flex-col gap-2 px-4 py-2 text-sm sm:flex-row sm:items-start sm:gap-4">
          {/* the link inside is inline: its padding gives a 40px place to tap on a phone without making its line taller.
              sm:py-1.5 with items-start: the first 20px line is centred on the 32px button, also when the words take two lines */}
          <p className="min-w-0 flex-1 break-words sm:py-1.5">
            <span id={STOPPED_MSG_ID} tabIndex={-1} className="font-semibold focus:outline-none focus-visible:outline-2 focus-visible:outline-white"><span aria-hidden>■ </span>{stoppedLead(t, s.stoppedBy, time)}</span>{" "}
            {stoppedRest(t)}{" "}
            <Link href="/ai-log" className="rounded-sm py-2.5 underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-white sm:py-0">{t("看停下了什么 →", "What was stopped →")}</Link>
          </p>
          {resumeBtn(true)}
        </div>
        {failed && <p role="alert" className="mx-auto max-w-5xl min-[1440px]:max-w-6xl px-4 pb-2 text-sm">{t("没恢复成，再点一次。", "Not resumed; press again.")}</p>}
      </div>
      {/* below 768px: a thin bar that stays at the bottom (on <body>: the header's blur would hold a fixed bar inside it) */}
      {inBrowser && createPortal(
        <div className="fixed inset-x-0 bottom-0 z-30 flex min-h-10 items-center gap-3 bg-rose-700 px-4 text-sm text-white md:hidden print:hidden" data-stopped-strip>
          {/* the red bar scrolls away with the header here, so a failed resume is said on this bar too */}
          <span className="min-w-0 flex-1" role={failed ? "alert" : undefined}>{failed ? t("没恢复成，再点一次", "Not resumed; press again") : t("AI 已停下", "AI stopped")}</span>
          <button type="button" onClick={resume} disabled={busy} aria-busy={busy || undefined} className="inline-flex min-h-10 items-center rounded-sm font-medium underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-white disabled:opacity-60">{busy ? t("正在恢复…", "Resuming…") : t("恢复 AI", "Resume AI")}</button>
        </div>, document.body)}
    </>
  );
}

/** Room at the end of the page for the bottom bar below 768px (goes after the footer). */
export function StoppedSpacer() {
  const s = useGuardState();
  return s?.stopped ? <div aria-hidden className="h-10 md:hidden" /> : null;
}
