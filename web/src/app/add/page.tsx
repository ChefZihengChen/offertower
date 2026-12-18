import { requireUser } from "@/lib/auth";
import { GoalNote, QuotaLine } from "@/components/Quota";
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
      <p className="mt-1 text-sm text-slate-600">{t("在别处看到的岗位，贴任意网站的链接或 JD 全文（LinkedIn 请贴全文）。先读出来让你核对，确认后加进「要投的」，再交给你自己的 AI 写定制简历和申请表答案；投递由你手动完成。", "Found a job anywhere? Paste a link from any site or the full posting (for LinkedIn, paste the full posting). It is read out for you to check; once you confirm, it is added to your to-apply list and handed to your own AI to write the tailored resume and answers. You apply yourself.")}</p>
      <GoalNote locale={locale} quota={quota} className="mt-2" />
      <AddForm locale={locale} />
    </div>
  );
}
