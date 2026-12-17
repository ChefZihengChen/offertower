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
import { ListRow, StartArea } from "./StartArea";
import { ByTag } from "./ByTag";
import { applyAuth } from "@/lib/apply-auth";
import { one } from "@/lib/db";
import { getProfile } from "@/lib/feed";
import { headerProblem } from "@/lib/resume";
import { DailyAsk } from "@/components/DailyAsk";
import { SayPick } from "@/components/SayPick";
import { clockOf, track } from "@/lib/track";
import { ExtensionNote } from "./ExtensionNote";
import { StaleNote } from "./PackNotes";
import { PrepStatus } from "./PrepStatus";
import { isClosed } from "./prep-text";

// "要投的" (PRD F12): every job the user wants and has not applied to yet, with its pack's state. Once applied, a job
// moves to "投递跟进" (/track): one line at the bottom points there.
/** What the list says when "Submitted, next" has gone through the ready jobs: the ones still ready are the ones skipped. */
const doneText = (t: (zh: string, en: string) => string, skipped: number, waiting: number) => {
  const ai = waiting > 0 ? t(`还有 ${waiting} 份等你的 AI。`, `${waiting} still wait for your AI.`) : "";
  if (skipped > 0) return t(`还有 ${skipped} 份写好了还没投（你跳过的）。`, `${skipped} ready but not sent yet (the ones you skipped).`) + (ai ? " " + ai : "");
  return t("写好的都投完了。", "All ready jobs are sent.") + (ai ? " " + ai : "");
};

const hasRealJobs = async () => !!(await one("select 1 as k from jobs where status = 'open' and ats <> 'sample' limit 1"));

export default async function ApplyList({ searchParams }: PageProps<"/apply">) {
  const user = await requireUser();
  const { locale, t } = await getT();
  const [list, done, quota, ask] = await Promise.all([toApply(user.id), applied(user.id), quotaOf(user.id), clockOf(user.id).then((c) => track.askToday(user.id, c))]);
  const ready = list.filter(isReady);
  const waiting = waitingCount(list);
  const finished = (await searchParams).done === "1";
  const p = await getProfile(user.id);
  const auth = applyAuth(p?.onboarding);
  // the jobs a batch may hold, by card: those on the list and the latest applied ones (a batch keeps its sent rows)
  const names = Object.fromEntries([...list, ...done.slice(0, 40)].map((c) => {
    const j = jobOf(c);
    return [c.id, { company: j.company ?? "", title: j.title ?? "", applied: !!c.applied_at }];
  }));
  // the sentence for the user's AI: only with a finished profile, real jobs to pick from and room left in the day's goal
  const pickN = list.length === 0 && p?.onboarded_at && (await hasRealJobs()) ? Math.max(0, quota.limit - quota.applied - quota.queued) : 0;
  return (
    <div className="mx-auto max-w-4xl px-4 py-5">
      <LiveRefresh sig={applySig(list, done.length)} />
      <h1 className="text-xl font-semibold">{t("要投的", "To apply")}</h1>
      <p className="mt-1 text-sm text-slate-600">{t("你的 AI 把每个岗位的简历和申请表答案改好后，会在这里变成「写好了」。", "When your AI has tailored a job's resume and form answers it shows here as ready.")}</p>
      <p className="mt-1"><QuotaLine locale={locale} quota={quota} className="text-sm" /></p>
      <GoalNote locale={locale} quota={quota} className="mt-1" />
      <div className="mt-3"><DailyAsk locale={locale} ask={ask} /></div>
      {finished && <p data-queue-done className="mt-3 rounded-md bg-emerald-50 p-3 text-sm text-emerald-900" role="status">{doneText(t, ready.length, waiting)} {t("投了的都在「投递跟进」里。", "Everything you sent is in Applications.")}</p>}
      {/* always there: an open batch is shown also when its last job has left the list */}
      <StartArea locale={locale} auth={auth} noHeader={!!headerProblem(p?.resume_header ?? {})} ready={ready.map((c) => ({ id: c.id, by: c.apply_by }))} names={names} />
      {waiting > 0 && <div className="mt-3"><TailorAll locale={locale} count={waiting} /></div>}
      {list.length > 0 && auth === "fill" && <ExtensionNote locale={locale} className="mt-3" />}
      {list.length === 0 ? (
        <div className="mt-6 rounded-lg border border-dashed border-slate-300 p-8 text-center text-slate-600">
          <p>{t("还没有想投的岗位。", "Nothing here yet.")}</p>
          <SayPick locale={locale} n={pickN} />
          <div className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1 text-sm">
            {pickN > 0 && <span>{t("或者自己挑：", "Or pick them yourself:")}</span>}
            <Link href="/today" className="underline">{t("看今天的岗位", "See today's jobs")}</Link>
            <Link href="/add" className="underline">{t("贴一个链接", "Add a link")}</Link>
          </div>
        </div>
      ) : (
        <ul className="mt-5 divide-y divide-slate-200 rounded-lg border border-slate-200 empty:hidden">
          {list.map((c) => {
            const j = jobOf(c);
            return (
              <ListRow key={c.id} id={c.id}>
                {/* phone: company and title on their own lines, the badges on a line below; from sm up, one row */}
                <Link href={`/apply/${c.id}`} className="block px-4 py-3 hover:bg-slate-50 sm:flex sm:items-center sm:gap-4">
                  <div className="min-w-0 sm:flex-1">
                    <p className="font-medium break-words">{j.company}{c.job?.ats === "sample" && <SampleTag locale={locale} className="ml-2" />}</p>
                    <p className="text-sm break-words text-slate-700 sm:truncate">{j.title}</p>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 sm:mt-0 sm:shrink-0 sm:justify-end">
                    <SponsorBadge status={c.job?.sponsor_status ?? c.custom?.sponsor_status} locale={locale} />
                    {j.closed && !isClosed(c.prep_error) && <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-600">{t("已下架", "Closed")}</span>}
                    {!j.closed && <ByTag by={c.apply_by} sample={c.job?.ats === "sample"} auth={auth} locale={locale} />}
                    <PrepStatus id={c.id} prep={c.prep} error={c.prep_error} locale={locale} ai={c.ai} stalled={c.stalled} refused={c.refused} sample={c.job?.ats === "sample"} />
                    {c.apply_clicked && <span className="text-xs text-slate-500">{t("点过去申请", "Opened the application")}</span>}
                  </div>
                </Link>
                {/* outside the link: a button of its own. The profile changed after this pack was prepared (QA P1-7) */}
                {c.stale && c.prep === "ready" && !j.closed && <div className="px-4 pb-3"><StaleNote id={c.id} locale={locale} compact /></div>}
              </ListRow>
            );
          })}
        </ul>
      )}
      {done.length > 0 && (
        <Link href="/track" data-to-track className="mt-6 block rounded-lg border border-slate-200 px-4 py-3 text-sm text-slate-700 hover:bg-slate-50">
          {t(`已投 ${done.length} 个，之后的测评、面试、结果在「投递跟进」里记 →`, `${done.length} applied. Track tests, interviews and results in Applications →`)}
        </Link>
      )}
    </div>
  );
}
