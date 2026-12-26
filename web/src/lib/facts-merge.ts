import "server-only";
import { json, one, q, tx } from "./db";
import { factsOnFile, stamp } from "./feed";
import { sameStudy, STUDY_FIELDS, studyDiff, studyValue, type StudyField } from "./fact-groups";
import { MAX_FACTS } from "./required";
import { asCorrected, notLatin } from "./resume";
import type { Fact } from "./types";

// One degree told in two facts, made one, and taken back (the profile page only). The fact with the lower number stays: what it lacks
// comes from the other one, and where both say something and it is not the same the user chooses (409 merge_conflict with both values);
// nothing is chosen or worked out for them. The sentences and the words they were read from are all kept. Both rows stay on file as they
// were (content.merged) until the merged fact is changed, so Undo puts back exactly those, numbers and times included.

type Out = { status: number; body: Record<string, unknown> };
const out = (status: number, body: Record<string, unknown>): Out => ({ status, body });
const no = (error: string, status = 409, more = {}) => out(status, { error, ...more });
const joined = (a?: string | null, b?: string | null, sep?: string) => (!a ? b ?? null : !b || a.includes(b) ? a : b.includes(a) ? b
  : `${a}${sep ?? (/[.!?;。！？；]\s*$/.test(a) ? " " : notLatin(a) ? "；" : "; ")}${b}`);
const TOLD = ["statement", "org", "role", "start", "end"] as const;
/** What the merged fact says: Undo is there only while it still says exactly this. */
const says = (c: Fact["content"]) => JSON.stringify(TOLD.map((k) => c[k] ?? null));

/** ids: the two facts. pick: for the fields both have and differ in, the number of the fact whose value the user chose. */
export function mergeStudies(userId: string, ids: unknown, pick: unknown): Promise<Out> {
  return tx(async () => {
    const [x, y] = Array.isArray(ids) ? ids : [], onFile = await factsOnFile(userId);
    const a = onFile.find((f) => f.id === Math.min(x, y)), b = onFile.find((f) => f.id === Math.max(x, y));
    if (!a || !b || a === b) return no("not_found", 404);
    if (!sameStudy(a, b)) return no("not_same");
    // the dates as the page shows them: another fact's correction may have settled them already (lib/corrected.mjs)
    const now = asCorrected(onFile), [as, bs] = [a, b].map((f) => { const c = now.find((n) => n.id === f.id)!; return { ...f, content: { ...f.content, start: c.content.start, end: c.content.end } }; });
    const { differ } = studyDiff(as, bs), chosen = (pick && typeof pick === "object" ? pick : {}) as Record<string, unknown>;
    const open = Object.keys(differ).filter((k) => chosen[k] !== a.id && chosen[k] !== b.id);
    if (open.length) return no("merge_conflict", 409, { ids: [a.id, b.id], differ });
    const from = (k: StudyField): Fact => (k in differ ? (chosen[k] === b.id ? bs : as) : studyValue(as, k) ? as : studyValue(bs, k) ? bs : as);
    const at = (await one<{ t: string }>(`select ${stamp("now()")} as t`))!.t;
    const ca = a.content, cb = b.content, roleOf = from("role");
    const next: Fact["content"] = { ...ca, statement: joined(ca.statement, cb.statement)!, org: ca.org ?? cb.org ?? null };
    for (const k of STUDY_FIELDS) next[k] = from(k).content[k] ?? null;
    next.numbers = [...new Set([...(ca.numbers ?? []), ...(cb.numbers ?? [])])];
    next.quote = joined(ca.quote, cb.quote, "\n");
    next.org_orig = ca.org_orig ?? cb.org_orig ?? null;
    next.role_orig = roleOf.content.role_orig ?? null;
    // the English of both sentences, when each has its own or needs none; otherwise the user's AI writes it again
    const en = (c: Fact["content"]) => c.en ?? (notLatin(c.statement) ? null : c.statement);
    if ((ca.en || cb.en) && en(ca) && en(cb)) next.en = joined(en(ca), en(cb)); else delete next.en;
    // What it said before is kept as with any change (lib/facts-change.ts). A value of the second fact that was not chosen is kept the same way:
    // it is one the user took back, so it counts nowhere any more, though the sentence still has it.
    const before = (c: Fact["content"], over = {}) => ({ statement: c.statement, org: c.org ?? null, role: c.role ?? null, start: c.start ?? null, end: c.end ?? null, org_orig: c.org_orig ?? null, role_orig: c.role_orig ?? null, ...over, at });
    const lost = Object.fromEntries((Object.keys(differ) as StudyField[]).filter((k) => chosen[k] === a.id).map((k) => [k, bs.content[k] ?? null]));
    next.was = [...(ca.was ?? []), ...(cb.was ?? []), ...(Object.keys(lost).length ? [before(next, lost)] : []), before(ca)];
    next.no_dates = [...new Set([...(ca.no_dates ?? []), ...(cb.no_dates ?? [])])];
    delete next.merged;
    // both rows exactly as they are on file, for Undo
    const rows = await q<{ r: unknown }>("select to_jsonb(f) as r from facts f where f.user_id = $1 and f.id = any($2::bigint[]) order by f.id", [userId, [a.id, b.id]]);
    const content = { ...next, merged: { id: b.id, says: says(next), rows: rows.map((r) => r.r) } };
    await q("update facts set content = $3::jsonb, confirmed = true, updated_at = now() where id = $1 and user_id = $2", [a.id, userId, json(content)]);
    await q("delete from facts where id = $1 and user_id = $2", [b.id, userId]);
    return out(200, { ok: true, id: a.id, merged: b.id });
  });
}

