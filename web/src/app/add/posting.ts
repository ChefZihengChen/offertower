// What is read out of a posting's own text when the job is not from the library: the pay range (QA P1-9: a pasted
// posting saying "$130,000 - $155,000" was shown as "the posting gives no range") and a company name without the
// hiring system's bookkeeping in it. Imports nothing but types, so a plain Node test can load it.
import type { Pay } from "@/lib/form";

/** What a pasted or fetched posting carries beyond lib/types.ts CustomJob: its pay, as library jobs carry theirs. */
export type CustomPay = { salary_min?: number | null; salary_max?: number | null; salary_period?: string | null; salary_currency?: string | null };

const NUM = String.raw`(\d{1,3}(?:,\d{3})+(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)\s?([kK]\b)?`;
const CUR = String.raw`(US\s?\$|USD\s?\$?|CA\s?\$|C\$|CAD\s?\$?|AU\s?\$|A\$|AUD\s?\$?|S\$|SGD\s?\$?|\$|€|EUR\s?|£|GBP\s?)`;
const CODE = String.raw`(?:\s?(USD|CAD|AUD|EUR|GBP|SGD)\b)?`;
const RANGE = new RegExp(`${CUR}?\\s?${NUM}\\s*(?:-|–|—|\\bto\\b|\\band\\b)\\s*${CUR}?\\s?${NUM}${CODE}`, "g");
const SINGLE = new RegExp(`${CUR}\\s?${NUM}${CODE}`, "g");

const currencyOf = (mark: string) => {
  const m = mark.replace(/\s/g, "").toUpperCase();
  return /^(CA\$|C\$|CAD)/.test(m) ? "CAD" : /^(AU\$|A\$|AUD)/.test(m) ? "AUD" : /^(S\$|SGD)/.test(m) ? "SGD" : /^(€|EUR)/.test(m) ? "EUR" : /^(£|GBP)/.test(m) ? "GBP" : "USD";
};
const HOUR = /per hour|hourly|\/\s?h(ou)?r\b|\ban hour\b|\bper hr\b|\bp\/h\b/i;
const YEAR = /per year|annual|yearly|\/\s?y(ea)?r\b|\ba year\b|per annum|\bp\.?a\.?\b|base salary|salary range|base pay range/i;
const MONTH = /per month|monthly|\/\s?mo(nth)?\b|\ba month\b/i;
const WEEK = /per week|weekly|\/\s?w(ee)?k\b|\ba week\b/i;
const ABOUT_PAY = /salary|\bpay\b|compensation|\bbase\b|\bwage|\brange\b|\brate\b|\bearn|\bOTE\b|薪|工资/i;
// money that is not pay: funding, revenue, bonuses, benefits
const NOT_PAY = /^\s?(million|billion|mm\b|m\b|bn?\b|\+?\s?(in|of) (funding|revenue|arr|sales|assets))/i;
const NOT_PAY_BEFORE = /(raised|funding|valuation|revenue|\barr\b|bonus|stipend|reimburse\w*|allowance|budget|401\(?k\)?|grant|prize|award|savings?|assets)\W{0,12}$/i;

const toNum = (digits: string, k?: string) => Number(digits.replace(/,/g, "")) * (k ? 1000 : 1);

/** The pay range a posting states, with its period and currency, or null when it states none we can be sure of.
 *  period "unclear": numbers with a currency but no unit, too small to be anything but a guess (the form rules
 *  then leave the salary question to the user). A range of 20,000 or more a time with no unit is a yearly salary:
 *  nothing else is quoted in such numbers. */
