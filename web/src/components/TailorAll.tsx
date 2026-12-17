"use client";
import { tFor, type Locale } from "@/lib/i18n";
import { sampleBannerText } from "@/lib/refresh-core.mjs";

/** The marker on a made-up sample job. */
export function SampleTag({ locale, className = "" }: { locale: Locale; className?: string }) {
  return <span data-sample-tag className={`rounded bg-violet-100 px-1.5 py-0.5 text-xs text-violet-800 ${className}`}>{tFor(locale)("样例", "Sample")}</span>;
}

/** auto: the app refreshes the jobs by itself (OJ_AUTO_REFRESH is not 0); status: how the last refresh ended. */
export function SampleBanner({ locale, auto = false, status = null, code = null, onboarded = true }: { locale: Locale; auto?: boolean; status?: string | null; code?: string | null; onboarded?: boolean }) {
  const t = tFor(locale);
  return (
    <p data-sample-banner className="mb-4 rounded-lg border border-violet-200 bg-violet-50 p-3 text-sm text-violet-900" role="note">
      {sampleBannerText({ auto, status, code, onboarded }, t)}
    </p>
  );
}
