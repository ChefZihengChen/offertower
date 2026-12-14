import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { FirstUseNotice } from "@/components/FirstUseNotice";
import { Footer } from "@/components/Footer";
import { LangToggle } from "@/components/LangToggle";
import { LocaleProvider } from "@/components/LocaleProvider";
import { getUser } from "@/lib/auth";
import { devToolsOn } from "@/lib/dev-tools";
import { getProfile } from "@/lib/feed";
import { getT } from "@/lib/locale";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Open JobHunt", template: "%s · Open JobHunt" },
  description: "A local-first job search assistant for international students in the US: daily matched jobs, sponsorship shown, a tailored resume that only uses what you told it.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const { locale, t } = await getT();
  // The first-use notice opens on whatever page a new user lands on, until they press "I've read this". If the
  // profile cannot be read (the database still starting), the page shows without it and it comes on a later page.
  const firstUse = await getUser().then((u) => getProfile(u.id)).then((p) => !!p && !p.onboarding?.notice_read_at).catch(() => false);
  const nav = [
    { href: "/today", label: t("今天的岗位", "Today") },
    { href: "/apply", label: t("要投的", "To apply") },
    { href: "/resume", label: t("简历", "Resume") },
    { href: "/add", label: t("贴链接", "Add a job") },
    { href: "/search", label: t("搜岗位", "Search") },
    { href: "/profile", label: t("我的档案", "Profile") },
    // buttons that skip waiting for tomorrow's feed (lib/testing.ts): only with OJ_DEV_TOOLS=1
    ...(devToolsOn() ? [{ href: "/dev/tools", label: t("测试", "Test") }] : []),
  ];
  return (
    <html lang={locale === "en" ? "en" : "zh-CN"} className="h-full antialiased">
      <body className="flex min-h-full flex-col bg-white text-slate-900">
        <LocaleProvider locale={locale}>
          <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur print:hidden">
            <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2.5 sm:gap-4">
              <Link href="/today" className="flex shrink-0 items-center gap-1.5 font-semibold tracking-tight">
                Open JobHunt
              </Link>
              <nav className="hidden gap-4 text-sm text-slate-600 md:flex">
                {nav.map((n) => <Link key={n.href} href={n.href} className="hover:text-slate-900">{n.label}</Link>)}
              </nav>
              <div className="ml-auto flex shrink-0 items-center gap-3">
                <LangToggle />
              </div>
            </div>
            {/* the phone's second row: every link on one line; it may scroll sideways instead of wrapping */}
            <nav className="flex justify-between overflow-x-auto whitespace-nowrap border-t border-slate-100 px-1.5 text-[13px] text-slate-700 md:hidden">
              {nav.map((n) => <Link key={n.href} href={n.href} className="shrink-0 px-1 py-2.5">{n.label}</Link>)}
            </nav>
          </header>
          <main className="flex-1">{children}</main>
          <Footer locale={locale} />
          {firstUse && <FirstUseNotice />}
        </LocaleProvider>
      </body>
    </html>
  );
}
