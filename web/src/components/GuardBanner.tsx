"use client";
import Link from "next/link";
import { useState } from "react";
import { tFor } from "@/lib/i18n";
import { useLocale } from "./LocaleProvider";
import { StoppedBar, StoppedSpacer } from "./StoppedBar";
import { btn, link } from "./ui";
import { resumeAi, type Scope } from "./guard-client";
import { clock, goneJob, jobsStoppedText, kindStoppedText, kindTitle, listJobName, pausedStep, type StoppedItem } from "./guard-text";
import { refreshGuard, useGuardState } from "./useGuardState";

// What is stopped, at the top of every page's content, with the way to resume it right there (app/template.tsx puts it
// on every page). The user's AI tells the user "press Resume at the top of the web page": this is where they find it.
//   - all AI stopped: the red bar, "Resume AI" (StoppedBar)
//   - one kind stopped (all writing, all form filling, the AI in the chat): one line each, "Resume"
//   - single jobs stopped: one line ("AI is stopped for 2 jobs") that opens the list, "Resume" on each
// Nothing stopped: nothing here, no room taken.
// When the header carries the stop button and the red bar (layout.tsx), drop <GuardBanner /> from app/template.tsx and
// put <StoppedBar /> in the header as planned; the kind and job lines can stay here or move into the header's list.

export function GuardBanner() {
  return (
    <>
      <StoppedBar />
      <ItemsBar />
    </>
  );
}
export { StoppedSpacer };

function ItemsBar() {
  const locale = useLocale();
  const t = tFor(locale);
  const s = useGuardState();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (!s || s.stopped) return null;                     // the red bar says it all while everything is stopped
  const items = s.stoppedItems ?? [];
  const kinds = items.filter((i) => i.card === null);
  const jobs = items.filter((i) => i.card !== null);
  if (!items.length) return null;

  const key = (i: StoppedItem) => `${i.kind}:${i.card}`;
  async function resume(i: StoppedItem) {
    const k = key(i);
    setBusy(k); setErr(null);
    const r = await resumeAi({ kind: i.kind, card: i.card } as Scope);
    await refreshGuard();
    setBusy(null);
    if (!r.ok) setErr(k);
  }
  const resumeBtn = (i: StoppedItem, name: string) => (
    <button type="button" onClick={() => resume(i)} disabled={busy === key(i)} aria-busy={busy === key(i) || undefined}
      aria-label={`${t("恢复", "Resume")}: ${name}`} className={`w-full shrink-0 sm:w-auto ${btn.secondarySm}`} data-resume-item={key(i)}>
      {busy === key(i) ? t("正在恢复…", "Resuming…") : t("恢复", "Resume")}
    </button>
  );
  const failed = (i: StoppedItem) => err === key(i) && <p role="alert" className="text-rose-700">{t("没恢复成，再点一次。", "Not resumed; press again.")}</p>;

  return (
    <div className="border-b border-amber-200 bg-amber-50 text-sm text-amber-950 print:hidden" role="region" aria-label={t("停下的 AI", "Stopped AI")} data-stopped-items>
      <div className="mx-auto max-w-6xl divide-y divide-amber-200 px-4">
        {kinds.map((i) => (
          <div key={key(i)} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:gap-4" data-stopped-kind={i.kind ?? "all"}>
            <div className="min-w-0 flex-1">
              <p className="break-words"><span aria-hidden>■ </span>{kindStoppedText(t, i.kind, i.by, clock(locale, i.at))}</p>
              {failed(i)}
            </div>
            {resumeBtn(i, kindTitle(t, i.kind))}
          </div>
        ))}
        {jobs.length > 0 && (
          <div className="py-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p className="min-w-0 break-words"><span aria-hidden>■ </span>{jobsStoppedText(t, jobs.length)}</p>
              <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="oj-stopped-jobs"
                className={`inline-flex min-h-10 items-center sm:min-h-0 ${link}`} data-stopped-jobs-toggle>
                {open ? t("收起 ▴", "Hide ▴") : t("看是哪几个 ▾", "Show which ▾")}
              </button>
            </div>
            {open && (
              <ul id="oj-stopped-jobs" className="mt-1 divide-y divide-amber-100">
                {jobs.map((i) => {
                  const name = listJobName(t, i, i.card);
                  return (
                    <li key={key(i)} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:gap-4" data-stopped-job={i.card ?? ""}>
                      <div className="min-w-0 flex-1">
                        <p className="break-words font-medium">{i.card !== null && name !== goneJob(t, i.card) ? <Link href={`/apply/${i.card}`} className={link}>{name}</Link> : name}</p>
                        <p className="text-amber-900">{pausedStep(t, i, clock(locale, i.at))}</p>
                        {failed(i)}
                      </div>
                      {resumeBtn(i, name)}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
