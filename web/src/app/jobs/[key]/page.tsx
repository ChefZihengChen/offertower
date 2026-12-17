import Link from "next/link";
import { notFound } from "next/navigation";
import { JobButtons } from "@/components/JobButtons";
import { JobDetail } from "@/components/JobDetail";
import { link } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { stagesFor } from "@/lib/cards";
import { one } from "@/lib/db";
import { getT } from "@/lib/locale";
import { JOB_COLS_J } from "@/lib/match";
import { quotaOf } from "@/lib/quota";
import type { Job } from "@/lib/types";

// One job from the pool (opened from search, or from the saved list).
export default async function JobPage({ params }: PageProps<"/jobs/[key]">) {
  const user = await requireUser();
  const { locale, t } = await getT();
  const key = decodeURIComponent((await params).key);
  const j = await one<Job>(`select ${JOB_COLS_J} from jobs j where j.job_key = $1`, [key]);
  if (!j) notFound();
  const at = (await stagesFor(user.id, [key]))[key];
  const closed = j.status !== "open";
  return (
    <div className="mx-auto max-w-3xl px-4 py-5">
      <Link href="/search" className="text-sm text-slate-600 hover:underline">← {t("搜岗位", "Search")}</Link>
      <div className="mt-3 rounded-lg border border-slate-200 p-5">
        <JobDetail job={j} locale={locale} />
        <div className="mt-4 border-t border-slate-100 pt-4">
          {/* a closed job is never offered: the posting is gone or about to be, and a pack for it would be wasted */}
          <JobButtons locale={locale} quota={await quotaOf(user.id)} sample={j.ats === "sample"} size="md"
            job={{ jobKey: j.job_key, cardId: at?.cardId, stage: at?.stage ?? null, auto: at?.auto ?? null, saved: !!at?.saved, closed, company: j.company ?? "", title: j.title ?? "" }}
            after={<Link href="/apply" className={`inline-flex min-h-10 items-center text-sm sm:min-h-8 ${link}`}>{t("看进度 →", "See progress →")}</Link>} />
          {closed && at?.stage !== "applied" && (
            <p className="mt-2 text-sm text-slate-600">{t("这个岗位已经下架，不能再定制材料。", "This job has closed, so materials can no longer be tailored for it.")} <Link href="/search" className={link}>{t("去搜别的岗位", "Search other jobs")}</Link></p>
          )}
        </div>
      </div>
    </div>
  );
}
