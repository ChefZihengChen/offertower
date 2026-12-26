// Which fact belongs to which: what was done under the job, project or school it was done at, degrees told twice, degrees without
// their dates. Worked out each time from the facts as they are; only what the user decided is kept with a fact (content.under,
// content.apart, content.no_dates). Shared by the profile page, the plain resume (lib/resume.ts) and the door for the user's AI, so the
// three always say the same. What cannot be told is said to be unclear: nothing here guesses. No imports but types.
import type { Fact } from "./types";

type Told = Pick<Fact, "kind" | "section" | "content">;
const flat = (s: string | null | undefined) => (s ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const orgOf = (f: Told) => (f.content.org ?? f.section ?? "").trim();
/** One name whatever its case, spaces and punctuation, as the interview has it (lib/interview.ts). "": none. */
export const orgKey = (f: Told) => flat(orgOf(f));

// ---------------------------------------------------------------------------------------------------- degrees

const LEVELS: [string, RegExp][] = [
  ["phd", /\bph\.?\s?d\b|\bdoctor(ate|al)?\b|博士/],
  ["master", /\bmasters?\b|\bm\.?\s?(s|a|sc|eng|ba|fa|ph|pa)\b|\bms[a-z]{1,2}\b|硕士|研究生/],
  ["bachelor", /\bbachelors?\b|\bb\.?\s?(s|a|sc|eng|ba|fa)\b|本科|学士/],
  ["associate", /\bassociate('s)? (degree|of|in)\b|大专|专科|副学士/],
];
/** The degree levels a text in lower case names. */
export const levelsIn = (s: string) => LEVELS.filter(([, re]) => re.test(s)).map(([k]) => k);
const low = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[‘’]/g, "'");

/** The degree level of an education fact: its own title first, then its sentence. */
export const levelOf = (f: Told): string | null => levelsIn(low(f.content.role))[0] ?? levelsIn(low(`${f.content.statement} ${f.content.en ?? ""}`))[0] ?? null;

const NOT_LATIN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** The major an education fact states in its title, or null. */
export function majorOf(f: Told): string | null {
  // (a minor is not the major: "B.A. in Communication, minor in Spanish")
  const line = (f.content.role ?? "").replace(/[（(].*?[)）]/g, " ").replace(/[\s,;，；、]*(?:(?:and|with|&)\s+)?(?:an?\s+)?\bminor(?:ing|ed)?\b.*$|[\s,;，；、]*(?:并|兼)?辅修.*$/i, "").trim();
  let major = "";
  const after = /\b(?:in|of)\s+(?!(?:science|arts|engineering|philosophy|business administration)\b)([^,;]+)$/i.exec(line);
  if (/\sin\s/i.test(line)) major = line.slice(line.toLowerCase().lastIndexOf(" in ") + 4).split(/[,;]/)[0];
  else if (NOT_LATIN.test(line)) major = line.replace(/硕士研究生|博士研究生|硕士|博士|本科|学士|研究生|学位|专业|在读|理学|工学|文学/g, "");
  else if (after) major = after[1];
  else {
    const rest = line.replace(/^(b\.?s\.?c?|b\.?a|m\.?s\.?c?|m\.?a|m\.?eng|b\.?eng|ph\.?d|bachelor'?s?|master'?s?|doctorate)\b\.?[\s,:-]*(of (science|arts|engineering|philosophy)\b)?[\s,:-]*(degree\b)?[\s,:-]*/i, "");
    if (rest !== line) major = rest;
    // "studying Computer Science" with no degree named: the role is the subject itself
    else if (line && !levelOf(f) && /\b(study|studying|studies|studied|major|majoring|majored)\b|专业|主修/.test(low(`${f.content.statement} ${f.content.en ?? ""}`))) major = line;
  }
  major = major.trim().replace(/[.。]$/, "");
  return major.length >= 2 && major.length <= 80 ? major : null;
}

// What stands under a degree and is not one: grades, courses, honours, a thesis, a minor.
const DETAIL = /\bgpa\b|grade point|\bcourse(?:work|s)?\b|dean'?s list|\bhonou?rs?\b|cum laude|scholarship|\bthesis\b|dissertation|\bminor\b|\branked\b|绩点|均分|课程|荣誉|奖学金|毕业论文|毕业设计|排名|辅修/;
// a title that says only when: "Graduation date", "预计毕业时间"
const WHEN_TITLE = /^(?:expected |anticipated )?(?:graduat\w*|completion|end|start)(?: (?:date|time|month|year|update))?$|^(?:预计|预期)?(?:毕业|入学|开始|结束)(?:时间|日期|年月|年份)?$/;
const OTHER_STUDY = /certificat|exchange|bootcamp|summer school|证书|交换|暑校/;

/** What an education fact is: a degree (or another course of study), only a date at a school, or something that belongs under a degree. */
export function studyKind(f: Told): "degree" | "date" | "detail" {
  const c = f.content, role = low(c.role).trim(), said = low(`${c.statement} ${c.en ?? ""}`), dated = !!(c.start || c.end);
  if (levelsIn(role).length) return /(?:coursework|courses|gpa|thesis|dissertation|honou?rs|课程|绩点|论文)$/.test(role) ? "detail" : "degree";
  if (DETAIL.test(role)) return "detail";
  if (levelsIn(said).length && (dated || !DETAIL.test(said)) && !(role && WHEN_TITLE.test(role))) return "degree";
  if (dated && (!role || WHEN_TITLE.test(role)) && !OTHER_STUDY.test(said)) return "date";
  if (!role && DETAIL.test(said)) return "detail";
  return "degree";
}
const isStudy = (f: Told) => f.kind === "education" && studyKind(f) !== "detail";

const PRESENT = /present|now|current|至今|现在|目前/i;
type Dated = { start?: string | null; end?: string | null };
const from = (x: Dated) => (x.start || "0000").slice(0, 7);
const until = (x: Dated) => (!x.end || PRESENT.test(x.end) ? "9999" : `${x.end.slice(0, 7)}~`);
const whole = (x: Dated) => !!x.start && !!x.end;

const sameMajor = (a: string, b: string) => {
  const [x, y] = [flat(a), flat(b)], short = (s: string) => flat(s.split(/[\s-]+/).filter((w) => !/^(?:and|of|the|&)$/i.test(w)).map((w) => w[0]).join(""));
  return x === y || x.includes(y) || y.includes(x) || short(a) === y || short(b) === x;
};

/** Do two education facts tell of one course of study? The school is the same, and so is the degree level, or one of them gives only a
 *  date. Two majors, or two whole periods apart from each other, are two. */
export function sameStudy(a: Told, b: Told): boolean {
  if (!isStudy(a) || !isStudy(b) || !orgKey(a)) return false;
  const names = (f: Told) => [orgOf(f), f.content.org_orig].map(flat).filter(Boolean);
  if (!names(a).some((n) => names(b).includes(n))) return false;
  if (whole(a.content) && whole(b.content) && (from(a.content) > until(b.content) || from(b.content) > until(a.content))) return false;
  if (studyKind(a) === "date" || studyKind(b) === "date") return true;
  const [la, lb] = [levelOf(a), levelOf(b)], [ma, mb] = [majorOf(a), majorOf(b)];
  if (la && lb) return la === lb && (!ma || !mb || sameMajor(ma, mb));
  if (ma && mb) return sameMajor(ma, mb);
  return !!flat(a.content.role) && flat(a.content.role) === flat(b.content.role);
}

export const STUDY_FIELDS = ["role", "start", "end"] as const;
export type StudyField = (typeof STUDY_FIELDS)[number];
/** The value of a field, without a title that says only "graduation date". */
export const studyValue = (f: Told, k: StudyField): string | null => (k === "role" && WHEN_TITLE.test(low(f.content.role).trim()) ? null : f.content[k]?.trim() || null);
/** What the second fact has that the first has not (more), and where both have something else (differ). */
export function studyDiff(a: Told, b: Told) {
  const more: Partial<Record<StudyField, string>> = {}, differ: Partial<Record<StudyField, [string, string]>> = {};
  for (const k of STUDY_FIELDS) {
    const x = studyValue(a, k), y = studyValue(b, k);
    if (y && !x) more[k] = y;
    else if (x && y && flat(x) !== flat(y)) differ[k] = [x, y];
  }
  return { more, differ };
}

const apart = (a: Fact, b: Fact) => !!a.content.apart?.includes(b.id) || !!b.content.apart?.includes(a.id);
/** The pairs of education facts that look like one degree told twice, the one that would stay (the lower number) first. A fact is in one
 *  pair at a time: after a merge the next pair shows. */
export function sameStudies(facts: Fact[]): [Fact, Fact][] {
  const edu = facts.filter(isStudy).sort((a, b) => a.id - b.id), out: [Fact, Fact][] = [], used = new Set<number>();
  for (let i = 0; i < edu.length; i++) for (let j = i + 1; j < edu.length; j++) {
    const a = edu[i], b = edu[j];
    if (used.has(a.id) || used.has(b.id) || apart(a, b) || !sameStudy(a, b)) continue;
    // a lone date at a school with two degrees: which one it is of cannot be told, so no merge is offered
    const lone = studyKind(a) === "date" ? a : studyKind(b) === "date" ? b : null;
    if (lone && edu.filter((x) => x !== lone && studyKind(x) === "degree" && sameStudy(x, lone)).length > 1) continue;
    out.push([a, b]);
    used.add(a.id).add(b.id);
  }
  return out;
}

/** The year of a date that gives no month ("2025", "2025年", "Expected 2027"), else null. */
export const yearOnly = (s: string | null | undefined): string | null =>
  /^\s*(?:(?:expected|anticipated|预计)\s*)?((?:19|20)\d\d)\s*(?:年|\((?:expected|anticipated)\))?\s*$/i.exec(s ?? "")?.[1] ?? null;

/** The dates a degree lacks, wholly or only the month, and those a job lacks wholly (its year alone is fine), unless the user said to leave
 *  them as they are. Another kind of fact, and what stands under a degree: none. Whether a month is on file somewhere else is lib/resume.ts datesLacking. */
export function missingDates(f: Told): ("start" | "end")[] {
  const job = f.kind === "experience" && !!f.content.org?.trim();
  if (!isStudy(f) && !job) return [];
  return (["start", "end"] as const).filter((k) => (!f.content[k]?.trim() || (!job && !!yearOnly(f.content[k]))) && !f.content.no_dates?.includes(k));
}

/** The education facts that tell of the course of study these facts tell of: they, and every other fact that is the same study
 *  (sameStudy). A lone date that could be of another degree as well is left out. null: more than one course of study is among them, so
 *  whose date is whose cannot be told. */
export function studyAround(anchors: Fact[], facts: Fact[]): Fact[] | null {
  const mine = anchors.filter(isStudy), ids = new Set(mine.map((f) => f.id)), degrees = facts.filter((f) => isStudy(f) && studyKind(f) === "degree");
  const more = facts.filter((x) => !ids.has(x.id) && mine.some((a) => !apart(a, x) && sameStudy(a, x))
    && !(studyKind(x) === "date" && degrees.some((d) => !ids.has(d.id) && sameStudy(d, x) && !mine.every((a) => studyKind(a) !== "degree" || sameStudy(a, d)))));
  const all = [...mine, ...more], of = all.filter((f) => studyKind(f) === "degree");
  return of.every((a) => of.every((b) => a === b || sameStudy(a, b))) ? all : null;
}

// ---------------------------------------------------------------------------------------------------- what was done where

const PLACES = ["experience", "project", "education"];
/** A fact others can stand under: a job, a project, a degree. */
export const isPlace = (f: Told) => PLACES.includes(f.kind) && (f.kind !== "education" || isStudy(f));
/** A fact that stands under another: what was done somewhere, and the grades and courses of a degree. */
export const isPart = (f: Told) => f.kind === "accomplishment" || (f.kind === "education" && !isStudy(f));

/** where: the fact it stands under. Otherwise the ones it may belong to, when it names their place (which: one of several); none: it names
 *  no place that is on file. */
export type Home = { at: number } | { at: null; why: "which"; of: number[] } | { at: null; why: "none"; of: [] };

const samePost = (a: Fact, b: Fact) => {
  const [x, y] = [flat(a.content.role), flat(b.content.role)];
  return (!x || !y || x === y) && (["start", "end"] as const).every((k) => !a.content[k] || !b.content[k] || a.content[k] === b.content[k]);
};

/** Where a fact stands: where the user put it; else the only place of that name; else the one of them its own dates fall in. */
export function homeOf(f: Fact, facts: Fact[]): Home {
  const places = facts.filter((x) => x.id !== f.id && isPlace(x));
  if (f.content.under && places.some((p) => p.id === f.content.under)) return { at: f.content.under };
  const key = orgKey(f);
  if (!key) return { at: null, why: "none", of: [] };
  // a grade or a course is of a school; what was done is looked for among the jobs first, then the projects, then the schools
  const here = (f.kind === "education" ? ["education"] : PLACES).map((k) => places.filter((p) => p.kind === k && orgKey(p) === key)).find((l) => l.length) ?? [];
  if (!here.length) return { at: null, why: "none", of: [] };
  // two facts about one position are one place: the one that says more of it
  if (here.every((p) => here.every((o) => samePost(p, o)))) {
    const says = (p: Fact) => [p.content.role, p.content.start, p.content.end].filter(Boolean).length;
    return { at: [...here].sort((a, b) => says(b) - says(a) || a.id - b.id)[0].id };
  }
  const c = f.content;
  if (f.kind === "education") {
    const level = levelsIn(low(`${c.role ?? ""} ${c.statement} ${c.en ?? ""}`)), of = here.filter((p) => { const l = levelOf(p); return !!l && level.includes(l); });
    if (level.length === 1 && of.length === 1) return { at: of[0].id };
  }
  if (c.start || c.end) {
    const [a, b] = [from({ start: c.start ?? c.end }), until({ end: c.end ?? c.start })];
    const inside = here.filter((p) => p.content.start && a >= from(p.content) && b <= until(p.content));
    // a place without its dates might hold it too: then it cannot be told
    if (inside.length === 1 && here.every((p) => p.content.start)) return { at: inside[0].id };
  }
  return { at: null, why: "which", of: here.map((p) => p.id) };
}

export type Loose = { org: string; why: "which" | "none"; of: number[]; facts: Fact[] };
/** Every place with what stands under it, and what stands nowhere (one entry for each name). Every accomplishment and every detail of a
 *  degree is in one of the two, once. */
export function arrange(facts: Fact[]): { under: Map<number, Fact[]>; loose: Loose[] } {
  const under = new Map<number, Fact[]>(), loose = new Map<string, Loose>();
  for (const f of facts.filter(isPart)) {
    const h = homeOf(f, facts);
    if (h.at !== null) { under.set(h.at, [...(under.get(h.at) ?? []), f]); continue; }
    const k = h.why === "none" ? `none:${f.kind === "education"}` : `which:${f.kind === "education"}:${orgKey(f)}`;
    const l = loose.get(k) ?? { org: h.why === "none" ? "" : orgOf(f), why: h.why, of: h.of, facts: [] };
    l.facts.push(f);
    loose.set(k, l);
  }
  return { under, loose: [...loose.values()] };
}
