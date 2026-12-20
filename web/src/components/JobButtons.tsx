"use client";
import type { ReactNode } from "react";
import type { Locale } from "@/lib/i18n";
import type { Quota } from "@/lib/types";
import { SaveButton } from "./SaveButton";
import { canSave } from "./stage-text";
import { TailorButton } from "./TailorButton";
import { useJob, type Job, type JobState } from "./useStages";

/** "☆ 收藏" and "定制材料" side by side, drawn from a job's state (useJob). In a narrow window each takes half the width;
 *  once there is a sentence to read, or only one of them is left, it is one column. */
export function JobButtonsView({ locale, job, s, sample = false, size = "sm", tone = "primary", className = "", appliedOn = "" }: {
  locale: Locale; job: Job; s: JobState; sample?: boolean; size?: "sm" | "md"; tone?: "primary" | "secondary"; className?: string; appliedOn?: string;
}) {
  const about = [job.company, job.title].filter(Boolean).join(" · ");
  const save = canSave(s.stage, s.saved);
  const two = save && !s.refused;
  return (
    <div data-job-buttons className={`${two ? "grid grid-cols-2" : "flex flex-col"} items-start gap-2 sm:flex sm:flex-row sm:items-start ${className}`}>
      {save && <SaveButton locale={locale} saved={s.saved} busy={s.busy} size={size} about={about} className={two ? "w-full sm:w-auto" : ""} onToggle={() => void (s.saved ? s.unsave() : s.save())} />}
      {/* a closed job that is still saved keeps its star; the word "closed" stands where the other button was */}
      <TailorButton locale={locale} stage={s.stage} auto={s.auto} cardId={s.cardId} sample={sample && (!s.stage || save)} made={job.made} busy={s.busy} starting={s.starting} refused={s.refused} about={about} size={size} tone={tone} appliedOn={appliedOn}
        chat={s.chat} chatPaused={s.chatPaused} onTakeOver={() => void s.takeOver()}
        className={two ? "w-full sm:w-auto" : ""} onTailor={() => void s.tailor()} onPause={() => void s.pause()} onResume={() => void s.resume()} onUndo={() => void s.undo()} />
    </div>
  );
}

/** The same for a page the server drew (search, a job's own page): the job's state is kept here. after: what stands beside
 *  it, from where the job is now; given as it is, it stands there while the job is being tailored or paused. */
export function JobButtons({ locale, job, quota, sample, size, after, className }: {
  locale: Locale; job: Job; quota: Quota; sample?: boolean; size?: "sm" | "md"; after?: ReactNode | ((s: JobState) => ReactNode); className?: string;
}) {
  const s = useJob(job, { locale, quota });
  const view = <JobButtonsView locale={locale} job={job} s={s} sample={sample} size={size} className={className} />;
  if (!after) return view;
  return <div className="flex flex-wrap items-center gap-x-5 gap-y-2">{view}{typeof after === "function" ? after(s) : s.stage === "tailoring" || s.stage === "paused" ? after : null}</div>;
}
