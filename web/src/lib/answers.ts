// The user's own answers to the questions every application form asks again (docs/specs/申请表答案记忆.md, phase one): expected salary,
// earliest start, willing to relocate, travel, nights and weekends, back to school after an internship, full-time or part-time, on-site or
// remote, a driver's license, a car, references. A fixed list of kinds (CATS): the app knows each by the WHOLE sentence of the question
// (recognizeAnswer: a question it is not sure of is not taken for one of these), and the user (on the page) or their AI (node oj.mjs answers ...,
// only the user's own words) says the answer once.
//
// Never in here: sponsorship, work authorization, who the user is, a criminal record, relatives, a non-compete, a signature, the voluntary
// questions (NEVER). They have their own answers in the profile, or are the user's to answer on every form; an old answer could mean the opposite.
//
// What is stored is only what the user changed: a kind with no row is answered by the app's default way (CATS[].fallback). A deleted answer is
// kept (removed) so that "undo" puts it back. No imports but three plain files, so a plain Node test can load it; the database is handed in.
import { looksLikeKey } from "./guard/key-shape.ts";
import { untag } from "./interview.ts";
import { dollars, ruleText, type SalaryData } from "./salary-rule.ts";
export type { SalaryData };

export type Who = "user" | "ai";
export type Kind = "yesno" | "text" | "salary" | "places";
type L = { zh: string; en: string };
export type Cat = { key: string; kind: Kind; name: L; sample: string; fallback: L;
  /** the answer goes stale: it carries a day after which the user is asked again (EXPIRES_DAYS) */
  stale?: true;
  /** the answer is the profile's (target places), not stored here */
  profile?: true;
  /** only a question for people who look for an internship (the skill asks it of them only) */
  interns?: true };

export const EXPIRES_DAYS = 90;
export const MAX_ANSWER = 200;
export const MAX_SAID = 600;

const OPEN: L = { zh: "没存答案：先交给你的 AI 按你的经历答，答不了就留给你自己填。", en: "Nothing saved: your AI answers from your experience if it can; otherwise it is left for you." };
export const CATS: Cat[] = [
  { key: "salary", kind: "salary", name: { zh: "期望薪资", en: "Expected salary" }, sample: "Desired salary",
    fallback: { zh: "按原帖薪资范围的四分之一分位取整填；原帖没写范围，就留给你自己填。", en: "The first quartile of the posted pay range, rounded; left for you when the posting gives no range." } },
  { key: "start_date", kind: "text", stale: true, name: { zh: "最早到岗时间", en: "Earliest start date" }, sample: "What is your earliest start date?", fallback: OPEN },
  { key: "relocate", kind: "yesno", name: { zh: "是否愿意搬家", en: "Willing to relocate" }, sample: "Are you willing to relocate?", fallback: OPEN },
  { key: "travel", kind: "yesno", name: { zh: "是否接受出差", en: "Willing to travel" }, sample: "Are you willing to travel?", fallback: OPEN },
  { key: "night_shift", kind: "yesno", name: { zh: "是否接受夜班", en: "Night shifts" }, sample: "Are you able to work night shifts?", fallback: OPEN },
  { key: "weekend_work", kind: "yesno", name: { zh: "是否接受周末上班", en: "Weekends" }, sample: "Are you willing to work weekends?", fallback: OPEN },
  { key: "return_school", kind: "yesno", stale: true, interns: true, name: { zh: "实习结束后是否返校", en: "Back to school after the internship" }, sample: "Will you be returning to school after this internship?", fallback: OPEN },
  { key: "full_time", kind: "yesno", name: { zh: "能否全职", en: "Available full-time" }, sample: "Are you available to work full-time?", fallback: OPEN },
  { key: "part_time", kind: "yesno", name: { zh: "能否兼职", en: "Available part-time" }, sample: "Are you available to work part-time?", fallback: OPEN },
  { key: "onsite", kind: "yesno", name: { zh: "是否接受 on-site", en: "Willing to work on-site" }, sample: "Are you willing to work on-site?", fallback: OPEN },
  { key: "remote", kind: "yesno", name: { zh: "是否接受 remote", en: "Open to remote work" }, sample: "Are you open to remote work?", fallback: OPEN },
  { key: "work_location", kind: "places", profile: true, name: { zh: "期望工作地点", en: "Preferred work location" }, sample: "Preferred work location",
    fallback: { zh: "用「我的档案」里的目标地点；那里没选，就先交给你的 AI，答不了就留给你自己填。", en: "Taken from the target places in your profile; if none are chosen, your AI answers if it can, otherwise it is left for you." } },
  { key: "driver_license", kind: "yesno", name: { zh: "有没有驾照", en: "Has a driver's license" }, sample: "Do you have a valid driver's license?", fallback: OPEN },
  { key: "own_car", kind: "yesno", name: { zh: "有没有车", en: "Has a car" }, sample: "Do you have reliable transportation?", fallback: OPEN },
  { key: "references", kind: "text", name: { zh: "推荐人", en: "References" }, sample: "References", fallback: OPEN },
];
export const catOf = (key: unknown): Cat | undefined => (typeof key === "string" ? CATS.find((c) => c.key === key) : undefined);

/** Kinds of question that are never kept here, and why. Only shown to the user and used to turn a command away with a clear reason. */
export const NEVER: { key: string; name: L }[] = [
  { key: "sponsorship", name: { zh: "是否需要担保", en: "Sponsorship" } },
  { key: "work_authorization", name: { zh: "工作许可、身份、国籍", en: "Work authorization, status, citizenship" } },
  { key: "criminal", name: { zh: "犯罪记录", en: "Criminal record" } },
  { key: "relatives", name: { zh: "亲属、利益冲突", en: "Relatives, conflicts of interest" } },
  { key: "non_compete", name: { zh: "竞业、保密协议", en: "Non-compete and similar agreements" } },
  { key: "signature", name: { zh: "签名、同意条款", en: "Signatures and agreements" } },
  { key: "voluntary", name: { zh: "自愿填写的题（性别、种族、服役、残障、LGBTQ+）", en: "Voluntary self-identification" } },
];
export const NEVER_NOTE: L = { zh: "它们在档案里有自己的答案，或者每次都要你本人答。", en: "They have their own answers in your profile, or you answer them yourself each time." };
const isNever = (key: unknown) => typeof key === "string" && (NEVER.some((n) => n.key === key) || /sponsor|author|visa|citizen|criminal|convict|relative|compete|signature|voluntary|gender|race|veteran|disab/.test(key));

// ---------------------------------------------------------------------------------------------------- salary

export function salaryText(d: SalaryData): string {
  if (d.mode === "default") return "default";
  if (d.mode === "self") return "self";
  if (d.mode === "range") return ruleText(d).en;
  const ends = [...new Set([d.min, d.max].filter((n): n is number => typeof n === "number"))];
  return ends.map(dollars).join("–") + (d.period === "hour" ? " per hour" : " per year");
}

const whole = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" && /^\d{1,9}(?:\.\d{1,2})?$/.test(v.replace(/[,$\s]/g, "")) ? Number(v.replace(/[,$\s]/g, "")) : null);
/** Why a salary was refused: one sentence in each language (the page shows the one of its language; `why` is both in a line for the AI). */
export type Why = { zh: string; en: string };
const both = (w: Why) => `${w.en} ${w.zh}`;
export function cleanSalary(input: Record<string, unknown>): { ok: true; data: SalaryData } | { ok: false; code: "bad_value"; why: string; whyL: Why } {
  const no = (w: Why) => ({ ok: false as const, code: "bad_value" as const, why: both(w), whyL: w });
  const mode = input.mode;
  if (mode === "default" || mode === "self") return { ok: true, data: { mode } };
  if (mode === "range") return cleanRule(input);
  if (mode !== "fixed") return no({ en: "mode must be \"default\", \"range\", \"fixed\" or \"self\".", zh: "请先选一种：照默认做法、按我定的规则、填我自己的数字，或每次自己填。" });
  const period = input.period === "hour" ? "hour" : input.period === "year" ? "year" : null;
  if (!period) return no({ en: "period must be \"year\" or \"hour\".", zh: "请选按年还是按小时。" });
  const min = input.min == null || input.min === "" ? null : whole(input.min), max = input.max == null || input.max === "" ? null : whole(input.max);
  if ((input.min != null && input.min !== "" && min == null) || (input.max != null && input.max !== "" && max == null)) return no({ en: "\"From\" and \"To\" are plain numbers.", zh: "最低和最高只能填数字（不要带文字）。" });
  const lo = min ?? max, hi = max ?? min;
  if (lo == null || hi == null) return no({ en: "Give a number in \"From\", \"To\", or both.", zh: "请填一个数字：最低、最高，填一个或两个都行。" });
  if (lo <= 0) return no({ en: "The number must be more than 0.", zh: "数字要大于 0。" });
  if (hi < lo) return no({ en: "\"To\" must not be less than \"From\".", zh: "最高不能比最低小。" });
  // a yearly figure under 1,000 or an hourly one over 1,000 was most likely typed wrong: the same line the posted ranges are held to (lib/form.ts salaryFor)
  if (period === "year" ? hi < 1000 || hi > 5_000_000 : hi > 1000) return no(period === "year"
    ? (hi < 1000 ? { en: "A yearly figure is between 1,000 and 5,000,000: this one is too small for a year. Is it per hour?", zh: "按年的数字太小了，是不是按小时？" }
      : { en: "A yearly figure is between 1,000 and 5,000,000: this one is too big.", zh: "按年的数字应在 1,000 到 5,000,000 之间，这个太大了。" })
    : { en: "An hourly figure is at most 1,000: this one is too big for an hour. Is it per year?", zh: "按小时的数字不会超过 1,000，这个太大了，是不是按年？" });
  return { ok: true, data: { mode: "fixed", period, ...(lo === hi ? { min: lo } : { min: lo, max: hi }) } };
}

