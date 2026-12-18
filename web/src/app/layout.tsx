import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { FirstUseNotice } from "@/components/FirstUseNotice";
import { Footer } from "@/components/Footer";
import { LangToggle } from "@/components/LangToggle";
import { LocaleProvider } from "@/components/LocaleProvider";
import { MailFailDialog } from "@/components/MailFailDialog";
import { NavLinks, NavLinksNarrow, type NavItem } from "@/components/NavLinks";
import { Toaster } from "@/components/Toast";
import { focusRing } from "@/components/ui";
import { getUser } from "@/lib/auth";
import { devToolsOn } from "@/lib/dev-tools";
import { getProfile } from "@/lib/feed";
import { getT } from "@/lib/locale";
import { track } from "@/lib/track";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Open JobHunt", template: "%s · Open JobHunt" },
  description: "A local-first job search assistant for international students in the US: matched jobs, sponsorship shown, a tailored resume that only uses what you told it.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: LayoutProps<"/">) {
  const { locale, t } = await getT();
  // The first-use notice opens on whatever page a new user lands on, until they press "I've read this". If the
  // profile cannot be read (the database still starting), the page shows without it and it comes on a later page.
  const firstUse = await getUser().then((u) => getProfile(u.id)).then((p) => !!p && !p.onboarding?.notice_read_at).catch(() => false);
  // the small number after "Applications": suggestions to confirm plus dates close or past (not the 14 quiet days)
  const trackN = await getUser().then((u) => track.navCount(u.id)).catch(() => 0);
  const nav: NavItem[] = [
    // "Jobs" here, "Job library" on the page; a job's own page (/jobs/…) is opened from the library and leads back to it
    { href: "/library", label: t("岗位库", "Jobs"), also: ["/jobs"] },
    // "Saved" here, "Saved jobs" on the page: eight English names have to fit on one line from 768px
    { href: "/saved", label: t("收藏夹", "Saved") },
    { href: "/apply", label: t("等待投递", "Ready to apply") },
    // an email to pick for, not "to confirm": a clear email changes the job at once (DEC-013), only an unclear one waits
    { href: "/track", label: t("投递跟进", "Applications"), n: trackN, title: t(`${trackN} 件事等你看：日期快到的，或要你选一下的邮件`, `${trackN} need you: a date coming up, or an email to pick for`) },
    { href: "/add", label: t("贴链接", "Add a job") },
    // the base resume is a section of it (/resume only leads there)
    { href: "/profile", label: t("我的档案", "Profile") },
    // everything that is not what the resume is made from; words, not a gear: a word is read faster than an icon
    { href: "/settings", label: t("设置", "Settings") },
    // buttons that skip waiting for tomorrow's feed (lib/testing.ts): only with OJ_DEV_TOOLS=1
    ...(devToolsOn() ? [{ href: "/dev/tools", label: t("测试", "Test") }] : []),
  ];
  return (
    // suppressHydrationWarning: only for this element's own attributes. The browser extension (extension/site.js, at document_start) sets data-jh-ext on <html> before React
    // hydrates, so the server's <html> and the browser's differ by that one attribute; without this, dev mode shows a red "Issue" badge to everyone who has the extension.
    <html lang={locale === "en" ? "en" : "zh-CN"} className="h-full antialiased" suppressHydrationWarning>
      <body className="flex min-h-full flex-col bg-white text-slate-900">
        <LocaleProvider locale={locale}>
          {/* fixed at the top from 768px; in a narrow window the two-row header scrolls away with the page */}
          <header className="z-20 border-b border-slate-200 bg-white/95 backdrop-blur md:sticky md:top-0 print:hidden">
            <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 py-2 lg:gap-4">
              <Link href="/library" className={`flex shrink-0 items-center gap-1.5 rounded-sm font-semibold tracking-tight ${focusRing}`}>Open JobHunt</Link>
              <NavLinks items={nav} label={t("主导航", "Main")} />
              <div className="ml-auto flex shrink-0 items-center gap-3"><LangToggle /></div>
            </div>
            {/* the narrow window's second row: the links wrap onto a second line instead of scrolling sideways */}
            <NavLinksNarrow items={nav} label={t("主导航", "Main")} />
          </header>
          <main className="flex-1">{children}</main>
          <Footer locale={locale} />
          <Toaster locale={locale} />
          {firstUse && <FirstUseNotice />}
          {/* the daily email check did not run: once a day, on any page; never on top of the first-use notice (it waits for the next page) */}
          <MailFailDialog locale={locale} skip={firstUse} />
        </LocaleProvider>
      </body>
    </html>
  );
}
