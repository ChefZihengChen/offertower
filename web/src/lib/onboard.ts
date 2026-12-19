import "server-only";
import { json, one, q } from "./db";
import { getFacts } from "./feed";
import { MAX_FACTS, quoted } from "./required";
import { educationOf, notLatin } from "./resume";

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

/** Save new facts, never past MAX_FACTS for the user: the count and the insert are one statement. Returns how many
 *  were saved (fewer than given when the profile is full). Then the profile's school, degree and major are filled
 *  from the education facts where they are still empty (QA P1-5: forms ask for them, and a user who only talked
 *  to their AI had none); one statement, and what the user typed themselves is never replaced. */
async function saveFacts(userId: string, turnId: number, given: NewFact[]) {
  if (!given.length) return 0;
  const facts = given.map(stored);
  const n = await insertFacts(userId, turnId, facts);
  if (n && facts.some((f) => f.kind === "education")) {
    const e = educationOf(await getFacts(userId));
    await q(`update profiles set school = coalesce(nullif(trim(school), ''), $2), degree = coalesce(nullif(trim(degree), ''), $3),
                    major = coalesce(nullif(trim(major), ''), $4), updated_at = now()
              where user_id = $1 and (coalesce(trim(school), '') = '' or coalesce(trim(degree), '') = '' or coalesce(trim(major), '') = '')`,
      [userId, e.school, e.degree, e.major]);
  }
  return n;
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
  return rows.length;
}

export async function history(userId: string) {
  return q<{ id: number; role: string; kind: string; content: string }>(
    "select id::int, role, kind, content from onboarding_turns where user_id = $1 order by id", [userId]);
}

/** Facts drafted by the user's own AI (lib/agent.ts) from what the user gave it: their old resume or their answers,
 *  sent along as `source`. A fact is kept only when its quote is in that text. The source
 *  is kept as a turn, like a pasted resume. Returns how many were saved and which were not. */
export async function saveSourcedFacts(userId: string, source: string, given: NewFact[]) {
  const kept = given.filter((f) => quoted(f.quote, source));
  const dropped = given.filter((f) => !quoted(f.quote, source));
  let added = 0;
  if (kept.length) {
    const turn = await one<{ id: number }>(
      "insert into onboarding_turns (user_id, role, kind, content) values ($1, 'user', 'resume', $2) returning id::int", [userId, source.slice(0, 20000)]);
    added = await saveFacts(userId, turn!.id, kept);
  }
  return { added, full: added < kept.length, dropped };
}

