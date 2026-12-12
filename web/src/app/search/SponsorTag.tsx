import type { Locale } from "@/lib/i18n";
import { sponsorView, TONE_CLASS, type SponsorJob } from "@/lib/labels";

// The sponsorship badge of one job, as lib/labels.ts sponsorView() reads it: never positive on a job limited to
// citizens or needing a clearance, "possible match: filed as ..." when the company match is not certain, and with the
// fiscal years the record covers instead of "recent". A plain component: server pages and client views both use it.
export function SponsorTag({ job, locale, className = "" }: { job: SponsorJob | null | undefined; locale: Locale; className?: string }) {
  const v = job ? sponsorView(job) : null;
  if (!v) return null;
  return (
    <span title={v.hint[locale]} className={`inline-block max-w-full rounded px-1.5 py-0.5 text-xs ring-1 ring-inset ${TONE_CLASS[v.tone]} ${className}`}>
      {v.label[locale]}
    </span>
  );
}
