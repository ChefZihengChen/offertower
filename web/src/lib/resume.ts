// What the base resume and every tailored resume share: the rules the model writes by, the JSON shape, the check
// that blocks invented content (PRD "不编造"), and the resume the local demo builds without a model.
// No imports but types and a few plain files, so a plain Node test can load it (scripts/resume.test.mjs).
import { asCorrected as corrected, changesSince as changes, leftBehind as left } from "./corrected.mjs";
import { arrange, levelOf, levelsIn, majorOf, missingDates, sameStudies, sameStudy, studyAround, studyDiff, studyKind, studyValue, yearOnly } from "./fact-groups.ts";
import { isMotivation } from "./fact-kinds.ts";
import { placeAsTold, placesBeyond, workplaceOf } from "./place-told.mjs";
import { citation, degreeAhead, endAsTold, foreignIn, HELD, IN_ENGLISH, jobEndAhead, jobEndOpen, MONTHS, NOT_YET, printable, PUBS, usDate } from "./resume-text.mjs";
import type { Bullet, Fact, Issue, Profile, Resume, ResumeHeader } from "./types";

export { printable, usDate };

export const RESUME_RULES = `Hard rules
- The resume is in English, every field of it, whatever language the facts or the user are in. Only an employer, school or \
project whose name in org has no English keeps that name.
- Use only the facts. Every bullet, education entry and skill group lists the ids of the facts it rests on. Never add \
a number, tool, title, date, employer or result that is not in the cited facts. If a fact gives no result, describe \
the work itself and stop: no outcome, purpose or benefit the fact does not state ("to improve efficiency", \
"supporting decisions", "ensuring quality" are inventions when the user did not say them).
- A fact has the user's own words (statement, in their language) and, for a fact not written in English, a plain \
English rendering (en). Write from both; where they differ the user's own words win. org and role are already in the \
form a US resume prints: copy the employer, school and project names from org and the title or degree from role, \
spelled as given. Do not expand an abbreviation, translate a name again or swap in a better-known name.
- The heading of a role, project or education entry (employer or school, title or degree, dates) comes from the facts \
about that employer, project or school, unchanged in meaning: never raise a title ("Senior", "Lead", "Manager"), never \
add an honour or a GPA. Location: the city the facts state for that entry ("East Lansing, MI"), otherwise null; when \
the facts state where a school or employer is, print it. A place is never more exact than the user wrote it, in a \
heading or in a sentence: "Seattle" stays "Seattle", not "Seattle, WA" ("Chicago" for "Chicago, IL" is fine). Project \
link: a link the facts state, otherwise null. \
Education details: only honours, GPA or coursework the facts state, otherwise an empty list.
- Dates exactly as precise as the facts give them: "Sep 2025" when the month is stated, "2025" when only the year is, \
"Spring 2026" when the user said a term. Never add a month the user did not give. A current role ends "Present".
- What is not finished yet stays so: when the facts say a degree or a date is "expected", "anticipated", a candidate's, \
预计 or 在读, the resume says it too ("Expected May 2027"), never as if it were done. Never add "Expected" yourself.
- The title is printed exactly as role gives it: no other word for it, however close.
- Verbs no stronger than the fact. Leading the user's own piece of work ("Led", "Spearheaded", "Owned") is fine; \
leading people (a team, interns, "N analysts"), "mentored", "taught", "founded" and "independently" only when the \
user said so. Helping is "Assisted" or "Supported"; a teaching assistant graded or held office hours unless the fact \
says they taught.
- No tool, library or technical term the cited facts do not name: a "Python script" is not "Python (pandas)" nor "an \
automated ETL pipeline"; no "model", "API", "real-time" the facts do not say. No audience raised ("senior \
leadership", "executives" for "the operations team"), no scope raised ("company-wide", "every store"), no "+" or \
"over" on a number. Saying less or saying it more vaguely is fine ("store leadership" for "3 store managers").
- How a bullet is written, how many bullets a role has and in what order, which experience gets more room, and how the \
skills are grouped and named, are in the user's writing list ("writing.resume").
- The whole resume must fit one US Letter page (about 14 to 18 bullets in all). Leave out weak or repeated \
material rather than crowding the page.
- A bullet stands under the employer its facts name (org): that it was done there is part of what it says. Work done at \
another employer never stands there; a fact that names no employer goes under Projects, or is left out, unless the user's \
words say where it was.
- Each piece of work appears once. A project done inside a job or a research lab goes under that role, or under \
Projects, never both; two facts about the same project make one entry.
- Do not write visa status, age, photo, nationality, or language test scores; the user's US degree already shows \
their English.
- Skills: only what the user listed as a skill or a language (facts of kind skill or language, or a kind of their own they named \
as skills, tools or certificates), copied word for word: when base_resume has a skills section, take its items exactly as written \
there, leave out the ones the job does not need, and add none. Never a word found only in a bullet or a project (a fact \
that says "built data models" does not put "Data Modeling" in the skills): the app refuses it; one named only as a course the \
user took is theirs to allow (review_rules). Keep the level the user \
gave: what they called basic, beginner, "some" or "a little" (会一点, 了解, 入门) is printed with it, "SQL (basic)", \
or left out; never listed as if it were a strength. Human languages with the level stated: "Chinese (native)".
- Publications: when the facts hold papers, posters or patents, add one last entry to projects named exactly \
"Publications" (start, end and link null) with one bullet for each: heading is the year, or the status when it is not \
out yet ("Under review"); text is the citation in one line (the user's place among the authors if given, title, \
venue), exactly as the facts state it. It is printed as a Publications section. A publication listed there is not \
repeated as a bullet elsewhere. No such entry when the facts hold none.
- The user's writing list: task get also gives "writing": { "resume": [...], "answers": [...] }, the user's own list of how they \
want the resume and the written answers written, one sentence each (their own words where they changed one). Follow it for HOW \
to write only: wording, detail, order, length, what to leave out. It never lets any line say more than the facts it cites, never \
changes a title, date or number, never raises a verb, and never breaks the one page. Where an item of it clashes with any rule \
above, the rule above wins and you leave that item out.`;

const NS = { type: ["string", "null"] };
const IDS = { type: "array", items: { type: "integer" } };
const BULLET = { type: "object", additionalProperties: false, required: ["heading", "text", "fact_ids"],
  properties: { heading: { type: "string" }, text: { type: "string" }, fact_ids: IDS } };
export const RESUME_SCHEMA = {
  type: "object", additionalProperties: false, required: ["education", "experience", "projects", "skills"],
  properties: {
    education: { type: "array", items: { type: "object", additionalProperties: false,
      required: ["school", "degree", "location", "start", "end", "details", "fact_ids"],
      properties: { school: { type: "string" }, degree: { type: "string" }, location: NS, start: NS, end: NS,
                    details: { type: "array", items: { type: "string" } }, fact_ids: IDS } } },
    experience: { type: "array", items: { type: "object", additionalProperties: false,
      required: ["org", "title", "location", "start", "end", "bullets"],
      properties: { org: { type: "string" }, title: { type: "string" }, location: NS, start: NS, end: NS,
                    bullets: { type: "array", items: BULLET } } } },
    projects: { type: "array", items: { type: "object", additionalProperties: false,
      required: ["name", "start", "end", "link", "bullets"],
      properties: { name: { type: "string" }, start: NS, end: NS, link: NS, bullets: { type: "array", items: BULLET } } } },
    skills: { type: "array", items: { type: "object", additionalProperties: false, required: ["category", "items", "fact_ids"],
      properties: { category: { type: "string" }, items: { type: "array", items: { type: "string" } }, fact_ids: IDS } } },
  },
};

export function factList(facts: Fact[]) {
  return facts.map((f) => `[${f.id}] (${f.kind}) ${JSON.stringify({ ...f.content, quote: undefined, quote_before: undefined, was: undefined, gone_dates: undefined, dates_told: undefined })}`).join("\n");
}

// ------------------------------------------------------------------------------------------------ the header

/** Why this header cannot go on a resume: no name in Latin letters, or no email (P0-3). Null when it can. A resume
 *  is never downloaded, printed or handed to the extension while this says otherwise. */
export function headerProblem(h: ResumeHeader | null | undefined): "name" | "email" | null {
  if ((printable(h?.name).match(/[A-Za-z\xc0-\xff]/g) ?? []).length < 2) return "name";
  const email = (h?.email ?? "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || printable(email) !== email) return "email";
  return null;
}

// ------------------------------------------------------------------------------------------------ the check

/** Numbers as written: "$1.2M" -> "1.2", "35%" -> "35", "1,200" -> "1200". */
export function numbersIn(s: string) {
  return (s.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, "")).filter(Boolean);
}

// English number words a rewrite may use for a number the user wrote in digits ("three store managers"), and that a
// made-up number may hide behind ("thirty store managers"). "one" is left out: it is mostly a pronoun.
const EN_SMALL: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50,
  sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const EN_SCALE: Record<string, number> = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9 };
const SUFFIX: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9, bn: 1e9 };
/** Every number a line of the resume or an answer claims, as the user's numbers are kept: digits ("40,000" is 40000),
 *  a K/M/B suffix spelled out ("40K" is 40000, "$1.2M" is 1200000) and English number words ("forty thousand"). */
export function numbersClaimed(s: string): string[] {
  const t = s ?? "";
  const out: string[] = [];
  const rest = t.replace(/(\d[\d,]*(?:\.\d+)?)\s?(k|m|bn|b)\b/gi, (_, n: string, u: string) => { out.push(plain(Number(n.replace(/,/g, "")) * SUFFIX[u.toLowerCase()])); return " "; });
  out.push(...numbersIn(rest));
  for (const m of rest.toLowerCase().matchAll(/\b(?:(?:two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion)(?:[\s-]+|\b))+/g)) {
    let total = 0, part = 0;
    for (const w of m[0].trim().split(/[\s-]+/)) {
      if (w in EN_SMALL) part += EN_SMALL[w];
      else if (w === "hundred") part = (part || 1) * 100;
      else { total += (part || 1) * EN_SCALE[w]; part = 0; }
    }
    out.push(plain(total + part));
  }
  return out;
}

const lc = (s: string | null | undefined) => (s ?? "").toLowerCase();
/** Lower case, accents and curly quotes flattened: the form both sides of every comparison take. */
const norm = (s: string | null | undefined) => lc(s).normalize("NFKD").replace(/\p{M}/gu, "").replace(/[‘’]/g, "'");
// What a line of the resume is compared with: the user's own words and, for a fact not written in English, its
// English rendering (content.en) and the user's own spelling of the names (org_orig, role_orig).
const factText = (f: Fact) => [f.content.statement, f.content.quote, f.content.en, f.content.org, f.content.role, f.content.org_orig, f.content.role_orig, f.section].map(norm).join(" ");
const orgKey = (f: Fact) => norm(f.content.org ?? f.section).trim();
// Facts are kept in the user's language. An English title cannot be compared with Chinese words, so a fact in
// another script carries an English rendering, and the word-by-word comparisons run when every fact behind a line is
// in Latin script or has one; the citation, number, date, rank and honour checks run always.
const NOT_LATIN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Cyrillic}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Thai}]/u;
/** Text in a script the resume cannot print and the check cannot compare with English (Chinese, Korean, ...). */
export const notLatin = (s: string | null | undefined) => NOT_LATIN.test(s ?? "");
const ownWords = (f: Fact) => `${f.content.statement ?? ""} ${f.content.org ?? ""} ${f.content.role ?? ""}`;
/** A fact not written in English that has no English rendering yet: one is made before a resume is built (lib/base.ts). */
export const needsEnglish = (f: Fact) => NOT_LATIN.test(ownWords(f)) && !(f.content.en ?? "").trim();
const comparable = (f: Fact) => !NOT_LATIN.test(ownWords(f)) || !!(f.content.en ?? "").trim();

// Numbers the user gave in Chinese: "三十" is 30, "3万" is 30000 and may be printed "30K", "120万" may be "1.2M".
const CN_DIGIT: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const CN_UNIT: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };
function cnValue(s: string) {
  let total = 0, part = 0, digit = 0;
  for (const ch of s) {
    if (ch in CN_DIGIT) digit = CN_DIGIT[ch];
    else if (ch in CN_UNIT) { part += (digit || 1) * CN_UNIT[ch]; digit = 0; }
    else { total += (part + digit || 1) * (ch === "万" ? 1e4 : 1e8); part = 0; digit = 0; }
  }
  return total + part + digit;
}
const plain = (n: number) => String(Number(n.toFixed(4)));
/** Every number the user's own words hold, in the forms a resume may print it. */
export function numbersSaid(s: string | null | undefined): string[] {
  const t = s ?? "";
  const out = [...numbersIn(t), ...numbersClaimed(t)];
  const big = (v: number) => { out.push(plain(v)); if (v >= 1000) out.push(plain(v / 1000)); if (v >= 1e6) out.push(plain(v / 1e6)); };
  for (const m of t.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*([万亿])/g)) big(Number(m[1].replace(/,/g, "")) * (m[2] === "万" ? 1e4 : 1e8));
  for (const m of t.matchAll(/[零〇一二两三四五六七八九十百千万亿]+/g)) { const v = cnValue(m[0]); if (v >= 1e4) big(v); else out.push(plain(v)); }
  return out;
}
const numbersOf = (f: Fact) => [f.content.statement, f.content.quote, ...(f.content.numbers ?? []), f.content.start, f.content.end].flatMap(numbersSaid);

