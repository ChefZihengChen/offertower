import { tFor, type Locale } from "@/lib/i18n";
import type { Quota } from "@/lib/types";

// The day's counter: how many were marked as applied today and how many are being prepared or ready but not sent. It is a
// fact, not a goal: there is no daily limit (DEC-017). LiveQuota.tsx is the same line for a page where the numbers move.

export function QuotaLine({ locale, quota, className = "" }: { locale: Locale; quota: Quota; className?: string }) {
  const t = tFor(locale);
  return (
    <span className={`text-slate-600 ${className}`} data-counter>
      {t(`今天已投 ${quota.applied} 份 · 还没投 ${quota.queued} 份`, `${quota.applied} applied today · ${quota.queued} not sent yet`)}
    </span>
  );
}
