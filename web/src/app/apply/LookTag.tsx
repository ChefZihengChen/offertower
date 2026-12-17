import Link from "next/link";
import { LOOK_FIRST } from "@/components/ToCheck";
import { focusRing, tag } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";

/** Answers the AI did not get right, put together from the user's own words instead (lib/form.ts SAFE_NOTE), or with words it
 *  was not sure about: to be read before the form is filled. Leads to the first of them on the job's own page, where they are
 *  yellow. here: on that page already; then it is the browser's own jump, which also opens a list the user had folded away. */
export function LookTag({ locale, cardId, n, job = "", here = false }: { locale: Locale; cardId: number; n: number; job?: string; here?: boolean }) {
  const t = tFor(locale);
  if (n < 1) return null;
  const says = t(`有 ${n} 条答案要先看一眼`, n === 1 ? "1 answer to look over first" : `${n} answers to look over first`);
  const look = `${tag.attention} underline underline-offset-2 ${focusRing}`;
  if (here) return <a data-look={n} href={`#${LOOK_FIRST}`} className={look}>{says}</a>;
  return <Link data-look={n} href={`/apply/${cardId}#${LOOK_FIRST}`} aria-label={job ? t(`${says}：${job}`, `${says}: ${job}`) : undefined} className={look}>{says}</Link>;
}
