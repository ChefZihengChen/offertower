"use client";
import Link from "next/link";
import { useState } from "react";
import { goneJob, listJobName, stoppedWhen } from "@/components/guard-text";
import { btn, link } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";

/** One job a stop cut off or paused, as /api/guard/state lists it. */
export type CutRow = { card: number; at: string | null; company?: string | null; title?: string | null };

const SHOWN = 5;
const time = (r: CutRow) => Date.parse(r.at ?? "") || 0;   // a row with no time goes last

/** The lines of the yellow boxes on "Ready to apply": which job, when it was stopped, and the way to its materials. Newest
 *  first; past five they fold. A removed job has neither company nor title: said as such, with no link. */
export function CutList({ locale, rows, timeZone }: { locale: Locale; rows: CutRow[]; timeZone?: string }) {
  const t = tFor(locale);
  const [open, setOpen] = useState(false);
  const sorted = [...rows].sort((a, b) => time(b) - time(a));
  const more = sorted.length - SHOWN;
  const see = t("看材料", "See materials");
  return (
    <>
      <ul data-cut-list className="mt-2 space-y-2 sm:space-y-1">
        {sorted.map((r, i) => {
          const gone = !r.company?.trim() && !r.title?.trim();
          const name = gone ? goneJob(t, r.card) : listJobName(t, r, r.card);
          return (
            <li key={r.card} hidden={!open && i >= SHOWN} data-cut-job={r.card}>
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-4">
                <b className="min-w-0 font-medium break-words">{name}</b>
                <span data-cut-when className="text-amber-900">{stoppedWhen(t, locale, r.at, timeZone)}</span>
                {!gone && <Link href={`/apply/${r.card}`} aria-label={`${see}${t("：", ": ")}${name}`} className={`inline-flex min-h-10 items-center self-start sm:min-h-0 sm:self-auto ${link}`}>{see} →</Link>}
              </div>
            </li>
          );
        })}
      </ul>
      {more > 0 && (
        <button type="button" data-cut-more aria-expanded={open} onClick={() => setOpen(!open)} className={`mt-1 min-h-10 sm:min-h-8 ${btn.text}`}>
          {open ? t("收起 ▴", "Show fewer ▴") : t(`再看 ${more} 份 ▾`, `Show ${more} more ▾`)}
        </button>
      )}
    </>
  );
}
