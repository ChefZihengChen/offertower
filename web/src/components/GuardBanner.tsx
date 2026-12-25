"use client";
import Link from "next/link";
import { useState } from "react";
import { tFor } from "@/lib/i18n";
import { useLocale } from "./LocaleProvider";
import { btn, link } from "./ui";
import { resumeAi, type Scope } from "./guard-client";
import { clock, goneJob, jobsStoppedText, kindStoppedText, kindTitle, listJobName, onwardFillText, pausedJobs, pausedStep, pausedWriteStep, restartText, type StoppedItem } from "./guard-text";
import { CopyCode } from "@/app/help/api/CopyCode";
import { stepWord } from "./stage-text";
import type { Auto } from "@/lib/queue";
import { refreshGuard, useGuardState } from "./useGuardState";
import { poll, press } from "./useStages";

// What is stopped short of everything, right under the header on every page (app/layout.tsx), with the way to resume
// it right there. The user's AI tells the user "press Resume at the top of the web page": this is where they find it.
//   - all AI stopped: not here; the red bar inside the header says it, with "Resume AI" (StoppedBar)
//   - one kind stopped (all writing, all form filling, the AI in the chat): one line each, "Resume"
//   - single jobs stopped: one line ("AI is stopped for 2 jobs") that opens the list, "Resume" on each
// Nothing stopped: nothing here, no room taken. The same items are also in the header's list ("1 件已停下 ▾", AiStop),
// with the same "Resume": one state, two ways to it.

export function GuardBanner() {
  return <><RestartBar /><ItemsBar /></>;
}

/** Open JobHunt was updated while the website runs (lib/guard/code-version.ts): AI waits, and the way to restart is said here, on every
 *  page, also while AI is stopped. It goes when the website has been restarted (the new server does not have it). */
function RestartBar() {
  const t = tFor(useLocale());
  const s = useGuardState();
  if (!s?.restart) return null;
  const r = restartText(t, s.restart.deps);
  return (
    <div className="border-b border-amber-300 bg-amber-50 text-sm text-amber-950 print:hidden" role="region" aria-label={r.title} data-restart-needed={s.restart.deps ? "deps" : "code"}>
      <div className="mx-auto max-w-5xl min-[1440px]:max-w-6xl px-4 py-3">
        <p className="font-medium" role="status">{r.title}</p>
        <p className="mt-1 break-words">{r.why}</p>
        <ol className="mt-2 list-decimal space-y-1 pl-5">
          {r.steps.map((x) => (
            <li key={x.text} className="break-words">{x.text}{x.cmd && <CopyCode code={x.cmd} copyLabel={t("复制", "Copy")} copiedLabel={t("已复制", "Copied")} />}</li>
          ))}
        </ol>
      </div>
    </div>
  );
}

function ItemsBar() {
  const locale = useLocale();
  const t = tFor(locale);
  const s = useGuardState();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // a job's form filling was resumed from here: the form that was open stays as it was, so the way on is said where the user looks
  const [onward, setOnward] = useState<{ card: number; name: string }[]>([]);
  if (!s || s.stopped) return null;                     // the red bar says it all while everything is stopped
  const items = s.stoppedItems ?? [];
  const kinds = items.filter((i) => i.card === null);
  // the same jobs the header counts as paused (guard-text pausedJobs): single stops of the guard AND jobs whose writing is paused, so that
  // "AI is paused for N jobs" here and "N paused" in the header never disagree
  const jobs = pausedJobs(s);
  // a job paused again since it was resumed here: "resumed" is old news (one thing at a time, the latest)
  if (onward.some((o) => items.some((i) => i.kind === "fill" && i.card === o.card))) setOnward((x) => x.filter((o) => !items.some((i) => i.kind === "fill" && i.card === o.card)));
  if (!items.length && !onward.length) return null;

  const key = (i: StoppedItem) => `${i.kind}:${i.card}`;
  async function resume(i: StoppedItem & { writing?: boolean }) {
    const k = key(i);
    setBusy(k); setErr(null);
    // writing paused on the page (or by a stop) is the tailoring's own state: its own Resume, as the list in the header does
    const r = i.writing && i.card !== null ? await press({ cardId: i.card }, "resume") : await resumeAi({ kind: i.kind, card: i.card } as Scope);
    await Promise.all([refreshGuard(), poll()]);   // (resuming writing goes on with it: the Tailoring rows read it)
    setBusy(null);
    if (!r.ok) setErr(k);
    else if (i.kind === "fill" && i.card !== null) setOnward((o) => [...o.filter((x) => x.card !== i.card), { card: i.card!, name: listJobName(t, i, i.card) }]);
  }
  const resumeBtn = (i: StoppedItem & { writing?: boolean }, name: string) => (
    <button type="button" onClick={() => resume(i)} disabled={busy === key(i)} aria-busy={busy === key(i) || undefined}
      aria-label={`${t("继续", "Resume")}: ${name}`} className={`w-full shrink-0 sm:w-auto ${btn.secondarySm}`} data-resume-item={key(i)}>
      {busy === key(i) ? t("正在继续…", "Resuming…") : t("继续", "Resume")}
    </button>
  );
  const failed = (i: StoppedItem) => err === key(i) && <p role="alert" className="text-rose-700">{t("没继续成，再点一次。", "Not resumed; press again.")}</p>;

  return (
    <div className="border-b border-amber-200 bg-amber-50 text-sm text-amber-950 print:hidden" role="region" aria-label={t("暂停的 AI", "Paused AI")} data-stopped-items>
      {onward.length > 0 && (
        <div className="mx-auto max-w-5xl min-[1440px]:max-w-6xl px-4 py-2" data-resumed-fill role="status">
          {onward.map((o) => (
            <p key={o.card} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{onwardFillText(t, o.name)}</span>
              <Link href={`/apply/${o.card}`} className={`inline-flex min-h-10 items-center sm:min-h-0 ${link}`}>{t("看材料 →", "See materials →")}</Link>
              <button type="button" onClick={() => setOnward((x) => x.filter((y) => y.card !== o.card))} className={`inline-flex min-h-10 items-center sm:min-h-0 ${link}`}>{t("知道了", "Got it")}</button>
            </p>
          ))}
        </div>
      )}
      <div className="mx-auto max-w-5xl min-[1440px]:max-w-6xl divide-y divide-amber-200 px-4">
        {kinds.map((i) => (
          <div key={key(i)} className="flex flex-col gap-2 py-2 sm:flex-row sm:items-center sm:gap-4" data-stopped-kind={i.kind ?? "all"}>
            <div className="min-w-0 flex-1">
              <p className="break-words"><span aria-hidden>■ </span>{kindStoppedText(t, i.kind, i.by, clock(locale, i.at, s.timeZone))}</p>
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
                        <p className="text-amber-900">{i.writing ? pausedWriteStep(t, { error: i.error ?? null, step: i.step ?? null }, clock(locale, i.at, s.timeZone), (x) => stepWord(t, x as Auto["step"])) : pausedStep(t, i, clock(locale, i.at, s.timeZone))}</p>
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
