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

/** The figure the rule gives for a posted range (in the posting's own unit): yearly to the nearest $100, hourly to the cent, the two ends as posted. A figure that
 *  rounding would push out of the range is left as it is; the floor is kept as it is. The caller has checked that the floor is in the same unit. */
export function ruleFigure(lo: number, hi: number, unit: "year" | "hour", d: Pick<SalaryData, "at" | "adjust" | "floor">): { n: number; floored: boolean } {
  const at = d.at ?? 50, adj = d.adjust ?? 0, step = unit === "hour" ? 0.01 : 100;
  let n = (lo + ((hi - lo) * at) / 100) * (1 + adj / 100);
  if (adj || (at > 0 && at < 100 && lo !== hi)) { const near = Math.round(n / step) * step; if (adj || (near >= lo && near <= hi)) n = near; }
  n = Math.round(n * 100) / 100;
  return d.floor && n < d.floor ? { n: d.floor, floored: true } : { n, floored: false };
}

// ---- what the user said, checked against the rule their AI hands in (lib/answers-cmd.ts): every number, the place and the percent must be theirs

const CN = "零一二三四五六七八九";
/** 十二 → 12, 九 → 9, 一百二十 → 120; null when it is not a number. */
function cnNumber(s: string): number | null {
  let total = 0, n = 0;
  for (const c of s) {
    const i = c === "两" ? 2 : CN.indexOf(c);
    if (i >= 0) n = i;
    else if (c === "十" || c === "百" || c === "千") { total += (n || 1) * (c === "十" ? 10 : c === "百" ? 100 : 1000); n = 0; }
    else return null;
  }
  return total + n;
}
const EN_TENS: Record<string, number> = { ten: 10, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, five: 5, two: 2, three: 3 };
/** The user's words with their numbers in digits: 十二万 → 12万, 七成 → 70%, 三分之二 → 67%, 打九折 → 减 10%, sixty percent → 60%. */
function digits(said: string): string {
  const NUM = "[零一二两三四五六七八九十百千]+|\\d+(?:\\.\\d+)?", num = (x: string) => (/^\d/.test(x) ? Number(x) : cnNumber(x) ?? NaN);
  const re = (x: string) => new RegExp(x.replace(/N/g, `(${NUM})`), "g");
  return said.toLowerCase().replace(/[％]/g, "%").replace(/[，]/g, ", ")
    .replace(/([二三四五六七八九]?十[一二三四五六七八九]?|\d{1,2})\s*分位/g, (_, a: string) => `${num(a)}%`).replace(/个?百分点|个点/g, "%")
    .replace(/(\d(?:\.\d+)?)\s*倍/g, (_, a: string) => `${Math.round(Number(a) * 100)}%`).replace(/(\d)\s*thousand\b/g, "$1k")
    .replace(re("百分之N"), (_, a: string) => `${num(a)}%`)
    .replace(re("N分之N"), (_, a: string, b: string) => `${Math.round((num(b) / num(a)) * 100)}%`)
    .replace(/\b(\d)\/(\d)\b(?!\/)/g, (whole, a: string, b: string) => (Number(a) < Number(b) ? `${Math.round((Number(a) / Number(b)) * 100)}%` : whole))
    .replace(/\btwo[- ]thirds\b/g, "67%").replace(/\b(?:a|one)[- ]third\b/g, "33%").replace(/\bthree[- ]quarters?\b/g, "75%").replace(/\b(?:a|one)[- ]quarter\b/g, "25%")
    .replace(/([一二三四五六七八九两\d])\s*成(?:\s*([一二三四五六七八九半]))?/g, (_, a: string, b?: string) => `${num(a) * 10 + (!b ? 0 : b === "半" ? 5 : num(b))}%`)
    // 九折 = 90 percent of it, 九五折 / 85 折 likewise
    .replace(/打?\s*([一二三四五六七八九]{1,2}|\d{1,2}(?:\.\d)?)\s*折/g, (_, a: string) => { const x = /^\d/.test(a) ? Number(a) : Number([...a].map((c) => CN.indexOf(c)).join("")); return ` 减 ${Math.round(100 - (x < 10 ? x * 10 : x))}% `; })
    .replace(/([零一二两三四五六七八九十百千]+)(?=\s*(?:[万千]|(?:到|至|-|–|~)\s*[\d一二两三四五六七八九十]+\s*[万千]))/g, (whole) => String(cnNumber(whole) ?? whole))
    .replace(/(万)([一二三四五六七八九])(?![年个月份天小十百千万成折分])/g, (_, w: string, a: string) => w + CN.indexOf(a))
    .replace(/\b(ten|fifteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|five|two|three)(?:[- ]five)?(?=\s*(?:percent|per cent|%))/g, (w, a: string) => String(EN_TENS[a] + (/[- ]five$/.test(w) ? 5 : 0)))
    .replace(/\s*(?:percent(?:ile)?|per cent)\b/g, "%")
    // 时薪四十五, 五个点
    .replace(/[二三四五六七八九]?十[一二三四五六七八九]?(?![年个月号天日周分成万千百])/g, (whole) => String(cnNumber(whole) ?? whole)).replace(/[一二三四五六七八九十]+(?=\s*%)/g, (whole) => String(cnNumber(whole) ?? whole))
    // 8万5千, 12万5000, 十万零五千
    .replace(/(\d+(?:\.\d+)?)\s*万\s*零?\s*(?:(\d)\s*千|(\d{4})(?!\d))/g, (_, w: string, q?: string, rest?: string) => String(Number(w) * 10000 + (q ? Number(q) * 1000 : Number(rest))))
    // 12-13 万, 12 到 13 万, 110-120k: the unit stands for both
    .replace(/(\d+(?:\.\d+)?)\s*(-|–|—|~|到|至|to)\s*\$?(\d+(?:\.\d+)?)\s*(万|千|k(?![a-z])|w(?![a-z]))/g, (whole, a: string, sep: string, b: string, u: string) => (Number(a) < Number(b) ? `${a}${u} ${sep} ${b}${u}` : whole));
}