export function payIn(text: string | null | undefined): Pay | null {
  const s = (text ?? "").replace(/ /g, " ");
  type Cand = { min: number; max: number; period: string; currency: string; score: number; at: number };
  const cands: Cand[] = [];
  const take = (at: number, len: number, a: number, b: number, mark: string, isRange: boolean) => {
    const before = s.slice(Math.max(0, at - 100), at), after = s.slice(at + len, at + len + 40);
    if (NOT_PAY.test(after) || NOT_PAY_BEFORE.test(before.slice(-40))) return;
    const near = `${before.slice(-60)} ${after}`;
    const said = HOUR.test(after) ? "hour" : MONTH.test(after) ? "month" : WEEK.test(after) ? "week" : YEAR.test(after) ? "year"
      : HOUR.test(near) ? "hour" : MONTH.test(near) ? "month" : WEEK.test(near) ? "week" : YEAR.test(near) ? "year" : "";
    const [min, max] = a <= b ? [a, b] : [b, a];
    const period = said || (min >= 20000 ? "year" : "unclear");
    // a unit the numbers cannot be in was read from some other sentence: not a range we can be sure of
    if ((period === "year" && (min < 10000 || max > 2_000_000)) || (period === "hour" && (min < 5 || max > 1000))) return;
    if (!isRange && !said) return;                                     // one number alone needs its unit said
    cands.push({ min, max, period, currency: currencyOf(mark), at, score: (ABOUT_PAY.test(before) ? 2 : 0) + (said ? 1 : 0) + (isRange ? 2 : 0) + (period === "unclear" ? -2 : 0) });
  };
  for (const m of s.matchAll(RANGE)) {
    const mark = m[7] ?? m[1] ?? m[4];                              // "$90,000 - $110,000 CAD": the code after wins
    if (!mark) continue;                                               // "2 - 3 years", "401k": no currency, not pay
    const b = toNum(m[5], m[6]);
    // "$120-150k": the k belongs to both ends
    const a = toNum(m[2], m[3] ?? (m[6] && Number(m[2].replace(/,/g, "")) < 1000 ? m[6] : undefined));
    take(m.index, m[0].length, a, b, mark, true);
  }
  for (const m of s.matchAll(SINGLE)) {
    if (cands.some((c) => m.index >= c.at && m.index < c.at + 60)) continue;   // an end of a range already read
    const n = toNum(m[2], m[3]);
    take(m.index, m[0].length, n, n, m[4] ?? m[1], false);
  }
  const best = cands.sort((x, y) => y.score - x.score || x.at - y.at)[0];
  return best ? { min: best.min, max: best.max, period: best.period, currency: best.currency } : null;
}

/** The pay read from a posting as the fields kept on its card; nothing when none was read. */
export function payFields(p: Pay | null): CustomPay {
  return p ? { salary_min: p.min, salary_max: p.max, salary_period: p.period, salary_currency: p.currency } : {};
}

const UNIT: Record<string, { zh: string; en: string }> = { year: { zh: "/年", en: " per year" }, hour: { zh: "/小时", en: " per hour" }, month: { zh: "/月", en: " per month" }, week: { zh: "/周", en: " per week" } };
/** The pay kept on a pasted posting, as one line for the page: "$130,000–$155,000 per year". "" when there is none. */
export function payLine(locale: "zh" | "en", c: CustomPay | null | undefined) {
  const ends = [...new Set([c?.salary_min, c?.salary_max].map(Number).filter((n) => n > 0))];
  if (!ends.length) return "";
  const cur = c?.salary_currency ?? "";
  const money = (n: number) => (cur === "USD" ? `${n.toLocaleString("en-US")}` : `${cur} ${n.toLocaleString("en-US")}`.trim());
  const unit = UNIT[c?.salary_period ?? ""];
  return ends.map(money).join("–") + (unit ? unit[locale] : locale === "zh" ? "（原帖没写清是年薪还是时薪）" : " (the posting does not say per year or per hour)");
}

// Greenhouse and Lever boards are sometimes named for where the posting is shown, not only for the employer:
// "CTC Lateral - Website & LinkedIn", "Acme (External)", "Acme - Careers Page".
const CHANNEL = String.raw`(?:website|web ?site|linkedin|indeed|glassdoor|handshake|careers?(?: site| page)?|job ?boards?|external|internal|public|campus|university|referrals?|agency|agencies)`;
const SUFFIX = new RegExp(String.raw`\s*(?:[-–—|:]\s*${CHANNEL}(?:\s*(?:&|and|,|/|\+)\s*${CHANNEL})*|\((?:${CHANNEL})(?:\s*(?:&|and|,|/|\+)\s*${CHANNEL})*\))\s*$`, "i");

/** A company name as people say it, without the posting channel the hiring system's board was named for. */
export function cleanCompany(name: string | null | undefined) {
  const n = (name ?? "").replace(/\s+/g, " ").trim();
  const cut = n.replace(SUFFIX, "").trim();
  return cut.length >= 2 ? cut : n;
}
