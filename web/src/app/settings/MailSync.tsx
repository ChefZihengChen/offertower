import Link from "next/link";
import { link } from "@/components/ui";
import type { T } from "@/lib/i18n";

// "邮件跟踪" in Settings. A stand-in: the email line replaces this whole file with its own MailSync (the switch "后台定时看邮件",
// the last sync, "立即同步" and the way to Applications) and mailSummary (the one line beside the title). The settings page
// only places these two; nothing else there needs to change.

/** The line beside the title. */
export const mailSummary = (t: T) => t("在「投递跟进」里设置", "Set up in Applications");

export function MailSync({ t }: { t: T }) {
  return (
    <p className="text-sm text-slate-600" data-email-tracking>
      {t("你可以让自己的 AI 工具读邮件，帮你发现测评、面试、拒信。怎么做见「投递跟进」页底部。", "Your own AI tool can read your email and spot tests, interviews and rejections. See the bottom of Applications for how.")}{" "}
      <Link href="/track#email" className={link}>{t("去投递跟进看 →", "Go to Applications →")}</Link>
    </p>
  );
}
