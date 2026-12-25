// The user's own rule for the expected salary (lib/answers.ts keeps it, key "salary", mode "range"): where in the posted range the figure sits, a few
// percent more or less, a floor, and what to do when the posting gives no range. No imports, so the settings page (in the browser), the form rules and a
// plain Node test all read the same words and the same sums.

/** The user's choice about the expected salary: "default" (what the app does without being told: the first quartile of the posted range, nothing when
 *  there is none), "fixed" (their own number or range, per year or per hour, US dollars), "self" (always left to them), "range" (their own rule).
 *  For "range": at = where in the posted range, 0 its bottom, 50 the middle (the median), 100 its top; adjust = percent added to that (or taken off);
 *  floor = never less than this; fallback = when no usable range is posted: "self" left to them, "fixed" their own figure (min, max). floor, min and max
 *  are in US dollars per `period`. */
export type SalaryData = { mode: "default" | "fixed" | "self" | "range"; min?: number; max?: number; period?: "year" | "hour";
  at?: number; adjust?: number; floor?: number; fallback?: "self" | "fixed" };
type L = { zh: string; en: string };

/** The places in the range that have a name; any other whole percent is fine too. `of` is the name inside a sentence ("the median of the posted range"). */
export const PLACES_IN_RANGE: { at: number; name: L; of: string }[] = [
  { at: 0, name: { zh: "最低数", en: "Bottom" }, of: "the bottom of" },
  { at: 25, name: { zh: "四分之一处", en: "A quarter of the way up" }, of: "a quarter of the way up" },
  { at: 50, name: { zh: "中位数", en: "Median (middle)" }, of: "the median of" },
  { at: 75, name: { zh: "四分之三处", en: "Three quarters of the way up" }, of: "three quarters of the way up" },
  { at: 100, name: { zh: "最高数", en: "Top" }, of: "the top of" },
];

/** A dollar figure: whole dollars as they are, cents with both digits ("$28.50"). */
export const dollars = (n: number) => `$${n.toLocaleString("en-US", Number.isInteger(n) ? undefined : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Where the figure sits, in words: "the median of the posted range, plus 5%". */
export function placeText(d: Pick<SalaryData, "at" | "adjust">): L {
  const at = d.at ?? 50, adj = d.adjust ?? 0, named = PLACES_IN_RANGE.find((p) => p.at === at);
  return {
    zh: `原帖范围的${named?.name.zh ?? `${at}% 处`}${adj > 0 ? `再加 ${adj}%` : adj < 0 ? `再减 ${-adj}%` : ""}`,
    en: `${named?.of ?? `${at}% of the way up`} the posted range${adj > 0 ? `, plus ${adj}%` : adj < 0 ? `, minus ${-adj}%` : ""}`,
  };
}

/** The whole rule in one line, as the settings page shows it. */
export function ruleText(d: SalaryData): L {
  const per: L = d.period === "hour" ? { zh: "每小时", en: "per hour" } : { zh: "每年", en: "per year" }, place = placeText(d);
  const ends = [...new Set([d.min, d.max].filter((n): n is number => typeof n === "number"))].map(dollars).join("–");
  return {
    zh: `${place.zh}${d.floor ? `，不低于${per.zh} ${dollars(d.floor)}` : ""}；原帖没写范围时${d.fallback === "fixed" ? `填${per.zh} ${ends}` : "留给我自己填"}`,
    en: `${place.en}${d.floor ? `, never below ${dollars(d.floor)} ${per.en}` : ""}; when no range is posted, ${d.fallback === "fixed" ? `${ends} ${per.en}` : "left for me to fill in"}`,
  };
}

/** The figure the rule gives for a posted range (in the posting's own unit): yearly to the nearest $500, hourly to the nearest $0.50, the two ends as
 *  posted. A figure that rounding would push out of the range is left unrounded; the floor is kept as it is. The caller has checked that the floor is in the same unit. */
export function ruleFigure(lo: number, hi: number, unit: "year" | "hour", d: Pick<SalaryData, "at" | "adjust" | "floor">): { n: number; floored: boolean } {
  const at = d.at ?? 50, adj = d.adjust ?? 0, step = unit === "hour" ? 0.5 : 500;
  let n = lo + ((hi - lo) * at) / 100;
  if (adj) n = Math.round((n * (1 + adj / 100)) / step) * step;
  else if (at > 0 && at < 100 && lo !== hi) { const near = Math.round(n / step) * step; if (near >= lo && near <= hi) n = near; }
  n = Math.round(n * 100) / 100;
  return d.floor && n < d.floor ? { n: d.floor, floored: true } : { n, floored: false };
}

/** Whether the user's words name this place in the range (their AI hands in both, lib/answers-cmd.ts): the word for it, or the number itself. */
export function placeSaid(at: number, said: string): boolean {
  const s = said.toLowerCase();
  const WORDS: Record<number, RegExp> = {
    0: /最低|最少|下限|最小|底部|\b(?:bottom|minimum|min|lowest|low(?:er)? end)\b/,
    25: /四分之一|1\/4|偏低|\b(?:first|lower|bottom) quart(?:ile|er)\b|\ba quarter\b|\blower (?:part|side)\b/,
    50: /中位|中间|中点|中值|正中|居中|平均|一半|\b(?:median|middle|mid(?:point|-point)?|average|half ?way|half)\b/,
    75: /四分之三|3\/4|偏高|\b(?:third|upper|top) quart(?:ile|er)\b|\bthree[- ]quarters?\b|\bupper (?:part|side)\b/,
    100: /最高|最多|上限|最大|顶格|顶部|\b(?:top|maximum|max|highest|high(?:er)? end|upper end)\b/,
  };
  if (WORDS[at]?.test(s)) return true;
  const D = "零一二三四五六七八九", digit = (c: string | undefined) => (!c ? 0 : c === "两" ? 2 : Math.max(0, D.indexOf(c)));
  const said2 = new Set([...s.matchAll(/\d+(?:\.\d+)?/g)].map((m) => Number(m[0])));
  // 八成 / 8 成 / 八成五, 百分之六十五
  for (const m of s.matchAll(/([一二三四五六七八九两\d])\s*成\s*([一二三四五六七八九半])?/g)) said2.add((Number(m[1]) || digit(m[1])) * 10 + (m[2] === "半" ? 5 : digit(m[2])));
  for (const m of s.matchAll(/百分之([一二三四五六七八九]?)(十?)([一二三四五六七八九]?)/g)) said2.add(m[2] ? (digit(m[1]) || 1) * 10 + digit(m[3]) : digit(m[1]));
  return said2.has(at);
}