/** The user's own rule (lib/salary-rule.ts): { mode: "range", at, adjust?, floor?, fallback?, min?, max?, period? }. The floor and the figure used when no range is
 *  posted are held to the same limits as a figure of the user's own; what the rule does not use is left out. */
function cleanRule(input: Record<string, unknown>): ReturnType<typeof cleanSalary> {
  const no = (w: Why) => ({ ok: false as const, code: "bad_value" as const, why: both(w), whyL: w });
  const blank = (v: unknown) => v == null || v === "";
  const percent = (v: unknown) => { const s = typeof v === "number" ? String(v) : typeof v === "string" ? v.replace(/[%\s]/g, "").replace(/^\+/, "") : ""; return /^-?\d{1,3}(?:\.0+)?$/.test(s) ? Number(s) : null; };
  const at = percent(input.at);
  if (at == null || at < 0 || at > 100) return no({ en: "`at` is a whole number from 0 (the bottom of the posted range) to 100 (its top); 50 is the median.", zh: "在范围里的位置是 0 到 100 的整数：0 是最低，50 是中位数，100 是最高。" });
  const adjust = blank(input.adjust) ? 0 : percent(input.adjust);
  if (adjust == null || adjust < -50 || adjust > 100) return no({ en: "\"Add or take off\" is a whole percent from -50 to 100.", zh: "加减的百分比要是 -50 到 100 的整数。" });
  const fallback = blank(input.fallback) || input.fallback === "self" ? "self" as const : input.fallback === "fixed" ? "fixed" as const : null;
  if (!fallback) return no({ en: "fallback must be \"self\" or \"fixed\".", zh: "原帖没写范围时：请选留给自己填，或填一个数字。" });
  const rule: SalaryData = { mode: "range", at, ...(adjust ? { adjust } : {}), fallback };
  if (!blank(input.floor)) {
    const f = cleanSalary({ mode: "fixed", min: input.floor, period: input.period });
    if (!f.ok) return no({ en: `"Never below": ${f.whyL.en}`, zh: `「不低于」：${f.whyL.zh}` });
    rule.floor = f.data.min; rule.period = f.data.period;
  }
  if (fallback === "fixed") {
    const f = cleanSalary({ mode: "fixed", min: input.min, max: input.max, period: input.period });
    if (!f.ok) return no({ en: `When no range is posted: ${f.whyL.en}`, zh: `「原帖没写范围时」：${f.whyL.zh}` });
    if (rule.floor && f.data.min! < rule.floor) return no({ en: "The figure for postings with no range is below your own \"never below\".", zh: "原帖没写范围时填的数，比你设的「不低于」还低，请改其中一个。" });
    rule.min = f.data.min; if (f.data.max != null) rule.max = f.data.max; rule.period = f.data.period;
  }
  return { ok: true, data: rule };
}

/** A question about the pay the person has or had (current, present, previous, last, most recent salary or compensation): never filled by anything here,
 *  not the posting's range and not the user's expected figure; it is the user's own answer. "Desired / expected salary" is not one. */
// ("base" alone is a place or a pay in "base location" / "base salary": only the salary or pay after it counts)
const PAY_WORD = "(?:salary|salaries|pay|compensation|wages?|earnings|income|ctc|total comp)";
const PAST_WORD = "(?:current|currently|present|previous|prior|past|last|latest|existing|most recent|recent|former|earlier|starting|beginning|initial|final|ending)";
export function isPastPay(label: string): boolean {
  // the words that name the pay the person HOPES for ("desired starting salary", "salary expectations", "current salary expectation") are not about
  // the pay they have or had: they are taken out, and what is left is read
  const L0 = label.toLowerCase(), NOW = "(?:current|currently|present|previous|prior|last|most recent)", HOPE = "(?:expected|desired|target|requested|preferred|expectations?)";
  // both at once ("Current and expected salary", "Current / desired pay"): the person's own, as the current one is asked for too
  // (only where a pay word is there: "Current or expected degree", "Current/desired location" are not about pay)
  const CONN = "(?:\\band\\b|&|/|,|\\bor\\b|\\+|\\bvs\\.?|\\bversus\\b)";
  if (new RegExp(`\\b${PAY_WORD}`).test(L0) && new RegExp(`\\b${NOW}\\b[^.?]{0,12}?${CONN}\\s*${HOPE}\\b|\\b${HOPE}\\b[^.?]{0,12}?${CONN}\\s*${NOW}\\b`).test(L0)) return true;
  const s = L0
    .replace(new RegExp(`\\b${PAY_WORD}s? (?:expectations?|requirements?)\\b`, "g"), " ")
    .replace(new RegExp(`\\b(?:desired|expected|target|requested|minimum|preferred)\\b(?: [\\w-]+){0,2}? ${PAY_WORD}\\b`, "g"), " ");
  // a history of pay, or what the pay was / is / used to be, is the person's own whatever else the sentence says
  if (new RegExp(`\\b${PAY_WORD}s? history\\b|\\bhistory of (?:your )?${PAY_WORD}\\b|\\bwhat (?:was|were|is|are) your (?:\\w+ ){0,3}${PAY_WORD}\\b|\\bhow much (?:do|did|are|were) you (?:make|making|earn|earning|paid)\\b`).test(s)) return true;
  // what the person earns now: "What do you currently earn?", "Current total comp", "CTC (current)"
  if (/\b(?:currently|now|presently)\s+(?:earn|make|paid|making|earning)\b|\bwhat (?:do|did) you (?:currently |now )?(?:earn|make)\b|\b(?:current|present|previous|prior|last|most recent)\s+comp\b(?!\s*(?:sci|science))|\bctc\b[^.?]{0,12}\b(?:current|present|previous|last)\b/.test(s)) return true;
  return new RegExp(`\\b${PAST_WORD}\\b[^.?]{0,24}\\b${PAY_WORD}\\b`).test(s) || new RegExp(`\\b${PAY_WORD}\\b[^.?]{0,30}\\b(?:at|in|from|with) (?:your |the )?(?:current|present|previous|last|most recent)\\b`).test(s);
}

/** A question that asks for a pay by the month, week, day or pay period (neither yearly nor hourly). */
export const OTHER_UNIT = /\b(?:monthly|weekly|bi-?weekly|semi-?monthly|daily|per (?:month|week|day|pay period|paycheck)|a (?:month|week|day)|each (?:month|week))\b|\/\s*(?:month|week|day|mo|wk)\b/i;

/** The user's salary answer in one box of a form, or why the question stays theirs. "label" is the question (it may ask for the other period or for
 *  a pay that is not the expected one). */
export function salaryFill(label: string, type: string, d: SalaryData, posted?: string | null): { value: string } | { code: "memory_salary_current" | "memory_salary_period" | "memory_salary_box" } {
  if (isPastPay(label)) return { code: "memory_salary_current" };
  // a monthly, weekly or daily figure is asked for: only a yearly or an hourly one is kept here, and nothing is converted
  if (OTHER_UNIT.test(label)) return { code: "memory_salary_period" };
  const asks = /\bhour(ly)?\b/i.test(label) ? "hour" : /annual|per year|yearly|\bbase salary\b|per annum/i.test(label) ? "year" : null;
  const period = d.period ?? "year";
  if (asks && asks !== period) return { code: "memory_salary_period" };
  // the posting pays by the other unit (an hourly figure on a yearly job, or the reverse) and the question does not say which it wants: the user's
  if (!asks && (posted === "year" || posted === "hour") && posted !== period) return { code: "memory_salary_period" };
  const lo = d.min ?? d.max, hi = d.max ?? d.min;
  if (lo == null || hi == null) return { code: "memory_salary_box" };
  // a number box takes one figure of digits; a yearly one is safe there (the form's label carries the unit)
  if (type === "number" && (lo !== hi || period !== "year")) return { code: "memory_salary_box" };
  if (period === "year") return { value: lo === hi ? `${lo}` : `${lo}-${hi}` };
  return { value: lo === hi ? `${dollars(lo)} per hour` : `${dollars(lo)}–${dollars(hi)} per hour` };
}

// ---------------------------------------------------------------------------------------------------- what to remember, as the form reads it

/** One answer as classify() (lib/form.ts) reads it. expired: its day has passed, so it is not filled in. */
export type Mem = { answer: string; data: SalaryData | null; expired: boolean };
export type Memory = Record<string, Mem>;

