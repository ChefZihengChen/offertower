import Link from "next/link";
import { realCompany } from "@/components/company";
import { btn, empty, link, page } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { jobOf, savedList } from "@/lib/cards";
import { pay } from "@/lib/labels";
import { getT } from "@/lib/locale";
import { titled } from "@/lib/page-title";
import { placeText } from "@/lib/place";
import { quotaOf } from "@/lib/quota";
import { aiTools } from "@/lib/tailor-run";
import { SavedList, type SavedJob } from "./SavedList";

// "收藏夹": jobs kept for later. Keeping one uses nothing; "定制材料" on it, or "全部定制", starts the user's own AI.
export const generateMetadata = () => titled("收藏夹", "Saved jobs");
export default async function Saved() {
  const user = await requireUser();
  const { locale, t } = await getT();
  const [list, quota, ai] = await Promise.all([savedList(user.id), quotaOf(user.id), aiTools(user.id)]);
  const jobs: SavedJob[] = list.map((c) => {
    const j = jobOf(c);
    const facts = c.job ? [pay(locale, c.job.salary_min, c.job.salary_max, c.job.salary_period), placeText(c.job, locale)] : [c.custom?.location];
    return { cardId: c.id, jobKey: c.job_key, stage: c.stage, auto: c.auto, chat: c.chat, saved: true, closed: j.closed, made: c.ai === "review", company: realCompany(j.company), title: j.title ?? "",
      // the AI in a chat read it and then nothing more was heard for a while (lib/queue.ts STALL_MINUTES)
      stopped: c.stage === "idle" && c.stalled,
      facts: facts.filter(Boolean).join(" · "), url: j.url && /^https?:\/\//i.test(j.url) ? j.url : null, href: c.job_key ? `/jobs/${encodeURIComponent(c.job_key)}` : `/apply/${c.id}`, sample: c.job?.ats === "sample" };
  });
  // the newest first; the ones that closed sink to the end
  const shown = [...jobs.filter((j) => !j.closed), ...jobs.filter((j) => j.closed)];
  const none = (
    <div className={empty.frame} data-saved-empty>
      <p className={empty.title}>{t("收藏夹是空的", "No saved jobs")}</p>
      <p className={empty.text}>{t("还没想好要不要投的，点【收藏】先存在这里，不花额度。", "Not sure yet? Press \"Save\" to keep a job here; it uses none of your plan.")}</p>
      <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm">
        <Link href="/library" className={btn.primary}>{t("去岗位库", "Go to the job library")}</Link>
        <Link href="/add" className={link}>{t("贴链接", "Add a job")}</Link>
      </div>
    </div>
  );
  return (
    <div className={page.work}>
      {shown.length > 0 ? <SavedList locale={locale} jobs={shown} quota={quota} ai={ai.tool?.name ?? null} none={none} />
        : <><h1 className="mb-4 text-xl font-semibold">{t("收藏夹", "Saved jobs")}</h1>{none}</>}
    </div>
  );
}
