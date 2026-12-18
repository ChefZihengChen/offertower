import { tFor, type Locale } from "@/lib/i18n";
import type { Quota } from "@/lib/types";

// "今天已投 N 份": a fact, not a goal. There is no daily limit and no daily goal (DEC-017), so nothing here counts down,
// and the jobs being prepared are said by StageLine (材料定制中 · 等待投递), not here a second time.
export function AppliedToday({ locale, quota, className = "" }: { locale: Locale; quota: Quota; className?: string }) {
  const t = tFor(locale);
  return (
    <span className={`text-slate-600 ${className}`} data-counter>
      {t(`今天已投 ${quota.applied} 份`, `${quota.applied} applied today`)}
    </span>
  );
}
