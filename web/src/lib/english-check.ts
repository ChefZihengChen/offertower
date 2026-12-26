// The English rendering of a fact not written in English is what check() compares a resume with, so the AI that writes
// the resume must not be able to make it say more than the user did (QA step 5). A rendering is refused when it holds
// a number, a known skill or tool, or a capitalised name that the user's own words (statement, org, role) do not, or
// when the user played their level down ("会一点", "了解") and the rendering does not.
// This file imports nothing (the tools come in as an argument), so the tests can load it on its own.
import type { Fact } from "./types";

export type EnglishTools = { numbersIn: (s: string) => string[]; numbersSaid: (s: string) => string[]; skillsIn: (s: string) => string[] };

const HUMBLE = /会一点|了解|入门|基础|略懂|初级|一点点|学过|接触过/;
const HUMBLE_EN = /\b(basic|basics|a little|beginner|some|familiar|introductory|elementary|limited)\b/i;
const SMALL = new Set(["I", "A", "An", "The", "And", "Or", "Of", "In", "On", "At", "To", "For", "With", "By", "As", "From"]);

// Month and weekday names are the one kind of capitalised word an English rendering may add: "2026年6月" is "June 2026",
// "每周一" is "every Monday". They pass only when the user's words name that same month or day, and only where the
// word is used as a date (after in/from/to..., before a year, or as a range), never as a company or person name.
const MONTH_NAMES: Record<string, number> = { january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5, june: 6, jun: 6, july: 7, jul: 7,
  august: 8, aug: 8, september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12 };
const DAY_NAMES: Record<string, number> = { monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3, thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5, saturday: 6, sat: 6, sunday: 7, sun: 7 };
const FULL_DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];
const FULL_MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const MONTH_ABBR = "jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec";
const CN_DIGIT: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_DAY: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 };
// Only written forms of a date that are clearly a date count (a positive grammar). Anything else is not read as a month
// or a weekday: a wrong refusal costs the user one rewrite, a wrong pass puts an invented date on a resume.
//
// YYYY-MM, YYYY/MM, YYYY.MM. The year may not be glued to a letter, a digit, a currency sign or a dot before it; it counts
// only when a word for starting or ending a job follows it, when it is one end of a range of such dates, or when
// from/at/to precedes it. A bare "2012.3", one followed by a comma or a unit, is a number, not a date.
const DATE_WORDS = ["入职", "开始", "起", "至今", "至", "到", "毕业", "加入", "离职", "结束", "实习", "工作", "就读", "在职"];
const YM = "(?:19|20)\\d\\d\\s*[-./]\\s*\\d{1,2}(?!\\d)";
const YEAR_MONTH_RE = /(?<![A-Za-z0-9$¥€£.,])((?:19|20)\d\d)\s*([-./])\s*(\d{1,2})(?!\d)/g;
function yearMonths(own: string): { year: string; sep: string; month: string }[] {
  const out: { year: string; sep: string; month: string }[] = [];
  const rangeAfter = new RegExp(`^\\s*(?:[-–~至到]\\s*(?:${YM}|今|至今))`, "u");
  const rangeBefore = new RegExp(`${YM}\\s*[-–~至到]\\s*$`, "u");
  for (const m of own.matchAll(YEAR_MONTH_RE)) {
    const v = Number(m[3]);
    if (v < 1 || v > 12) continue;
    const before = own.slice(0, m.index), after = own.slice(m.index + m[0].length);
    if (/^[.,]\d/.test(after)) continue;
    const next = after.trimStart();
    const ok = DATE_WORDS.some((w) => next.startsWith(w)) || rangeAfter.test(after) || rangeBefore.test(before);
    if (ok) out.push({ year: m[1], sep: m[2], month: m[3] });
  }
  return out;
}

// A Chinese or digit month ("6月", "六月", "6至8月", "6、7月", "2026年6月") counts only after a clear marker: the start of
// the text, a sentence mark or an opening bracket, a four-digit year with 年, 去年/今年/明年/前年, 从/自/于/在, or the
// connector of a list or range whose first month was itself read. Words like 了, 过去, 长达, 头, 用, 花了, 实习, 工作,
// 第, 每, 前, 共 before the number make it a length of time or an ordinal and it is not read as a month.
const CN_NUM = "(?:十[一二]?|[一二三四五六七八九]|(?<![\\d.])\\d{1,2}(?!\\d))";
const MONTH_CHAIN = new RegExp(`(${CN_NUM})((?:\\s*月?\\s*(?:至|到|-|–|~|、|和)\\s*${CN_NUM})*)\\s*月(?!后|内|前|份|以来|度|天)`, "gu");
function cnNum(s: string): number {
  if (/^\d+$/.test(s)) return Number(s);
  if (s[0] === "十") return 10 + (s[1] ? CN_DIGIT[s[1]] : 0);
  return CN_DIGIT[s];
}
function markerBefore(left: string): boolean {
  const t = left.replace(/\s+$/, "");
  if (t === "") return true;
  const last = t[t.length - 1];
  if ("。，；！？,.;!?(（".includes(last)) return !(/[.,]/.test(last) && /\d/.test(t[t.length - 2] ?? ""));
  return /(?:19|20)\d\d\s*年$/.test(t) || /(?:去年|今年|明年|前年)$/.test(t) || /[从自于在]$/.test(t);
}
const MONTH_PREV = new Set(["in", "from", "since", "until", "till", "to", "through", "by", "of", "between", "and", "during", "before", "after", "-", "–"]);
const DAY_PREV = new Set(["on", "every", "each", "through", "to", "until", "and", "from", "-", "–"]);