/** The amounts of money and other plain numbers in the user's words: 120,000 / 120k / 12万 / 十二万 / 12万5 / 45.5. */
export function numbersSaid(said: string): number[] {
  const out: number[] = [];
  for (const m of digits(said).matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(?:(万)\s*(\d)(?![\d.,]|\s*[%年个月天日号周份]|\s*(?:k|万|千))|(k|千|万|w)(?![a-z])|(k)(?=usd))?(\s*%)?/g)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (m[6] || !Number.isFinite(n)) continue;
    out.push(m[2] ? n * 10000 + Number(m[3]) * 1000 : m[4] || m[5] ? n * (/k|千/.test(m[4] ?? "k") ? 1000 : 10000) : n);
  }
  return out;
}

const PLUS = "(?:再?加上?|再?多(?:要|填|写|报)?|上浮|上调|涨|高出?|提高|往上抬|\\+|plus|add(?:ing)?|(?:increas(?:e|ed)|rais(?:e|ed)|bump(?:ed)?)(?: it| that)?(?: up)?|up)", MINUS = "(?:再?减去?|再?少|下浮|下调|降低?|低|-|−|minus|less|down|take off|subtract|(?:reduc(?:e|ed)|lower(?:ed)?|cut|decreas(?:e|ed))(?: it| that)?)";
const PCT = "(\\d{1,3}(?:\\.\\d+)?)\\s*%";
const ENDS = "(?:最高数?|上限|中位数?|中间(?:值|数)?|平均数?|最低数?|下限|顶薪|top|max(?:imum)?|median|middle|midpoint|minimum|bottom)";
/** The percents the user added or took off, signed, and the words left without them. */
function percentsSaid(said: string): { adjusts: number[]; rest: string } {
  const adjusts: number[] = [];
  const take = (sign: number) => (_whole: string, a: string) => { adjusts.push(sign * Number(a)); return " "; };
  const NO = "(?:不要|不用|不需要|别|don['’]t|do not|no need to|without)\\s*";
  const rest = digits(said).replace(new RegExp(`${NO}(?:${PLUS}|${MINUS})\\s*(?:by\\s+)?${PCT}`, "g"), " ").replace(new RegExp(`(?:不要|别(?:按|填|用|取)?|不(?:按|填|用|是|取)|\\bnot|\\binstead of)\\s*(?:the\\s+)?${ENDS}`, "g"), " ")
    .replace(new RegExp(`(${ENDS})\\s*的\\s*${PCT}`, "g"), (_w, e: string, a: string) => { adjusts.push(Number(a) - 100); return `${e} `; })
    .replace(new RegExp(`${PCT}\\s+of\\s+(?:the\\s+)?(${ENDS})`, "g"), (_w, a: string, e: string) => { adjusts.push(Number(a) - 100); return ` ${e} `; })
    .replace(new RegExp(`${PCT}\\s*(?:more|higher|above|over|on top|extra)`, "g"), take(1)).replace(new RegExp(`${PCT}\\s*(?:less|lower|below|under|off)`, "g"), take(-1))
    .replace(new RegExp(`${PLUS}\\s*(?:个|by\\s+)?\\s*${PCT}`, "g"), take(1)).replace(new RegExp(`${MINUS}\\s*(?:个|by\\s+)?\\s*${PCT}`, "g"), take(-1));
  return { adjusts, rest };
}
/** Whether the user's words ask for this percent, added (5) or taken off (-5). */
export const adjustSaid = (adjust: number, said: string) => percentsSaid(said).adjusts.includes(adjust);

