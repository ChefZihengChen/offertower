import Link from "next/link";
import { notFound } from "next/navigation";
import { JobDetail } from "@/components/JobDetail";
import { WantButton } from "@/app/search/WantButton";
import { requireUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { getT } from "@/lib/locale";
import { JOB_COLS_J } from "@/lib/match";
import { quotaOf } from "@/lib/quota";
import { backHref } from "@/lib/search-back";
import { readState } from "@/lib/refresh-state";
import type { Job } from "@/lib/types";

// One job from the pool (opened from search).
export default async function JobPage({ params, searchParams }: PageProps<"/jobs/[key]">) {
  const user = await requireUser();
  const { locale, t } = await getT();
  const key = decodeURIComponent((await params).key);
  // the search this job was opened from (search/page.tsx puts its conditions in the link); "/search" when there is none
  const back = backHref((await searchParams).back);
  const j = await one<Job & { mine: string | null; card_id: number | null }>(
    `select ${JOB_COLS_J}, c.decision as mine, c.id::int as card_id from jobs j left join cards c on c.user_id = $2 and c.job_key = j.job_key where j.job_key = $1`,
    [key, user.id]);
  if (!j) notFound();
  const sourceOff = !!j.source && (await readState()).extraChoice === "off";
  return (
    <div className="mx-auto max-w-3xl px-4 py-5">
      <Link href={back} className="text-sm text-slate-500" data-back-to-search>← {t("搜岗位", "Search")}</Link>
      <div className="mt-3 rounded-lg border border-slate-200 p-5">
        <JobDetail job={j} locale={locale} sourceOff={sourceOff} />
        <div className="mt-4 border-t border-slate-100 pt-4">
          {/* a closed job is never offered: the posting is gone or about to be, and a pack for it would be wasted */}
          {j.mine === "want" && j.card_id ? <Link href={`/apply/${j.card_id}`} className="text-sm text-blue-700 underline">{t("已在要投的，去看材料", "In your list: see materials")}</Link>
            : j.status !== "open" ? <p className="text-sm text-slate-600">{t("这个岗位已经下架，不能再加入要投的。", "This job has closed, so it can no longer be added to your list.")} <Link href={back} className="text-blue-700 underline" data-closed-search>{t("去搜别的岗位", "Search other jobs")}</Link></p>
            : <WantButton jobKey={j.job_key} locale={locale} state={j.mine} quota={await quotaOf(user.id)} />}
        </div>
      </div>
    </div>
  );
}
