import Link from "next/link";
import { WRONG_FIRST } from "@/components/bullets";
import { LOOK_FIRST } from "@/components/ToCheck";
import { focusRing, tag } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";

const look = `${tag.attention} underline underline-offset-2 ${focusRing}`;

/** Answers the AI did not get right, put together from the user's own words instead (lib/form.ts SAFE_NOTE), or with words it
 *  was not sure about: to be read before the form is filled. Leads to the first of them on the job's own page, where they are
 *  yellow. here: on that page already; then it is the browser's own jump, which also opens a list the user had folded away. */
export function LookTag({ locale, cardId, n, job = "", here = false }: { locale: Locale; cardId: number; n: number; job?: string; here?: boolean }) {
  const t = tFor(locale);
  if (n < 1) return null;
  const says = t(`有 ${n} 条答案要先看一眼`, n === 1 ? "1 answer to look over first" : `${n} answers to look over first`);
  if (here) return <a data-look={n} href={`#${LOOK_FIRST}`} className={look}>{says}</a>;
  return <Link data-look={n} href={`/apply/${cardId}#${LOOK_FIRST}`} aria-label={job ? t(`${says}：${job}`, `${says}: ${job}`) : undefined} className={look}>{says}</Link>;
}

/** The resume says something the user's facts do not (an edit of theirs, or a fact changed since). maybe: it is only to be looked at again.
 *  Leads to the first such line. */
export function WrongTag({ locale, cardId, n, job, maybe = false }: { locale: Locale; cardId: number; n: number; job: string; maybe?: boolean }) {
  const t = tFor(locale);
  if (n < 1) return null;
  const says = maybe ? t(`简历有 ${n} 处要核对`, n === 1 ? "1 place in the resume to check" : `${n} places in the resume to check`) : t(`简历有 ${n} 处对不上`, n === 1 ? "1 place in the resume does not match" : `${n} places in the resume do not match`);
  return <Link data-wrong-tag={n} href={`/apply/${cardId}#${WRONG_FIRST}`} aria-label={t(`${says}：${job}`, `${says}: ${job}`)} className={look}>{says}</Link>;
}