/** Whether the user's words name this place in the range: the word for it, or its percent. An amount of money or a floor ("不低于 9 万", "never below 50k",
 *  "最少 12 万") is not a place, nor is a percent added to one. */
export function placeSaid(at: number, said: string): boolean {
  const SUM = "\\$?\\s*\\d[\\d,]*(?:\\.\\d+)?(?!\\s*%|[\\d.])\\s*(?:k|千|万\\d?|w)?", AMOUNT = `[^\\d%,.，。;；]{0,8}${SUM}`, IS = "[也都要求得是为到给不能可以接受超过别年薪:： ]{0,8}";
  const s = percentsSaid(said).rest
    .replace(new RegExp(`(?:不能?低于|不少于|至少|起码|保底|never (?:below|less than|under)|not (?:below|less than|under)|no less than|at least|(?:a )?minimum(?: of)?|floor(?: of)?)${AMOUNT}`, "g"), " ")
    .replace(new RegExp(`(?:最高|最多|最低|最少|上限|下限|封顶)${IS}${SUM}|(?:lowest|least|most|minimum|maximum|max|min)(?: (?:i['’]?d|i would|i['’]?ll|i will|i)(?: take| accept| go)?)?(?: is| of)?\\s*${SUM}|\\$?\\d[\\d,.]*\\s*(?:k|千|万\\d?|w)?\\s*(?:max(?:imum)?|min(?:imum)?|tops|at (?:most|least)|封顶|以上|起)`, "g"), " ")
    .replace(/\bor \$?\d[\d.,]*(?= (?:if|when|where)\b)/g, " ")
    .replace(/\$\s*\d[\d,.]*\s*k?|\d[\d,.]*\s*(?:k\b|千|万\d?|w\b|美元|美金|刀|dollars?|usd|块)|\d{1,3}(?:,\d{3})+|\d{4,}/g, " ")
    .replace(/(?:时薪|每小时|hourly|per hour)[^\d%]{0,8}\d[\d.]*(?!\s*%)|\d[\d.]*\s*(?:(?:\/|per |an |a )\s*h(?:ou)?r|一小时|每小时|\/小时)/g, " ");
  const WORDS: Record<number, RegExp> = {
    0: /最低|最少|下限|最小|底部|\blower (?:bound|limit)\b|\b(?:bottom|minimum|min|lowest|low(?:er)? end)\b(?! quart)/,
    25: /下四分位|偏低|第一四分位|\b(?:first|lower|bottom) quart(?:ile|er)\b|\blower (?:part|side)\b/,
    50: /中位|中间|中点|中值|正中|居中|平均|一半|\b(?:median|middle|mid(?:point|-point)?|average|half ?way|half)\b/,
    75: /中位数?(?:和|与|跟|到)最高(?:数|的)?(?:的)?(?:中间|之间|正中)|half ?way between (?:the )?(?:median|middle|midpoint) and (?:the )?(?:top|max)|上四分位|偏高|第三四分位|\b(?:third|upper|top) quart(?:ile|er)\b|\bupper (?:part|side)\b/,
    100: /最高|最多|上限|范围的顶|最大|顶格|顶部|顶薪|封顶|拉满|\bupper (?:bound|limit)\b|\b(?:top|maximum|max|highest|high(?:er)? end|upper end)\b(?! quart)/,
  };
  if (WORDS[at]?.test(s)) return true;
  return [...s.matchAll(/(\d{1,3})(?:\.\d+)?\s*%?/g)].some((m) => Number(m[1]) === at);
}

const FLOOR_WORD = /低于|少于|小于|至少|最低|最少|起码|保底|打底|底线|以上|以下|万低|starting at|bottom line|[万千kw\d]\s*(?:起|\+)|(?:lower|less) than|below|under|or (?:more|above|higher|up)|least|minimum|\bmin\b|floor|lowest/i;
const NONE_WORD = /没|未|空着|空白|空的|查不到|不写|不标|不公布|不提|不给|无|否则|其他|其余|别的|要是|如果|otherwise|\belse\b|\bif\b|\bwhen\b|unless|without|blank|missing|\bnot (?:posted|listed|given|shown)\b|\bno (?!l(?:ower|ess))|fall ?back|default/i;
// A least figure ("不低于 9 万") and the figure for postings with no range ("没写就填 12 万") are two things, and an AI can swap them. Refused only when the
// user's words speak of the other one alone; words this does not know are let through (the figures themselves are checked either way)
/** Whether a figure in the user's words can be their least one. */
export const floorSaid = (said: string) => FLOOR_WORD.test(said) || !NONE_WORD.test(said);
/** Whether a figure in the user's words can be the one for postings with no range. */
export const fallbackSaid = (said: string) => NONE_WORD.test(said) || !FLOOR_WORD.test(said);
