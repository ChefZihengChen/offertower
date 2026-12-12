import Link from "next/link";
import { getT } from "@/lib/locale";

// An address that leads nowhere: a mistyped link, or a card that was removed.
export const metadata = { title: "Not found" };

export default async function NotFound() {
  const { t } = await getT();
  return (
    <div className="mx-auto max-w-xl px-4 py-16">
      <h1 className="text-xl font-semibold">{t("没有找到这个页面", "This page was not found")}</h1>
      <p className="mt-3 text-sm leading-6 text-slate-700">
        {t("这个地址可能写错了，或者这个页面已经不在了。你的档案、岗位和简历不受影响。",
           "The address may be mistyped, or the page may no longer exist. Your profile, jobs and resumes are not affected.")}
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <Link href="/today" className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800">{t("去今天的岗位", "Go to today's jobs")}</Link>
        <Link href="/" className="text-sm text-blue-700 underline">{t("回到首页", "Go to the home page")}</Link>
      </div>
    </div>
  );
}
