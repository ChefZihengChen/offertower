import { requireUser } from "@/lib/auth";
import { QuotaFullNote, QuotaLine } from "@/components/Quota";
import { getT } from "@/lib/locale";
import { quotaOf } from "@/lib/quota";
import { AddForm } from "./AddForm";

export default async function Add() {
  const user = await requireUser();
  const { locale, t } = await getT();
  const quota = await quotaOf(user.id);
  return (
    <div className="mx-auto max-w-3xl px-4 py-5">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold">{t("贴链接", "Add a job")}</h1>
        <QuotaLine locale={locale} quota={quota} className="text-sm" />
      </div>
      <p className="mt-1 text-sm text-slate-600">{t("在别处看到的岗位，贴链接或 JD 全文，也能生成定制简历和申请表答案。Greenhouse、Lever、Ashby 的链接能直接读；其他网站请把 JD 全文贴进来。", "Found a job elsewhere? Paste its link or the full posting to get a tailored resume and answers. Greenhouse, Lever and Ashby links are read directly; for other sites paste the posting text.")}</p>
      {/* nothing left today: say so, when it resets and how to get more, before the user pastes anything */}
      {quota.left <= 0 && <div className="mt-3"><QuotaFullNote locale={locale} quota={quota} compact /></div>}
      <AddForm locale={locale} />
    </div>
  );
}
