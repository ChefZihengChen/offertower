import { pick, tFor, type Locale } from "@/lib/i18n";
import type { Marked } from "./bullets";
import { StillRight } from "./StillRight";
import { nowLine, quoteOf, reasonWord, whereWord } from "./stage-text";

/** What of a resume does not match the facts, or has to be looked at again because a fact under it was changed: the line, why, its words,
 *  what the fact says now, and 【这句还对】 where that is the user's to say. url: where 【这句还对】 is kept. */
export function WrongList({ locale, list, url }: { locale: Locale; list: Marked[]; url: string }) {
  const t = tFor(locale);
  return (
    <ul className="mt-1 list-disc space-y-2 pl-5">{list.map((x, i) => (
      <li key={x.confirm ?? i} className="break-words">{x.where && <><b>{whereWord(t, x.where)}</b>{t("：", ": ")}</>}{x.where ? reasonWord(t, x.problem) : pick(locale, x.problem)}
        {x.text && <span data-said className="block">{quoteOf(t, x)}</span>}
        {x.now && <span data-fact-now className="block">{nowLine(t, x.now)}</span>}
        {x.confirm && <StillRight locale={locale} url={url} confirm={x.confirm} about={x.text ?? whereWord(t, x.where)} />}</li>
    ))}</ul>
  );
}