function monthsSaid(own: string): Set<number> {
  const out = new Set<number>();
  const add = (v: number) => { if (v >= 1 && v <= 12) out.add(v); };
  for (const m of own.matchAll(MONTH_CHAIN)) {
    if (!markerBefore(own.slice(0, m.index))) continue;
    // the first number, then "至 N", "、N" ...; only the months the user named, not the ones between a range's two ends
    add(cnNum(m[1]));
    for (const part of m[2].matchAll(new RegExp(`(?:至|到|-|–|~|、|和)\\s*(${CN_NUM})`, "gu"))) add(cnNum(part[1]));
  }
  for (const m of yearMonths(own)) add(Number(m.month));
  for (const w of own.match(/[A-Za-z]+/g) ?? []) {
    const low = w.toLowerCase();
    // "may" is also a common verb, so it counts only capitalised
    if (FULL_MONTHS.includes(low) && (low !== "may" || w === "May" || w === "MAY")) add(MONTH_NAMES[low]);
  }
  // an abbreviation counts only when it touches a number ("Jun 2026", "Jun 5", "5 Jun")
  for (const m of own.matchAll(new RegExp(`(?<![A-Za-z])(${MONTH_ABBR})\\b\\.?\\s*\\d|\\d\\s*(${MONTH_ABBR})(?![A-Za-z])`, "gi"))) add(MONTH_NAMES[(m[1] ?? m[2]).toLowerCase()]);
  return out;
}

function daysSaid(own: string): Set<number> {
  const out = new Set<number>();
  // A weekday string: 周/星期/礼拜 + a day, then further days ("到五", "、三、五", "六日", "二四", "周三"), then a strict
  // ending. Scanned step by step with no going back: when a connector (到 至 、 和 跟 与 ~ - – — /) follows a day, the next
  // thing must be another day ("三到四天" is a length of time, so the whole string is dropped, not just its tail). 天 counts
  // only as the first day ("周天").
  const PREFIXES = ["星期", "礼拜", "周"];
  const prefixAt = (i: number) => PREFIXES.find((p) => own.startsWith(p, i));
  for (let i = 0; i < own.length; i++) {
    const p0 = prefixAt(i);
    if (!p0 || !((own[i + p0.length] ?? "") in CN_DAY)) continue;
    const found: number[] = [CN_DAY[own[i + p0.length]]];
    let j = i + p0.length + 1, valid = true, bareRange = false;
    for (;;) {
      const conn = "到至、和跟与~-–—/".includes(own[j] ?? "\0") ? own[j] : "";
      let k = j + (conn ? 1 : 0);
      const p = prefixAt(k);
      if (p) k += p.length;
      const ch = own[k];
      if (ch !== undefined && "一二三四五六日".includes(ch)) {
        const n = CN_DAY[ch];
        if ("到至~-–—".includes(conn || "\0") && !p) bareRange = true;
        found.push(n); // only the days the user named, not the ones between a range's two ends
        j = k + 1;
      } else {
        if (conn || p) valid = false;
        break;
      }
    }
    if (!valid) continue;
    const rest = own.slice(j);
    const trimmed = rest.replace(/^\s+/, "");
    // "每周二到三" with nothing after it may be "two to three times a week": a range ending in a bare day needs an ending word
    let ended = trimmed === "" && !bareRange;
    if (!ended && !bareRange && j < own.length && !/^\s/.test(rest) && "。，；！？,.;!?)）".includes(rest[0])) {
      ended = !/^\s*[0-9一二三四五六七八九十两到至]/.test(rest.slice(1));
    }
    if (!ended) ended = ["上午", "下午", "中午", "晚上", "早上", "晚", "早", "上班", "上课", "下班", "加班", "值班", "开会", "开组会", "去", "在", "都", "要", "做", "来", "交", "的", "有", "看", "参加", "进行", "举行", "召开"].some((w) => trimmed.startsWith(w));
    if (ended) for (const d of found) out.add(d);
  }
  for (const w of own.toLowerCase().match(/[a-z]+/g) ?? []) if (FULL_DAYS.includes(w)) out.add(DAY_NAMES[w]);
  return out;
}

// The one number equivalence allowed: "06" and "6" are the same month or day (digits the user wrote, not Chinese numerals).
const noLead0 = (n: string) => (/^\d+$/.test(n) ? n.replace(/^0+(?=\d)/, "") : n);

