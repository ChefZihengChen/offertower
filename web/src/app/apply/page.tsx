import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { applied, jobOf, toApply } from "@/lib/cards";
import { getT } from "@/lib/locale";
import { quotaOf } from "@/lib/quota";
import { SponsorBadge } from "@/components/JobDetail";
import { QuotaLine } from "@/components/Quota";
import { ExtensionNote } from "./ExtensionNote";
import { StaleNote } from "./PackNotes";
import { PrepStatus } from "./PrepStatus";
import { isClosed } from "./prep-text";

// "要投的" (PRD F12): every job the user wants, with its pack's state. Ticking "applied" moves it to the folded list
// below; this is not a tracking board (no stages after applying).
export default async function ApplyList() {
  const user = await requireUser();
  const { locale, t } = await getT();
  const [list, done, quota] = await Promise.all([toApply(user.id), applied(user.id), quotaOf(user.id)]);
  return (
    <div className="mx-auto max-w-4xl px-4 py-5">
      <h1 className="text-xl font-semibold">{t("要投的", "To apply")}</h1>
      <p className="mt-1 text-sm text-slate-600">{t("每个岗位都有定制简历和申请表答案。去招聘网站投完后，勾「我已申请」。", "Each job has a tailored resume and form answers. After you apply on the job site, tick \"Applied\".")}</p>
      {/* how many more can be prepared today (QA P2: this page had no such line; search and /add do) */}
      <p className="mt-1"><QuotaLine locale={locale} quota={quota} className="text-sm" /></p>
      {list.length > 0 && <ExtensionNote url={process.env.NEXT_PUBLIC_EXTENSION_URL} locale={locale} className="mt-3" />}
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
                    <p className="font-medium break-words">{j.company}</p>
                    <p className="text-sm break-words text-slate-700 sm:truncate">{j.title}</p>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 sm:mt-0 sm:shrink-0 sm:justify-end">
                    <SponsorBadge status={c.job?.sponsor_status ?? c.custom?.sponsor_status} locale={locale} />
                    {j.closed && !isClosed(c.prep_error) && <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-600">{t("已下架", "Closed")}</span>}
                    <PrepStatus id={c.id} prep={c.prep} error={c.prep_error} locale={locale} />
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
              <li key={c.id}><Link href={`/apply/${c.id}`} className="block px-4 py-2 text-sm break-words hover:bg-slate-50">{jobOf(c).company} · {jobOf(c).title} <span className="text-xs text-slate-400">{c.applied_at?.slice(0, 10)}</span></Link></li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
