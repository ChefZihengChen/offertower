import Link from "next/link";
import { btn } from "@/components/ui";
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
      {/* the home page opens the job library, so the second way out goes somewhere else */}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <Link href="/library" className={btn.primary}>{t("去岗位库", "Go to the job library")}</Link>
        <Link href="/apply" className={btn.secondary}>{t("去等待投递", "Go to Ready to apply")}</Link>
      </div>
    </div>
  );
}