/** A Yes/No answer in the words of the form's list or box. */
export const yesNo = (v: unknown): "Yes" | "No" | null => {
  const s = typeof v === "string" ? v.trim().toLowerCase().replace(/[.!]+$/, "") : "";
  return /^(?:yes|y|true|是)$/.test(s) ? "Yes" : /^(?:no|n|false|否)$/.test(s) ? "No" : null;
};
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** A day as YYYY-MM-DD when the answer is exactly a day ("2027-06-01", "June 1, 2027", "6/1/2027"), else null: a date box takes only that. */
export function isoDay(v: string): string | null {
  const s = v.trim().replace(/\s+/g, " ");
  let y: number, m: number, d: number;
  let x = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (x) { y = +x[1]; m = +x[2]; d = +x[3]; }
  else if ((x = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s))) { m = +x[1]; d = +x[2]; y = +x[3]; }
  else if ((x = /^([A-Za-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4})$/.exec(s))) { m = MONTHS.indexOf(x[1].slice(0, 3).toLowerCase()) + 1; d = +x[2]; y = +x[3]; }
  else return null;
  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) return null;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCMonth() !== m - 1) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const p2 = (n: number) => String(n).padStart(2, "0");
const ZH_DIGIT: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** Chinese numerals before 年 / 月 / 日 / 号 as digits: 二〇二七年 -> 2027年, 五月 -> 5月, 二十号 -> 20号, 三十一日 -> 31日. */
function zhDigits(s: string): string {
  return s.replace(/([零〇一二两三四五六七八九十]+)(?=\s*[年月日号號])/g, (m) => {
    if (m.includes("十")) {
      const [a, b = ""] = m.split("十");
      if (a.length > 1 || b.length > 1 || (a && ZH_DIGIT[a] == null) || (b && ZH_DIGIT[b] == null)) return m;
      return String((a ? ZH_DIGIT[a] : 1) * 10 + (b ? ZH_DIGIT[b] : 0));
    }
    return [...m].every((c) => ZH_DIGIT[c] != null) ? [...m].map((c) => ZH_DIGIT[c]).join("") : m;
  });
}
/** Every day the user's own words name (YYYY-MM-DD), as a full day, or as month and day alone ("MM-DD") when the year is not said. Written as
 *  2027-05-20, 2027/5/20, 5/20/2027, May 20, 2027, 20 May 2027, 2027 年 5 月 20 日 / 号, or (no year) May 20, 5/20, 5 月 20 号. */
