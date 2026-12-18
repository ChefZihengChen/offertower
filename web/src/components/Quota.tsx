import { tFor, type Locale } from "@/lib/i18n";
import { overGoal } from "@/lib/queue";
import type { Quota } from "@/lib/types";

// The day's counter: how many applied, how many are being prepared or ready but not sent, and the user's own goal (the
// profile's daily_limit, 10 by default). Reaching the goal does not stop anything: the next one asks first
// (components/AddGuard.tsx). LiveQuota.tsx is the same line for a page where the numbers move.

export function QuotaLine({ locale, quota, className = "" }: { locale: Locale; quota: Quota; className?: string }) {
  const t = tFor(locale);
  const over = overGoal(quota);
  return (
    <span className={`${over ? "text-amber-800" : "text-slate-600"} ${className}`} data-counter>
      {t(`今天已投 ${quota.applied} 份 · 还没投 ${quota.queued} 份（目标 ${quota.limit} 份）`, `${quota.applied} applied today · ${quota.queued} not sent yet (goal ${quota.limit})`)}
    </span>
  );
}

/** Said under the counter once applied plus not sent yet has reached the goal. */
export function GoalNote({ locale, quota, className = "" }: { locale: Locale; quota: Quota; className?: string }) {
  const t = tFor(locale);
  if (!overGoal(quota)) return null;
  const n = quota.applied + quota.queued;
  const equal = n === quota.limit;
  return (
    <p className={`text-sm text-amber-800 ${className}`} role="status">
      {t(`今天已投和还没投的一共 ${n} 份，${equal ? "到" : "超过"}了你的每日目标 ${quota.limit} 份（可在「我的档案」里改）。`,
         `Applied and not sent yet add up to ${n}, ${equal ? "at" : "past"} your daily goal of ${quota.limit} (change it in Profile).`)}
    </p>
  );
}
