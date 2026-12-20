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
  "\\bmaster'?s?\\b", "\\bmba\\b", "\\bph\\.?d\\b", "\\bdoctora", "\\bgraduates?\\b", "\\bgrad students?\\b", "\\badvanced degree", "\\bpost-?grad", "\\bm\\.?s\\.?\\b",
];

const RE = (list: string[]) => new RegExp(list.join("|"), "i");
const POS = RE(UGRAD_ONLY_POS), NEG = RE(UGRAD_ONLY_NEG);

/** True when the posting's text says it is only for undergraduates and names no other degree (see above). */
export function undergradOnly(text: string | null | undefined): boolean {
  if (!text) return false;
  const t = text.replaceAll("\u2019", "'");
  return POS.test(t) && !NEG.test(t);
}
