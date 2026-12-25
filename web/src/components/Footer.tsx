import Link from "next/link";
import { tFor, type Locale } from "@/lib/i18n";

// The footer of every page: what happens to your data. Not printed (the resume page prints).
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
      </div>
    </footer>
  );
}
