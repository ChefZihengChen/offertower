import "server-only";
import { json, one, q } from "./db";
import { getFacts } from "./feed";
import { MAX_FACTS, quoted } from "./required";
import { sameStudy, studyDiff, studyKind } from "./fact-groups";
import { educationOf, notLatin } from "./resume";
import type { Fact } from "./types";

// Facts from onboarding (PRD F2, F3): what the user's own AI drafts from their old resume or from their answers
// (lib/agent.ts) is saved here, each fact with where it came from: the turn, and the sentence it was read from. The
// required answers (sponsorship, status, graduation, directions, places) come from the form on the page, not from here.

export type NewFact = { kind: string; org: string | null; role: string | null; start: string | null; end: string | null; statement: string; numbers: string[]; quote: string | null;
                 en?: string | null; org_orig?: string | null; role_orig?: string | null; category?: string | null };

/** A new fact as it is stored: no English rendering of what is already English, no "original" that is the same. */
function stored(f: NewFact): NewFact {
  const same = (a?: string | null, b?: string | null) => (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();
  const en = (f.en ?? "").trim();
  return { ...f, en: en && notLatin(`${f.statement} ${f.org ?? ""} ${f.role ?? ""} ${f.org_orig ?? ""} ${f.role_orig ?? ""}`) && !same(en, f.statement) ? en : null,
    org_orig: f.org_orig?.trim() && !same(f.org_orig, f.org) ? f.org_orig.trim() : null,
    role_orig: f.role_orig?.trim() && !same(f.role_orig, f.role) ? f.role_orig.trim() : null };
}

/** Save new facts, never past MAX_FACTS for the user: the count and the insert are one statement. Returns the numbers of the ones
 *  that were saved, in order (fewer than given when the profile is full). Then the profile's school, degree and major are filled
 *  from the education facts where they are still empty (QA P1-5: forms ask for them, and a user who only talked
 *  to their AI had none); one statement, and what the user typed themselves is never replaced. */
async function saveFacts(userId: string, turnId: number, given: NewFact[]) {
  if (!given.length) return [];
  const facts = given.map(stored);
  const ids = await insertFacts(userId, turnId, facts);
  if (ids.length && facts.some((f) => f.kind === "education")) {
    const e = educationOf(await getFacts(userId));
    await q(`update profiles set school = coalesce(nullif(trim(school), ''), $2), degree = coalesce(nullif(trim(degree), ''), $3),
                    major = coalesce(nullif(trim(major), ''), $4), updated_at = now()
              where user_id = $1 and (coalesce(trim(school), '') = '' or coalesce(trim(degree), '') = '' or coalesce(trim(major), '') = '')`,
      [userId, e.school, e.degree, e.major]);
  }
  return ids;
}
async function insertFacts(userId: string, turnId: number, facts: NewFact[]) {
  const rows = await q<{ id: number }>(
    `insert into facts (user_id, kind, section, content, source_turn)
     select $1::uuid, f->>'kind', f->>'org', f, $3::bigint
       from jsonb_array_elements($2::jsonb) with ordinality as t(f, n)
      where n <= $4::int - (select count(*) from facts where user_id = $1::uuid)
      order by n
     returning id::int`,
    [userId, json(facts), turnId, MAX_FACTS]);
  return rows.map((r) => r.id).sort((a, b) => a - b);
}

export async function history(userId: string) {
  return q<{ id: number; role: string; kind: string; content: string }>(
    "select id::int, role, kind, content from onboarding_turns where user_id = $1 order by id", [userId]);
}

/** Facts drafted by the user's own AI (lib/agent.ts) from what the user gave it: their old resume or their answers,
 *  sent along as `source`. A fact is kept only when its quote is in that text. The source
 *  is kept as a turn, like a pasted resume. A degree that is on file already (or came a moment before in the same list) is not
 *  saved a second time: "I graduate in December 2026" is a date of that degree, not another one. `same` says which fact has it, what
 *  the new one says more (more) and where the two contradict each other (differ). Returns how many were saved and which were not. */
export async function saveSourcedFacts(userId: string, source: string, given: NewFact[]) {
  const asFact = (f: NewFact, id: number): Fact => ({ id, kind: f.kind, section: f.org, content: f, source_turn: null, confirmed: false });
  // a lone graduation date after the degrees, whichever came first in the list: it goes with one of them
  const lone = (f: NewFact) => Number(f.kind === "education" && studyKind(asFact(f, 0)) === "date");
  const sourced = given.filter((f) => quoted(f.quote, source)).sort((a, b) => lone(a) - lone(b));
  const dropped = given.filter((f) => !quoted(f.quote, source));
  // the ones of this list get their numbers when they are saved: until then their place in it, below zero
  const known = sourced.some((f) => f.kind === "education") ? await getFacts(userId) : [];
  const kept: NewFact[] = [], twice: { fact: NewFact; of: Fact }[] = [];
  for (const f of sourced) {
    const x = asFact(f, -1 - kept.length), of = f.kind === "education" ? known.find((k) => sameStudy(k, x)) : undefined;
    if (of) twice.push({ fact: f, of });
    else { known.push(x); kept.push(f); }
  }
  let ids: number[] = [];
  if (kept.length) {
    const turn = await one<{ id: number }>(
      "insert into onboarding_turns (user_id, role, kind, content) values ($1, 'user', 'resume', $2) returning id::int", [userId, source.slice(0, 20000)]);
    ids = await saveFacts(userId, turn!.id, kept);
  }
  const same = twice.map(({ fact, of }) => ({ fact, id: of.id > 0 ? of.id : ids[-1 - of.id] ?? null, ...studyDiff(of, asFact(fact, 0)) }))
    .filter((s): s is typeof s & { id: number } => s.id !== null);   // null: the profile was full before the first of the two was saved ("full" says so)
  return { added: ids.length, full: ids.length < kept.length, dropped, same };
}

