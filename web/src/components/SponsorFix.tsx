"use client";
import { useSaveOne } from "@/components/useSaveOne";
import { btn } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";

/** Someone on F-1 whose profile says "no sponsorship needed" (lib/work-auth.ts sponsorDiffers): what the forms say anyway, and one button that sets the
 *  profile to "needed". Nothing is changed until they press it; what else changes with it (the job library) is said first. onSaved: the form around it follows. */
export function SponsorFix({ locale, onSaved }: { locale: Locale; onSaved?: () => void }) {
  const t = tFor(locale);
  const { v, busy, pick, note, saidSomething } = useSaveOne<"yes" | "no">(locale, "no", {
    body: () => ({ needs_sponsor: true }),
    said: () => t("已改成「需要担保」。", "Set to \"needs sponsorship\"."),
    after: onSaved,
  });
  return (
    <div data-sponsor-fix className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      <p>{t("你档案里选的是「不需要担保」，但你的身份是 F-1。申请表问「现在或将来要不要担保」，都会替你答「需要」：OPT、CPT 有期限，到期后继续工作一般要雇主担保。不打算抽 H-1B 是你自己的计划，不会写到任何表上。",
        "Your profile says no sponsorship is needed, but your status is F-1. When a form asks whether you need it now or in the future, the answer filled in is Yes: OPT and CPT end, and working on after that usually takes an employer's sponsorship. Not planning on an H-1B is your own plan and goes on no form.")}</p>
      <p className="mt-1">{t("档案里这一项现在只影响岗位库。改成「需要」后，岗位库会去掉写明不担保和只招公民的岗位；想继续看全部岗位，就不用改。",
        "The answer in your profile now only affects the job library. Set to \"needed\", the library leaves out jobs that say no sponsorship or citizens only; to keep seeing every job, leave it as it is.")}</p>
      {v === "no" && <button type="button" data-sponsor-yes disabled={busy} aria-busy={busy} onClick={() => void pick("yes")} className={`mt-2 ${btn.secondarySm}`}>{t("改成「需要担保」", "Set to \"needs sponsorship\"")}</button>}
      {saidSomething && note}
    </div>
  );
}
