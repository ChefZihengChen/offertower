// A posting that says in plain words it is only for undergraduates ("currently pursuing a Bachelor's degree",
// "undergraduate students only", "rising senior"). The same two lists are in db/parts/97_degree_only.sql, which sets
// jobs.ugrad_only whenever jd_text is written (scripts/degree-only.test.mjs runs both on the same texts).
//
// Leaning to miss, never to wrong: any mention of a master's, an MBA, a PhD, "graduate" (not under-graduate), "grad students"
// or an advanced degree anywhere in the text means the posting may take such a student, so nothing is flagged.
// Only plain regex features (no look-behind) so Postgres reads the same patterns ("\b" is written "\y" there).

/** Any of these says the posting is for undergraduates. */
export const UGRAD_ONLY_POS = [
  "\\b(?:pursuing|enrolled in|working (?:on|toward|towards)|completing) (?:a|an|their|your|his or her) (?:undergraduate|bachelor'?s?)\\b",
  "\\bundergraduates? (?:students? )?only\\b",
  "\\bonly (?:open |available )?(?:to |for )?(?:current )?undergraduate",
  "\\brising (?:sophomore|junior|senior)s?\\b",
];
/** Any of these anywhere means a student of another degree may be wanted too. */
export const UGRAD_ONLY_NEG = [
  "\\bmaster'?s?\\b", "\\bmba\\b", "\\bph\\.?d\\b", "\\bdoctora", "\\bgraduates?\\b", "\\bgrad students?\\b", "\\badvanced degree", "\\bpost-?grad",
  // "MS" alone is a master's degree, but "MS Excel" / "MS Office" are programs (a plain list, so Postgres reads it the same)
  "\\bm\\.?s\\.?\\b(?! (?:excel|office|word|powerpoint|access|project|outlook|teams|sql|windows|dynamics|visio|sharepoint))",
];
/** A posting that says graduate students are NOT wanted is the plainest "undergraduates only": these phrases are taken out before the other
 *  degrees are looked for ("graduate students are not eligible", "not open to graduate students", "master's students will not be considered"). */
const W = "(?:graduate|grad|master'?s|phd|doctoral)", S = "(?: (?:students?|candidates?|applicants?))?", LIST = `${W}${S}(?:,? (?:and|or) ${W}${S})*`;
export const UGRAD_ONLY_STRIP = [
  `\\b${LIST} (?:(?:are|is|will be|would be) not (?:eligible|considered|accepted)|will not be (?:considered|accepted)|(?:are|is) ineligible)`,
  `\\bnot (?:open|available) to ${LIST}`,
];

const RE = (list: string[], flags = "i") => new RegExp(list.join("|"), flags);
const POS = RE(UGRAD_ONLY_POS), NEG = RE(UGRAD_ONLY_NEG), STRIP = RE(UGRAD_ONLY_STRIP, "gi");

/** True when the posting's text says it is only for undergraduates and names no other degree (see above). */
export function undergradOnly(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = text.replaceAll("\u2019", "'");
  return POS.test(t) && !NEG.test(t.replace(STRIP, " "));
}
