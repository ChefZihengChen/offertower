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
// "每周一" is "every Monday". They pass only when the user's words name that same month or day.
const MONTH_NAMES: Record<string, number> = { january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5, june: 6, jun: 6, july: 7, jul: 7,
  august: 8, aug: 8, september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12 };
const DAY_NAMES: Record<string, number> = { monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3, thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5, saturday: 6, sat: 6, sunday: 7, sun: 7 };
const CN_DIGIT: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const CN_DAY: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7 };

function monthsSaid(own: string): Set<number> {
  const out = new Set<number>();
  for (const m of own.matchAll(/(\d{1,2})\s*月/g)) out.add(Number(m[1]));
  for (const m of own.matchAll(/(?<!\d)\d{4}\s*[-./]\s*(\d{1,2})(?!\d)/g)) out.add(Number(m[1]));
  for (const m of own.matchAll(/([一二三四五六七八九十]{1,3})\s*月/g)) {
    const s = m[1];
    const v = s === "十" ? 10 : s.startsWith("十") ? 10 + (CN_DIGIT[s[1]] ?? 0) : s.length === 1 ? CN_DIGIT[s] : (CN_DIGIT[s[0]] ?? 0) * 10 + (CN_DIGIT[s[1]] ?? 0);
    if (v >= 1 && v <= 12) out.add(v);
  }
  for (const w of own.toLowerCase().match(/[a-z]+/g) ?? []) if (w in MONTH_NAMES) out.add(MONTH_NAMES[w]);
  return out;
}

function daysSaid(own: string): Set<number> {
  const out = new Set<number>();
  for (const m of own.matchAll(/(?:周|星期|礼拜)([一二三四五六日天])(?![次个些点])/g)) out.add(CN_DAY[m[1]]);
  for (const w of own.toLowerCase().match(/[a-z]+/g) ?? []) if (w in DAY_NAMES) out.add(DAY_NAMES[w]);
  return out;
}

// The one number equivalence allowed: "06" and "6" are the same month or day.
const noLead0 = (n: string) => (/^\d+$/.test(n) ? n.replace(/^0+(?=\d)/, "") : n);

export function englishProblemWith(f: Fact, en: string, tools: EnglishTools): string | null {
  const { numbersIn, numbersSaid, skillsIn } = tools;
  const c = f.content;
  const own = [c.statement, c.org, c.role, c.org_orig, c.role_orig, ...(c.numbers ?? [])].filter(Boolean).join(" ");
  const said = new Set(numbersSaid(own).map(noLead0));
  const extraNumber = numbersIn(en).find((n) => !said.has(noLead0(n)));
  if (extraNumber) return `the number ${extraNumber} is not in the user's words`;
  const months = monthsSaid(own), days = daysSaid(own);
  const calendarWords = new Set<string>();
  for (const m of en.matchAll(/(?<![A-Za-z])([A-Z][a-z]{2,8})(?![A-Za-z])/g)) {
    const w = m[1], low = w.toLowerCase();
    const atStart = m.index === 0 || /[.!?;:]\s*$/.test(en.slice(0, m.index));
    if (low in MONTH_NAMES && !(low === "may" && atStart)) {
      calendarWords.add(low);
      if (!months.has(MONTH_NAMES[low])) {
        return months.size
          ? `"${w}" is not the month in the user's words (原话里是 ${[...months].sort((a, b) => a - b).map((x) => `${x} 月`).join("、")})`
          : `"${w}" is not in the user's words (原话里没有说月份)`;
      }
    } else if (low in DAY_NAMES && !(low === "sun" && atStart)) {
      calendarWords.add(low);
      if (!days.has(DAY_NAMES[low])) {
        return days.size
          ? `"${w}" is not the weekday in the user's words (原话里是 ${[...days].sort((a, b) => a - b).map((x) => `周${"一二三四五六日"[x - 1]}`).join("、")})`
          : `"${w}" is not in the user's words (原话里没有说星期几)`;
      }
    }
  }
  const skillsOwn = new Set(skillsIn(own));
  const extraSkill = skillsIn(en).find((k) => !skillsOwn.has(k));
  if (extraSkill) return `${extraSkill} is not in the user's words`;
  const ownLow = own.toLowerCase();
  const names = en.split(/(?<=[.!?;:])\s+/).flatMap((sentence) => sentence.split(/\s+/).slice(1))
    .map((w) => w.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9+#]+$/g, ""))
    .filter((w) => /^[A-Z][A-Za-z0-9+#.]*$/.test(w) && !SMALL.has(w) && !calendarWords.has(w.toLowerCase()));
  const extraName = names.find((w) => !ownLow.includes(w.toLowerCase()));
  if (extraName) return `"${extraName}" is not in the user's words (names, places and tools are kept as the user gave them)`;
  if (HUMBLE.test(c.statement) && !HUMBLE_EN.test(en)) return "the user gave a modest level; keep it (for example \"basic\", \"a little\")";
  return null;
}
