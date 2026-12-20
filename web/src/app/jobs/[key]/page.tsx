import Link from "next/link";
import { notFound } from "next/navigation";
import { JobButtons } from "@/components/JobButtons";
import { JobDetail } from "@/components/JobDetail";
import { canSave, costLine } from "@/components/stage-text";
import { link } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { stagesFor } from "@/lib/cards";
import { one } from "@/lib/db";
import { libraryQs, readLibraryQuery } from "@/lib/library-core";
import { getT } from "@/lib/locale";
import { JOB_COLS_J } from "@/lib/match";
import { quotaOf } from "@/lib/quota";
import { readState } from "@/lib/refresh-state";
import { aiTools } from "@/lib/tailor-run";
import type { Job } from "@/lib/types";

// One job from the pool (opened from the job library, or from the saved list). `back`: the library's address it was opened
// from (its conditions, page and order), read and written again through library-core so only a library address comes out.
export default async function JobPage({ params, searchParams }: PageProps<"/jobs/[key]">) {
  const user = await requireUser();
  const { locale, t } = await getT();
  const key = decodeURIComponent((await params).key);
  const j = await one<Job>(`select ${JOB_COLS_J} from jobs j where j.job_key = $1`, [key]);
  if (!j) notFound();
  const at = (await stagesFor(user.id, [key]))[key];
  const closed = j.status !== "open";
  const ai = await aiTools(user.id);
  const back = (await searchParams).back;
  const qs = typeof back === "string" ? libraryQs(readLibraryQuery(new URLSearchParams(back))) : "";
  const library = qs ? `/library?${qs}` : "/library";
  // "定制材料" stands there: what it uses is said under it
  const offered = !closed && j.ats !== "sample" && canSave(at?.stage ?? null, !!at?.saved);
  const sourceOff = !!j.source && (await readState()).extraChoice === "off";
  return (
    <div className="mx-auto max-w-3xl px-4 py-5">
      <Link href={library} className={`text-sm ${link}`}>← {t("岗位库", "Job library")}</Link>
      <div className="mt-3 rounded-lg border border-slate-200 p-5">
        <JobDetail job={j} locale={locale} sourceOff={sourceOff} />
        <div className="mt-4 border-t border-slate-100 pt-4">
          {/* a closed job is never offered: the posting is gone or about to be, and a pack for it would be wasted */}
          <JobButtons locale={locale} quota={await quotaOf(user.id)} sample={j.ats === "sample"} size="md"
            job={{ jobKey: j.job_key, cardId: at?.cardId, stage: at?.stage ?? null, auto: at?.auto ?? null, chat: !!at?.chat, saved: !!at?.saved, closed, company: j.company ?? "", title: j.title ?? "" }}
            after={<Link href="/apply" className={`inline-flex min-h-10 items-center text-sm sm:min-h-8 ${link}`}>{t("看进度 →", "See progress →")}</Link>} />
          {offered && <p data-cost className="mt-3 text-sm text-slate-600">{costLine(t, ai.tool?.name ?? null)}</p>}
          {closed && at?.stage !== "applied" && (
            <p className="mt-2 text-sm text-slate-600">{t("这个岗位已经下架，不能再定制材料。", "This job has closed, so materials can no longer be tailored for it.")} <Link href={library} className={link} data-closed-search>{t("去岗位库看别的", "See other jobs in the library")}</Link></p>
          )}
        </div>
      </div>
    </div>
  );
}
