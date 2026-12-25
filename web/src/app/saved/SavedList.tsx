"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { companyWord } from "@/components/company";
import { sendKept } from "@/components/keep";
import { StepLink } from "@/components/StepLink";
import { canSave, costLine, starting, whyNotMade } from "@/components/stage-text";
import { TailorButton } from "@/components/TailorButton";
import { SampleTag } from "@/components/TailorAll";
import { toast } from "@/components/Toast";
import { btn, focusRing } from "@/components/ui";
import { atNow, useJob, useLive, useLiveQuota, type Job } from "@/components/useStages";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText } from "@/lib/labels";
import type { Quota } from "@/lib/types";

export type SavedJob = Job & { cardId: number; facts: string; url: string | null; href: string; sample: boolean;
  /** the user's AI began it in a chat and did not finish */
  stopped: boolean };

/** The saved jobs, with "tailor them all". A row stays where it is after "tailor" (it says how that is going) and goes only
 *  when it is taken out, with Undo at the bottom of the window. none: what stands here when the last one is gone. */
export function SavedList({ locale, jobs, quota: quota0, ai, none }: { locale: Locale; jobs: SavedJob[]; quota: Quota; ai: string | null; none: ReactNode }) {
  const t = tFor(locale);
  const router = useRouter();
  const live = useLive();
  const quota = useLiveQuota(quota0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const now = (j: SavedJob) => atNow(live, j).stage;
  const still = jobs.filter((j) => { const s = now(j); return s === "saved" || s === "idle" || (s === "closed" && j.saved); });
  const can = still.filter((j) => !j.sample && !j.closed && now(j) !== "closed");

  async function all() {
    if (busy) return;
    setBusy(true);
    setErr(null);
    // how many and what it uses stand beside the button: it is not asked again
    const r = await sendKept<{ queued: number }>("/api/cards/tailor-all", {});
    if (!r.ok) { setBusy(false); setErr(r.code); return; }
    if (r.data.queued !== can.length) toast({ text: t(`开始了 ${r.data.queued} 个。`, `${r.data.queued} started.`) });
    router.push("/apply");
  }
  const why = err ? whyNotMade(t, err, { ai }) : null;
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <h1 className="text-xl font-semibold">{t(`收藏夹（${still.length}）`, `Saved jobs (${still.length})`)}</h1>
        {can.length > 1 && (
          <button type="button" data-tailor-all onClick={() => void all()} disabled={busy} aria-busy={busy} aria-describedby="tailor-all-cost" className={`${btn.primary} max-sm:w-full sm:ml-auto`}>
            {busy ? starting(t) : t(`全部定制（${can.length} 个）`, `Tailor all (${can.length})`)}
          </button>
        )}
        {can.length > 1 && (
          <p id="tailor-all-cost" className="w-full text-sm text-slate-600">
            {costLine(t, ai)}{t("同时做 2 个。", " Two at a time.")}
          </p>
        )}
        {err && (
          <div role="alert" className="flex w-full flex-wrap items-center gap-x-4 gap-y-1 text-sm text-rose-700">
            <span>{why?.text ?? errorText(locale, err)}</span>
            {why?.next.map((n) => n !== "retry" && <StepLink key={n.href} to={n} look={btn.secondarySm} />)}
          </div>
        )}
      </div>
      {jobs.every((j) => !now(j)) && none}
      <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 empty:hidden">
        {jobs.map((j) => <SavedRow key={j.cardId} locale={locale} job={j} quota={quota} ai={ai} alone={can.length === 1} />)}
      </ul>
    </>
  );
}

function SavedRow({ locale, job, quota, ai, alone }: { locale: Locale; job: SavedJob; quota: Quota; ai: string | null; alone: boolean }) {
  const t = tFor(locale);
  const s = useJob(job, { locale, quota, view: "saved" });
  const name = job.company || job.title;
  // taken out: the row is gone; the note at the bottom can bring it back
  if (!s.saved && (!s.stage || s.stage === "closed")) return null;
  async function out() {
    if (await s.unsave()) toast({ text: t(`已取消收藏「${name}」`, `${name} removed from saved`), actions: [{ text: t("撤销", "Undo"), run: () => void s.save() }] });
  }
  const closed = s.stage === "closed";
  const idle = canSave(s.stage, s.saved);
  return (
    <li data-saved-row={job.cardId} className={`flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-start sm:gap-4 sm:py-3 ${closed ? "bg-slate-50" : ""}`}>
      <Link href={job.href} className={`block min-w-0 rounded-sm sm:flex-1 ${focusRing}`}>
        <p className="font-medium break-words">{companyWord(t, job.company)}{job.sample && <SampleTag locale={locale} className="ml-2" />}</p>
        <p className="text-sm break-words text-slate-700">{job.title}</p>
        {job.facts && <p className="mt-0.5 text-sm break-words text-slate-600">{job.facts}</p>}
        {job.stopped && s.stage === "idle" && <p data-chat-stopped className="mt-1 text-sm text-amber-800">{s.chat ? t("对话里的 AI 没写完，可以接着在对话里说，或点【改由网页来做】。", "Your AI did not finish this in the chat. Go on in the chat, or press \"Do it from the web page\".")
              : t("对话里的 AI 没写完，可以接着在对话里说，或点【定制材料】。", "Your AI did not finish this in the chat. Go on in the chat, or press \"Tailor materials\".")}</p>}
      </Link>
      {/* the buttons on the line of the company (32px on its 24px line: -mt-1), all of them on one top line, as in the job library */}
      <div className="flex flex-col gap-x-4 gap-y-2 sm:-mt-1 sm:shrink-0 sm:flex-row-reverse sm:items-start">
        <div className={`${idle && !closed && !s.refused && job.url ? "grid grid-cols-2" : "flex flex-col"} items-start gap-2 sm:flex sm:flex-row sm:items-start`}>
          {job.url && !closed && <a href={job.url} target="_blank" rel="noreferrer" aria-label={t(`打开链接：${name}`, `Open link: ${name}`)} className={`${btn.secondarySm} whitespace-nowrap`}>{t("打开链接 ↗", "Open link ↗")}</a>}
          <TailorButton locale={locale} stage={s.stage} auto={s.auto} cardId={s.cardId} sample={job.sample && idle} made={job.made} busy={s.busy} starting={s.starting} refused={s.refused} ai={ai} about={[job.company, job.title].filter(Boolean).join(" · ")}
            posting={job.url} tone={alone ? "primary" : "secondary"} className="w-full sm:w-auto" chat={s.chat} chatPaused={s.chatPaused} onTakeOver={() => void s.takeOver()} onTailor={() => void s.tailor()} onPause={() => void s.pause()} onResume={() => void s.resume()} onUndo={() => void s.undo()} />
        </div>
        {idle && <button type="button" onClick={() => void out()} aria-label={t(`取消收藏：${name}`, `Remove from saved: ${name}`)} className={`${btn.secondarySm} self-start whitespace-nowrap`}><span aria-hidden className="text-amber-700">★</span>{t("取消收藏", "Remove from saved")}</button>}
      </div>
    </li>
  );
}
