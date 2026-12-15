import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { applied, jobOf, toApply } from "@/lib/cards";
import { getT } from "@/lib/locale";
import { quotaOf } from "@/lib/quota";
import { SponsorBadge } from "@/components/JobDetail";
import { GoalNote, QuotaLine } from "@/components/Quota";
import { SampleTag, TailorAll } from "@/components/TailorAll";
import { applySig, isReady, waitingCount } from "@/lib/queue";
import { LiveRefresh } from "./LiveRefresh";
import { StartQueue } from "./StartQueue";
import { UnapplyButton } from "./UnapplyButton";
import { ExtensionNote } from "./ExtensionNote";
import { StaleNote } from "./PackNotes";
import { PrepStatus } from "./PrepStatus";
import { isClosed } from "./prep-text";

// "要投的" (PRD F12): every job the user wants, with its pack's state. Ticking "applied" moves it to the folded list
// below; this is not a tracking board (no stages after applying).
/** What the list says when "Submitted, next" has gone through the ready jobs: the ones still ready are the ones skipped. */
const doneText = (t: (zh: string, en: string) => string, skipped: number, waiting: number) => {
  const ai = waiting > 0 ? t(`还有 ${waiting} 份等你的 AI。`, `${waiting} still wait for your AI.`) : "";
  if (skipped > 0) return t(`还有 ${skipped} 份写好了还没投（你跳过的）。`, `${skipped} ready but not sent yet (the ones you skipped).`) + (ai ? " " + ai : "");
  return t("写好的都投完了。", "All ready jobs are sent.") + (ai ? " " + ai : "");
};

export default async function ApplyList({ searchParams }: PageProps<"/apply">) {
  const user = await requireUser();
  const { locale, t } = await getT();
  const [list, done, quota] = await Promise.all([toApply(user.id), applied(user.id), quotaOf(user.id)]);
  const ready = list.filter(isReady);
  const waiting = waitingCount(list);
  const finished = (await searchParams).done === "1";
  return (
    <div className="mx-auto max-w-4xl px-4 py-5">
      <LiveRefresh sig={applySig(list, done.length)} />
      <h1 className="text-xl font-semibold">{t("要投的", "To apply")}</h1>
      <p className="mt-1 text-sm text-slate-600">{t("你的 AI 把每个岗位的简历和申请表答案改好后，会在这里变成「写好了」。投完一份点「已提交，下一个」。", "When your AI has tailored a job's resume and form answers it shows here as ready. After each one, press \"Submitted, next\".")}</p>
      <p className="mt-1"><QuotaLine locale={locale} quota={quota} className="text-sm" /></p>
      <GoalNote locale={locale} quota={quota} className="mt-1" />
      {finished && <p data-queue-done className="mt-3 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900" role="status">{doneText(t, ready.length, waiting)}</p>}
      {ready.length > 0 && <StartQueue id={ready[0].id} label={t(`开始投（${ready.length} 份已写好）→`, `Start applying (${ready.length} ready) →`)} />}
      {waiting > 0 && <div className="mt-3"><TailorAll locale={locale} count={waiting} /></div>}
      {list.length > 0 && <ExtensionNote locale={locale} className="mt-3" />}
      {list.length === 0 ? (
        <div className="mt-6 rounded-lg border border-dashed border-slate-300 p-8 text-center text-slate-600">
          <p>{t("还没有想投的岗位。", "Nothing here yet.")}</p>
          <div className="mt-3 flex justify-center gap-4 text-sm">
            <Link href="/today" className="underline">{t("看今天的岗位", "See today's jobs")}</Link>
            <Link href="/add" className="underline">{t("贴一个链接", "Add a link")}</Link>
          </div>
        </div>
      ) : (
        <ul className="mt-5 divide-y divide-slate-200 rounded-lg border border-slate-200">
          {list.map((c) => {
            const j = jobOf(c);
            return (
              <li key={c.id}>
                {/* phone: company and title on their own lines, the badges on a line below; from sm up, one row */}
                <Link href={`/apply/${c.id}`} className="block px-4 py-3 hover:bg-slate-50 sm:flex sm:items-center sm:gap-4">
                  <div className="min-w-0 sm:flex-1">
                    <p className="font-medium break-words">{j.company}{c.job?.ats === "sample" && <SampleTag locale={locale} className="ml-2" />}</p>
                    <p className="text-sm break-words text-slate-700 sm:truncate">{j.title}</p>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 sm:mt-0 sm:shrink-0 sm:justify-end">
                    <SponsorBadge status={c.job?.sponsor_status ?? c.custom?.sponsor_status} locale={locale} />
                    {j.closed && !isClosed(c.prep_error) && <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-600">{t("已下架", "Closed")}</span>}
                    <PrepStatus id={c.id} prep={c.prep} error={c.prep_error} locale={locale} ai={c.ai} stalled={c.stalled} refused={c.refused} sample={c.job?.ats === "sample"} />
                    {c.apply_clicked && <span className="text-xs text-slate-500">{t("点过去申请", "Opened the application")}</span>}
                  </div>
                </Link>
                {/* outside the link: a button of its own. The profile changed after this pack was prepared (QA P1-7) */}
                {c.stale && c.prep === "ready" && !j.closed && <div className="px-4 pb-3"><StaleNote id={c.id} locale={locale} compact /></div>}
              </li>
            );
          })}
        </ul>
      )}
      {done.length > 0 && (
        <details className="mt-6 rounded-lg border border-slate-200">
          <summary className="cursor-pointer px-4 py-2 text-sm text-slate-600">{t(`已申请 ${done.length} 个`, `${done.length} applied`)}</summary>
          <ul className="divide-y divide-slate-100">
            {done.map((c) => (
              <li key={c.id} className="flex items-center gap-3 hover:bg-slate-50">
                <Link href={`/apply/${c.id}`} className="block min-w-0 flex-1 px-4 py-2 text-sm break-words">{jobOf(c).company} · {jobOf(c).title} <span className="text-xs text-slate-500">{c.applied_at?.slice(0, 10)}</span></Link>
                <UnapplyButton id={c.id} locale={locale} />
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