// Names: an employer, a skill or a tool on the resume against the facts. Case, punctuation and spacing do not count
// ("Node.js" is "NodeJS" is "node js"), nor does a final plural s; a name is never matched inside a longer word
// ("Java" is not backed by "JavaScript").
type Tok = { t: string; at: number; end: number };
const toks = (s: string | null | undefined): Tok[] => [...norm(s).matchAll(/[a-z0-9+#]+/g)].map((m) => ({ t: m[0], at: m.index, end: m.index + m[0].length }));
const same = (a: string, b: string) => a === b || (a.length > 2 && b.length > 2 && (`${a}s` === b || a === `${b}s`));
/** Where a phrase stands in a text's tokens: its first and last token, or null. */
function spanIn(phrase: string, ts: Tok[]): [number, number] | null {
  const want = toks(phrase).map((x) => x.t).join("");
  if (!want) return null;
  for (let i = 0; i < ts.length; i++) {
    let got = "";
    for (let j = i; j < ts.length && got.length <= want.length; j++) {
      got += ts[j].t;
      if (same(got, want)) return [i, j];
      if (!want.startsWith(got)) break;
    }
  }
  return null;
}
/** "Process Capability (Cpk)" -> the name and what stands in the parentheses after it. */
function parens(s: string) {
  const m = /^(.*?)\s*[(（]([^()（）]*)[)）]\s*$/.exec(s.trim());
  return m && m[1].trim() ? { outer: m[1].trim(), inner: m[2].trim() } : { outer: s.trim(), inner: "" };
}
const SMALL = new Set(["of", "the", "and", "at", "for", "in", "a", "an", "de", "inc", "llc", "ltd", "co", "corp", "corporation", "company", "limited", "group"]);
const initials = (ts: string[]) => ts.filter((t) => !SMALL.has(t)).map((t) => t[0]).join("");

/** Is this employer the user's? Its name stands in one of the facts as written; or every word of it does (in one
 *  fact); or it is the abbreviation of a name the facts give, or the name an abbreviation in the facts stands for
 *  ("MSU" and "Michigan State University"); with "Name (ABBR)" either side is enough when one abbreviates the other. */
function orgBacked(name: string, facts: Fact[]) {
  const { outer, inner } = parens(norm(name));
  const words = (s: string | null | undefined) => toks(s).map((x) => x.t).filter((t) => !SMALL.has(t));
  const books = facts.map((f) => ({
    text: words([f.content.statement, f.content.quote, f.content.en, f.content.org, f.content.org_orig, f.section].join(" \n ")),
    names: words([f.content.org, f.content.org_orig, f.section].join(" \n ")),   // abbreviations are matched against names only
  }));
  const covers = (b: { text: string[]; names: string[] }, ws: string[]) => {
    for (let i = 0; i < ws.length;) {
      const w = ws[i];
      if (b.text.some((t) => same(t, w))) { i++; continue; }
      // an abbreviation on the resume for words the fact's name spells out ...
      if (w.length >= 3 && w.length <= 6 && b.names.some((_, k) => k + w.length <= b.names.length && b.names.slice(k, k + w.length).map((t) => t[0]).join("") === w)) { i++; continue; }
      // ... or words on the resume that an abbreviation in the fact's name stands for
      let run = 0;
      for (let n = Math.min(6, ws.length - i); n >= 3 && !run; n--) if (b.names.includes(ws.slice(i, i + n).map((t) => t[0]).join(""))) run = n;
      if (!run) return false;
      i += run;
    }
    return true;
  };
  const one = (n: string) => { const ws = words(n); return ws.length > 0 && books.some((b) => covers(b, ws)); };
  if (!inner) return one(outer);
  const abbr = initials(words(outer)) === inner.replace(/[^a-z0-9]/g, "");
  return (one(outer) && (abbr || one(inner))) || (abbr && one(inner));
}

// Levels of a skill or a language. A weak one can always stand (it claims less); a strong one needs the user's word.
const WEAK = /\b(basic|basics|beginner|elementary|limited|familiar|working knowledge|conversational|intermediate|learning|novice|introductory)\b/;
const STRONG: [RegExp, RegExp][] = [
  [/\b(native|bilingual|mother tongue)\b/, /\bnative\b|bilingual|mother tongue|first language|母语|双语/],
  [/\b(fluent|fluency)\b/, /fluen|\bnative\b|bilingual|流利|流畅|母语|双语/],
  [/\b(proficient|proficiency|professional|strong|skilled)\b/, /proficien|advanced|expert|professional|strong|skilled|fluen|\bnative\b|熟练|精通|熟悉|擅长|高级|专业|很熟|比较熟|母语|流利/],
  [/\b(advanced|expert|expertise|mastery)\b/, /advanced|expert|master|very proficient|highly proficient|highly skilled|熟练|精通|擅长|高级|专家|很熟|非常熟/],
];
// A language under either of its names.
const TONGUES: [RegExp, RegExp][] = [
  [/^(mandarin|chinese|mandarin chinese|chinese mandarin)$/, /mandarin|chinese|中文|普通话|国语|汉语|华语/],
  [/^english$/, /english|英语|英文/],
  [/^cantonese$/, /cantonese|粤语|广东话/],
];
// "some SQL", "a little SQL", "basic knowledge of SQL", "familiar with SQL" before the name; "SQL (basic)", "SQL: beginner" after it.
const HEDGE_BEFORE = /\b((some|a little( bit)?|a bit|basic|basics|beginner|limited|elementary|introductory|rusty)( of)?( (knowledge|experience|understanding|level|exposure)( (of|in|with|to))?)?|familiar with|familiarity with|exposure to|(currently|still|am|now) learning|beginner in|new to|know(s)? a little|touched( on)?)\s*$/;
const HEDGE_AFTER = /^\s*[:(\-–—]?\s*\(?\s*(basic|basics|beginner|a little|some|limited|elementary|introductory|learning|familiar|rusty)\b/;
const HEDGE_ZH = /会一点|会一些|会点|一点点|略懂|略知|了解|稍微|入门|初级|初学|基础(?!扎实|很好|好)|刚学|刚开始学|在学|学过一点|接触过|不太熟|不熟|简单用过|只会/;
const SURE_ZH = /熟练|精通|熟悉|擅长|很熟|比较熟|流利|母语/;
// words that say how well without claiming much: a skill they govern does not borrow "proficient" from its neighbour
const HOW_WELL = /\b(used|uses|using|learned|learnt|learning|studied|took|taken|know|knows|some|a little|a bit|exposure|coursework|course)\b|用过|学过|上过|做过|会用|能用|还行|一般/;

/** The skills check of one resume: what backs a name, a level, and which skills the user called basic. */
function skillBook(facts: Fact[]) {
  const all = facts.map(factText).join("\n");
  const texts = facts.map((f) => toks(factText(f)));
  const named = (n: string) => {
    const x = norm(n).trim();
    if (!x) return true;
    if (NOT_LATIN.test(x)) return all.includes(x);
    return texts.some((ts) => spanIn(x, ts)) || TONGUES.some(([name, proof]) => name.test(x) && proof.test(all));
  };
  // What the user said of each skill. A sentence is cut at its commas; a part that says how well ("比较熟", "fluent
  // in", "has used") speaks for itself, a part that does not belongs to the list around it ("proficient in Python,
  // SQL and Tableau": all three). So "中文母语，英语流利" backs "English (fluent)" and not "English (native)".
  const says = (c: string) => WEAK.test(c) || STRONG.some(([, proof]) => proof.test(c)) || HEDGE_ZH.test(c) || HOW_WELL.test(c);
  const spoken: { c: string; ts: Tok[]; level: string }[] = [];
  for (const s of facts.flatMap((f) => [f.content.statement, f.content.en ?? ""]))
    for (const sentence of norm(s).split(/[;；。！？!?\n]|\.\s|\.$/)) {
      const cs = sentence.split(/[,，、]|\band\b|\bbut\b/).filter((c) => c.trim());
      const own = cs.map((c) => (says(c) ? c : ""));
      cs.forEach((c, i) => {
        let level = own[i];
        for (let j = i - 1; !level && j >= 0; j--) level = own[j];
        for (let j = i + 1; !level && j < cs.length; j++) level = own[j];
        spoken.push({ c, ts: toks(c), level });
      });
    }
  /** A strong level ("fluent", "proficient") is the user's when they said it of this skill. */
  const strongOk = (name: string, s: string) => {
    const claims = STRONG.filter(([claim]) => claim.test(s));
    const tongue = TONGUES.find(([n]) => n.test(norm(name).trim()));
    const mine = spoken.filter((x) => spanIn(name, x.ts) || tongue?.[1].test(x.c));
    // a skill named only in a heading field has no sentence of its own: the facts as a whole decide
    return claims.every(([, proof]) => (mine.length ? mine.some((x) => proof.test(x.level)) : proof.test(all)));
  };
  const isLevel = (s: string) => WEAK.test(s) || STRONG.some(([claim]) => claim.test(s));
  /** One part of what stands in parentheses after a skill: a weak level, a strong level the user gave for that
   *  skill, or a name in the facts. */
  const partOk = (s: string, name = "") => { const x = norm(s); return WEAK.test(x) || (STRONG.some(([c]) => c.test(x)) ? strongOk(name, x) : named(x)); };
  // every sentence part of the user's words and of their rendering that names the skill
  const clauses = facts.flatMap((f) => [f.content.statement, f.content.en ?? ""]).flatMap((s) => norm(s).split(/[,，;；。！？!?\n]|\.\s/))
    .flatMap((c) => (NOT_LATIN.test(c) && SURE_ZH.test(c) ? c.split("、") : [c])).filter((c) => c.trim());
  /** The user named this skill only as something they know a little of. */
  const hedged = (n: string) => {
    let seen = 0, weak = 0;
    for (const c of clauses) {
      const ts = toks(c);
      const at = spanIn(n, ts);
      if (!at) continue;
      seen++;
      if ((NOT_LATIN.test(c) && HEDGE_ZH.test(c)) || HEDGE_BEFORE.test(c.slice(0, ts[at[0]].at)) || HEDGE_AFTER.test(c.slice(ts[at[1]].end))) weak++;
    }
    return seen > 0 && weak === seen;
  };
  return { named, partOk, isLevel, hedged };
}
/** A tailored resume's skills against the user's base resume (the product owner, 2026-12-22: "skills only what the base resume has, word for
 *  word"): every item is one of the base resume's own, as written there (case and spacing aside); one may be left out, none added, also
 *  when the user's facts list it. No base resume, or one without skills: [] here, and the skills are held to the user's own list of
 *  skills and languages by check(). */
export function notInBase(resume: Resume, base: Pick<Resume, "skills"> | null | undefined): Issue[] {
  if (!base?.skills?.length) return [];
  const key = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
  // a line of the base written as one item ("Python, SQL, Tableau") is a list: any of its parts may stand alone
  const parts = (s: string) => s.split(/[,;，；、]/).map(key).filter(Boolean);
  const have = new Set(base.skills.flatMap((g) => g.items.flatMap((it) => [key(it), ...parts(it)])));
  return resume.skills.flatMap((g) => {
    const extra = g.items.filter((it) => !have.has(key(it)) && !parts(it).every((x) => have.has(x)));
    return extra.length ? [{ where: g.category, problem: { zh: `技能 ${extra.join("、")} 不在你的底稿简历里：定制简历的技能只能从底稿的技能栏原样照抄。要用它，先在「我的档案」里把它列进技能，再更新底稿简历`,
      en: `Not in the skills of your base resume: ${extra.join(", ")}. A tailored resume copies its skills from the base resume word for word. To use it, list it among your skills in your profile, then update the base resume` } }] : [];
  });
}

/** The base resume a job's resume starts from and copies its skills from: the one the user's AI wrote, as taskGet hands it over (startingResume), or
 *  null when the facts as written are handed over instead (no base, one made from the facts as written, or one that does not hold any more). */
export function baseToCopy(base: (Resume & { mode?: string }) | null | undefined, facts: Fact[], who?: Who | null): Resume | null {
  const b = writtenBase(base, facts, who);
  return b && !b.problems.length ? b.resume : null;
}

/** The facts that are the user's own list of skills: a skill or a language, or a kind of their own that they named as one ("Tools", "证书"). */
const SKILL_NAME = /skill|tool|software|program|technical|certif|licen|language|技能|工具|软件|编程|证书|语言/i;
const CERT = /certif|licen[cs]e|证书|认证|执照/i;
export const isSkillFact = (f: Fact) => f.kind === "skill" || f.kind === "language" || (f.kind === "other" && SKILL_NAME.test(f.content.category ?? f.section ?? ""))
  // a certificate the user filed as an award ("AWS Certified Cloud Practitioner")
  || (f.kind === "award" && CERT.test(`${f.content.statement} ${f.content.role ?? ""}`));
const innerParts = (inner: string) => inner.split(/[,;，；]/).map((s) => s.trim()).filter(Boolean);
const LEVEL_FIRST = /^(native|bilingual|fluent|proficient|advanced|expert|professional|intermediate|conversational|basic|beginner|elementary|limited)\s+(?:in\s+)?(\S.*)$/i;
/** A skill as a resume writes it, as a name and what is said about it: "SQL (basic)", and also "Fluent English" or
 *  "Proficient in Python" when the facts do not have those words as a name of their own. */
function skillParts(item: string, book: { named: (n: string) => boolean }) {
  const p = parens(item);
  const m = p.inner || book.named(p.outer) ? null : LEVEL_FIRST.exec(p.outer);
  return m ? { outer: m[2].trim(), inner: m[1] } : p;
}

// The line between rewording and inventing (docs: the product owner's rulings of 2026-12-13): a line may say less,
// or say it more vaguely, never more or stronger. Technical claims are held strictly; a soft-skill self-assessment
// ("a strong communicator") is not checked. Each list pairs a claim with what in the cited facts backs it.
//
// Verbs that claim more than taking part. Leading one's own work ("led", "spearheaded", "owned", "managed the
// project") is the user's to say in stronger words; leading people, teaching, founding are not. "teaching assistant"
// does not say "taught".
const VERBS: [RegExp, RegExp][] = [
  [/\b(taught|lectured)\b(?! (me|us|myself)\b)/, /\b(taught|teach(es|ing)?(?!\s+assistant)|lectur\w+|instructor|tutor\w*)\b|讲课|授课|(?<!助)教(?!学助|授|育|练|室|材|务)|上课|讲师|辅导/],
  [/\b(founded|co-?founded)\b/, /found|establish|started|launched|creat|创|发起|成立/],
  [/\b(mentored|coached)\b/, /mentor|coach|tutor|train|带新人|带了|带过|指导|辅导|培训/],
];
// Leading people: a team, interns, "N analysts".
const PEOPLE_WORDS = "team|teams|group|staff|squad|crew|interns|analysts|engineers|developers|designers|people|members|employees|volunteers|students|reports|associates|stakeholders|colleagues";
const JUNIORS = "interns|new hires|junior [a-z]+|trainees|volunteers|students|direct reports";
const LEAD_VERBS = "led|leading|lead|headed|heading|managed|managing|supervised|supervising|oversaw|overseeing|directed|directing|ran|spearheaded|spearheading|drove|driving|owned";
// "coordinated with store staff" works beside people; "coordinated interns" or "onboarded new hires" leads them
const SOFT_LEAD = "coordinated|coordinating|guided|guiding|steered|onboarded|onboarding";
// "on-site staff" is not "on staff": a hyphen does not end the word here
const BESIDE = "(?!(with|among|across|alongside|for|to|through|on|in|between|by|from)\\b(?!-))";
const PEOPLE: [RegExp, RegExp][] = [
  // a fact that the user worked beside people ("coordinated with volunteers") backs neither
  [new RegExp(`\\b(${LEAD_VERBS})\\s+(a |an |the |my |our )?(${BESIDE}[a-z0-9-]+ ){0,2}(${PEOPLE_WORDS})\\b|\\bteam of\\b`),
    new RegExp(`\\b(${LEAD_VERBS})\\s+(a |an |the |my |our )?(${BESIDE}[a-z0-9-]+ ){0,2}(${PEOPLE_WORDS}|${JUNIORS})\\b|\\bteam of\\b|\\b(team lead|team leader|manager|supervisor|captain|president)\\b|带领|带队|团队负责人|组长|队长|主管|经理|下属|管理.{0,6}(团队|小组|人)`)],
  [new RegExp(`\\b(${SOFT_LEAD})\\s+(a |an |the |my |our |\\d+ |two |three |four |five )?(${BESIDE}[a-z0-9-]+ ){0,1}(${JUNIORS})\\b`),
    new RegExp(`\\b(${LEAD_VERBS}|${SOFT_LEAD})\\s+(a |an |the |my |our |\\d+ )?(${BESIDE}[a-z0-9-]+ ){0,2}(${PEOPLE_WORDS}|${JUNIORS})\\b|带领|带队|带新人|带了|带过|培训|指导`)],
  [/\bsupervis(ed|ing)\b/, /supervis|主管|带领|管理/],
  [new RegExp(`\\btrain(ed|ing)\\s+([a-z0-9-]+ ){0,3}(${PEOPLE_WORDS}|managers|users|colleagues|coworkers|hires)\\b`), /train|培训|带新人|教/],
];
// Audience raised: "senior leadership", "executives" for "the operations team". Plain "leadership",
// "management" or "stakeholders" stays: "store leadership" for "3 store managers" says less, not more.
const AUDIENCE: [RegExp, RegExp][] = [
  [/\bsenior (leadership|management|stakeholders|leaders|executives|managers)\b|\bexecutives?\b(?! summar)|\bc-(suite|level)\b|\bvice presidents?\b|\bvps?\b|\bdirectors?\b|\bhead of\b|\bthe board\b|\bboard (of directors|members)\b|\bc[eoft]o\b/,
    /\bsenior\b|executive|c-(suite|level)|vice president|\bvps?\b|director|head of|\bboard\b|\bc[eoft]o\b|高层|领导层|管理层|总监|副总|董事|总裁|首席|老板/],
];
// Technical words a fact must carry: a script is not "an automated ETL pipeline", an analysis is not "a model".
const TECH: [RegExp, RegExp][] = [
  [/\bpipelines?\b/, /pipeline|管线|流水线|管道/],
  [/\b(etl|elt)\b/, /\b(etl|elt)\b|pipeline|管线|流水线/],
  [/\bautomat(e|ed|es|ing|ion|ically)\b/, /automat|自动/],
  [/\b(machine learning|deep learning|neural networks?)\b/, /machine learning|\bml\b|deep learning|neural|机器学习|深度学习|神经网络/],
  [/\b(predictive|statistical|ml|ai|regression|classification|forecasting|machine learning) models?\b/, /model|模型/],
  [/\balgorithms?\b/, /algorithm|算法/],
  [/\banomaly detection\b|\bforecasting\b|\bclustering\b/, /anomal|forecast|cluster|异常|预测|聚类/],
  [/\bapis?\b/, /\bapi|接口/],
  [/\breal[- ]time\b/, /real[- ]time|实时/],
  [/\bdistributed\b/, /distributed|分布式/],
  [/\bscalab(le|ility)\b/, /scalab|可扩展|扩展性/],
  [/\bmicroservices?\b/, /microservice|微服务/],
  [/\bdeploy(ed|ing|ment|s)?\b|\bin production\b|\bto production\b/, /deploy|production|上线|部署|生产/],
  [/\bframeworks?\b|\bplatforms?\b|\binfrastructure\b/, /framework|platform|infrastructure|框架|平台|基础设施/],
  [/\b(unit|integration|automated) tests?\b|\btest suites?\b/, /\btest|测试/],
];
// How often: a bullet's "daily" is the user's only when they said it ("weekly" for "each week" is the user's)
const OFTEN: [RegExp, RegExp][] = [
  [/\b(daily|day[- ]to[- ]day|hourly)\b/, /daily|(every|each|per|a) day|day[- ]to[- ]day|hourly|every hour|每天|每日|日常|每小时/],
];
// Scope raised: "every store in the chain", "company-wide". A frequency ("every week") is not scope.
const SCOPE_NOUNS = "stores?|offices?|teams?|departments?|regions?|branches?|locations?|sites?|customers?|users?|employees?|divisions?|markets?";
const SCOPE: [RegExp, RegExp][] = [
  [new RegExp(`\\b(company|organi[sz]ation|org|enterprise|department|chain|firm)[- ]wide\\b|\\b(nationwide|worldwide|globally)\\b|\\b(across|throughout) (the|all|our|every) (${SCOPE_NOUNS}|company|organi[sz]ation|business|enterprise|chain|country|world|firm)\\b|\\b(the )?entire (${SCOPE_NOUNS}|company|organi[sz]ation|business|enterprise|chain|country|firm)\\b|\\b(all|every) (${SCOPE_NOUNS})\\b|\\b(the|whole) chain\\b`),
    /wide\b|nationwide|worldwide|global|across|entire|\ball\b|\bevery (?!(day|week|month|quarter|year)\b)|chain|全公司|全部|所有|每家|每个|全国|全球|整个/],
];
// A number raised by a word around it: "40,000+" or "over 40,000" for the user's 40,000. "about", "~", "nearly"
// before it say no more than the number.
const QUALIFIED: [RegExp, RegExp][] = [
  [/\d[\d,.]*\s?(k|m|bn|b)?\s?\+|\b(over|more than|at least|upwards of|in excess of|exceeding|north of)\s+(\$|~)?\d[\d,]*(?:\.\d+)?(?:\s?(?:k|m|bn|b)\b)?/, /\d\s?(k|m|b)?\s?\+|\bover\b|more than|at least|upwards of|in excess|exceed|north of|以上|超过|多于|至少|余/],
];
// Claims the user may well be able to make but has not: the AI asks them first (Issue.ask), and a result they confirm,
// an estimate included, goes into their facts.
const INDEPENDENT: [RegExp, RegExp][] = [
  [/\b(independently|single[- ]handedly|solely|on (my|his|her|their) own|by (myself|himself|herself|themselves)|sole)\b/, /independent|single[- ]handed|solely|on (my|his|her|their) own|by (myself|himself|herself|themselves)|\balone\b|\bsole\b|独立|一个人|独自|单独|自己一个/],
];
const RESULTS: [RegExp, RegExp][] = [
  [/\bsav(e|ed|es|ing|ings)\b/, /\bsav(e|ed|es|ing|ings)\b|节省|省下|省了|省去/],
  [/\breduc(e|ed|es|ing|tion|tions)\b/, /reduc|减少|降低|缩短|减/],
  [/\bcut(s|ting)?\b/, /\bcut|减少|降低|缩短|减/],
  [/\bincreas(e|ed|es|ing)\b/, /increas|增加|提升|提高|增长/],
  [/\bimprov(e|ed|es|ing|ement|ements)\b/, /improv|提升|提高|改善|改进|优化/],
  [/\bboost(s|ed|ing)?\b/, /boost|提升|提高/],
  [/\blift(ed|ing|s)?\b/, /\blift|提升|提高|拉动/],
  // "grew" a number, "growth of": not "grow as an analyst" or "grew up"
  [/\bgrew\b(?! up)|\bgrowth (of|in|by)\b/, /\b(grew|grow\w*)\b|增长|增加/],
  [/\b(doubl|tripl|halv)(e|ed|es|ing)\b|\bin half\b/, /doubl|tripl|halv|in half|翻倍|一半|减半/],
  [/\baccelerat(e|ed|es|ing)\b|\bsp(ed|eed|eeds|eeding) up\b|\b(faster|quicker)\b/, /accelerat|\bsp(ed|eed)\w* up|faster|quicker|加快|加速|更快|缩短/],
  [/\bstreamlin(e|ed|es|ing)\b/, /streamlin|简化|精简|优化/],
  [/\beliminat(e|ed|es|ing)\b/, /eliminat|消除|省去|去掉/],
  [/\b(minimi[sz]|maximi[sz])(e|ed|es|ing)\b/, /minimi|maximi|最小|最大/],
  [/\befficien(t|tly|cy|cies)\b/, /efficien|效率/],
  [/\bmanual (work|effort|steps?|process(es)?|entry|reporting)\b|\bhours of\b/, /manual|by hand|\bhours?\b|手工|手动|人工|小时/],
  [/\boptimi[sz](e|ed|es|ing|ation)\b/, /optimi|优化/],
  [/\b(adopt|adopted|adoption)\b|\b(became|as) the standard\b|\bstandardi[sz]ed\b/, /adopt|standard|采用|标准|推广/],
  [/\b(shap|inform|driv|guid|influenc|support)(ed|es|ing|e)?\s+([a-z-]+ ){0,3}(decisions?|plans?|planning|strateg(y|ies)|roadmaps?)\b|\brelied on\b/, /decision|plan|strateg|roadmap|relied|depend|决策|计划|规划|战略|依赖/],
];
const ASKED = [INDEPENDENT, RESULTS];
const STOP = new Set(["the", "and", "for", "with", "from", "into"]);
const wordsOf = (s: string) => (norm(s).match(/[a-z][a-z0-9+#]*/g) ?? []).filter((w) => w.length > 2 && !STOP.has(w));
/** A word counts as backed when the text has it, or its stem ("analytics" and "analyst", "intern" and "internship"). */
const backed = (w: string, text: string) => text.includes(w.length > 5 ? w.slice(0, Math.max(5, w.length - 4)) : w);

const PRESENT = /\b(present|current|currently|now|ongoing|today)\b|至今|现在|目前|在读|在职/i;
const pad = (m: string | number) => String(m).padStart(2, "0");

/** Every date a text names, as "YYYY" and, when the month is given, "YYYY-MM": "Jun 2024", "June to Sep 2024",
 *  "2024-06", "2024.06", "6/2024", "2024年6月". */
export function datesIn(s: string | null | undefined): Set<string> {
  const t = norm(s);
  const out = new Set<string>();
  for (const y of t.match(/(?:19|20)\d\d/g) ?? []) out.add(y);
  for (const m of t.matchAll(/((?:19|20)\d\d)\s?[-/.年]\s?(\d{1,2})(?!\d)/g)) if (+m[2] >= 1 && +m[2] <= 12) out.add(`${m[1]}-${pad(m[2])}`);
  for (const m of t.matchAll(/(?<!\d)(\d{1,2})\/((?:19|20)\d\d)/g)) if (+m[1] >= 1 && +m[1] <= 12) out.add(`${m[2]}-${pad(m[1])}`);
  // a month name belongs to the next year named after it: "Jun to Sep 2024" gives both months
  const mon = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|((?:19|20)\d\d)/g;
  let waiting: number[] = [];
  for (const m of t.matchAll(mon)) {
    if (m[1]) waiting.push(MONTHS.findIndex((x) => x.toLowerCase() === m[1]) + 1);
    else { for (const k of waiting) out.add(`${m[2]}-${pad(k)}`); waiting = []; }
  }
  return out;
}

type Who = Pick<Profile, "school" | "degree" | "major" | "grad_date" | "resume_header"> & { onboarding?: Profile["onboarding"] | null };
type Pool = { facts: Fact[]; text: string; latin: boolean; dates: Set<string>; present: boolean; numbers: Set<string>; gone?: Set<string> };

const near = (a: string, b: string) => a.length >= 4 && b.length >= 4 && (a.includes(b) || b.includes(a));

/** What one line of the resume may rest on: the facts it cites, and the other facts about the same employer, school
 *  or project (a role's title and dates are in one fact, its accomplishments in others). A role or a project has no
 *  ids of its own in what the model returns (the schema is as large as the API accepts), so its facts are the ones
 *  its bullets cite plus the ones filed under the name printed in its heading (`name`). */
function poolOf(ids: number[], facts: Fact[], extra = "", name = ""): Pool {
  const cited = facts.filter((f) => ids.includes(f.id));
  const orgs = new Set(cited.map(orgKey).filter(Boolean));
  const n = norm(name).trim();
  // not a school's own facts: "Lakeview University Career Center" is not dated by the degree at "Lakeview University"
  const mine = facts.filter((f) => ids.includes(f.id) || orgs.has(orgKey(f)) || (!!n && f.kind !== "education" && near(orgKey(f), n)));
  const text = `${mine.map(factText).join("\n")}\n${norm(extra)}`;
  // dates (headed, below) and numbers rest on the user's own words and the dates recorded with them, never on a rendering
  return { facts: mine, text, latin: mine.every(comparable) && (mine.length > 0 || !NOT_LATIN.test(extra)), dates: new Set(), present: false, numbers: new Set(mine.flatMap(numbersOf)) };
}

/** A title as it is compared: case, spacing and punctuation may differ, the words may not. */
const titleKey = (s: string | null | undefined) => norm(s).replace(/&/g, " and ").replace(/[^\p{L}\p{N}+#]+/gu, " ").trim();
/** A heading's dates rest on the facts of that position (job, project, degree) alone: what was done there may be dated otherwise, and another
 *  position at the same place has its own. Only when those give no date at all do the others about the place count, and never one
 *  that the user put right (gone_dates). */
function headed(p: Pool, kind: string, name: string, title: string): Pool {
  const n = norm(name).trim(), closer = (from: Fact[], is: (f: Fact) => boolean) => { const some = from.filter(is); return some.length ? some : from; };
  let own = closer(p.facts.filter((f) => f.kind === kind), (f) => orgKey(f) === n);
  own = closer(closer(own, (f) => near(orgKey(f), n) || orgKey(f) === n), kind === "education"
    ? (f) => levelsIn(norm(`${f.content.role ?? ""} ${f.content.statement}`)).some((l) => levelsIn(norm(title)).includes(l))
    : (f) => [f.content.role, f.content.role_orig].some((r) => !!r && titleKey(r) === titleKey(title)));
  const gone = new Set(own.flatMap((f) => f.content.gone_dates ?? []));
  const of = (f: Fact) => [f.content.start, f.content.end, f.content.statement, f.content.quote].flatMap((s) => [...datesIn(s)]).filter((d) => !gone.has(d) && !(f.content.gone_dates ?? []).includes(d));
  const now = (f: Fact) => !(f.content.gone_dates ?? []).includes("present") && (PRESENT.test(`${f.content.end ?? ""} ${f.content.statement} ${f.content.quote ?? ""}`) || (!!f.content.start && !f.content.end));
  const dates = new Set(own.flatMap(of));
  return dates.size || own.some(now) || gone.size ? { ...p, dates, present: own.some(now), gone } : { ...p, dates: new Set(p.facts.flatMap(of)), present: p.facts.some(now), gone };
}

// all that may stand in a date field
const DATE_WORDS = /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec|spring|summer|fall|autumn|winter|expected|anticipated|projected|est|estimated|graduation|graduating|class of|term|semester|early|mid|late|since|from|to|until|through|present|current|currently|now|ongoing|today|in progress|candidate)\b|\d+|至今|现在|目前|在读|在职|预计|[年月日春夏秋冬季]/g;
const SEASONS: [RegExp, RegExp][] = [
  [/\bspring\b/i, /spring|春/], [/\bsummer\b/i, /summer|夏|暑/], [/\b(fall|autumn)\b/i, /\bfall\b|autumn|秋/], [/\bwinter\b/i, /winter|冬|寒假/],
];

/** A date printed on the resume against the dates its facts give. A month must be a month the facts give (a fact
 *  that gives only the year backs only the year: QA 12/11, invented months); a term ("Spring 2026") must be the
 *  user's word; "Present" needs a fact that is ongoing. */
function dateBacked(d: string | null, p: Pool) {
  if (!d || !d.trim()) return true;
  if (norm(d).replace(DATE_WORDS, " ").replace(/[\s.,/()~'’:–—-]/g, "")) return false;   // something else than a date is written there
  const named = [...datesIn(d)];
  if (!named.length) return PRESENT.test(d) ? p.present : false;
  return named.every((x) => p.dates.has(x)) && SEASONS.every(([said, proof]) => !said.test(d) || proof.test(p.text));
}
/** The same date without what the facts do not give: "Jun 2021" becomes "2021" when they state only the year. */
function dateTrimmed(d: string | null, p: Pool) {
  if (dateBacked(d, p) || !d) return d;
  const years = [...datesIn(d)].filter((x) => x.length === 4), marked = NOT_YET.exec(d)?.[0];
  return years.length === 1 && p.dates.has(years[0]) ? (marked ? `${marked} ${years[0]}` : years[0]) : d;
}
function datesTrimmed<T extends { start: string | null; end: string | null }>(e: T, p: Pool): T {
  const start = dateTrimmed(e.start, p), end = dateTrimmed(e.end, p);
  // "2024 – 2024" is printed "2024"
  const once = start && end && start.trim().toLowerCase() === end.trim().toLowerCase() ? null : start;
  return once === e.start && end === e.end ? e : { ...e, start: once, end };
}

/** "East Lansing, MI" when the heading facts of a school or an employer call that the place of it, in the user's own words. A place
 *  they only mention ("serving clients in Boston, MA") is not it; nor is one of two. */
function placeStated(facts: Fact[], kind: string, title: string) {
  const own = facts.filter((x) => x.kind === kind), same = own.filter((f) => norm(f.content.role).trim() === norm(title).trim());
  const places = new Set((same.length ? same : own).map((f) => workplaceOf(f.content.statement, [f.content.org, f.content.org_orig, f.section, f.content.role, f.content.role_orig])).filter(Boolean));
  return places.size === 1 ? [...places][0] : null;
}
/** The user's own words (never the English rendering) that may say where a school, an employer or a project is: its own
 *  facts, and any other that names it. */
function placeWords(p: Pool, facts: Fact[], name: string, more = "") {
  const n = norm(name).trim();
  const raw = (f: Fact) => [f.content.statement, f.content.quote, f.content.org, f.content.role, f.content.org_orig, f.content.role_orig, f.section].filter(Boolean).join(" \n ");
  return [...facts.filter((f) => p.facts.includes(f) || (n.length >= 4 && norm(raw(f)).includes(n))).map(raw), more].join(" \n ");
}

// Words that raise a title, and words that claim an honour. Each needs the same claim in the facts behind the line,
// in English or in Chinese: these are checked whatever language the facts are in.
const RANKS: [RegExp, RegExp][] = [
  [/\b(senior|sr)\b/, /\b(senior|sr)\b|高级|资深/],
  [/\b(lead|leader)\b/, /\b(lead|leader)\b|组长|队长|负责人|主管|牵头/],
  [/\b(principal|chief|head|c[eoft]o)\b/, /\b(principal|chief|head|c[eoft]o)\b|首席|负责人|总裁|总经理/],
  [/\b(director|vp|president)\b/, /\b(director|vp|president)\b|总监|主任|总裁|主席|会长|社长|部长/],
  [/\b(manager|supervisor)\b/, /\b(manager|supervisor)\b|经理|主管/],
  [/\b(founder|co-?founder|cofounder|owner|partner)\b/, /\b(founder|co-?founder|cofounder|owner|partner)\b|创始|创办|创立|合伙/],
];
// What a title must keep when the user's own title for the role has it: in the facts, on the resume, the word.
const JUNIOR: [RegExp, RegExp, { zh: string; en: string }][] = [
  [/\b(intern|interns|internship|co-?op|trainee)\b|实习|见习|培训生/, /\b(intern|internship|co-?op|trainee|apprentice)\b/, { zh: "实习", en: "an internship" }],
  [/\bassistant\b|助理|助教|助研|助手/, /\b(assistant|aide|ta|ra)\b/, { zh: "助理", en: "an assistant" }],
  [/\bvolunteer\b|志愿者|义工/, /\bvolunteer\b/, { zh: "志愿者", en: "a volunteer" }],
];
const HONOURS: [RegExp, RegExp][] = [
  [/dean'?s\s+list/, /dean'?s\s+list|院长/],
  [/\b(summa|magna)?\s*cum laude\b/, /laude|荣誉/],
  [/\bscholarships?\b|\bscholar\b/, /scholar|奖学金/],
  [/\b(valedictorian|salutatorian)\b/, /valedictorian|salutatorian|毕业生代表/],
  [/\b(phi beta kappa|beta gamma sigma)\b/, /phi beta kappa|beta gamma sigma/],
  [/\bgpa\b|grade point/, /\bgpa\b|grade point|绩点|均分|平均分/],
];
// ... and these only where they can only be a claim: in the education block
const HONOURS_EDU: [RegExp, RegExp][] = [
  [/\bhonou?rs?\b|\bdistinction\b|\bfirst[- ]class\b/, /\bhonou?rs?\b|distinction|first[- ]class|荣誉|优秀|优等|一等/],
  [/\b(awards?|prizes?|winner|medal(ist)?)\b/, /award|prize|winner|\bwon\b|medal|奖|获/],
  [/\bfellow(ship)?\b/, /fellow|研究员|奖学金/],
  [/\brank(ed|ing)?\b|\btop\s+\d/, /\brank|\btop\s+\d|排名|名列|前\s*\d/],
];
/** The claims in `said` that `text` does not make, as written. */
function unbackedClaims(said: string, text: string, lists: [RegExp, RegExp][][]) {
  const s = norm(said);
  return lists.flat().filter(([claim, proof]) => claim.test(s) && !proof.test(text)).map(([claim]) => claim.exec(s)![0].trim());
}

/** Leadership verbs and honours a written answer claims that the cited facts do not make (the same lists a resume
 *  line is checked with). */
export function answerClaims(answer: string, citedText: string): string[] {
  // the hard rules: what can only be a claim about the user, whatever the sentence is about
  return unbackedClaims(answer, norm(citedText), [VERBS, PEOPLE, QUALIFIED, HONOURS, HONOURS_EDU.slice(0, 2), PROMOTED]);
}
/** Technical, audience and scope words a written answer uses that the cited facts do not. In an answer they may be
 *  about the company ("Contoso's real-time platform excites me") or about the user, which no wording rule can tell
 *  apart: they are not refused here. The user's AI reviews each sentence before it submits (oj-tailor), and the page
 *  shows these words to the user to look over. In a resume line, which is always about the user, they are refused. */
export function answerFlags(answer: string, citedText: string): string[] {
  return unbackedClaims(answer, norm(citedText), [AUDIENCE, TECH, SCOPE]);
}
/** What a written answer claims that the user may be able to say but has not: "independently", a result. A wish
 *  ("I want to keep improving") or a self-description ("I'm an efficient worker") is no result. The user is asked
 *  before it stays. */
export function answerAsks(answer: string, citedText: string): string[] {
  return claimsAt(answer, citedText, [INDEPENDENT, RESULTS], (before, said) => WISH.test(before) || (SELF.test(before) && /^(efficien|faster|quicker)/i.test(said)));
}
const WISH = /\b(want|wants|hope|hoping|keep|keeps|like|love|eager|aim|aiming|plan|planning|forward|excited)\s+(to\s+)?(help\s+([\w-]+\s+){0,2})?$/i;
// "I'm an efficient, organized worker": a self-description, for the adjectives only
const SELF = /\b(i'm|i’m|i am)\s+(an?\s+)?$/i;
/** unbackedClaims, every place a claim stands, with a way to let one be by what comes before it. */
function claimsAt(said: string, citedText: string, lists: [RegExp, RegExp][][], skip: (before: string, claim: string) => boolean) {
  const text = norm(citedText), out: string[] = [];
  for (const [claim, proof] of lists.flat()) {
    if (proof.test(text)) continue;
    for (const m of said.matchAll(new RegExp(claim.source, "gi"))) if (!skip(said.slice(Math.max(0, m.index - 80), m.index), m[0])) { out.push(m[0].trim().toLowerCase()); break; }
  }
  return out;
}
// a promotion in an answer ("I was promoted to full-time analyst")
const PROMOTED: [RegExp, RegExp][] = [[/\bwas promoted\b|\bpromoted to\b|\bpromotion to\b/, /promot|升职|晋升|转正|提拔/]];

// words of a degree line or an education detail that name no fact of their own
const EDU_WORDS = new Set(["master", "masters", "bachelor", "bachelors", "science", "arts", "degree", "doctor", "philosophy", "candidate",
  "expected", "major", "minor", "concentration", "relevant", "coursework", "courses", "course", "including", "focus", "gpa", "graduation"]);

const quote = (xs: string[]) => xs.map((x) => `"${x}"`).join(", ");
const bareLink = (s: string) => norm(s).replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "").trim();

/** What the user said of one degree: that it is still to come (and their word for it), or that they are studying now. Of
 *  two degrees at one school only the one printed counts. null: it cannot be told from the words (one sentence tells both, or a
 *  word that may be about something else); then neither way of writing it is refused here, and the reviewer judges. */
function degreeTold(e: Resume["education"][number], p: Pool): { word: string | null; now: boolean } | null {
  const edu = p.facts.filter((f) => f.kind === "education");
  const cited = edu.filter((f) => e.fact_ids.includes(f.id));
  const level = levelsIn(norm(e.degree));
  const of = (s: string) => levelsIn(norm(s)).some((l) => level.includes(l));
  let mine = cited.length ? cited : edu;
  if (mine.length > 1 && mine.some((f) => of(`${f.content.role ?? ""} ${f.content.statement}`))) mine = mine.filter((f) => of(`${f.content.role ?? ""} ${f.content.statement}`));
  const ahead = mine.map((f) => degreeAhead(f.content.statement, f.content.role, f.content.end));
  if (ahead.some((x) => x.unsure)) return null;
  return { word: ahead.find((x) => x.word)?.word ?? null, now: mine.some((f) => PRESENT.test(`${f.content.end ?? ""} ${f.content.statement}`) || (!!f.content.start && !f.content.end)) };
}

/** The word of a degree's printed lines that says it is still to come. */
const markedAhead = (e: Resume["education"][number]) => NOT_YET.exec([e.start, e.end].filter(Boolean).join(" "))?.[0] ?? [e.degree, ...e.details.filter((d) => datesIn(d).size)].map((s) => degreeAhead(s).word).find(Boolean);

const CORRECTED = { numbersSaid, datesIn, claims: [VERBS, PEOPLE, RANKS, AUDIENCE, TECH, OFTEN, SCOPE, QUALIFIED, INDEPENDENT, RESULTS, HONOURS, HONOURS_EDU, PROMOTED] };
/** The facts on file as everything that prints, checks or shows them has to have them: what the user corrected counts nowhere any more
 *  (lib/corrected.mjs). lib/feed.ts getFacts does it; nothing reads the table past it. */
export const asCorrected = (facts: Fact[]) => corrected(facts, CORRECTED);
/** Does the fact's own sentence still have a date that the user has put right in its boxes (or in another fact about the position)? */
export const oldDateIn = (f: Fact) => (f.content.gone_dates ?? []).some((d) => datesIn(f.content.statement).has(d));
/** What has to be kept beside the other facts when one is deleted. */
export const leftBehind = (fact: Fact, all: Fact[], at: string) => left(fact, all, at, CORRECTED);
/** What the user did to the facts on file since something was written from them. */
export const changesSince = (onFile: Fact[], at: string, read?: string | null) => changes(onFile, at, CORRECTED, read);
/** This moment, the way content.was has it: asked before the facts are read, and kept with what is written from them (Resume read). */
export const moment = () => new Date().toISOString().replace("Z", "000Z");
/** A resume as an AI handed it in, with only what is an AI's to write, and when the facts for it were read. */
export const asWritten = ({ education, experience, projects, skills, publications }: Resume, read: string): Resume => ({ education, experience, projects, skills, ...(publications ? { publications } : {}), read });

/** A resume as read from the database: one kept by an earlier version may lack a field (a bullet without "heading"), which every
 *  page, the PDF and the check count on. Nothing is written in: what is missing is empty. */
export function asStored<T extends Resume>(r: T): T {
  const list = <X>(v: X[] | null | undefined): X[] => (Array.isArray(v) ? v : []);
  const bullets = (v: Bullet[] | null | undefined): Bullet[] => list(v).map((b) => ({ ...b, heading: b.heading ?? "", text: b.text ?? "", fact_ids: list(b.fact_ids) }));
  return { ...r,
    education: list(r.education).map((e) => ({ ...e, school: e.school ?? "", degree: e.degree ?? "", details: list(e.details), fact_ids: list(e.fact_ids) })),
    experience: list(r.experience).map((e) => ({ ...e, org: e.org ?? "", title: e.title ?? "", bullets: bullets(e.bullets) })),
    projects: list(r.projects).map((p) => ({ ...p, name: p.name ?? "", bullets: bullets(p.bullets) })),
    skills: list(r.skills).map((s) => ({ ...s, category: s.category ?? "", items: list(s.items), fact_ids: list(s.fact_ids) })),
    ...(r.publications ? { publications: list(r.publications).map((p) => ({ ...p, text: p.text ?? "", fact_ids: list(p.fact_ids) })) } : {}) };
}

// ---------------------------------------------------------------------------------------------------- the month of a degree's dates
//
// A date printed as a year alone gets its month when the month is on file and nothing speaks against it. Nothing else is ever
// written: not another year, not a month two facts disagree about, not one the user has corrected.

type Key = "start" | "end";
const KEYS: Key[] = ["start", "end"];
type Edu = Resume["education"][number];

const nameKey = (s: string | null | undefined) => norm(s).replace(/[^\p{L}\p{N}]+/gu, "");
/** The school in the profile and this one are one: the same name, or the same words both ways round. */
function sameSchool(a: string | null | undefined, b: string | null | undefined) {
  if (!nameKey(a) || !nameKey(b)) return false;
  if (nameKey(a) === nameKey(b)) return true;
  const x = wordsOf(a!), y = wordsOf(b!);
  return x.length > 0 && y.length > 0 && x.every((w) => y.includes(w)) && y.every((w) => x.includes(w));
}
const atSchool = (f: Fact, school: string) => [f.content.org ?? f.section, f.content.org_orig].some((n) => !!nameKey(n) && (nameKey(n) === nameKey(school) || near(nameKey(n), nameKey(school))));

/** The education facts one heading of a resume rests on: the ones it cites, of its school and its degree level. */
function anchorsOf(e: Edu, facts: Fact[]) {
  const want = levelsIn(norm(e.degree));
  return facts.filter((f) => e.fact_ids.includes(f.id) && f.kind === "education" && studyKind(f) !== "detail" && atSchool(f, e.school)
    && (!want.length || !levelOf(f) || want.includes(levelOf(f)!)));
}
const goneOfStudy = (study: Fact[]) => new Set(study.flatMap((f) => f.content.gone_dates ?? []));
const monthsIn = (s: string | null | undefined) => [...datesIn(s)].filter((d) => d.length === 7);

// The month may also be in the words of the degree's own fact only ("Sep 2024 – May 2026" kept in the sentence, the year in the
// field). It is taken only where the words say plainly that it starts or ends this course of study.
const MON = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b";
const DAY = `(?:\\b${MON}\\.?,? ?(?:19|20)\\d\\d|(?:19|20)\\d\\d ?年 ?(?:1[0-2]|0?[1-9]) ?月份?|(?:19|20)\\d\\d ?[-./] ?(?:1[0-2]|0?[1-9])(?!\\d)|(?<!\\d)(?:1[0-2]|0?[1-9])/(?:19|20)\\d\\d)`;
const RANGE = new RegExp(`(${DAY}) ?(?:-|–|—|~|to\\b|until\\b|至|到) ?(${DAY})`, "g");
const MARKED: Record<Key, RegExp[]> = {
  start: [
    new RegExp(`(?:\\b(?:enrolled|matriculated)(?: (?:in|on))?:? |入学(?:时间|日期)?[:： ]?)(${DAY})`, "g"),
    new RegExp(`(${DAY}) ?(?:入学|开始就读|开始读|入读)`, "g"),
  ],
  end: [
    new RegExp(`\\b(?:expected(?: (?:graduation|to graduate)(?: date)?)?|will graduate|graduat(?:ed|ing|es)|graduation(?: date)?)(?: (?:is|in|on))?[:,]? ?\\(?(${DAY})`, "g"),
    new RegExp(`(?:毕业时间|毕业日期|预计毕业)[:： ]?(${DAY})`, "g"),
    new RegExp(`(${DAY}) ?毕业(?!实习|设计|论文)`, "g"),
  ],
};
const monthOf = (day: string) => monthsIn(day)[0] ?? "";
/** Every month a text names, however it is written; a month name belongs to the next year named after it. */
function everyMonth(t: string): string[] {
  const out: string[] = [...t.matchAll(new RegExp(DAY, "g"))].map((m) => monthOf(m[0]));
  let waiting: string[] = [];
  for (const m of t.matchAll(new RegExp(`\\b(${MON})|((?:19|20)\\d\\d)`, "g"))) {
    if (m[1]) waiting.push(m[1]);
    else { for (const name of waiting) out.push(monthOf(`${name} ${m[2]}`)); waiting = []; }
  }
  return out.filter(Boolean);
}
/** What the words of the degree's facts (not of what was done there) say of this date: the months plainly given as it, and whether
 *  they name another month of that year that is neither the plain start nor the plain end of the study. */
function toldMonths(study: Fact[], key: Key, year: string): { months: Set<string>; unsure: boolean; said: string | null } {
  const own = study.filter((f) => studyKind(f) !== "detail");
  const filedYear = (k: Key, month: string) => own.some((f) => yearOnly(f.content[k]) === month.slice(0, 4) || monthsIn(f.content[k]).some((d) => d.startsWith(month.slice(0, 4))));
  const months = new Set<string>();
  let unsure = false, said: string | null = null;
  for (const f of own) for (const words of [f.content.statement, f.content.quote]) {
    const t = norm(words), plain: Record<Key, string[]> = { start: [], end: [] };
    // a range is the study's only when both its years are the ones on file: a term, a job or an award period is not
    for (const m of t.matchAll(RANGE)) {
      const a = monthOf(m[1]), b = monthOf(m[2]);
      if (a && b && filedYear("start", a) && filedYear("end", b)) { plain.start.push(a); plain.end.push(b); }
    }
    for (const k of KEYS) for (const re of MARKED[k]) for (const m of t.matchAll(re)) if (filedYear(k, monthOf(m[1]))) plain[k].push(monthOf(m[1]));
    for (const d of plain[key]) if (d.startsWith(year)) months.add(d);
    const known = new Set([...plain.start, ...plain.end]), named = everyMonth(t).filter((d) => d.startsWith(year));
    if (named.length && !said) said = (words ?? "").trim();
    if (named.some((d) => !known.has(d))) unsure = true;
  }
  return { months, unsure, said };
}

/** The month ("YYYY-MM") that completes a date of a study which gives only this year, or null. From the date fields of the facts about
 *  that study; else from their words, where the month is plainly the study's start or end (toldMonths); else, for the end only, from
 *  the graduation date in the profile, which is of one degree at one school. */
function monthFor(study: Fact[], key: Key, year: string, school: string, degree: string, facts: Fact[], who?: Who | null): string | null {
  const gone = goneOfStudy(study), here = (s: string | null | undefined) => monthsIn(s).filter((d) => d.startsWith(year) && !gone.has(d));
  const filed = new Set(study.flatMap((f) => here(f.content[key])));
  if (filed.size) return filed.size === 1 ? [...filed][0] : null;
  const fromProfile = profileMonth(study, key, year, school, degree, facts, who, here);
  const told = toldMonths(study, key, year), words = [...told.months].filter((d) => !gone.has(d));
  // "the year only, please" (no_dates) is the user's word: nothing is then taken out of their sentences
  if (words.length && !told.unsure && !study.some((f) => f.content.no_dates?.includes(key))) return words.length === 1 && (!fromProfile || fromProfile === words[0]) ? words[0] : null;
  return fromProfile;
}

function profileMonth(study: Fact[], key: Key, year: string, school: string, degree: string, facts: Fact[], who: Who | null | undefined, here: (s: string) => string[]): string | null {
  if (key !== "end" || !who?.grad_date || !sameSchool(who.school, school)) return null;
  const printed = levelsIn(norm(degree)), of = printed.length ? printed : study.map(levelOf);
  if (!who.degree || !of.includes(who.degree)) return null;
  const there = facts.filter((f) => f.kind === "education" && studyKind(f) === "degree" && atSchool(f, school) && levelOf(f) === who.degree);
  if (there.some((a) => there.some((b) => a !== b && !sameStudy(a, b)))) return null;
  return here(who.grad_date)[0] ?? null;
}

function withMonths(e: Edu, facts: Fact[], who?: Who | null): Edu {
  const anchors = anchorsOf(e, facts), study = anchors.length ? studyAround(anchors, facts) : null;
  if (!study) return e;
  let out = e;
  for (const key of KEYS) {
    const year = yearOnly(e[key]);
    const month = year ? monthFor(study, key, year, e.school, e.degree, facts, who) : null;
    if (month) out = { ...out, [key]: e[key]!.replace(new RegExp(`${year}年?`), usDate(month)!) };
  }
  return out;
}

/** The degrees on file that lack a date or its month, and the jobs that lack a date, and have it nowhere else: what the user is asked (profile page, `facts add`). */
export function datesLacking(facts: Fact[], who?: Who | null): { fact: Fact; missing: Key[] }[] {
  return facts.flatMap((f) => {
    const missing = missingDates(f).filter((key) => {
      // a job told in more than one fact: a date in one of them is there
      if (f.kind === "experience") return !facts.some((x) => x.kind === "experience" && orgKey(x) === orgKey(f) && x.content[key]?.trim());
      const year = yearOnly(f.content[key]), study = year ? studyAround([f], facts) : null;
      return !study || !monthFor(study, key, year!, f.content.org ?? f.section ?? "", f.content.role ?? "", facts, who);
    });
    return missing.length ? [{ fact: f, missing }] : [];
  });
}

/** What a resume, as it is shown (asKept), still lacks in a degree's dates. month: the facts give only the year, and adding the month
 *  shows at once. date: there is no date at all; it gets in when the resume is written again. stale: the facts have a month and this
 *  resume, written earlier, could not take it. id: the fact to open. */
/** said: the user's own sentence that names a month of that year which the app would not take by itself; shown, never filled in. */
/** lacks: for a date, which one there is none of (neither: both). */
export type DateGap = { school: string; id: number; kind: "month" | "date" | "stale"; said?: string; lacks?: Key };
export function educationGaps(r: Resume, facts: Fact[]): DateGap[] {
  return r.education.flatMap((e) => {
    const anchors = anchorsOf(e, facts);
    if (!anchors.length) return [];
    const study = studyAround(anchors, facts) ?? anchors, gone = goneOfStudy(study), found = new Map<DateGap["kind"], number>(), none: Key[] = [];
    let said: string | null = null;
    for (const key of KEYS) {
      if (study.some((f) => f.content.no_dates?.includes(key))) continue;
      const year = yearOnly(e[key]), filed = study.filter((f) => f.content[key]?.trim());
      if (year) {
        const has = filed.some((f) => monthsIn(f.content[key]).some((d) => !gone.has(d)));
        if (!has) said ??= toldMonths(study, key, year).said;
        found.set(has ? "stale" : "month", (anchors.find((f) => yearOnly(f.content[key]) || !f.content[key]) ?? anchors[0]).id);
      } else if (!e[key]?.trim() && !filed.length) { none.push(key); found.set("date", (anchors.find((f) => studyKind(f) === "degree") ?? anchors[0]).id); }
    }
    return [...found].map(([kind, id]) => ({ school: e.school, id, kind, ...(kind === "month" && said ? { said } : {}), ...(kind === "date" && none.length === 1 ? { lacks: none[0] } : {}) }));
  });
}

// ---------------------------------------------------------------------------------------------------- the GPA
//
// A resume shows no GPA unless the user turned it on (设置 → 简历写法, profiles.onboarding.resume_gpa). The fact stays in the profile
// and an application form that asks for the GPA is still answered (lib/form.ts). Taken out where the resume is shown, printed and handed
// on (asKept), so that the switch works both ways for every resume not yet sent; a sent one stays what was handed in (monthsKept writes
// what was shown into it). The writer may still put a GPA in: it is only taken out here.

/** Does the user want the GPA on their resumes? Off unless they said so. */
export const gpaShown = (who?: { onboarding?: Profile["onboarding"] | null } | null) => who?.onboarding?.resume_gpa === true;

const NUM = String.raw`\d{1,3}(?:\.\d{1,2})?(?:\s*(?:\/|out of|of)\s*\d{1,3}(?:\.\d{1,2})?)?`;
const GPA_WORD = String.raw`(?:(?:cumulative|overall|major|term|semester|current|final|undergraduate|graduate|in[- ]major)\s+)?(?:c?gpa|g\.p\.a\.?|grade[- ]point[- ]average)`;
const GPA_ZH = "(?:总绩点|专业绩点|平均绩点|绩点|加权平均分|平均分|均分)";
// "GPA: 3.8/4.0", "Cumulative GPA 3.9", "3.8/4.0 GPA", "with a 3.9 GPA", "GPA 3.8 (top 5%)" keeps "(top 5%)"; "绩点 3.6/4.0", "GPA：3.6"
const GPA_PHRASE = new RegExp([
  String.raw`(?:\bwith\s+(?:an?\s+)?)?\b${NUM}\s*${GPA_WORD}\b`,
  String.raw`\b${GPA_WORD}\s*(?:of\s+)?[:：=]?\s*${NUM}`,
  `${GPA_ZH}\\s*[:：]?\\s*${NUM}`,
  String.raw`(?:\bwith\s+(?:an?\s+)?)?\b${NUM}\s*(?:的)?${GPA_ZH}`,
].join("|"), "gi");
const JOIN = String.raw`(?:\s*(?:[,;|·•/，；、]|[-–—](?=\s)|\band\b|&)\s*)`;

/** The text without its GPA: the GPA and the word joining it to the rest go; what is left (an honour, a rank) stays. "" when nothing
 *  but the GPA was said. A text without one comes back as it was. */
export function withoutGpa(s: string): string {
  GPA_PHRASE.lastIndex = 0;
  if (!GPA_PHRASE.test(s)) return s;
  // the GPA with the joiner after it, or (at the end) the one before it
  let out = s.replace(new RegExp(`(?:${GPA_PHRASE.source})${JOIN}?`, "gi"), (m, ...a) => {
    const at = a[a.length - 2] as number;
    return at > 0 && !/[\s(（[]$/.test(s.slice(0, at)) ? " " : "";
  });
  out = out.replace(new RegExp(`${JOIN}+$`), "").replace(new RegExp(`^${JOIN}+`), "")
    .replace(/[(（[]\s*[)）\]]/g, "")                       // brackets that held only the GPA
    .replace(/\s+([,.;:，。；：)）])/g, "$1").replace(/([(（])\s+/g, "$1")
    .replace(/\s{2,}/g, " ").trim().replace(/^[,;:，；：.。\-–—]\s*/, "").replace(/\s*[,;:，；：\-–—]$/, "").trim()
    .replace(/^[(（[]([^()（）[\]]*)[)）\]]$/, "$1").trim();                 // "(top 5%)" left alone: its words, without the brackets
  // nothing of substance left ("Major:", "Cumulative", a lone number)
  return /[\p{L}]{2,}/u.test(out.replace(/\b(?:major|cumulative|overall|gpa|score|grade)\b/gi, "")) ? out : "";
}

function gpaLeftOut(e: Edu): Edu {
  const details = e.details.map(withoutGpa).filter(Boolean), degree = withoutGpa(e.degree) || e.degree;
  return details.length === e.details.length && details.every((d, i) => d === e.details[i]) && degree === e.degree ? e : { ...e, degree, details };
}

/** A resume as read from the database and as it is shown, printed, checked and handed on: a degree written before the app asked for it
 *  gets the month the facts have (withMonths) and the "Expected" the user said of it, when their words are certain (degreeAhead).
 *  Their word put back, not a new one. No GPA unless the user wants it (gpaShown). sent: the job is applied to, so the resume shows
 *  what was handed in: no month added, nothing taken out. */
export function asKept<T extends Resume>(r: T, facts: Fact[], who?: Who | null, o: { sent?: boolean } = {}): T {
  const kept = asStored(r), gpa = o.sent || gpaShown(who);
  return { ...kept, education: kept.education.map((was) => {
    const e = o.sent ? was : withMonths(gpa ? was : gpaLeftOut(was), facts, who);
    const printed = [e.degree, e.start, e.end, ...e.details].filter(Boolean).join(" ");
    if (!datesIn(e.end).size || markedAhead(e) || PRESENT.test(e.end!) || HELD.test(printed) || !degreeTold(e, eduPool(e, facts, who))?.word) return e;
    return { ...e, end: `Expected ${e.end!.trim()}` };
  }) };
}

/** The resume as the pages were showing it (the months added, the GPA left out unless the user wants it), written into it at the moment
 *  the job is marked as applied: what is shown and printed afterwards (asKept with sent) is then what was handed in. The same object
 *  when there is nothing to change. */
export function monthsKept<T extends Resume>(r: T, facts: Fact[], who?: Who | null): T {
  const education = asStored(r).education, gpa = gpaShown(who);
  const filled = education.map((e) => withMonths(gpa ? e : gpaLeftOut(e), facts, who));
  return filled.some((e, i) => e !== education[i]) ? { ...r, education: filled } : r;
}

/** Drop what cannot be tied to the user's own words and can simply be left out: a location or a project link the
 *  facts do not state (the model knows where a well-known school is; the user did not say it). Everything else that
 *  is not backed stays, and check() blocks it.
 *  IT RUNS AFTER THE REVIEW TOO, so it only takes words away; nothing is written in that nobody has read (filledIn does that,
 *  before the review). The one exception is the month of a degree's date, taken from the dates on file (withMonths). */
export function tidy(resume: Resume, facts: Fact[], who?: Who | null, o: { sent?: boolean } = {}): Resume {
  const all = facts.map(factText).join("\n");
  const place = (loc: string | null, words: string) => (loc ? placeAsTold(loc, words).kept : null);
  const links = `${all}\n${bareLink(who?.resume_header?.website ?? "")}\n${bareLink(who?.resume_header?.linkedin ?? "")}`;
  const book = skillBook(facts);
  const twice = new Set(repeated(resume));
  // Also brought back to what the user said, where that is one clear step: a month they did not give becomes the
  // year they did; a city stands without the state they did not write; a skill loses the level they did not give
  // it; a project already told under a role is not told again; the publications get their own section; a bullet that is
  // only a heading goes.
  const told = (b: Bullet) => b.text.trim() !== "";
  const pubs = resume.projects.filter((p) => PUBS.test(p.name)).flatMap((p) => p.bullets.filter(told).map((b) => ({ text: citation(b.heading, b.text), fact_ids: b.fact_ids })));
  const out: Resume = {
    ...resume,
    education: resume.education.map((e) => {
      const p = eduPool(e, facts, who);
      // the one thing written in: the month the facts have for a year (withMonths). Before the trim, so that a start and an end of
      // one year stay two; after it, for a month that was trimmed because it was not the one on file
      const month = (x: Edu) => (o.sent ? x : withMonths(x, facts, who));
      return month(datesTrimmed(month({ ...e, location: place(e.location, placeWords(p, facts, e.school, who?.resume_header?.location ?? "")) }), p));
    }),
    experience: resume.experience.map((e) => {
      const p = rolePool(e, facts);
      return datesTrimmed({ ...e, location: place(e.location, placeWords(p, facts, e.org)), bullets: e.bullets.filter(told) }, p);
    }),
    projects: resume.projects.filter((p, i) => !PUBS.test(p.name) && !twice.has(i))
      .map((p) => datesTrimmed({ ...p, link: !p.link || links.includes(bareLink(p.link)) ? p.link : null, bullets: p.bullets.filter(told) }, projPool(p, facts))),
    skills: resume.skills.map((g) => ({ ...g, items: [...new Set(g.items.map((it) => skillTidied(it, book)))] })),
  };
  const publications = [...(resume.publications ?? []), ...pubs];
  if (publications.length) out.publications = publications;
  return out;
}

/** The resume with what the user said and the writer left out: where an employer or a school is, when their own words call that
 *  its place; "(basic)" behind a skill they called so. ONLY BEFORE A REVIEW (or where no AI writes): these are new words. */
export function filledIn(resume: Resume, facts: Fact[], who?: Who | null): Resume {
  const book = skillBook(facts);
  const place = (loc: string | null, words: string, p: Pool, kind: string, title: string) => (loc && placeAsTold(loc, words).kept ? loc : placeStated(p.facts, kind, title) ?? loc);
  return {
    ...resume,
    education: resume.education.map((e) => { const p = eduPool(e, facts, who); return { ...e, location: place(e.location, placeWords(p, facts, e.school, who?.resume_header?.location ?? ""), p, "education", e.degree) }; }),
    experience: resume.experience.map((e) => { const p = rolePool(e, facts); return { ...e, location: place(e.location, placeWords(p, facts, e.org), p, "experience", e.title) }; }),
    skills: resume.skills.map((g) => ({ ...g, items: [...new Set(g.items.map((it) => {
      const { outer, inner } = skillParts(it, book);
      return book.named(outer) && book.hedged(outer) && !innerParts(inner).some((s) => WEAK.test(norm(s))) ? `${outer} (basic)` : it;
    }))] })),
  };
}

const eduPool = (e: Resume["education"][number], facts: Fact[], who?: Who | null) => {
  const p = headed(poolOf(e.fact_ids, facts, `${who?.school ?? ""} ${who?.major ?? ""}`), "education", e.school, e.degree);
  if (who?.grad_date && ownSchool(e, who)) for (const d of datesIn(who.grad_date)) if (!p.gone?.has(d)) p.dates.add(d);
  // what another fact about the same degree gives ("I started there in Sep 2024") backs its heading too
  const anchors = anchorsOf(e, facts), study = anchors.length ? studyAround(anchors, facts) : null;
  if (study) { const gone = goneOfStudy(study); for (const f of study) for (const k of KEYS) for (const d of datesIn(f.content[k])) if (!gone.has(d) && !p.gone?.has(d)) p.dates.add(d); }
  return p;
};
/** The profile's graduation date is of the school in the profile, not of an earlier one. */
const ownSchool = (e: Resume["education"][number], who: Who) => !who.school?.trim() || wordsOf(e.school).every((w) => backed(w, norm(who.school)));
const rolePool = (e: Resume["experience"][number], facts: Fact[]) => headed(poolOf([...(e.fact_ids ?? []), ...e.bullets.flatMap((b) => b.fact_ids)], facts, "", e.org), "experience", e.org, e.title);
const projPool = (pr: Resume["projects"][number], facts: Fact[]) => headed(poolOf([...(pr.fact_ids ?? []), ...pr.bullets.flatMap((b) => b.fact_ids)], facts, "", pr.name), "project", pr.name, "");

/** The projects (by position) that tell again what the resume already tells: every fact they cite is cited by a
 *  role or an earlier project, or an earlier project has the same name. */
function repeated(resume: Resume): number[] {
  const seen = new Set(resume.experience.flatMap((e) => e.bullets.flatMap((b) => b.fact_ids)));
  const names = new Set<string>();
  const out: number[] = [];
  resume.projects.forEach((p, i) => {
    if (PUBS.test(p.name)) return;
    const ids = p.bullets.flatMap((b) => b.fact_ids);
    const name = toks(p.name).map((x) => x.t).join("");
    if ((ids.length > 0 && ids.every((id) => seen.has(id))) || (!!name && names.has(name))) return void out.push(i);
    for (const id of ids) seen.add(id);
    if (name) names.add(name);
  });
  return out;
}

type Book = ReturnType<typeof skillBook>;
/** One skill as the user's words allow it: "Process Capability (Cpk)" when they said only Cpk is "Cpk"; a level they
 *  did not give goes. A name the facts do not have at all is left for check(). */
function skillTidied(item: string, book: Book) {
  const { outer, inner } = skillParts(item, book);
  const parts = innerParts(inner);
  if (!book.named(outer)) return parts.length === 1 && !book.isLevel(norm(inner)) && book.named(inner) ? inner : item;
  const keep = parts.filter((s) => book.partOk(s, outer));
  return keep.length === parts.length ? item : keep.length ? `${outer} (${keep.join(", ")})` : outer;
}

/** Anything the facts do not back blocks the PDF. Every bullet must cite facts that exist and hold its numbers;
 *  every employer and skill must be in the facts; and every heading line printed (title, school, degree, dates,
 *  location, project name and link, education details) must be backed by the facts it cites (M4, P1-8). */
/** Tools and skills a line names (lib/vocab.ts skillsIn), passed in so this file imports nothing. */
export type CheckOptions = { skillsIn?: (s: string) => string[]; /** what an AI handed in: every printed field must be in English */ english?: boolean; /** YYYY-MM-DD; the tests set it */ today?: string };
// vocabulary names that are also everyday English or a kind of work rather than a tool: a bullet may say
// "operations team", "user interviews" or "data analysis" without claiming a tool
const NOT_A_TOOL = new Set(["r", "go", "rust", "swift", "spring", "sketch", "notion", "confluence", "amplitude", "operations",
  "surveys", "interviews", "data analysis", "data visualization", "statistics", "negotiation", "budgeting", "accounting",
  "networking", "prototyping", "project management", "product management", "product strategy", "market research",
  "competitive analysis", "customer success", "account management", "stakeholder management", "process improvement",
  "business analysis", "social media", "copywriting", "public relations", "brand management", "lead generation",
  "valuation", "chemistry", "supply chain", "agile", "a/b testing", "regression", "user research", "roadmapping",
  "wireframing", "crm", "excel"]);

// ... except when written as the tool's name: "Excel macro", "a dashboard with R", "tracked in Notion"
const AS_A_NAME: Record<string, RegExp> = { Excel: /\bExcel\b/, R: /(?<![\w'’&])R(?![\w'’&])/, Go: /\b(Go|Golang)\b(?!-)/, Rust: /\bRust\b/,
  Swift: /\bSwift\b/, Spring: /\bSpring( Boot)?\b(?!\s*(19|20)\d\d)/, Sketch: /\bSketch\b/, Notion: /\bNotion\b/, Confluence: /\bConfluence\b/,
  Amplitude: /\bAmplitude\b/, CRM: /\bCRM\b/ };

/** The printed fields that are not in English (the PDF cannot even draw them: they would be missing on paper). An employer, school
 *  or project that has no English name on file keeps the one it has. Refused in what an AI hands in; for the user's own edits
 *  it is a hint, not an issue that blocks. */
export function notEnglish(resume: Resume, facts: Fact[]): Issue[] {
  const names = facts.map((f) => f.content.org ?? "");
  const said = (where: string, ...fields: (string | null | undefined)[]): Issue[] => { const w = foreignIn(fields.filter(Boolean).join(" \n "), names); return w.length ? [{ where, problem: IN_ENGLISH(w) }] : []; };
  return [
    ...resume.education.flatMap((e) => said(e.school, e.school, e.degree, e.location, e.start, e.end, ...(e.details ?? []))),
    ...resume.experience.flatMap((e) => [...said(`${e.org} · ${e.title}`, e.org, e.title, e.location, e.start, e.end), ...e.bullets.flatMap((b) => said(`${e.org} · ${b.heading}`, b.heading, b.text))]),
    ...resume.projects.flatMap((p) => [...said(p.name, p.name, p.start, p.end, p.link), ...p.bullets.flatMap((b) => said(`${p.name} · ${b.heading}`, b.heading, b.text))]),
    ...resume.skills.flatMap((g) => said(g.category, g.category, ...g.items)),
    ...(resume.publications ?? []).flatMap((p) => said(`Publications · ${p.text.slice(0, 60)}`, p.text)),
  ];
}

export function check(resume: Resume, onFile: Fact[], who?: Who | null, opts: CheckOptions = {}): Issue[] {
  // why they want this kind of work is for letters and "why" answers: a resume line may not rest on it, and a tool named there is no skill
  const facts = onFile.filter((f) => !isMotivation(f));
  const byId = new Map(facts.map((f) => [f.id, f]));
  const allNorm = facts.map(factText).join("\n");
  const book = skillBook(facts);
  // the same, without what the user said of their schooling (a course name is not a skill they claimed)
  const beyondSchool = facts.some((f) => f.kind === "education") ? skillBook(facts.filter((f) => f.kind !== "education")) : book;
  // what may stand in the skills section at all: only the user's own list of skills and languages (the product owner, 2026-12-22: "skills
  // only from the base resume, word for word"). A word that is in a bullet, a project or a course ("built data models") is no skill they listed
  const listed = skillBook(facts.filter(isSkillFact));
  const issues: Issue[] = [];
  // Locations and links are checked for callers that pass the profile: they ran tidy() first, so anything left
  // here is a real mismatch. A caller that passes none (the base resume, lib/base.ts) has not, and a school's
  // city the model filled in must not block that resume; it gets every other check.
  const strict = who !== undefined;
  // every problem names its line (where) and ends with the way forward: the user knows whether it is true
  const add = (where: string, zh: string, en: string) => issues.push({ where, problem: {
    zh: `${zh}。如果属实，请到「我的档案」把它补进你的事实，再重新生成；如果不属实，直接重新生成即可。`,
    en: `${en}. If it is true, add it to the facts on your profile, then regenerate; if it is not, just regenerate.` } });
  // what the user may be able to say but has not: ask them before it stays
  const ask = (where: string, zh: string, en: string) => issues.push({ where, ask: true, problem: {
    zh: `${zh}。这句可能属实，但你还没说过：属实就把它补进事实（结果可以写估算，标明约数），再重新生成；不属实就删掉这句`,
    en: `${en}. It may be true but you have not said it: if it is, add it to your facts (an estimate is fine for a result, marked as one) and regenerate; if not, drop it` } });
  const unknownIds = (where: string, ids: number[]) => {
    const unknown = ids.filter((id) => !byId.has(id));
    if (unknown.length) add(where, `引用了不存在的事实 ${unknown.join("、")}`, `Cites facts that do not exist: ${unknown.join(", ")}`);
  };
  const dates = (where: string, e: { start: string | null; end: string | null }, p: Pool) => {
    const bad = [e.start, e.end].filter((d): d is string => !dateBacked(d, p));
    if (bad.length) add(where, `日期 ${bad.join("、")} 和你说过的对不上`, `Dates that do not match your facts: ${bad.join(", ")}`);
  };
  // a place may say less than the user wrote, never more
  const place = (where: string, loc: string | null, words: string) => {
    if (!loc?.trim()) return;
    const { kept, extra } = placeAsTold(loc, words);
    if (!kept) { if (strict) add(where, `地点 ${loc} 在你的事实里找不到`, `The location ${loc} is not in your facts`); }
    else if (extra.length) add(where, `地点「${loc}」比你写的更具体：「${extra.join("、")}」你没写过，写成「${kept}」就行`, `The location "${loc}" is more exact than your facts: you did not write "${extra.join(", ")}", so write "${kept}"`);
  };
  const placesIn = (where: string, said: string, words: string) => {
    for (const x of placesBeyond(said, words)) add(where, `「${x.text}」里的「${x.state}」你没写过，只写「${x.city}」就行`, `"${x.text}" is more exact than your facts: you did not write "${x.state}", so write only "${x.city}"`);
  };
  /** A role's or a project's date the user told as expected keeps that, and no other date says it. */
  const toCome = (where: string, e: { start: string | null; end: string | null }, p: Pool, kind: string) => {
    const own = p.facts.filter((f) => f.kind === kind), told = own.map((f) => jobEndAhead(f.content.statement));
    const printed = [e.start, e.end].filter(Boolean).join(" – ");
    const dates = datesIn(printed);
    // the date they called expected is the end on file, month and all: another date in the sentence says nothing of it
    const isEnd = (f: Fact, said: string | null) => { const end = [...datesIn(f.content.end)].sort((a, b) => b.length - a.length)[0]; return !!said && !!end && dates.has(end) && datesIn(said).has(end); };
    if (own.some((f, i) => isEnd(f, told[i])) && !NOT_YET.test(printed) && !PRESENT.test(printed))
      add(where, `你说这个日期是预计的，简历上的「${printed}」要写明（例如「Expected」）`, `You gave this date as expected, so "${printed}" must say so ("Expected")`);
    if (!told.some(Boolean) && !own.some((f) => jobEndOpen(f.content.statement)) && NOT_YET.test(printed)) add(where, `你没说过这个日期是预计的，去掉「${NOT_YET.exec(printed)![0]}」`, `You did not say this date is expected: take out "${NOT_YET.exec(printed)![0]}"`);
  };

  if (opts.english) issues.push(...notEnglish(resume, facts));
  const bullets: [string, Bullet][] = [
    ...resume.experience.flatMap((e) => e.bullets.map((b) => [`${e.org} · ${b.heading}`, b] as [string, Bullet])),
    ...resume.projects.flatMap((p) => p.bullets.map((b) => [`${p.name} · ${b.heading}`, b] as [string, Bullet])),
  ];
  for (const [where, b] of bullets) {
    unknownIds(where, b.fact_ids);
    const cited = b.fact_ids.map((id) => byId.get(id)).filter((f): f is Fact => !!f);
    if (!cited.length) {
      add(where, "没有对应你说过的任何一条事实", "Rests on none of your facts");
      continue;
    }
    // numbers against the user's own words only: a rendering cannot bring a number in
    const known = new Set(cited.flatMap(numbersOf));
    const line = `${b.heading} ${b.text}`;
    // the heading is printed too: a course number the cited facts name ("ACC 101") is theirs
    const extra = [...new Set([...numbersClaimed(b.heading ?? ""), ...numbersClaimed(b.text)])].filter((n) => !known.has(n) && !/^(19|20)\d\d$/.test(n));
    if (extra.length) add(where, `数字 ${extra.join("、")} 在引用的事实里找不到`, `Numbers not in the cited facts: ${extra.join(", ")}`);
    const mine = poolOf(b.fact_ids, facts);
    placesIn(where, line, placeWords(mine, facts, ""));
    // a date the user put right, also when a sentence of theirs still has the old one
    const old = new Set(mine.facts.flatMap((f) => f.content.gone_dates ?? [])), stands = (d: string) => cited.some((f) => !f.content.gone_dates?.includes(d) && [f.content.statement, f.content.start, f.content.end].some((s) => datesIn(s).has(d)));
    const past = [...datesIn(line)].filter((d) => old.has(d) && !stands(d));
    if (past.length) add(where, `日期 ${past.join("、")} 你已经改过了`, `You have corrected this date since: ${past.join(", ")}`);
    const text = cited.map(factText).join("\n");
    const claims = [...unbackedClaims(line, text, [HONOURS]), ...unbackedClaims(b.text, text, [VERBS, PEOPLE]),
      ...unbackedClaims(line, text, [AUDIENCE, TECH, SCOPE, QUALIFIED, OFTEN])];
    // a tool named in the line must be one the cited facts name: "Python (pandas)" for a Python script is an invention
    if (opts.skillsIn) {
      const have = new Set(opts.skillsIn(cited.map((f) => `${f.content.statement} ${f.content.quote ?? ""} ${f.content.en ?? ""}`).join("\n")));
      claims.push(...opts.skillsIn(line).filter((k) => !have.has(k) && (!NOT_A_TOOL.has(k.toLowerCase()) || AS_A_NAME[k]?.test(line))));
    }
    if (claims.length) add(where, `${quote(claims)} 在引用的事实里找不到`, `Not in the cited facts: ${quote(claims)}`);
    const asks = unbackedClaims(line, text, ASKED);
    if (asks.length) ask(where, `${quote(asks)} 在引用的事实里找不到`, `Not in the cited facts: ${quote(asks)}`);
  }

  // the employers on file, as the facts spell them (a project done on the job is filed under its own name, not under one of these)
  const employers = new Set(facts.filter((f) => f.kind === "experience").map(orgKey).filter(Boolean));
  for (const e of resume.experience) {
    if (norm(e.org).trim() && !orgBacked(e.org, facts)) add(e.org, "这个雇主名在你的事实里找不到", "This employer is not in your facts");
    // What was done at one employer does not stand under another. A fact that names no employer is not refused here (the profile and
    // `facts add` both take one without it, and it may well be of this job): the reviewer is told where it stands and judges.
    for (const b of e.bullets) {
      const other = b.fact_ids.map((id) => byId.get(id)).find((f) => !!f && (f.kind === "accomplishment" || f.kind === "experience") && employers.has(orgKey(f)) && !near(orgKey(f), norm(e.org).trim()) && orgKey(f) !== norm(e.org).trim() && !orgBacked(e.org, [f]));
      if (other) add(`${e.org} · ${b.heading}`, `这一条说的是你在「${other.content.org ?? other.section}」做的事，不能写在「${e.org}」名下：挪到「${other.content.org ?? other.section}」下面，或者放进项目。这一条是「${b.text.slice(0, 60)}」`,
        `This is what you did at "${other.content.org ?? other.section}", so it cannot stand under "${e.org}": move it to its own employer or to a project. The line: "${b.text.slice(0, 60)}"`);
    }
    const where = `${e.org} · ${e.title}`;
    unknownIds(where, e.fact_ids ?? []);
    const p = rolePool(e, facts);
    if (!p.facts.length) {
      if (!e.bullets.length) add(where, "没有对应你说过的任何一条事实", "Rests on none of your facts");
      continue;
    }
    const ranks = unbackedClaims(e.title, p.text, [RANKS]);
    if (ranks.length) add(where, `职位里的 ${quote(ranks)} 在这段经历的事实里找不到`, `${quote(ranks)} in this title is not in the facts of this role`);
    // an intern is not an engineer: when every title the user gave for this role says intern, assistant or
    // volunteer, the resume's title says it too
    const given = p.facts.filter((f) => f.kind === "experience").map((f) => norm(`${f.content.role ?? ""} ${f.content.role_orig ?? ""}`)).filter((s) => s.trim());
    const dropped = JUNIOR.filter(([said, kept]) => given.length > 0 && given.every((s) => said.test(s)) && !kept.test(norm(e.title))).map(([, , word]) => word);
    if (dropped.length) add(where, `你说的职位是${dropped.map((w) => w.zh).join("、")}，简历上的职位名把它去掉了`, `Your facts give this role as ${dropped.map((w) => w.en).join(", ")}, and the title leaves that out`);
    const missing = p.latin ? wordsOf(e.title).filter((w) => !backed(w, p.text) && !ranks.includes(w)) : [];
    if (missing.length) add(where, `职位名里的 ${missing.join("、")} 在这段经历的事实里找不到`, `Title words not in the facts of this role: ${missing.join(", ")}`);
    // the title as the user gave it: case, spacing and punctuation may differ, the words may not ("Analyst Intern"
    // for "Data Analyst Intern" is a different title). A user who wants another title changes it in their facts.
    // a title the user gave in another script is compared word by word above (through its English rendering)
    const given0 = p.facts.filter((f) => f.kind === "experience").flatMap((f) => [f.content.role, f.content.role_orig]).filter((s): s is string => !!s && !!titleKey(s) && !NOT_LATIN.test(s));
    if (given0.length && !ranks.length && !dropped.length && !missing.length && !given0.map(titleKey).includes(titleKey(e.title)))
      add(where, `职位要照你给的写，你给的是「${given0[0]}」`, `Titles are printed as you gave them ("${given0[0]}"); to use another title, change it in your facts`);
    dates(where, e, p);
    toCome(where, e, p, "experience");
    place(where, e.location, placeWords(p, facts, e.org));
  }

  for (const e of resume.education) {
    const where = e.school;
    unknownIds(where, e.fact_ids);
    const p = eduPool(e, facts, who);
    const text = `${e.degree} ${e.details.join(" ")}`;
    if (!p.facts.length && !(who?.school && wordsOf(e.school).every((w) => backed(w, norm(who.school))))) {
      add(where, "没有对应你说过的任何一条事实", "Rests on none of your facts");
      continue;
    }
    const claims = unbackedClaims(text, p.text, [HONOURS, HONOURS_EDU]);
    if (claims.length) add(where, `${quote(claims)} 在引用的事实里找不到`, `Not in the cited facts: ${quote(claims)}`);
    if (p.latin) {
      const said = new Set(claims.flatMap(wordsOf)); // already reported above, once is enough
      const school = wordsOf(e.school).filter((w) => !backed(w, p.text));
      if (school.length) add(where, `学校名里的 ${school.join("、")} 在引用的事实里找不到`, `School name words not in the cited facts: ${school.join(", ")}`);
      const field = wordsOf(e.degree).filter((w) => !EDU_WORDS.has(w) && !said.has(w) && !backed(w, p.text));
      if (field.length) add(where, `学位里的 ${field.join("、")} 在引用的事实里找不到`, `Degree words not in the cited facts: ${field.join(", ")}`);
      const detail = [...new Set(e.details.flatMap(wordsOf))].filter((w) => !EDU_WORDS.has(w) && !said.has(w) && !backed(w, p.text));
      if (detail.length >= 2) add(where, `学校下面写的 ${detail.join("、")} 在引用的事实里找不到`, `Education details not in the cited facts: ${detail.join(", ")}`);
    }
    // The level (master's, bachelor's) as the facts of this school give it; the profile's degree only stands in
    // when they give none (it is the degree of the current school, not of an earlier one).
    const stated = levelsIn(p.text);
    const has = stated.length ? stated : who?.degree ? [lc(who.degree)] : [];
    const level = levelsIn(norm(e.degree)).filter((l) => has.length && !has.includes(l));
    if (level.length) add(where, `学位 ${e.degree} 和你说过的学历对不上`, `The degree "${e.degree}" does not match the degree in your facts`);
    const extra = e.details.flatMap(numbersClaimed).filter((n) => !p.numbers.has(n) && !/^(19|20)\d\d$/.test(n));
    if (extra.length) add(where, `数字 ${extra.join("、")} 在引用的事实里找不到`, `Numbers not in the cited facts: ${extra.join(", ")}`);
    dates(where, e, p);
    const words = placeWords(p, facts, e.school, who?.resume_header?.location ?? "");
    place(where, e.location, words);
    placesIn(where, e.details.join(". "), words);
    // a degree still to come is not printed as one already held, nor the other way round
    const told = degreeTold(e, p);
    const printed = [e.degree, e.start, e.end, ...e.details].filter(Boolean).join(" ");
    const marked = markedAhead(e);
    // the graduation date the user filled in on the profile, when it is still ahead, says the same
    const ahead = !!who?.grad_date && ownSchool(e, who) && who.grad_date.slice(0, 10) > (opts.today ?? new Date().toISOString().slice(0, 10))
      && [...datesIn(e.end)].some((d) => d.length === 7 && datesIn(who.grad_date).has(d));
    if (told?.word && ((!marked && !PRESENT.test(e.end ?? "")) || HELD.test(printed)))
      add(where, `你说这个学位还没拿到（你的原话里有「${told.word}」），简历上要保留这个意思，例如「Expected ${[...datesIn(e.end)].some((d) => d.length === 7) ? e.end!.trim() : "May 2027"}」，不能写得像已经毕业。已经毕业的话，先到「我的档案」里改这条事实`,
        `You said this degree is still to come ("${told.word}"), so the resume must say so too (for example "Expected May 2027"), not as if it were finished. If you have graduated, change that fact first`);
    if (told && !told.word && !told.now && marked && !ahead) add(where, `你没说过这个学位还没拿到，去掉「${marked}」`, `You did not say this degree is still to come: take out "${marked}"`);
  }

  const twice = repeated(resume);
  resume.projects.forEach((pr, i) => {
    if (twice.includes(i)) add(pr.name, "这个项目在简历上出现了两次（它的内容已经写在上面的经历或项目里）", "This project is on the resume twice (what it says is already under a role or a project above)");
  });
  for (const pr of resume.projects) {
    const where = pr.name;
    unknownIds(where, pr.fact_ids ?? []);
    const p = projPool(pr, facts);
    if (!p.facts.length) {
      if (!pr.bullets.length) add(where, "没有对应你说过的任何一条事实", "Rests on none of your facts");
      continue;
    }
    const words = wordsOf(pr.name);
    const missing = p.latin ? words.filter((w) => !backed(w, p.text)) : [];
    if (missing.length * 2 > words.length) add(where, `项目名里的 ${missing.join("、")} 在这个项目的事实里找不到`, `Project name words not in the facts of this project: ${missing.join(", ")}`);
    dates(where, pr, p);
    toCome(where, pr, p, "project");
    const links = `${allNorm}\n${bareLink(who?.resume_header?.website ?? "")}\n${bareLink(who?.resume_header?.linkedin ?? "")}`;
    if (strict && pr.link && !links.includes(bareLink(pr.link))) add(where, `链接 ${pr.link} 在你的事实里找不到`, `The link ${pr.link} is not in your facts`);
  }

  for (const g of resume.skills) {
    const missing: string[] = [], levels: string[] = [], flat: string[] = [], unlisted: string[] = [];
    for (const it of g.items) {
      const { outer, inner } = skillParts(it, book);
      const parts = innerParts(inner);
      // the name, and any name in the parentheses after it ("Python (pandas)"), as the user's words have them
      // "Microsoft Excel" for the user's "Excel": a maker's name before a tool the user named adds no claim
      const vendorless = outer.replace(/^(microsoft|ms|google|adobe|apple|amazon)\s+/i, "");
      const has = (b: Book) => (b.named(outer) || (vendorless !== outer && b.named(vendorless))) && !parts.some((s) => !b.isLevel(norm(s)) && !b.named(s));
      if (!has(book)) missing.push(it);
      // in the facts, but not in the user's list of skills: in a bullet or a project it is refused; only in a course, the user is asked (below)
      else if (!has(listed) && has(beyondSchool)) unlisted.push(it);
      else if (parts.some((s) => !book.partOk(s, outer))) levels.push(it);
      else if (book.hedged(outer) && !parts.some((s) => WEAK.test(norm(s)))) flat.push(it);
    }
    // a skill the facts name only as a course the user took: whether to list it is the user's call
    const courses = g.items.filter((it) => !missing.includes(it) && !levels.includes(it) && !flat.includes(it) && !unlisted.includes(it))
      .filter((it) => { const o = skillParts(it, book).outer, v = o.replace(/^(microsoft|ms|google|adobe|apple|amazon)\s+/i, ""); return !listed.named(o) && !listed.named(v) && !beyondSchool.named(o) && !beyondSchool.named(v); });
    if (courses.length) ask(g.category, `技能 ${courses.join("、")} 只在你的课程里出现过`, `Skills that appear only as courses you took: ${courses.join(", ")}`);
    if (missing.length) add(g.category, `技能 ${missing.join("、")} 在你的事实里找不到`, `Skills not in your facts: ${missing.join(", ")}`);
    // the group's own name says what the user knows too: "Data Modeling & Tools" lists Data Modeling
    const inName = opts.skillsIn ? opts.skillsIn(g.category).filter((k) => !NOT_A_TOOL.has(k.toLowerCase()) && !listed.named(k)) : [];
    if (inName.length) add(g.category, `技能组名里的 ${inName.join("、")} 不在你列过的技能里`, `The group's name names skills you did not list: ${inName.join(", ")}`);
    // the fact is there already: the way forward is to list it as a skill, not to add it again
    if (unlisted.length) issues.push({ where: g.category, problem: {
      zh: `技能 ${unlisted.join("、")} 不在你列过的技能里（只在经历或项目的句子里出现过），技能栏只放你自己列过的。确实会的话，到「我的档案」把它加进技能，再重新生成；否则直接重新生成即可。`,
      en: `Not in your own list of skills (only in a bullet or a project): ${unlisted.join(", ")}. The skills section lists only skills you listed yourself. If you have it, add it to your skills on your profile, then regenerate; if not, just regenerate.` } });
    if (levels.length) add(g.category, `${levels.join("、")} 的熟练程度不是你说的`, `Skill levels you did not state: ${levels.join(", ")}`);
    if (flat.length) add(g.category, `${flat.join("、")} 你说的是「会一点」，简历上要写明程度，或者不写`, `You called these basic, so the resume must say so or leave them out: ${flat.join(", ")}`);
  }

  for (const pub of resume.publications ?? []) {
    const where = `Publications · ${pub.text.slice(0, 60)}`;
    unknownIds(where, pub.fact_ids);
    const cited = pub.fact_ids.map((id) => byId.get(id)).filter((f): f is Fact => !!f);
    if (!cited.length) {
      add(where, "没有对应你说过的任何一条事实", "Rests on none of your facts");
      continue;
    }
    const text = cited.map(factText).join("\n");
    const known = new Set(cited.flatMap(numbersOf));
    const extra = numbersIn(pub.text).filter((n) => !known.has(n));
    if (extra.length) add(where, `数字 ${extra.join("、")} 在引用的事实里找不到`, `Numbers not in the cited facts: ${extra.join(", ")}`);
    const words = [...new Set(wordsOf(pub.text))];
    const missing = cited.every(comparable) ? words.filter((w) => !backed(w, text)) : [];
    if (missing.length * 3 > words.length) add(where, `这条里的 ${missing.join("、")} 在引用的事实里找不到`, `Words not in the cited facts: ${missing.join(", ")}`);
  }
  return issues;
}

/** What the education facts say of the user's current school, for the profile fields application forms ask for
 *  (QA P1-5: a chat-only user had facts about their school and an empty profile): the school as the fact names it,
 *  the degree level, and the major when the degree line states one. Null where the facts do not say. */
export function educationOf(facts: Fact[]): { school: string | null; degree: string | null; major: string | null } {
  const named = facts.filter((f) => f.kind === "education" && (f.content.org ?? f.section ?? "").trim());
  if (!named.length) return { school: null, degree: null, major: null };
  // a grade, a course or a lone graduation date has no degree to read
  const degrees = named.filter((f) => studyKind(f) === "degree"), edu = degrees.length ? degrees : named;
  const when = (f: Fact) => `${!f.content.end || PRESENT.test(f.content.end) ? "9999" : f.content.end} ${f.content.start ?? ""}`;
  const f = [...edu].sort((a, b) => when(b).localeCompare(when(a)))[0];
  const level = levelOf(f);
  return { school: (f.content.org ?? f.section ?? "").trim() || null, degree: level === "associate" ? "other" : level, major: majorOf(f) };
}

/** A model's answer with what constrained output now and then leaves behind taken off: closing characters at the
 *  very end of a string that nothing in the string opens ("...in Python.}", "...team.»"; QA 12/11, seen at the end
 *  of form answers). Only an unmatched "}", "]" or "»" at the end goes; `found` gets what was removed. It lives here,
 *  with the other pure helpers, so a plain Node test can load it. Nothing in the app calls it since the app stopped calling a model itself. */
export function cleanStrings<T>(v: T, found: string[] = []): T {
  if (typeof v === "string") {
    let s: string = v;
    for (;;) {
      const t = s.trimEnd();
      const last = t.slice(-1);
      const open = last === "}" ? "{" : last === "]" ? "[" : last === "»" ? "«" : "";
      if (!open || t.split(open).length >= t.split(last).length) break;
      found.push(last);
      s = t.slice(0, -1);
    }
    return (s === v ? v : s.trimEnd()) as T;
  }
  if (Array.isArray(v)) return v.map((x) => cleanStrings(x, found)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cleanStrings(x, found)])) as T;
  return v;
}

/** A resume that was kept. at: when it was written (the time of the last hand-in, not of a wording changed by hand), like Fact.updated_at. */
export type Kept = { mode: string; resume: Resume; issues: Issue[] | null; stale: boolean; at: string };

/** A line of a resume and what it rests on. key: components/bullets.ts bulletRows (a heading: "experience-0"). wheres: the names the check
 *  gives it. heads: titles, names and lists, parts: sentences; text: all of it. ids: the facts it cites, for a heading the ones of its own
 *  kind about the place. rests: those and the ones named with it; null: what it rested on cannot be told any more. under: the employer a
 *  bullet stands under. */
type Line = { key: string; wheres: string[]; heads: string[]; parts: string[]; text: string; ids: number[]; rests: (number | null)[]; under?: string };
export function linesOf(r: Resume, facts: Fact[]): Line[] {
  const out: Line[] = [];
  const add = (key: string, wheres: string[], heads: (string | null)[], parts: string[], ids: number[], rests: (number | null)[] = ids, under?: string) =>
    out.push({ key, wheres, heads: heads.filter((x) => x !== null), parts, text: [...heads, ...parts].filter(Boolean).join("\n"), ids, rests: rests.length ? rests : [null], ...(under ? { under } : {}) });
  const heading = (key: string, wheres: string[], heads: (string | null)[], kind: string, n: string, cited: number[]) => {
    const own = facts.filter((f) => f.kind === kind && (orgKey(f) === norm(n).trim() || near(orgKey(f), norm(n).trim()))).map((f) => f.id);
    add(key, wheres, heads, [], own.length ? own : cited, kind === "project" ? cited : [...cited, ...(own.length ? own : [null])]);
  };
  const bullets = (key: string, n: string, list: Bullet[]) => list.forEach((b, i) => add(`${key}-${i}`, [`${n} · ${b.heading}`], [b.heading], [b.text], b.fact_ids, b.fact_ids, key.startsWith("experience") ? n : undefined));
  r.experience.forEach((e, i) => { heading(`experience-${i}`, [`${e.org} · ${e.title}`, e.org], [e.org, e.title, e.location], "experience", e.org, e.fact_ids ?? []); bullets(`experience-${i}`, e.org, e.bullets); });
  r.projects.forEach((p, i) => { heading(`projects-${i}`, [p.name], [p.name], "project", p.name, p.fact_ids ?? p.bullets.flatMap((b) => b.fact_ids)); bullets(`projects-${i}`, p.name, p.bullets); });
  r.education.forEach((e, i) => heading(`education-${i}`, [e.school], [e.school, e.degree, e.location, ...e.details], "education", e.school, e.fact_ids));
  r.skills.forEach((g, i) => add(`skills-${i}`, [g.category], g.items, [], g.fact_ids));
  (r.publications ?? []).forEach((p, i) => add(`publications-${i}`, [`Publications · ${p.text.slice(0, 60)}`], [], [p.text], p.fact_ids));
  return out;
}

/** Said of a line, or an answer, that rests on a fact which says something else now. */
export const LOOK_AGAIN = { zh: "这条经历你改过，看看这句还对不对", en: "You changed this experience: check whether this line is still right" };

/** What does not hold in a resume that was kept, against the facts on file now (lib/feed.ts factsOnFile). One that was found right when it was
 *  written stays so line by line: only a line that rests on a fact the user really changed or took away since can stop matching. When the
 *  fact says something else now and does not say all of the line, the line is to be looked at by the user, whatever its words are (lib/corrected.mjs
 *  changesSince). A fact added changes nothing that is there, and neither does a check that was made stricter in the meantime. What the
 *  app only laid out (no_ai) nobody has reviewed: all of it is checked each time. */
export function issuesNow(kept: Kept, onFile: Fact[], who?: Who | null, opts: { skillsIn?: (s: string) => string[] } = {}): Issue[] {
  const then = kept.issues ?? [], whole = then.filter((x) => !x.where), found = new Set(then.map((x) => x.where));
  const ids = new Set(onFile.map((f) => f.id)), now = asCorrected(onFile), r = asKept(kept.resume, now, who), lines = linesOf(r, now);
  const agent = kept.mode === "agent", held = new Map((r.held ?? []).map((h) => [h.text, h.facts]));
  if (agent && !kept.stale && whole.length === then.length && !held.size && !lines.some((l) => l.rests.some((id) => id !== null && !ids.has(id)))) return then;
  const since = changesSince(onFile, kept.at, r.read), key = (x: Issue) => `${x.where}\n${x.problem.en}`;
  const all = check(r, now, who, opts);
  // what is wrong also without the facts added since: for a line that rests on a changed one, whatever is said of it now
  const without = since.older.length === now.length ? all : check(r, since.older, who, opts), stays = new Set(without.flatMap((x) => [x.where, key(x)]));
  const before = agent ? new Set(check(r, since.then, who, opts).map(key)) : new Set<string>();
  const touched = (where: string) => {
    const here = lines.filter((l) => l.wheres.includes(where));
    return found.has(where) || !here.length || here.some((l) => l.rests.some((id) => id === null || since.touched(id, held.get(l.text))));
  };
  const wrong = all.filter((x) => (touched(x.where) ? stays.has(x.where) : stays.has(key(x)) && !before.has(key(x))));
  const looks = lines.flatMap((l) => { const look = since.review(l.parts, l.ids, held.get(l.text), { heads: l.heads, under: l.under }); return look ? [{ l, look }] : []; });
  // what the check refuses is not the user's to call right: such a line is changed, or written again
  return [...wrong.map((x) => { const at = looks.find(({ l }) => l.wheres.includes(x.where)); return at ? { ...x, now: at.look.now } : x; }),
    ...looks.filter(({ l }) => !wrong.some((x) => l.wheres.includes(x.where))).map(({ l, look }): Issue => ({ where: l.wheres[0], problem: LOOK_AGAIN, now: look.now, confirm: `${l.key}:${look.mark}`, line: l.key, said: l.text.replace(/\n/g, l.parts.length ? ": " : ", ") })),
    ...whole];
}

/** The resume with these lines (Line text) held to what their facts say now; what is kept of lines that are not there any more goes. */
export function heldTo(r: Resume, onFile: Fact[], texts: string[]): Resume {
  const lines = linesOf(r, asCorrected(onFile)), since = changesSince(onFile, moment());
  const held = lines.flatMap((l) => { const h = texts.includes(l.text) ? { text: l.text, facts: since.told(l.ids) } : r.held?.find((x) => x.text === l.text); return h ? [h] : []; });
  return { ...r, held };
}
/** The user calls a line still right, by the mark it has in issuesNow (Issue confirm). null: no line has that mark (any more). */
export function stillRight(kept: Kept, onFile: Fact[], who: Who | null | undefined, opts: { skillsIn?: (s: string) => string[] }, confirm: string): Resume | null {
  const x = issuesNow(kept, onFile, who, opts).find((i) => !!i.confirm && i.confirm === confirm);
  const r = asStored(kept.resume), l = x && linesOf(r, asCorrected(onFile)).find((y) => y.key === x.line);
  if (!l) return null;
  const was = r.held?.find((h) => h.text === l.text)?.facts ?? null, next = heldTo(r, onFile, [l.text]);
  return { ...next, held: next.held!.map((h) => (h.text === l.text ? { ...h, by: confirm, was } : h)) };
}
/** The marks of the lines the user called right. */
export const agreedTo = (r: Resume) => (r.held ?? []).flatMap((h) => (h.by ? [h.by] : []));
/** The user takes that back: what was kept of the line before it counts again. null: it is not there (any more). */
export function takenBack(r: Resume, by: string): Resume | null {
  if (!by || !agreedTo(r).includes(by)) return null;
  return { ...r, held: r.held!.flatMap((h) => (h.by !== by ? [h] : h.was ? [{ text: h.text, facts: h.was }] : [])) };
}

/** What the app makes without the user's AI: the facts as written, grouped the way a resume is. Never shown as AI output. */
/** Where a job's resume starts before anyone tailors it to the posting: the base resume the user's AI wrote, when it still passes the fact check against today's facts; otherwise the facts as written. A base
 *  that a later fact change made wrong is never carried into a job: the plain resume is used instead. */
export function startingResume(base: (Resume & { mode?: string }) | null | undefined, facts: Fact[], who?: Who | null): Resume {
  const b = writtenBase(base, facts, who);
  return b && !b.problems.length ? b.resume : filledIn(plainResume(facts), facts, who);
}

function writtenBase(base: (Resume & { mode?: string }) | null | undefined, facts: Fact[], who?: Who | null) {
  if (!base || (base.mode !== "agent" && base.mode !== "ai")) return null;
  const { education, experience, projects, skills, publications } = asKept(structuredClone(base), facts, who);
  const resume = tidy({ education, experience, projects, skills, ...(publications ? { publications } : {}) }, facts, who);
  return { resume, problems: check(resume, facts, who) };
}

/** What the facts as written cannot put on a resume because nobody said where it belongs (lib/fact-groups.ts): said to the user, never guessed. */
export function notPlaced(facts: Fact[]): { zh: string; en: string } | null {
  const n = arrange(facts).loose.reduce((k, l) => k + l.facts.length, 0);
  return n ? { zh: `有 ${n} 条成果或成绩不知道属于哪一段经历，没有印在这份简历上。到「我的档案」的「事实」里选好放到哪一段，再重新生成。`,
    en: `${n} ${n === 1 ? "accomplishment or grade is" : "accomplishments or grades are"} not under any experience, so ${n === 1 ? "it is" : "they are"} not on this resume. Choose where under Facts in your profile, then rebuild.` } : null;
}

export function plainResume(facts: Fact[]): Resume {
  // what was done stands under the one place it was done at: two jobs at one company do not both print it
  const { under } = arrange(facts), at = (f: Fact) => under.get(f.id) ?? [];
  // a degree told in two facts that contradict each other in nothing prints once
  const twice = sameStudies(facts).filter(([a, b]) => !Object.keys(studyDiff(a, b).differ).length);
  const edu = facts.filter((f) => f.kind === "education" && studyKind(f) !== "detail" && !twice.some(([, b]) => b.id === f.id)).map((f) => {
    const all = [f, ...twice.filter(([a]) => a.id === f.id).map(([, b]) => b)];
    const first = (k: "role" | "start" | "end") => all.map((x) => studyValue(x, k)).find(Boolean) ?? null;
    return { f, ids: all.map((x) => x.id), role: first("role") ?? f.content.role ?? "", start: first("start"), end: first("end"), said: all.map((x) => x.content.statement).join(" "), parts: all.flatMap(at) };
  });
  const exp = facts.filter((f) => f.kind === "experience");
  const proj = facts.filter((f) => f.kind === "project");
  const skills = facts.filter((f) => f.kind === "skill");
  const langs = facts.filter((f) => f.kind === "language");
  const papers = facts.filter((f) => f.kind === "publication");   // papers, posters, patents: the Publications section, one line each, as the user said it
  const bullet = (f: Fact): Bullet => ({ heading: (f.content.role || f.kind).slice(0, 40), text: f.content.statement, fact_ids: [f.id] });
  return {
    education: edu.map(({ f, ids, role, start, end, said, parts }) => ({ school: f.content.org ?? f.section ?? "", degree: role, location: null,
      start: usDate(start), end: endAsTold(end, said, role) ?? (degreeAhead(said, role).word ? "Present" : null),
      details: parts.slice(0, 4).map((x) => x.content.statement), fact_ids: [...ids, ...parts.slice(0, 4).map((x) => x.id)] })),
    experience: exp.map((f) => ({
      org: f.content.org ?? f.section ?? "", title: f.content.role ?? "", location: null, start: usDate(f.content.start), end: usDate(f.content.end),
      fact_ids: [f.id],
      bullets: at(f).slice(0, 4).map(bullet),
    })),
    projects: proj.map((f) => ({ name: f.content.org ?? f.section ?? f.content.role ?? "Project", start: usDate(f.content.start),
      end: usDate(f.content.end), link: null, fact_ids: [f.id], bullets: [f, ...at(f).slice(0, 3)].map(bullet) })),
    skills: [
      ...(skills.length ? [{ category: "Skills", items: skills.map((f) => f.content.statement.replace(/^skills?:\s*/i, "")), fact_ids: skills.map((f) => f.id) }] : []),
      ...(langs.length ? [{ category: "Languages", items: langs.map((f) => f.content.statement), fact_ids: langs.map((f) => f.id) }] : []),
    ],
    ...(papers.length ? { publications: papers.map((f) => ({ text: f.content.statement, fact_ids: [f.id] })) } : {}),
  };
}
