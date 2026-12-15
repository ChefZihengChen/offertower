import { Fragment, type ReactNode } from "react";
import type { Locale } from "@/lib/i18n";
import { placeText } from "@/lib/place";

type PlaceJob = Parameters<typeof placeText>[0];

/** A job's place in a list row: the first two places (the one the user searched for or wants first) and "+N"; when
 *  something is folded away, hovering shows every place. Nothing when the job names no place. */
export function Place({ job, locale, prefer, preferCities, className }: { job: PlaceJob; locale: Locale; prefer?: string; preferCities?: string[]; className?: string }) {
  const short = placeText(job, locale, { prefer, preferCities });
  if (!short) return null;
  const full = placeText(job, locale, { prefer, preferCities, full: true });
  return <span className={className} title={full !== short ? full : undefined} data-place>{short}</span>;
}

/** The parts of a job's one-line summary, with " · " between those that are there. */
export function Dots({ parts }: { parts: ReactNode[] }) {
  return <>{parts.filter(Boolean).map((p, i) => <Fragment key={i}>{i > 0 && " · "}{p}</Fragment>)}</>;
}
