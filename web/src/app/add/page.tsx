import { requireUser } from "@/lib/auth";
import { LiveQuota } from "@/components/LiveQuota";
import { costLine } from "@/components/stage-text";
import { getT } from "@/lib/locale";
import { quotaOf } from "@/lib/quota";
import { aiTools } from "@/lib/tailor-run";
import { AddForm } from "./AddForm";

export default async function Add() {
  const user = await requireUser();
  const { locale, t } = await getT();
  const [quota, ai] = await Promise.all([quotaOf(user.id), aiTools(user.id)]);
  return (
    <div className="mx-auto max-w-3xl px-4 py-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold">{t("贴链接", "Add a job")}</h1>
        <LiveQuota locale={locale} quota={quota} className="text-sm" />
      </div>
      <p className="mt-1 text-sm text-slate-600">{t("在别处看到的岗位，贴任意网站的链接或 JD 全文（LinkedIn 请贴全文）。先读出来让你核对，再点【定制材料】写简历和申请表答案，或者先收藏。投递由你自己提交。",
        "Found a job anywhere? Paste a link from any site or the full posting (for LinkedIn, paste the full posting). It is read out for you to check; then press \"Tailor materials\" for a resume and form answers, or save it for later. You submit the application yourself.")}</p>
      <p data-cost className="mt-2 text-sm text-slate-600">{costLine(t, ai.tool?.name ?? null)}</p>
      <LiveQuota locale={locale} quota={quota} note className="mt-2" />
      <AddForm locale={locale} quota={quota} />
    </div>
  );
}