export function daysIn(said: string): { full: Set<string>; md: Set<string> } {
  const full = new Set<string>(), md = new Set<string>();
  const s = zhDigits(said).replace(/\s+/g, " ");
  const add = (y: number | null, m: number, d: number) => {
    if (m < 1 || m > 12 || d < 1 || d > 31) return;
    if (y == null) { md.add(`${p2(m)}-${p2(d)}`); return; }
    const t = new Date(Date.UTC(y, m - 1, d));
    if (y >= 2000 && y <= 2100 && t.getUTCMonth() === m - 1) full.add(`${y}-${p2(m)}-${p2(d)}`);
  };
  const month = (w: string) => { const i = MONTHS.indexOf(w.slice(0, 3).toLowerCase()); return i >= 0 && /^[A-Za-z]{3,9}\.?$/.test(w) ? i + 1 : 0; };
  for (const x of s.matchAll(/(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/g)) add(+x[1], +x[2], +x[3]);
  for (const x of s.matchAll(/(?<![\d/])(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{4})(?!\d)/g)) add(+x[3], +x[1], +x[2]);
  for (const x of s.matchAll(/(?<![\d/])(\d{1,2})\s*\/\s*(\d{1,2})\s*\/\s*(\d{2})(?![\d/])/g)) add(2000 + +x[3], +x[1], +x[2]);
  for (const x of s.matchAll(/([A-Za-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?(?!\d)/g)) { const m = month(x[1]); if (m) add(x[3] ? +x[3] : null, m, +x[2]); }
  for (const x of s.matchAll(/(\d{1,2})(?:st|nd|rd|th)? (?:of )?([A-Za-z]{3,9})\.?(?:,? (\d{4}))?(?!\d)/g)) { const m = month(x[2]); if (m) add(x[3] ? +x[3] : null, m, +x[1]); }
  for (const x of s.matchAll(/(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*[日号號]?/g)) add(null, +x[1], +x[2]);
  for (const x of s.matchAll(/(?<![\d/])(\d{1,2})\s*\/\s*(\d{1,2})(?![\d/])/g)) add(null, +x[1], +x[2]);
  return { full, md };
}
/** What the words are when every day they write is taken out (lower case, plain words): "最早 2027 年 5 月 20 号" -> "最早". */
function withoutDays(said: string): string {
  const mon = (w: string) => MONTHS.includes(w.slice(0, 3).toLowerCase()) && /^[A-Za-z]{3,9}\.?$/.test(w);
  return zhDigits(said).replace(/\s+/g, " ")
    .replace(/\d{4}\s*[-/.年]\s*\d{1,2}\s*[-/.月]\s*\d{1,2}\s*[日号號]?/g, " ")
    .replace(/(?<![\d/])\d{1,2}\s*\/\s*\d{1,2}\s*\/\s*\d{2,4}(?![\d/])/g, " ")
    .replace(/([A-Za-z]{3,9}\.?) \d{1,2}(?:st|nd|rd|th)?(?:,? \d{4})?(?!\d)/g, (m, w: string) => (mon(w) ? " " : m))
    .replace(/\d{1,2}(?:st|nd|rd|th)? (?:of )?([A-Za-z]{3,9}\.?)(?:,? \d{4})?(?!\d)/g, (m, w: string) => (mon(w) ? " " : m))
    .replace(/(?<!\d)\d{1,2}\s*月\s*\d{1,2}\s*[日号號]?/g, " ")
    .replace(/(?<![\d/])\d{1,2}\s*\/\s*\d{1,2}(?![\d/])/g, " ")
    .toLowerCase().replace(/['’‘`]/g, "").replace(/[^a-z0-9\u3007\u3400-\u9fff]+/g, " ").trim();
}
const DAY_FILL = ["最早", "明年", "今年","我", "可以", "能", "都", "的", "了", "啊", "呀", "吧", "哦", "嗯", "就", "到岗", "上班", "开始", "入职", "请", "谢谢", "i", "im", "can", "could", "start", "starting", "begin", "on", "from", "available", "am", "is", "will", "be", "to", "the", "my", "please", "thanks", "earliest", "date", "day", "at", "in", "of", "a", "an"];
/** The user's words about a day hold nothing more than the day itself and plain filler ("最早 2027 年 5 月 20 号", "I can start on May 20, 2027"). */
const onlyTheDay = (said: string) => scanWords(withoutDays(said), DAY_FILL.map((w) => [w, "fill"] as [string, string]).sort((a, b) => b[0].length - a[0].length)) !== null;
/** The day (YYYY-MM-DD) is one the user's words name: with its year, or, when the words give no year for it, by month and day. */
export function dayInSaid(day: string, said: string, today?: string): boolean {
  const { full, md } = daysIn(said);
  if (full.has(day)) return true;
  // "5 月 20 号" names no year: the AI may add the year of the NEXT such day from today on, no other year. "2027 年 5 月 20 日" names a year: a different year does not fit.
  if (!md.has(day.slice(5)) || [...full].some((f) => f.slice(5) === day.slice(5))) return false;
  return today ? nextDay(day.slice(5), today) === day : true;
}
/** The first day from `today` on (YYYY-MM-DD) that falls on month and day "MM-DD". */
function nextDay(md: string, today: string): string | null {
  const y0 = +today.slice(0, 4);
  for (let y = y0; y <= y0 + 8; y++) {
    const day = `${y}-${md}`, t = new Date(`${day}T00:00:00Z`);
    if (!Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === day && day >= today) return day;
  }
  return null;
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const dayWords = (iso: string) => `${MONTH_NAMES[+iso.slice(5, 7) - 1]} ${+iso.slice(8)}, ${iso.slice(0, 4)}`;
/** The months (YYYY-MM) the user's words name together with a year: "January 2027", "Jan 2027", "2027-01", "2027/1", "1/2027", "2027 年 1 月". */
function monthsIn(said: string, today?: string): Set<string> {
  const out = new Set<string>();
  const s = zhDigits(said).replace(/\s+/g, " ");
  const add = (y: number, m: number) => { if (m >= 1 && m <= 12 && y >= 2000 && y <= 2100) out.add(`${y}-${p2(m)}`); };
  // "明年一月", "今年十月": the year is counted from today
  if (today) for (const x of s.matchAll(/(今年|明年)\s*(\d{1,2})\s*月/g)) add(+today.slice(0, 4) + (x[1] === "明年" ? 1 : 0), +x[2]);
  for (const x of s.matchAll(/([A-Za-z]{3,9})\.?,? (\d{4})(?!\d)/g)) { const i = MONTHS.indexOf(x[1].slice(0, 3).toLowerCase()); if (i >= 0) add(+x[2], i + 1); }
  for (const x of s.matchAll(/(\d{4})\s*[-/.年]\s*(\d{1,2})(?!\d)/g)) add(+x[1], +x[2]);
  for (const x of s.matchAll(/(?<![\d/])(\d{1,2})\s*\/\s*(\d{4})(?!\d)/g)) add(+x[2], +x[1]);
  return out;
}
/** The user's words about a month hold nothing more than the month and plain filler ("明年一月不行" holds more). */
function onlyTheMonth(said: string): boolean {
  const s = zhDigits(said).replace(/\s+/g, " ")
    .replace(/(今年|明年)\s*\d{1,2}\s*月/g, " ").replace(/([A-Za-z]{3,9})\.?,? \d{4}(?!\d)/g, (m, w: string) => (MONTHS.includes(w.slice(0, 3).toLowerCase()) ? " " : m))
    .replace(/\d{4}\s*[-/.年]\s*\d{1,2}\s*月?(?!\d)/g, " ").replace(/(?<![\d/])\d{1,2}\s*\/\s*\d{4}(?!\d)/g, " ")
    .toLowerCase().replace(/['’‘`]/g, "").replace(/[^a-z0-9\u3007\u3400-\u9fff]+/g, " ").trim();
  return scanWords(s, DAY_FILL.map((w) => [w, "fill"] as [string, string]).sort((a, b) => b[0].length - a[0].length)) !== null;
}
/** What the AI may give as the earliest start date: a full day that is in the user's words (written any usual way, with the year, or without it when
 *  the day is the next such day from today), or one of a few plain phrases ("Immediately", "Two weeks after an offer") the user's words also say, or a
 *  month of a year the user also named. Anything else is turned away. The answer is stored as one plain form ("June 1, 2027"). */
// A phrase is saved only when the user's words, with the plain filler words taken out, are nothing but that phrase ("随时可以", "录用后两周"): "毕业后尽快",
// "6 月以后随时可以", "不能马上，要等五月" hold more than the phrase and are turned away.
const START_PHRASES: { id: string; answer: RegExp; words: string[] }[] = [
  { id: "now", answer: /^(?:immediately|immediate(?: start)?|right away|right now|now|asap|as soon as possible|as soon as i can|at once|any ?time|available (?:now|immediately)|ready (?:now|immediately|to start immediately))$/i,
    words: ["立刻", "立即", "马上", "随时", "越快越好", "尽快", "即刻", "现在就", "asap", "as soon as possible", "as soon as i can", "immediately", "right away", "right now", "any time", "anytime", "at once", "available now", "ready now", "now", "ready"] },
  { id: "two", answer: /^(?:(?:two|2) weeks?(?: notice)?(?: (?:after|from) (?:an |the |my |receiving an? )?offer)?|(?:two|2)[- ]weeks? notice|14 days)$/i,
    words: ["两周", "两个星期", "二周", "2周", "2个星期", "14天", "2 weeks", "two weeks", "2 week", "14 days", "十四天",
      // "拿到 offer 两周后", "录用后 2 周": the offer, then the two weeks (a bare "两周后" is not enough: after what?)
      ...["拿到offer", "收到offer", "拿到录用通知", "收到录用通知", "拿到录用", "收到录用", "offer", "录用", "录取"].flatMap((c) => ["两周", "2周", "二周", "两个星期", "14天"].flatMap((n) => [`${c}后${n}`, `${c}${n}后`]))] },
  { id: "one", answer: /^(?:(?:one|1) week(?: notice)?(?: (?:after|from) (?:an |the |my |receiving an? )?offer)?|7 days)$/i, words: ["一周", "一个星期", "1 week", "one week", "七天", "7 days"] },
  { id: "month", answer: /^(?:(?:one|1|a) month(?: notice)?(?: (?:after|from) (?:an |the |my |receiving an? )?offer)?|30 days|(?:four|4) weeks)$/i, words: ["一个月", "1 month", "one month", "a month", "30 days", "三十天", "四周", "4 weeks", "four weeks"] },
];
const START_FILL = ["im", "i am", "我","可以", "能", "都", "的", "了", "啊", "呀", "吧", "哦", "嗯", "就", "到岗", "上班", "开始", "入职", "最早", "请", "谢谢", "录用后", "录取后", "拿到offer后", "收到offer后", "offer后", "拿到录用后",
  "提前", "通知", "提前通知", "i", "can", "could", "start", "begin", "available", "am", "the", "a", "an", "please", "thanks", "my", "is", "will", "to", "you", "it", "be", "after", "an offer", "the offer", "offer", "notice", "of", "receiving"];
const startPhraseId = (said: string): string | null => {
  // (a leading question number is taken off; spaces next to a Chinese character are no words: "录用后 2 周" is "录用后2周")
  const s = stripQuestionNo(said).toLowerCase().replace(/['’‘`]ll\b/g, " will").replace(/['’‘`]/g, "").replace(/[^a-z0-9\u3007\u3400-\u9fff]+/g, " ").trim()
    .replace(/ (?=[\u3400-\u9fff])|(?<=[\u3400-\u9fff]) /g, "");
  const words: [string, string][] = [...START_FILL.map((w) => [w, "fill"] as [string, string]), ...START_PHRASES.flatMap((p) => p.words.map((w) => [w, p.id] as [string, string]))].sort((a, b) => b[0].length - a[0].length);
  const tags = scanWords(s, words);
  const ids = new Set((tags ?? []).map((t) => t[0]).filter((t) => t !== "fill"));
  return tags && ids.size === 1 ? [...ids][0] : null;
};
export function startAnswerOk(answer: unknown, said: string, today: string): { ok: true; answer: string } | { ok: false; why: string } {
  const text = flat(answer);
  const no = (why: string) => ({ ok: false as const, why });
  if (!text) return no("The answer is empty.");
  said = stripQuestionNo(said);
  const { full, md } = daysIn(text);
  const loose = [...md].filter((m) => ![...full].some((f) => f.slice(5) === m));
  if (full.size === 1 && loose.length === 0) {
    const day = [...full][0];
    if (dayInSaid(day, said, today) && !onlyTheDay(said)) return no("`said` holds more than the day (a condition, another day, or other words). Save a start date only when the user's words are just that day. Anything with a condition is not saved: leave it to the user.");
    return dayInSaid(day, said, today) ? { ok: true, answer: dayWords(day) }
      : no("The day you sent is not one in `said`. Save only a day the user wrote or said, with its year, or without the year only if it is the next such day from today (for example 2027-05-20, May 20, 2027, 5/20/2027, 2027 年 5 月 20 日, 五月二十号). Ask them for the day, then put their sentence in `said`.");
  }
  if (full.size + loose.length > 0) return no("Send exactly one full day with its year (for example \"May 20, 2027\").");
  const ym = /^([A-Za-z]{3,9})\.?,? (\d{4})$/.exec(text) ?? null;
  const mm = ym ? MONTHS.indexOf(ym[1].slice(0, 3).toLowerCase()) + 1 : 0;
  const month = ym && mm > 0 ? `${ym[2]}-${p2(mm)}` : (() => { const z = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*月?$/.exec(zhDigits(text)); return z && +z[2] >= 1 && +z[2] <= 12 ? `${z[1]}-${p2(+z[2])}` : null; })();
  if (month) return monthsIn(said, today).has(month) && onlyTheMonth(said) ? { ok: true, answer: `${MONTH_NAMES[+month.slice(5) - 1]} ${month.slice(0, 4)}` }
    : no("A month and year must be in `said` too (the user named that month of that year). Ask them, then put their sentence in `said`.");
  const phrase = START_PHRASES.find((p) => p.answer.test(text));
  if (phrase) return startPhraseId(said) === phrase.id ? { ok: true, answer: text } : no("`said` is not just that phrase (it holds something more, or says something else). Save a start date only when the user's words are only that: \"尽快\", \"随时可以\", \"录用后两周\". Anything with a condition or another date is not saved: leave it to the user.");
  return no("A start date is one full day the user named (May 20, 2027), \"Immediately\", \"As soon as possible\", \"Two weeks after an offer\" (only when the user said so), or a month and year the user named. Nothing else is saved here: ask the user for a day.");
}

// ---------------------------------------------------------------------------------------------------- a plain yes or no, in the user's words

// An AI may save a yes or no only from a plain one: the user's words, with the punctuation taken off, are nothing but a yes word or a no word, the
// words of this very question, and sounds that mean nothing ("啊", "sure"). Any other word (a place, a "but", "应该", "看情况") means a condition
// or a doubt the app cannot read, so nothing is saved and the AI asks the user one clear question. A list, not a search for bad words: what the
// list does not know is turned away.
// STRUCTURE: no word of range or frequency (all, every, each, always, 全, 全部, 所有, 每次, 每张, 都 ...) is a loose filler: "can't work every weekend" and
// "不能所有周末都上班" are partial no's, not a plain No. Such a word is allowed only inside the few complete phrases built below (SCOPE_PHRASES: "都答是",
// "每张表都答否", "always yes", "yes to all", "哪里都行", "都不愿意" ...); anywhere else it is a word the list does not know, and the words are turned away.
const W_POS_EN = ["yes", "yeah", "yep", "yup", "sure", "willing", "able", "open", "happy", "glad", "comfortable", "definitely", "absolutely", "certainly",
  "of course", "no problem", "no worries", "not a problem", "can"];
const W_NEG_EN = ["no", "nope", "not", "never", "dont", "do not", "doesnt", "does not", "cant", "cannot", "can not", "wont", "will not", "would not", "wouldnt", "am not", "unwilling", "unable"];
const W_FILL_EN = ["i", "im", "i am", "am", "is", "are", "be", "to", "the", "a", "an", "my", "it", "that", "this", "of", "so", "please", "thanks", "thank you",
  "you", "for", "and", "also", "too", "at all", "will", "would", "do", "want", "wanna", "have", "has", "go", "going", "on", "at"];
const W_POS_ZH = ["可以", "能", "愿意", "乐意", "肯", "行", "好", "好的", "是", "是的", "对", "对的", "有", "可", "没问题", "没关系", "没意见", "当然", "一定", "肯定", "接受", "想", "打算"];
const W_NEG_ZH = ["不愿意", "不愿", "不想", "不行", "不可以", "不能", "不会", "不是", "不接受", "不要", "没有", "没", "否", "不", "无法", "没法", "拒绝"];
const W_FILL_ZH = ["啊", "呀", "哦", "嗯", "哈", "了", "的", "吧", "我", "就", "那就", "那么", "也", "要", "将", "去", "请", "谢谢", "很", "非常", "特别", "真的"];
/** The one place a word of range may stand: [scope] + [answer / choose / fill] + [yes or no word]. Each phrase says yes or no by itself. */
const SCOPES = ["都", "哪里都", "哪儿都", "哪都", "任何地方都", "全部", "全部都", "所有", "所有都", "每次", "每次都", "每张", "每张都", "每张表", "每张表都", "一律", "统统", "全都"];
const SAY = ["答", "选", "填", ""];
const ZH_PHRASES: [string, "pos" | "neg"][] = [];
for (const sc of ["", ...SCOPES]) for (const v of SAY) {
  if (!sc && !v) continue;   // (a yes or no word alone is the ordinary word, not a phrase)
  // ("都 yes", "每张表都 no": the English word after the Chinese scope)
  if (sc) ZH_PHRASES.push([`${sc}${v} yes`, "pos"], [`${sc}${v}yes`, "pos"], [`${sc}${v} no`, "neg"], [`${sc}${v}no`, "neg"]);
  for (const y of ["是", "可以", "行", "愿意", "好"]) ZH_PHRASES.push([sc + v + y, "pos"]);
  for (const n of ["否", "不", "不愿意", "不行", "不可以", "不能", "不要"]) ZH_PHRASES.push([sc + v + n, "neg"]);
}
const EN_PHRASES: [string, "pos" | "neg"][] = [];
for (const [y, t] of [["yes", "pos"], ["no", "neg"]] as const) {
  for (const p of [`always ${y}`, `${y} always`, `${y} to all`, `${y} for all`, `${y} for all forms`, `${y} for every form`, `${y} for each form`, `every form ${y}`, `each form ${y}`, `all forms ${y}`, `${y} every time`, `${y} each time`,
    `${y} anywhere in the us`, `${y} anywhere in the usa`, `${y} anywhere in the united states`, `${y} anywhere in the u s`]) EN_PHRASES.push([p, t]);
}
EN_PHRASES.push(["anywhere", "pos"], ["anywhere in the us", "pos"], ["anywhere in the usa", "pos"], ["anywhere in the united states", "pos"], ["anywhere in the u s", "pos"]);
/** The words that are this question's own topic (a yes to "relocate" is not one that mentions travel). Evenings and holidays belong to no kind. */
const NIGHT_WORDS = ["nights", "night", "overnight", "overnights", "night shifts", "night shift", "夜班", "晚班", "夜间"];
const WEEKEND_WORDS = ["weekends", "weekend", "weekend shifts", "weekend shift", "周末"];
const WORK_WORDS = ["work", "working", "工作", "上班"];
const W_TOPIC: Record<string, string[]> = {
  relocate: ["relocate", "relocating", "relocation", "move", "moving", "搬家", "搬迁", "搬走", "搬去", "搬", "迁居"],
  travel: ["travel", "travelling", "traveling", "trips", "trip", "business travel", "出差", "差旅"],
  night_shift: NIGHT_WORDS,
  weekend_work: WEEKEND_WORDS,
  return_school: ["return", "returning", "back", "school", "college", "university", "studies", "internship", "after", "ends", "end", "over", "finished", "done", "complete", "回学校", "返校", "回校", "回去读书", "继续读书", "继续读研", "继续读", "继续上学", "读书", "读研", "上学", "实习完", "实习结束", "实习后", "实习期结束", "实习之后", "实习", "回去", "回", "学校"],
  full_time: ["full time", "fulltime", "job", "position", "role", "employment", "全职"],
  part_time: ["part time", "parttime", "job", "position", "role", "employment", "兼职"],
  onsite: ["on site", "onsite", "in office", "in the office", "office", "in person", "commute", "办公室", "坐班", "现场", "线下", "到办公室", "去办公室"],
  remote: ["remote", "remotely", "from home", "work from home", "wfh", "远程", "居家", "在家办公", "在家"],
  // (not "drive" or "driver" alone: "I can drive" does not say there is a license)
  driver_license: ["license", "licence", "licensed", "drivers license", "driving license", "valid", "驾照", "驾驶证", "驾驶执照"],
  own_car: ["car", "vehicle", "transportation", "reliable", "own", "车", "汽车", "交通工具", "代步"],
};
// words that say "yes" by themselves for this kind of question ("回" for the return to school) when no yes or no word is there
const W_IMPLICIT_YES: Record<string, string[]> = { return_school: ["回学校", "回校", "返校", "回去读书", "继续读书", "继续读研", "继续读", "读研", "回去", "回"].flatMap((w) => [w, `会${w}`, `要${w}`, `想${w}`]).concat(["go back", "going back", "return", "returning", "back to school", "return to school", "go back to school"]) };
const W_EXTRA_POS: Record<string, string[]> = { return_school: ["要"] };
// ("work" and "上班" are a topic only where the question is about work; "要工作" and "回去上班" do not say yes to going back to school)
const W_WORK_KEYS = ["night_shift", "weekend_work", "onsite", "remote", "full_time", "part_time"];
type Tok = "pos" | "neg" | "fill" | "topic" | "other" | "yes";
const vocab = (key: string): [string, Tok][] => {
  const all: [string, Tok][] = [...W_POS_EN, ...W_POS_ZH, ...(W_EXTRA_POS[key] ?? [])].map((w) => [w, "pos"] as [string, Tok]);
  for (const w of [...W_NEG_EN, ...W_NEG_ZH]) all.push([w, "neg"]);
  for (const w of [...W_FILL_EN, ...W_FILL_ZH]) all.push([w, "fill"]);
  for (const [w, t] of [...ZH_PHRASES, ...EN_PHRASES]) all.push([w, t]);
  if (W_WORK_KEYS.includes(key)) for (const w of WORK_WORDS) all.push([w, "fill"]);
  const implicit = W_IMPLICIT_YES[key] ?? [];
  for (const w of W_TOPIC[key] ?? []) if (!implicit.includes(w)) all.push([w, "topic"]);
  for (const w of implicit) all.push([w, "yes"]);
  // night shifts and weekends are two kinds: words of the other one are allowed only when this one's own are there too (said of both)
  if (key === "night_shift") for (const w of WEEKEND_WORDS) all.push([w, "other"]);
  if (key === "weekend_work") for (const w of NIGHT_WORDS) all.push([w, "other"]);
  return all.sort((a, b) => b[0].length - a[0].length);
};
/** Words cut one after another from the front, longest first; the tags in order, or null when some part is no word of the list. */
function scanWords(s: string, words: [string, string][]): [string, string][] | null {
  const tags: [string, string][] = [];
  let i = 0;
  while (i < s.length) {
    if (s[i] === " ") { i++; continue; }
    const hit = words.find(([w]) => s.startsWith(w, i) && (!/[a-z0-9]$/.test(w) || !/[a-z0-9]/.test(s[i + w.length] ?? " ")));
    if (!hit) return null;
    tags.push([hit[1], hit[0]]);
    i += hit[0].length;
  }
  return tags;
}
/** The user's words as plain lower-case words: no punctuation, "I'll" as "i will", a leading question number ("3 愿意", "3. 可以", "4 回") taken off. */
const ANSWER_STARTERS = /^(?:yes|no|sure|yeah|yep|nope|willing|i|i'm|im|can|cannot|definitely|absolutely|always|of course|not|never|unwilling)\b/i;
/** The number of the question the user put in front of their answer ("3 愿意", "3. 可以", "4 回", "2 五月二十号") taken off; a number that is part of the
 *  answer ("25% travel", "1 trip, sure", "5 月 20 号", "2 weeks", "2 周") stays. */
export function stripQuestionNo(said: string): string {
  const m = /^\s*(\d{1,2})(\s*[.)、:：．]\s*|\s+)/.exec(said);
  if (!m) return said;
  const rest = said.slice(m[0].length);
  if (!rest || /^[\d/\-年月日号號%周天个]/.test(rest)) return said;
  if (/^[A-Za-z]/.test(rest)) return ANSWER_STARTERS.test(rest) ? rest : said;
  return rest;
}
const plainWords = (said: string) => stripQuestionNo(said).toLowerCase().replace(/['’‘`]ll\b/g, " will").replace(/['’‘`]/g, "").replace(/[^a-z0-9\u3007\u3400-\u9fff]+/g, " ").trim()
  .replace(/([\u3400-\u9fff]) (?=[\u3400-\u9fff])/g, "$1");
/** The user's words are a plain yes or no to this kind of question, and say the same as `answer` (Yes or No). */
export function plainYesNo(key: string, said: string, answer: unknown): boolean {
  const want = yesNo(answer);
  if (!want) return false;
  const s = plainWords(said);
  if (!s) return false;
  const tags = scanWords(s, vocab(key));
  if (!tags) return false;
  const seen = new Set(tags.map((t) => t[0]));
  if (seen.has("other") && !seen.has("topic")) return false;
  // "not unwilling", "不是不愿意": two no's make a yes that this check does not trust
  if (/\b(?:not|never)\s+(?:(?:im|i am|am)\s+)?un(?:willing|able)\b/.test(s) || tags.filter((t) => t[0] === "neg" && /[\u3400-\u9fff]/.test(t[1])).length > 1) return false;
  // exactly one direction, the one the answer has; a yes and a no in the same words ("weekends yes, nights no") is a condition. A word like "回" says yes only alone.
  const pos = seen.has("pos") || (!seen.has("neg") && seen.has("yes")), neg = seen.has("neg");
  return want === "Yes" ? pos && !neg : neg && !pos;
}

/** What a form asks about how someone can work, asked in one go ("tick what is fine with you": onboarding, on the page and in the chat). What is ticked is
 *  saved as a Yes to every form; what is not ticked is not a No: it is left to the user when a form asks. `word`: how the user names it. */
export const WORK_PREFS: { key: string; zh: string; en: string; word: RegExp }[] = [
  { key: "onsite", zh: "到办公室上班", en: "Working on-site", word: /到?办公室(?:上班|办公)?|现场|线下|坐班|(?:working )?(?:on ?-?site|in (?:the |an )?office|in person)/gi },
  { key: "remote", zh: "远程上班", en: "Working remotely", word: /远程(?:上班|办公|工作)?|在家(?:上班|办公)?|(?:working )?(?:remote(?:ly)?|from home)/gi },
  { key: "travel", zh: "出差", en: "Travel", word: /出差|travel(?:ling|ing)?/gi },
  { key: "weekend_work", zh: "周末上班", en: "Weekends", word: /周末(?:上班|工作)?|(?:working )?weekends?/gi },
  { key: "night_shift", zh: "夜班", en: "Night shifts", word: /夜班|晚班|night ?shifts?|nights/gi },
  { key: "full_time", zh: "全职", en: "Full-time hours", word: /全职|full ?-?time(?: hours)?/gi },
  { key: "part_time", zh: "兼职", en: "Part-time hours", word: /兼职|part ?-?time(?: hours)?/gi },
  { key: "driver_license", zh: "有驾照", en: "I have a driver's license", word: /(?:有)?(?:美国)?驾照|(?:i have )?(?:a )?driver['’]?s?['’]? licen[sc]e/gi },
  { key: "own_car", zh: "有车", en: "I have a car", word: /有(?:自己的)?车|(?:i have |have )?(?:my own |own |a )?car\b/gi },
];
/** Did the user say all of these are fine, and nothing but that? Every one is named in their words (or they said "all" and all were offered), and what is left
 *  after the names is only "and", "yes", "fine": a condition ("a little travel") is not a tick. */
export function tickedInSaid(keys: string[], said: string): boolean {
  const rows = keys.map((k) => WORK_PREFS.find((w) => w.key === k));
  if (!rows.length || rows.some((r) => !r)) return false;
  const all = /都(?:可以|行|能|没问题|接受|选)|全(?:部|选|都)|\ball(?: of them)?\b/i.test(said);
  if (!all && !rows.every((r) => new RegExp(r!.word.source, "i").test(said))) return false;
  let rest = said;
  for (const w of WORK_PREFS) rest = rest.replace(w.word, " ");
  // (named but not handed in: the AI left something out)
  if (!all && WORK_PREFS.some((w) => new RegExp(w.word.source, "i").test(said) && !keys.includes(w.key))) return false;
  return rest.replace(/都|全部|全选|全|可以|没问题|接受|能|行|愿意|选|和|也|还有|以及|这几个|\b(?:all|of|them|and|yes|ok|okay|fine|sure|i|am|is|are|can|do|with|both|too|these)\b/gi, " ").replace(/[\d\s,，、。.;；:：/+&()（）!！"“”'’-]+/g, "") === "";
}

/** An option of a list that says exactly Yes or No (a "Yes." or "No, thanks" is not: it adds words). Used to fill a remembered yes or no. */
export function exactYesNoOption(options: string[], answer: string): string {
  const want = yesNo(answer);
  if (!want) return "";
  const same = options.filter((o) => {
    const w = o.trim().toLowerCase().replace(/[.!\s]+$/, "");
    // the word itself, or the word and a plain "I am / do / will ..." that adds nothing ("Yes, I am willing"); any other tail is a condition
    const x = w.replace(/[,'’]/g, " ").replace(/\s+/g, " ");
    return want === "Yes" ? /^(?:yes|y|true|definitely|absolutely|yes of course|yes i (?:am|do|will|can|would)(?: (?:willing|able|open|happy|comfortable|ready|available))?)$/.test(x)
      : /^(?:no|n|false|no i (?:am not|do not|don t|will not|cannot|can not|would not)(?: (?:willing|able|open|available))?|no i am unwilling)$/.test(x);
  });
  return same.length === 1 ? same[0] : "";
}

// ---------------------------------------------------------------------------------------------------- which question is which

/** The label as one plain sentence: lower case, no punctuation, contractions spelled out, one sentence only; null when it holds more (a second
 *  sentence, a bracket that says anything but "optional" or "yes/no", a new line). */
export function sentenceOf(label: string): string | null {
  let s = label.replace(/[‘’`´]/g, "'").replace(/ /g, " ").trim();
  if (!s || /\n/.test(s)) return null;
  s = s.replace(/\*+\s*$/, "").replace(/\(([^)]*)\)/g, (m, inner: string) => (/^\s*(?:optional|required|yes\s*\/\s*no|y\s*\/\s*n|select one|choose one)\s*$/i.test(inner) ? " " : m));
  if (/[()[\]]/.test(s)) return null;
  if (/[?!.]\s*\S/.test(s.replace(/[?!.\s]+$/, ""))) return null;
  s = s.toLowerCase().replace(/won't/g, "will not").replace(/can't/g, "cannot").replace(/n't\b/g, " not").replace(/\bi'm\b/g, "i am").replace(/\byou're\b/g, "you are")
    .replace(/\bwhat's\b/g, "what is").replace(/\bwhen's\b/g, "when is").replace(/'/g, "").replace(/\band\s*\/\s*or\b/g, "and").replace(/[^a-z0-9%$]+/g, " ").replace(/\s+/g, " ").trim();
  return s.replace(/^(?:please|kindly) /, "").replace(/ please$/, "") || null;
}

const WILL = "(?:willing|open|able|prepared|ready|happy|comfortable|available|ok|okay)";
const THIS = "(?:this|the|a|our) (?:role|position|job|opportunity|internship|work)";
const COND = "(?: (?:for " + THIS + "|if (?:required|needed|necessary|offered " + THIS + ")|as needed|as required|when needed))?";
const SH = "(?:nights?|evenings?|weekends?|holidays?|overnights?|overnight shifts?|night shifts?|evening shifts?|weekend shifts?)";
const SHIFTS = `${SH}(?: (?:and |or )?${SH})*`;
const AFTER = "(?: (?:after|following|at the end of) (?:this|the|your) (?:internship|summer|co op|coop|program|term|work term)(?: (?:ends?|is over|is complete|finishes|concludes))?)?(?: in (?:the )?(?:fall|spring|autumn|winter|summer|next (?:semester|term|year)))?";
const DURING = "(?: (?:during|over|for) (?:the |this |your )?(?:internship|summer|term|program))?";
const QUAL = "(?:earliest|earliest possible|earliest available|earliest potential|desired|preferred|available|anticipated|expected|potential|ideal|proposed)";
const A_CAR = "(?:reliable |personal |own )*(?:car|vehicle|transportation|means of transportation)";

const SENTENCES: [string, string[]][] = [
  ["relocate", [`(?:are you|would you be|will you be) ${WILL} to (?:relocate|move)${COND}`, `(?:are you|would you be) open to (?:relocation|relocating)${COND}`,
    `(?:would you|will you|do you) (?:consider|be willing to|plan to) (?:relocate|relocating|relocation)${COND}`, `(?:would you|will you) relocate${COND}`]],
  ["travel", [`(?:are you|would you be|will you be) ${WILL} to travel(?: (?:for work|for business|occasionally))?${COND}`, `(?:can|could|will|would) you travel(?: (?:for work|for business))?${COND}`]],
  // (one sentence for nights, weekends or both: recognizeAnswers() tells which of the two kinds it asks)
  ["shifts", [`(?:are you|would you be|will you be) ${WILL} to work (?:on |during |the )?${SHIFTS}${COND}`, `(?:can|could) you work (?:on |during |the )?${SHIFTS}${COND}`]],
  ["return_school", [`(?:will you be|are you|do you plan to be|are you planning to be) (?:returning|going back) to (?:school|university|college|your studies)${AFTER}`,
    `(?:do you plan to|are you planning to|do you intend to|will you) (?:return|go back) to (?:school|university|college)${AFTER}`]],
  ["full_time", [`(?:are you|would you be) ${WILL} (?:to work|for|to take|to accept|to start) (?:a )?full time(?: (?:hours|work|employment|position|role|job|basis|schedule))?${DURING}`,
    "(?:are you|would you be) (?:looking for|seeking|interested in) (?:a )?full time (?:employment|work|position|role|job)", `(?:can|could) you work full time${DURING}`]],
  ["part_time", [`(?:are you|would you be) ${WILL} (?:to work|for|to take|to accept|to start) (?:a )?part time(?: (?:hours|work|employment|position|role|job|basis|schedule))?${DURING}`,
    "(?:are you|would you be) (?:looking for|seeking|interested in) (?:a )?part time (?:employment|work|position|role|job)", `(?:can|could) you work part time${DURING}`]],
  // (no "full time" tail and no "hybrid": how many days, or part remote, is a condition, not a plain yes or no)
  ["onsite", [`(?:are you|would you be) ${WILL} to (?:work|be) (?:on site|onsite|in office|in the office|in person|from the office|at the office|at our office)`,
    "(?:are you|would you be) open to (?:a |an )?(?:on site|onsite|in office|in person)(?: work)?(?: (?:schedule|arrangement|setup|model|environment|role|position))?",
    `(?:are you|would you be) ${WILL} to (?:come|commute) (?:in )?to (?:the|our) office`]],
  ["remote", [`(?:are you|would you be) ${WILL} to work (?:remotely|from home|remote)`, "(?:are you|would you be) open to (?:a |an )?(?:fully |full time )?remote(?: work| role| position| opportunity| arrangement| job)?"]],
  ["driver_license", ["do you (?:have|hold|possess) (?:a |an )?(?:valid |current |active )*(?:(?:usa |us |state )*(?:drivers|driving|driver) licen[sc]e|licen[sc]ed driver)", "are you (?:a )?(?:licensed|valid) driver"]],
  ["own_car", [`do you (?:own|have) (?:a |an |your own |access to (?:a |an )?)?${A_CAR}(?: to (?:get to|commute to) (?:work|the office))?`]],
  ["start_date", [`(?:(?:what|when) is )?(?:your )?${QUAL} (?:start date|starting date)`, "(?:when|what date) (?:can|could|would|will) you (?:be available to |be able to )?(?:start|begin|join)(?: work| working)?",
    "(?:when|what date) are you available(?: to start| to begin| to join)?", "(?:how soon|how quickly) (?:can|could) you (?:start|join|begin)", "(?:date available|availability to start|date you can start|date you are available to start)"]],
  ["work_location", ["(?:where|in which (?:city|cities|location|locations|area|areas|state|states)) (?:would you (?:like|prefer|want) to work|do you (?:want|prefer|wish) to work|are you (?:looking|hoping) to work)",
    "(?:what is |what are )?(?:your )?(?:preferred|desired|ideal|target) (?:work |job |office )?(?:locations?|cit(?:y|ies)|areas?)"]],
  ["references", ["(?:your )?(?:professional )?references?", "(?:please )?(?:list|provide|include|share) (?:your |two |three |2 |3 )?(?:professional )?references?", "list of (?:professional )?references"]],
];
const RECOGNIZE = SENTENCES.map(([key, list]) => [key, list.map((s) => new RegExp(`^(?:${s})$`))] as const);
// words that make a question one of the kinds that are never kept (a defense in depth: no sentence above holds these)
const NOT_HERE = /\b(?:sponsor\w*|visa|authori[sz]\w*|citizen\w*|convict\w*|criminal|felony|relatives?|compete|signature|veteran|military|disabilit\w*|gender|race|ethnic\w*|lgbt\w*|sexual orientation|transgender)\b/;

/** Which of the kinds the question is, by its whole sentence; null when it is not one for certain (it then goes on as before). plain: the note
 *  under the question is empty or one of the plain ones (a note may change what is asked: "Select Yes if ..."). */
export function recognizeAnswer(label: string, plain = true): string | null {
  const k = recognizeAnswers(label, plain);
  return k.length === 1 ? k[0] : null;
}
/** The kinds a question asks: one, or both of night_shift and weekend_work for "nights and weekends"; none when it is not one for certain. */
export function recognizeAnswers(label: string, plain = true): string[] {
  if (!plain) return [];
  const s = sentenceOf(label);
  if (!s || NOT_HERE.test(s)) return [];
  for (const [key, list] of RECOGNIZE) if (list.some((re) => re.test(s))) {
    if (key !== "shifts") return [key];
    // evenings and holidays belong to neither saved kind: a question that mentions one (alone or among others) is not answered from the saved answers
    if (/\b(?:evenings?|holidays?)\b/.test(s)) return ["other_shift"];
    const night = /\b(?:nights?|overnights?)\b/.test(s), weekend = /\bweekends?\b/.test(s);
    return [...(night ? ["night_shift"] : []), ...(weekend ? ["weekend_work"] : [])];
  }
  return [];
}

// ---------------------------------------------------------------------------------------------------- the words

/** A line as it is stored: no prompt tags, one line, single spaces. */
export const flat = (s: unknown) => (typeof s === "string" ? untag(s).replace(/\s+/g, " ").trim() : "");
const chars = (s: string) => Array.from(s).length;
export const saidIsKey = (v: unknown) => looksLikeKey(flat(v));
const cleanSaid = (v: unknown) => { const s = flat(v); return s && !looksLikeKey(s) ? Array.from(s).slice(0, MAX_SAID).join("") : null; };

export type Code = "unknown_key" | "never_stored" | "from_profile" | "bad_value" | "empty" | "too_long" | "key_shaped" | "version_required" | "changed" | "gone" | "not_found";
export type Item = { key: string; kind: Kind; name: L; sample: string; fallback: L; stale: boolean; profile: boolean; interns: boolean;
  set: boolean; answer: string | null; data: SalaryData | null; expires_on: string | null; expired: boolean;
  by: Who | null; at: string | null; version: number; said: string | null };
export type Fail = { ok: false; code: Code; message: string; why?: string; whyL?: Why; current?: Item; length?: number };
const MESSAGES: Record<Code, string> = {
  unknown_key: "There is no such kind of question. See `answers list` for the keys.",
  never_stored: "Answers to that kind of question are never kept (sponsorship, work authorization, who the user is, a criminal record, relatives, a non-compete, signatures, voluntary questions). Nothing was saved.",
  from_profile: "This one comes from the target places in the profile, not from here. Change them with `profile set`. Nothing was saved.",
  bad_value: "That is not a value this question takes. Nothing was saved.",
  empty: "The answer is empty. Nothing was saved.",
  too_long: `An answer is at most ${MAX_ANSWER} characters. Nothing was saved: shorten it.`,
  key_shaped: "The text looks like a password or access key. Keys are never stored here. Nothing was saved.",
  version_required: "Send the item's `version` as `answers list` gave it.",
  changed: "This answer was changed by someone else since you read it (see current). Nothing was saved: read it again, then change it.",
  gone: "This answer was deleted since you read it. Nothing was saved.",
  not_found: "There is no such answer to restore.",
};
const fail = (code: Code, more: Partial<Fail> = {}): Fail => ({ ok: false, code, message: MESSAGES[code], ...more });

type Row = { id: number; key: string; answer: string | null; data: SalaryData | null; expires_on: string | null; removed: boolean; said: string | null; by: Who; version: number; created_at: string; updated_at: string };
export type Db = { q: <T>(sql: string, params?: unknown[]) => Promise<T[]> };
const COLS = `id::int, key, answer, data, to_char(expires_on, 'YYYY-MM-DD') as expires_on, removed, said, by, version,
  to_char(created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at, to_char(updated_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as updated_at`;
export const dayIn = (tz: string | null | undefined, d: Date) => { try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(d); } catch { return d.toISOString().slice(0, 10); } };
const plusDays = (day: string, n: number) => { const t = new Date(`${day}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };

const shown = (cat: Cat, r: Row | undefined, today: string): Item => {
  const live = !!r && !r.removed && (r.answer != null || r.data != null);
  // a start day that has gone by is stale from that day on, whatever the 90 days say
  const gone = live && cat.key === "start_date" && !!r!.answer && (isoDay(r!.answer) ?? "9999") < today ? isoDay(r!.answer!) : null;
  return { key: cat.key, kind: cat.kind, name: cat.name, sample: cat.sample, fallback: cat.fallback, stale: !!cat.stale, profile: !!cat.profile, interns: !!cat.interns,
    set: live, answer: live ? r!.answer : null, data: live ? r!.data : null, expires_on: live ? (gone ?? r!.expires_on) : null, expired: live && (!!gone || (!!r!.expires_on && r!.expires_on < today)),
    by: r?.by ?? null, at: r?.updated_at ?? null, version: r?.version ?? 0, said: r?.said ?? null };
};

/** The value of one answer as it is stored, or why it cannot be. */
function clean(cat: Cat, input: Record<string, unknown>): { ok: true; answer: string; data: SalaryData | null } | Fail {
  if (cat.kind === "salary") {
    const s = cleanSalary(input);
    return s.ok ? { ok: true, answer: salaryText(s.data), data: s.data } : fail("bad_value", { why: s.why, whyL: s.whyL });
  }
  if (cat.kind === "yesno") {
    const a = yesNo(input.answer);
    return a ? { ok: true, answer: a, data: null } : fail("bad_value", { why: "This question takes \"Yes\" or \"No\"." });
  }
  const text = flat(input.answer);
  if (!text) return fail("empty");
  if (looksLikeKey(text)) return fail("key_shaped");
  if (chars(text) > MAX_ANSWER) return fail("too_long", { length: chars(text) });
  return { ok: true, answer: text, data: null };
}

/** The part of Settings the extension's panel links to: "your-answers" when the form has a question filled from the saved answers and nothing the standard
 *  answers hold (sponsorship, work authorization, a voluntary question), else "form-answers". */
export function handoffSettingsHash(qs: { source?: string; section?: string; hint?: { code?: string } }[]): "your-answers" | "form-answers" {
  const saved = qs.some((x) => x.source === "memory");
  const standard = qs.some((x) => ["sponsor", "authorized"].includes(x.source ?? "") || x.section === "EEO" || x.section === "Demographic" || x.hint?.code === "legal" || x.hint?.code === "voluntary_option");
  return saved && !standard ? "your-answers" : "form-answers";
}

export function answerStore(db: Db) {
  const rows = (userId: string) => db.q<Row>(`select ${COLS} from answer_memory where user_id = $1 order by id`, [userId]);
  const view = (rs: Row[], today: string) => CATS.map((c) => shown(c, rs.find((r) => r.key === c.key), today));

  /** Every kind, in order: the user's answer when there is one, else just what the app does without one. */
  async function list(userId: string, tz?: string | null) {
    const today = dayIn(tz, new Date()), rs = await rows(userId);
    const items = view(rs, today);
    const mine = rs.filter((r) => r.by === "ai" && dayIn(tz, new Date(r.updated_at)) === today);
    return { items, count: items.filter((i) => i.set).length, ai_today: { changed: mine.filter((r) => !r.removed).length, removed: mine.filter((r) => r.removed).length } };
  }

  /** What the form rules read: only live answers, each with whether its day has passed. */
  async function forForm(userId: string, tz?: string | null): Promise<Memory> {
    const today = dayIn(tz, new Date());
    const out: Memory = {};
    for (const r of await rows(userId)) if (!r.removed && (r.answer != null || r.data != null)) {
      // a start day that has already gone by is not filled in whatever its expiry says: the user is asked to confirm it again
      const past = r.key === "start_date" && !!r.answer && (isoDay(r.answer) ?? "9999") < today;
      out[r.key] = { answer: r.answer ?? "", data: r.data, expired: past || (!!r.expires_on && r.expires_on < today) };
    }
    return out;
  }

  const versionOf = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : null);

  /** Say the answer to one kind of question. input: { answer } (Yes/No or words), or for the salary { mode, min, max, period }; expires_on: a day,
   *  or "none" for no end (a kind that goes stale gets EXPIRES_DAYS from today when nothing is said). version: the one `list` gave (0 or left out for a kind never set). */
  async function set(userId: string, key: unknown, input: Record<string, unknown>, version: unknown, by: Who, said?: unknown, tz?: string | null): Promise<{ ok: true; item: Item; unchanged?: true } | Fail> {
    const cat = catOf(key);
    if (!cat) return isNever(key) ? fail("never_stored") : fail("unknown_key");
    if (cat.profile) return fail("from_profile");
    if (saidIsKey(said)) return fail("key_shaped");
    const c = clean(cat, input);
    if (!c.ok) return c;
    const today = dayIn(tz, new Date());
    const ex = input.expires_on;
    let expires: string | null;
    if (ex === "none" || ex === null) expires = null;
    else if (typeof ex === "string" && ex) { expires = isoDay(ex); if (!expires || expires < today) return fail("bad_value", { why: "expires_on is a day from today on (YYYY-MM-DD), or \"none\"." }); }
    else {
      expires = cat.stale ? plusDays(today, EXPIRES_DAYS) : null;
      // a start date is not stale before the day it names has come: it ends on the later of that day and the usual 90 days
      const day = cat.key === "start_date" && c.answer ? isoDay(c.answer) : null;
      if (expires && day && day > expires) expires = day;
    }
    const rs = await rows(userId), row = rs.find((r) => r.key === cat.key);
    const v = versionOf(version);
    if (row && v === null) return fail("version_required", { current: shown(cat, row, today) });
    if (row && v !== row.version) return fail("changed", { current: shown(cat, row, today) });
    if (!row && v !== null && v !== 0) return fail("changed");
    if (row && !row.removed && row.answer === c.answer && JSON.stringify(row.data) === JSON.stringify(c.data) && row.expires_on === expires) {
      // the same answer again is nothing new, with two exceptions: the user saves what their AI had saved (it is theirs now: taking back the AI's step
      // must not take it away), and the AI says it in new words of the user (the saved words follow)
      const mine = by === "user" && row.by === "ai", newWords = by === "ai" && row.by === "ai" && !!cleanSaid(said) && cleanSaid(said) !== row.said;
      if (!mine && !newWords) return { ok: true, item: shown(cat, row, today), unchanged: true };
    }
    const data = c.data ? JSON.stringify(c.data) : null;
    let got: { id: number }[];
    if (row) got = await db.q(`update answer_memory set answer = $3, data = $4::jsonb, expires_on = $5, removed = false, said = $6, by = $7, version = version + 1, updated_at = now()
      where id = $1 and user_id = $2 and version = $8 returning id::int`, [row.id, userId, c.answer, data, expires, cleanSaid(said), by, row.version]);
    else got = await db.q(`insert into answer_memory (user_id, key, answer, data, expires_on, said, by) values ($1, $2, $3, $4::jsonb, $5, $6, $7) on conflict do nothing returning id::int`,
      [userId, cat.key, c.answer, data, expires, cleanSaid(said), by]);
    const next = await rows(userId);
    if (!got.length) return fail("changed", { current: shown(cat, next.find((r) => r.key === cat.key), today) });
    return { ok: true, item: shown(cat, next.find((r) => r.key === cat.key), today) };
  }

  /** Delete an answer: the kind goes back to the default way. The row is kept (removed): restore() puts it back. Answers `removed.version`, which restore needs. */
  async function remove(userId: string, key: unknown, version: unknown, by: Who, said?: unknown, tz?: string | null): Promise<{ ok: true; removed: { key: string; version: number }; unchanged?: true } | Fail> {
    const cat = catOf(key);
    if (!cat) return isNever(key) ? fail("never_stored") : fail("unknown_key");
    if (saidIsKey(said)) return fail("key_shaped");
    const today = dayIn(tz, new Date()), row = (await rows(userId)).find((r) => r.key === cat.key);
    if (!row || row.removed) return fail("gone");
    const v = versionOf(version);
    if (v === null) return fail("version_required", { current: shown(cat, row, today) });
    if (v !== row.version) return fail("changed", { current: shown(cat, row, today) });
    const got = await db.q<{ version: number }>(`update answer_memory set removed = true, said = $3, by = $4, version = version + 1, updated_at = now() where id = $1 and user_id = $2 and version = $5 and not removed returning version::int`,
      [row.id, userId, cleanSaid(said), by, row.version]);
    if (!got.length) return fail("changed", { current: shown(cat, (await rows(userId)).find((r) => r.key === cat.key), today) });
    return { ok: true, removed: { key: cat.key, version: got[0].version } };
  }

  /** Undo a delete (the page's "undo"): the answer is back as it was. `version` is the one remove() answered. */
  async function restore(userId: string, key: unknown, version: unknown, by: Who = "user", tz?: string | null): Promise<{ ok: true; item: Item } | Fail> {
    const cat = catOf(key);
    if (!cat) return fail("unknown_key");
    const today = dayIn(tz, new Date()), row = (await rows(userId)).find((r) => r.key === cat.key);
    if (!row) return fail("not_found");
    const v = versionOf(version);
    if (v === null) return fail("version_required");
    if (!row.removed || row.version !== v) return fail("changed", { current: shown(cat, row, today) });
    const got = await db.q(`update answer_memory set removed = false, by = $3, version = version + 1, updated_at = now() where id = $1 and user_id = $2 and version = $4 and removed returning id::int`, [row.id, userId, by, row.version]);
    if (!got.length) return fail("changed");
    return { ok: true, item: shown(cat, (await rows(userId)).find((r) => r.key === cat.key), today) };
  }

  return { list, forForm, set, remove, restore };
}
export type AnswerStore = ReturnType<typeof answerStore>;