/** Another fact, for the names in it: the user's spelling (org_orig) and the one a US resume prints (org). */
export type Named = { content: { org?: string | null; org_orig?: string | null } };
/** The English names of the companies and schools this sentence names in the user's own spelling, in full or by its first part (晨光 for 晨光教育). */
const namedIn = (said: string, known: Named[]) => known.flatMap(({ content: { org, org_orig: own } }) => {
  const name = own?.trim();
  return org && name && name !== org && (said.includes(name) || (/^\p{Script=Han}{2}/u.test(name) && said.includes([...name].slice(0, 2).join("")))) ? [org] : [];
});
export function englishProblemWith(f: Fact, en: string, tools: EnglishTools, known: Named[] = []): string | null {
  const { numbersIn, numbersSaid, skillsIn } = tools;
  const c = f.content;
  const own = [c.statement, c.org, c.role, c.org_orig, c.role_orig, ...(c.numbers ?? [])].filter(Boolean).join(" ");
  const said = new Set(numbersSaid(own));
  const digits = new Set(numbersIn(own).map(noLead0));
  // "2026.06" is a year and a month, not the decimal number 2026.06
  for (const m of yearMonths(own)) if (m.sep === ".") { said.add(m.year); digits.add(noLead0(m.year)); digits.add(noLead0(m.month)); }
  const extraNumber = numbersIn(en).find((n) => !said.has(n) && !digits.has(noLead0(n)));
  if (extraNumber) return `the number ${extraNumber} is not in the user's words`;
  const months = monthsSaid(own), days = daysSaid(own);
  const exempt = new Set<string>(), notDate = new Set<string>();
  for (const m of en.matchAll(/(?<![A-Za-z])([A-Z][a-z]{2,8})(?![A-Za-z])/g)) {
    const w = m[1], low = w.toLowerCase();
    const plural = !(low in DAY_NAMES) && low.endsWith("s") && FULL_DAYS.includes(low.slice(0, -1));
    const isMonth = low in MONTH_NAMES, isDay = low in DAY_NAMES || plural;
    if (!isMonth && !isDay) continue;
    const prev = en.slice(0, m.index).match(/([A-Za-z]+|[–-])[,\s]*$/)?.[1]?.toLowerCase() ?? "";
    const after = en.slice(m.index + w.length);
    // a list or range: "Monday, Wednesday and Friday", "Jun to Aug"
    const range = after.match(/^\s*(?:,|to|through|and|-|–|&)\s*(?:and\s+)?([A-Za-z]+)/i)?.[1]?.toLowerCase();
    if (isMonth) {
      if (!(MONTH_PREV.has(prev) || prev in MONTH_NAMES || /^\.?\s*\d/.test(after) || (range !== undefined && range in MONTH_NAMES))) { notDate.add(low); continue; }
      exempt.add(low);
      if (!months.has(MONTH_NAMES[low])) {
        return months.size
          ? `"${w}" is not the month in the user's words (原话里是 ${[...months].sort((a, b) => a - b).map((x) => `${x} 月`).join("、")})`
          : `"${w}" is not in the user's words (原话里没有说月份)`;
      }
    } else {
      // an abbreviation (Mon, Tue, Sun ...) is never read as a date: "Sun" may be a surname or a company
      if (!FULL_DAYS.includes(plural ? low.slice(0, -1) : low)) { notDate.add(low); continue; }
      if (!(plural || DAY_PREV.has(prev) || FULL_DAYS.includes(prev) || (range !== undefined && FULL_DAYS.includes(range)))) { notDate.add(low); continue; }
      exempt.add(low);
      const n = plural ? DAY_NAMES[low.slice(0, -1)] : DAY_NAMES[low];
      if (!days.has(n)) {
        return days.size
          ? `"${w}" is not the weekday in the user's words (原话里是 ${[...days].sort((a, b) => a - b).map((x) => `周${"一二三四五六日"[x - 1]}`).join("、")})`
          : `"${w}" is not in the user's words (原话里没有说星期几)`;
      }
    }
  }
  const skillsOwn = new Set(skillsIn(own));
  const extraSkill = skillsIn(en).find((k) => !skillsOwn.has(k));
  if (extraSkill) return `${extraSkill} is not in the user's words`;
  const ownLow = [own, ...namedIn(own, known)].join(" ").toLowerCase();
  const names = en.split(/(?<=[.!?;:])\s+/).flatMap((sentence) => sentence.split(/\s+/).slice(1))
    .map((w) => w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9+#]+$/g, ""))
    .filter((w) => /^[A-Z][A-Za-z0-9+#.]*$/.test(w) && !SMALL.has(w) && !(exempt.has(w.toLowerCase()) && !notDate.has(w.toLowerCase())));
  const extraName = names.find((w) => !ownLow.includes(w.toLowerCase()));
  if (extraName) return `"${extraName}" is not in the user's words (names, places and tools are kept as the user gave them)`;
  if (HUMBLE.test(c.statement) && !HUMBLE_EN.test(en)) return "the user gave a modest level; keep it (for example \"basic\", \"a little\")";
  return null;
}
