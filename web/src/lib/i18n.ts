// Interface language: every visible string is written in both languages where it is used, as t("中文", "English").
// The choice is a cookie ("lang"), copied to the profile; without one, the browser's language decides
// (localeFromAcceptLanguage). Resumes are always English.
export type Locale = "zh" | "en";
export type T = (zh: string, en: string) => string;
export const tFor = (locale: Locale): T => (zh, en) => (locale === "en" ? en : zh);
export const pick = (locale: Locale, v: { zh?: string; en?: string } | null | undefined) =>
  (v ? (locale === "en" ? v.en || v.zh : v.zh || v.en) : "") ?? "";

/** The interface language a browser asks for, before the user picks one: whichever of Chinese and English comes first
 *  in its Accept-Language list, by preference. A browser that lists neither (Korean, Hindi, Spanish...) or sends no
 *  list gets English, which more of the students this app serves read than Chinese. */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale {
  const wanted = (header ?? "").split(",").map((part, i) => {
    const [tag, ...params] = part.trim().split(";");
    const q = params.map((x) => x.trim()).find((x) => x.startsWith("q="));
    const weight = q ? Number(q.slice(2)) : 1;
    return { tag: tag.trim().toLowerCase().replaceAll("_", "-"), weight: Number.isFinite(weight) ? weight : 0, i };
  }).filter((x) => x.tag && x.weight > 0).sort((a, b) => b.weight - a.weight || a.i - b.i);
  for (const { tag } of wanted) {
    if (tag === "zh" || tag.startsWith("zh-")) return "zh";
    if (tag === "en" || tag.startsWith("en-")) return "en";
  }
  return "en";
}
