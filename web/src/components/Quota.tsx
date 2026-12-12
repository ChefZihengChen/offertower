import { tFor, type Locale } from "@/lib/i18n";
import type { Quota } from "@/lib/types";

// Today's application limit on the page: how many are left, and what the page says once they are used up.

/** The day's places still free. */
export function quotaParts(q: Quota) {
  return { own: Math.max(0, Math.min(q.left, q.limit - q.used)) };
}

export function QuotaLine({ locale, quota, className = "" }: { locale: Locale; quota: Quota; className?: string }) {
  const t = tFor(locale);
  const { own } = quotaParts(quota);
  const out = quota.left <= 0;
  return (
    <span className={`${out ? "text-amber-700" : "text-slate-500"} ${className}`}>
      {t(`今天还能投 ${own} 份（每天 ${quota.limit} 份）`, `${own} of ${quota.limit} applications left today`)}
    </span>
  );
}

export function QuotaFullNote({ locale, quota, compact = false }: { locale: Locale; quota: Quota; compact?: boolean }) {
  const t = tFor(locale);
  return (
    <div className={`rounded-lg border border-amber-200 bg-amber-50 text-amber-900 ${compact ? "p-3 text-sm" : "p-4"}`} role="status">
      <p className={compact ? "" : "font-medium"}>
        {t(`今天的 ${quota.limit} 份用完了。每一份都按岗位改过，投得准比投得多更有用。明天 0 点（本机时间）恢复。`,
           `You have used today's ${quota.limit}. Each one is tailored and checked: a few good applications beat many. The count resets at midnight, this computer's time.`)}
      </p>
    </div>
  );
}
