// Interface language: every visible string is written in both languages where it is used, as t("中文", "English").
// The choice is a cookie ("lang"), copied to the profile; the default is Chinese. Resumes are always English.
export type Locale = "zh" | "en";
export type T = (zh: string, en: string) => string;
export const tFor = (locale: Locale): T => (zh, en) => (locale === "en" ? en : zh);
export const pick = (locale: Locale, v: { zh?: string; en?: string } | null | undefined) =>
  (v ? (locale === "en" ? v.en || v.zh : v.zh || v.en) : "") ?? "";
