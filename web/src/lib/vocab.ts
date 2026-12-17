// The skill and major lists shared with the pipeline (shared/vocab.json), and the same matching rule as
// pipeline/rough.py: an alias counts on word boundaries that also work for names with symbols (C++, A/B Testing).
import vocab from "../../../shared/vocab.json";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const alias = (a: string) => `(?<![a-z0-9])${esc(a)}(?![a-z0-9])`;

const SKILLS = vocab.skills.map((s) => ({ name: s.name, re: new RegExp(s.aliases.map(alias).join("|"), "i") }));
export const MAJORS: string[] = vocab.majors;

/** Skill names from the shared list that appear in a text. */
export function skillsIn(text: string): string[] {
  const out: string[] = [];
  for (const s of SKILLS) if (s.re.test(text)) out.push(s.name);
  return out;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** A major the job names and the user's major are the same field (either contains the other, ignoring case). */
export function sameMajor(a: string, b: string) {
  const x = norm(a), y = norm(b);
  return !!x && !!y && (x.includes(y) || y.includes(x));
}

/** How a major the job names stands to the user's: "same" only when they are the same words (so a card may say the
 *  posting names it), "related" when one contains the other ("Business" and "Business Analytics"), else null. */
export function majorMatch(jobMajor: string, mine: string): "same" | "related" | null {
  const x = norm(jobMajor), y = norm(mine);
  if (!x || !y) return null;
  return x === y ? "same" : x.includes(y) || y.includes(x) ? "related" : null;
}

// ---------------------------------------------------------------- search words
// The library is in English. A search may be typed in Chinese: shared/vocab.json "search_zh" maps Chinese job words to
// the English words job titles use, and, where there is one, to the job's function or level. The page builds its query
// from the plan below and holds no word list of its own.
type ZhEntry = { zh: string[]; en: string[]; function?: string; level?: string };
const ENTRIES: ZhEntry[] = (vocab as unknown as { search_zh?: ZhEntry[] }).search_zh ?? [];
const ZH: { key: string; e: ZhEntry }[] = ENTRIES.flatMap((e) => e.zh.map((key) => ({ key, e }))).sort((a, b) => b.key.length - a.key.length);
const CJK = /[㐀-鿿]/;
// The same list read from the English side, so that "finance intern" and "金融实习" are one search. A word that is in
// two entries belongs to the first.
const plain = (s: string) => s.toLowerCase().replace(/[-\s]+/g, " ").trim();
const EN = new Map<string, ZhEntry>();
for (const e of ENTRIES) for (const w of e.en) if (!EN.has(plain(w))) EN.set(plain(w), e);
const EN_WORDS = Math.max(1, ...[...EN.keys()].map((k) => k.split(" ").length));
const enEntry = (phrase: string) => EN.get(plain(phrase)) ?? EN.get(plain(phrase).replace(/s$/, ""));

/** One part of a search. A word of the list: the job must have any of `terms` as whole words in its title,
 *  or be in `fn`, or be of `level`. Anything else is `literal`: terms[0] as typed, anywhere in the title.
 *  (The company is searched by its own box: match.ts companyMatch.) */
export type SearchGroup = { terms: string[]; fn?: string; level?: string; literal?: boolean };
const group = (e: ZhEntry): SearchGroup => ({ terms: e.en, fn: e.function, level: e.level });

/** A typed search as groups that must all hold. "金融实习" and "finance intern" both become
 *  [finance | financial | function finance_accounting] and [intern | internship | co-op | an internship by type].
 *  A word the list does not know, in either language, stays as typed (a tool name, say); unknown Chinese therefore
 *  finds nothing rather than something else. */
export function searchPlan(query: string): SearchGroup[] {
  const out: SearchGroup[] = [];
  const text = query.trim().slice(0, 100);
  let i = 0, latin = "", unknown = "";
  const flush = () => {
    const words = latin.split(/[\s,，、;；/]+/).filter(Boolean);
    for (let a = 0; a < words.length;) {
      // the longest run of words that is a phrase of the list ("data analyst", "new grad"), else the word alone
      let n = Math.min(EN_WORDS, words.length - a);
      let hit: ZhEntry | undefined;
      while (n > 0 && !(hit = enEntry(words.slice(a, a + n).join(" ")))) n--;
      if (hit) { out.push(group(hit)); a += n; } else { out.push({ terms: [words[a]], literal: true }); a++; }
    }
    if (unknown) out.push({ terms: [unknown], literal: true });
    latin = ""; unknown = "";
  };
  while (i < text.length) {
    const hit = CJK.test(text[i]) ? ZH.find((z) => text.startsWith(z.key, i)) : undefined;
    if (hit) {
      flush();
      out.push(group(hit.e));
      i += hit.key.length;
    } else if (CJK.test(text[i])) {
      if (latin) flush();
      unknown += text[i++];
    } else {
      if (unknown) flush();
      latin += text[i++];
    }
  }
  flush();
  return out.slice(0, 8);
}

/** The English words of a group as one Postgres regular expression (for "~*"): whole words only, so "intern" does not
 *  find "International" and "ai" does not find "trainee". A word longer than three letters may carry a plural s. */
export function wordsPattern(terms: string[]) {
  const one = (w: string) => esc(w.toLowerCase()).replace(/[\s-]+/g, "[ -]?") + (w.length > 3 ? "(s|es)?" : "");
  return `\\y(${terms.map(one).join("|")})\\y`;
}
