"use client";
import type { Locale } from "@/lib/i18n";
import type { Quota } from "@/lib/types";
import { QuotaLine } from "./Quota";
import { useLiveQuota } from "./useStages";

/** The day's counter on a page with "定制材料" buttons: it follows every press. */
export function LiveQuota({ locale, quota, className = "" }: { locale: Locale; quota: Quota; className?: string }) {
  const q = useLiveQuota(quota);
  return <QuotaLine locale={locale} quota={q} className={className} />;
}
