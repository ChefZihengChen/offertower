"use client";
import type { Locale } from "@/lib/i18n";
import type { Quota } from "@/lib/types";
import { GoalNote, QuotaLine } from "./Quota";
import { useLiveQuota } from "./useStages";

/** The day's counter on a page with "定制材料" buttons: it follows every press. note: the sentence about the goal instead. */
export function LiveQuota({ locale, quota, note = false, className = "" }: { locale: Locale; quota: Quota; note?: boolean; className?: string }) {
  const q = useLiveQuota(quota);
  return note ? <GoalNote locale={locale} quota={q} className={className} /> : <QuotaLine locale={locale} quota={q} className={className} />;
}
