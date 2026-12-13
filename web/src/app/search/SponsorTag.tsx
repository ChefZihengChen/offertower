import type { Locale } from "@/lib/i18n";
import { OPT_TAG, optWelcome, sponsorView, TONE_CLASS, type SponsorJob } from "@/lib/labels";

// The sponsorship badge of one job, as lib/labels.ts sponsorView() reads it: never positive on a job limited to
// citizens or needing a clearance, "possible match: filed as ..." when the company match is not certain, and with the
// fiscal years the record covers instead of "recent". A plain component: server pages and client views both use it.
export function SponsorTag({ job, locale, className = "" }: { job: SponsorJob | null | undefined; locale: Locale; className?: string }) {
  const v = job ? sponsorView(job) : null;
  const opt = !!job && optWelcome(job);
  if (!v && !opt) return null;
  const chip = `inline-block max-w-full rounded px-1.5 py-0.5 text-xs ring-1 ring-inset`;
  const optChip = opt && (
    <span title={`${OPT_TAG.hint[locale]}${job?.sponsor_detail?.opt_quote ? ` "${job.sponsor_detail.opt_quote}"` : ""}`} className={`${chip} ${TONE_CLASS.ok}`}>
      {OPT_TAG[locale]}
    </span>
  );
  if (!v) return <span className={`inline-flex flex-wrap gap-1 ${className}`}>{optChip}</span>;
  const badge = (
    <span title={v.hint[locale]} className={`${chip} ${TONE_CLASS[v.tone]} ${opt ? "" : className}`}>
      {v.label[locale]}
    </span>
  );
  return opt ? <span className={`inline-flex flex-wrap gap-1 ${className}`}>{badge}{optChip}</span> : badge;
}
