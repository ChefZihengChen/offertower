import Link from "next/link";
import { tFor, type Locale } from "@/lib/i18n";

// Where the source code of this version is. If you publish a modified version, point this at your own code.
const SOURCE = "https://github.com/ChefZihengChen/offertower"; // privacy-scan: allow

// The footer of every page: what happens to your data, and the license. Not printed (the resume page prints).
export function Footer({ locale }: { locale: Locale }) {
  const t = tFor(locale);
  return (
    <footer className="border-t border-slate-200/80 print:hidden">
      <div className="mx-auto flex max-w-5xl min-[1440px]:max-w-6xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-4 text-xs text-slate-500">
        <Link href="/privacy" className="underline-offset-2 hover:text-slate-900 hover:underline">{t("数据说明", "Your data")}</Link>
        {/* every AI action, and taking it back (docs/specs/AI底线_设计.md 2.1) */}
        <Link href="/ai-log" className="underline-offset-2 hover:text-slate-900 hover:underline">{t("AI 记录", "AI activity")}</Link>
        <span>{t("所有数据只存在你这台电脑上。", "Everything stays on this computer.")}</span>
        <span className="ml-auto">{t("愿你早日拿到 offer", "Here’s to your offer")}</span>
        {/* The Appropriate Legal Notices of AGPL-3.0 section 5(d): a modified version has to keep showing them. See NOTICE. */}
        <p className="flex basis-full flex-wrap items-center gap-x-5 gap-y-2">
          <span>Copyright (C) 2026 Zane (@ChefZihengChen)</span>
          <span>{t("可以按 AGPL-3.0 许可分享和修改，不提供任何担保。", "Share or change it under AGPL-3.0. No warranty.")}</span>
          <a href={`${SOURCE}/blob/main/LICENSE`} target="_blank" rel="noreferrer" className="underline-offset-2 hover:text-slate-900 hover:underline">{t("许可证", "License")}</a>
          <a href={SOURCE} target="_blank" rel="noreferrer" className="underline-offset-2 hover:text-slate-900 hover:underline">{t("源码", "Source code")}</a>
        </p>
      </div>
    </footer>
  );
}
