import Link from "next/link";
import { focusRing, tag } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";

/** Answers the AI did not get right, put together from the user's own words instead (lib/form.ts SAFE_NOTE), or with words it
 *  was not sure about: to be read before the form is filled. Leads to the answers on the job's own page, where they are yellow. */
export function LookTag({ locale, cardId, n, job = "" }: { locale: Locale; cardId: number; n: number; job?: string }) {
  const t = tFor(locale);
  if (n < 1) return null;
  const says = t(`有 ${n} 条答案要先看一眼`, n === 1 ? "1 answer to look over first" : `${n} answers to look over first`);
  return <Link data-look={n} href={`/apply/${cardId}#answers`} aria-label={job ? t(`${says}：${job}`, `${says}: ${job}`) : undefined} className={`${tag.attention} underline underline-offset-2 ${focusRing}`}>{says}</Link>;
}
