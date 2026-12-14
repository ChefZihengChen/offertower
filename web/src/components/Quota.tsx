import { tFor, type Locale } from "@/lib/i18n";
import { overGoal } from "@/lib/queue";
import type { Quota } from "@/lib/types";

// The day's counter: how many applied, how many are in line, and the user's own goal (the profile's daily_limit, 10 by
// default). Reaching the goal does not stop anything: the next "want" asks first (components/AddGuard.tsx).

export function QuotaLine({ locale, quota, className = "" }: { locale: Locale; quota: Quota; className?: string }) {
  const t = tFor(locale);
  const over = overGoal(quota);
  return (
    <span className={`${over ? "text-amber-700" : "text-slate-500"} ${className}`} data-counter>
      {t(`今天已投 ${quota.applied} 份 · 排队 ${quota.queued} 份（目标 ${quota.limit} 份）`, `${quota.applied} applied today · ${quota.queued} in line (goal ${quota.limit})`)}
    </span>
  );
}

/** Said under the counter once applied plus in line has reached the goal. */
export function GoalNote({ locale, quota, className = "" }: { locale: Locale; quota: Quota; className?: string }) {
  const t = tFor(locale);
  if (!overGoal(quota)) return null;
  return (
    <p className={`text-sm text-amber-700 ${className}`} role="status">
      {t(`今天已投加排队 ${quota.applied + quota.queued} 份，超过了你的每日目标 ${quota.limit} 份（可在「我的档案」里改）。`,
         `${quota.applied + quota.queued} applied or in line today, past your daily goal of ${quota.limit} (change it in My profile).`)}
    </p>
  );
}
