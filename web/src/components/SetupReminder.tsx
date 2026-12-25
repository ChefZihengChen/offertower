"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SetupLinks } from "@/app/onboarding/Wizard";
import { tFor, type Locale } from "@/lib/i18n";
import { send } from "@/lib/labels";
import type { LeftItem } from "@/lib/setup";
import { box } from "./ui";

// "建档还差": what onboarding left open, on the profile and the settings page, each with a link to where it is filled in (lib/setup.ts, the same list
// the onboarding page and the user's AI go by). What the job library or a resume needs is always shown; the optional ones (form answers, voluntary
// questions, what the user lets the app do) can be put away with one click (profiles.onboarding.setup_hush); the onboarding page still lists them.
export function SetupReminder({ locale, items, where, hushed }: { locale: Locale; items: LeftItem[]; where: "profile" | "settings"; hushed: boolean }) {
  const t = tFor(locale);
  const router = useRouter();
  const [hide, setHide] = useState(hushed);
  const [busy, setBusy] = useState(false);
  const here = items.filter((i) => i.where === where && (!hide || i.required));
  if (!here.length) return null;
  const optional = here.some((i) => !i.required);
  async function hush() {
    setBusy(true);
    const r = await send("/api/profile", { setup_hush: true });
    setBusy(false);
    if (r.ok) { setHide(true); router.refresh(); }
  }
  const n = new Set(here.map((i) => (i.key.startsWith("voluntary.") ? "voluntary" : i.key))).size;
  return (
    <section data-setup-reminder={where} aria-labelledby={`setup-left-${where}`} className={`mb-4 ${box.attention} print:hidden`}>
      <p id={`setup-left-${where}`} className="font-medium">{t(`这一页还有 ${n} 项建档时没填`, n === 1 ? "1 item left from setting up, on this page" : `${n} items left from setting up, on this page`)}</p>
      <p className="mt-0.5 text-sm">{where === "profile"
        ? t("这些决定岗位库给你看什么、简历上印什么。点后面的链接直接去填。", "These decide what the job library shows and what your resume prints. Each link goes straight to it.")
        : t("这几项不填也能用：插件遇到这些题会留给你自己答。点链接直接去填。", "You can go on without these: the extension leaves those questions to you. Each link goes straight to it.")}</p>
      <SetupLinks locale={locale} items={here} here={where} />
      <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        <Link href="/onboarding" className="underline">{t("回到建档，一题一题答", "Back to setup, one question at a time")}</Link>
        {optional && <button type="button" disabled={busy} onClick={() => void hush()} data-setup-hush className="text-left text-slate-600 underline disabled:opacity-50">{t("可选的几项先不填，别再提醒（建档页上还能看到）", "Leave the optional ones, stop reminding me (still listed on the setup page)")}</button>}
      </p>
    </section>
  );
}