/** Undo: the two facts as they were before the merge, word for word, with their numbers. Not once the merged one was changed. */
export function unmergeStudies(userId: string, id: unknown): Promise<Out> {
  return tx(async () => {
    const f = await one<{ content: Fact["content"] & { merged?: { id: number; says: string; rows: { id: number }[] } } }>("select content from facts where id = $1 and user_id = $2", [Number(id) || 0, userId]);
    const m = f?.content.merged;
    if (!f || !m) return no("merge_gone");
    if (m.says !== says(f.content)) return no("merge_gone");
    const n = await one<{ n: number }>("select count(*)::int as n from facts where user_id = $1", [userId]);
    if (n!.n >= MAX_FACTS) return no("facts_full", 409, { limit: MAX_FACTS });
    await q("delete from facts where id = $1 and user_id = $2", [Number(id), userId]);
    // the turn a fact was read from may have been taken back since: the fact comes back without it
    await q(`insert into facts select r.* from jsonb_array_elements($1::jsonb) x,
               lateral jsonb_populate_record(null::facts, case when exists (select 1 from onboarding_turns t where t.id = (x->>'source_turn')::bigint) then x else x || '{"source_turn": null}' end) r
              where r.user_id = $2`, [json(m.rows), userId]);
    return out(200, { ok: true, ids: m.rows.map((r) => r.id) });
  });
}

/** "Not the same": this pair is not shown again. */
export async function keepApart(userId: string, ids: unknown): Promise<Out> {
  const two = Array.isArray(ids) ? ids.filter((n): n is number => Number.isInteger(n)) : [];
  if (two.length !== 2 || two[0] === two[1]) return no("bad_request", 400);
  const [a, b] = [Math.min(...two), Math.max(...two)];
  const row = await one(`update facts set content = content || jsonb_build_object('apart', coalesce(content->'apart', '[]'::jsonb) || to_jsonb($3::int))
    where id = $2 and user_id = $1 and exists (select 1 from facts where id = $3 and user_id = $1) returning id`, [userId, b, a]);
  return row ? out(200, { ok: true }) : no("not_found", 404);
}

/** "Leave it out": the user does not want these dates of a degree or a job on the resume, so they are not asked for again. */
export async function leaveDatesOut(userId: string, id: unknown, which: unknown): Promise<Out> {
  const keys = Array.isArray(which) ? which.filter((k) => k === "start" || k === "end") : [];
  if (!keys.length) return no("bad_request", 400);
  const row = await one(`update facts set content = content || jsonb_build_object('no_dates', $3::jsonb || coalesce(content->'no_dates', '[]'::jsonb))
    where id = $2 and user_id = $1 and kind in ('education', 'experience') returning id`, [userId, Number(id) || 0, json(keys)]);
  return row ? out(200, { ok: true }) : no("not_found", 404);
}
