import { requireUser } from "@/lib/auth";
import { costLine } from "@/components/stage-text";
import { page } from "@/components/ui";
import { getT } from "@/lib/locale";
import { titled } from "@/lib/page-title";
import { quotaOf } from "@/lib/quota";
import { aiTools } from "@/lib/tailor-run";
import { AddForm } from "./AddForm";

// "贴链接": a job from anywhere, by its link or its whole text. No counts beside the title (there is no daily goal, DEC-017).
export const generateMetadata = () => titled("贴链接", "Add a job");
export default async function Add() {
  const user = await requireUser();
  const { locale, t } = await getT();
  const [quota, ai] = await Promise.all([quotaOf(user.id), aiTools(user.id)]);
  return (
    <div className={page.work}>
      <div className="max-w-3xl">
        <h1 className="text-xl font-semibold">{t("贴链接", "Add a job")}</h1>
        <p className="mt-1 text-sm text-slate-600">{t("在别处看到的岗位，贴任意网站的链接或 JD 全文（LinkedIn 请贴全文）。先读出来让你核对，再点【定制材料】写简历和申请表答案，或者先收藏。投递由你自己提交。",
          "Found a job anywhere? Paste a link from any site or the full posting (for LinkedIn, paste the full posting). It is read out for you to check; then press \"Tailor materials\" for a resume and form answers, or save it for later. You submit the application yourself.")}</p>
        <p data-cost className="mt-2 text-sm text-slate-600">{costLine(t, ai.tool?.name ?? null)}</p>
        <AddForm locale={locale} quota={quota} />
      </div>
    </div>
  );
}
