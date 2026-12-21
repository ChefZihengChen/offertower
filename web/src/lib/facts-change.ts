import "server-only";
import { json, one, q, tx } from "./db";
import { factsOnFile } from "./feed";
import { isPart, isPlace, orgKey } from "./fact-groups";
import { categoryText, resolveCategory } from "./fact-kinds";
import { untag } from "./interview";
import { MAX_FACTS } from "./required";
import { leftBehind } from "./resume";
import type { Fact } from "./types";

// The user's own changes to facts (PRD F5): add, edit, delete. The web page (app/api/facts) and the user's AI (`facts edit`,
// `facts remove`, lib/agent.ts) change a fact the same way, here: an edited or added fact is confirmed (the model may not change it),
// what it said before is kept (was), its English rendering goes when its words change, and what another fact read from the same
// words still backs is kept beside it (leftBehind).

export type Body = { id?: unknown; delete?: unknown; kind?: unknown; org?: unknown; role?: unknown; start?: unknown; end?: unknown; statement?: unknown; category?: unknown; section?: unknown; under?: unknown };
export type Result = { status: number; body: Record<string, unknown> };
const done = (status: number, body: Record<string, unknown>): Result => ({ status, body });

/** The names of their own kinds this user has used, the first used first. Gone with the last fact that has the name. */
export async function categoriesOf(userId: string): Promise<string[]> {
  const rows = await q<{ c: string }>(`select content->>'category' as c from facts where user_id = $1 and kind = 'other' and coalesce(content->>'category', '') <> '' group by 1 order by min(id)`, [userId]);
  return rows.map((r) => r.c);
}

export async function removeFact(userId: string, id: number): Promise<boolean> {
  // a fact read from the same words as this one would go on backing what the user takes away here, and what they had put right
  // in it: it is kept beside those (lib/corrected.mjs), in the same statement
  const all = await factsOnFile(userId), fact = all.find((f) => f.id === id);
  if (!fact) return false;
  const kept = leftBehind(fact, all, new Date().toISOString()).map(([other, was]) => ({ id: other, was }));
  await q(`with gone as (delete from facts where id = $1 and user_id = $2 returning id)
    update facts f set content = f.content || jsonb_build_object('was', coalesce(f.content->'was', '[]'::jsonb) || g.was)
      from gone, jsonb_to_recordset($3::jsonb) as g(id bigint, was jsonb) where f.id = g.id and f.user_id = $2`, [id, userId, json(kept)]);
  return true;
}

const bodyOf = (f: Fact): Body => ({ id: f.id, kind: f.kind, category: f.content.category, statement: f.content.statement, org: f.content.org ?? f.section, role: f.content.role, start: f.content.start, end: f.content.end });
const throwing = (r: Result) => { if (r.status !== 200) throw new Error(`fact not changed: ${String(r.body.error)}`); };

/** A change on the page that the user was asked to make to what stands under the fact too: `also`, the numbers of those facts. Deleted:
 *  they go with it. Given another name of company, project or school: they get that name. All of it or nothing. */
export function changeWith(userId: string, b: Body, also: unknown): Promise<Result> {
  const ids = Array.isArray(also) ? also.filter((n): n is number => Number.isInteger(n) && n !== b.id) : [];
  return tx(async () => {
    const before = ids.length ? (await factsOnFile(userId)).filter((f) => ids.includes(f.id) && isPart(f)) : [];
    const r = await change(userId, b);
    if (r.status !== 200) return r;
    for (const f of before) {
      if (b.delete) await removeFact(userId, f.id);
      else throwing(await change(userId, { ...bodyOf(f), org: b.org, under: f.content.under === b.id ? b.id : undefined }));
    }
    return r;
  });
}

/** "Move under ...": the user says which job, project or degree something belongs to. When it named another place, or none, it gets the
 *  name of this one: a resume prints a line under an employer only when its fact names that employer (lib/resume.ts check). */
export function placeFact(userId: string, id: unknown, under: unknown): Promise<Result> {
  return tx(async () => {
    const all = await factsOnFile(userId), f = all.find((x) => x.id === id && isPart(x)), to = all.find((x) => x.id === under && x.id !== id && isPlace(x));
    if (!f) return done(404, { error: "not_found" });
    if (!to) return done(400, { error: "bad_place" });
    if (orgKey(to) && orgKey(to) !== orgKey(f)) return change(userId, { ...bodyOf(f), org: to.content.org ?? to.section, under: to.id });
    await q("update facts set content = content || jsonb_build_object('under', $3::int) where id = $1 and user_id = $2", [f.id, userId, to.id]);
    return done(200, { ok: true });
  });
}

export async function change(userId: string, b: Body): Promise<Result> {
  const id = Number.isInteger(b.id) && (b.id as number) > 0 ? (b.id as number) : null;
  if (b.id != null && !id) return done(400, { error: "bad_request" });
  if (id && b.delete) {
    await removeFact(userId, id);
    return done(200, { ok: true });
  }
  // Facts go into every later prompt (interview, base resume, tailoring): the tags that mark the parts of a prompt are
  // taken out of what is typed here, as they are out of a chat message.
  const text = (v: unknown) => (typeof v === "string" ? untag(v).trim() : "");
  const statement = text(b.statement).slice(0, 600);
  if (!statement) return done(400, { error: "empty" });
  const s = (v: unknown) => text(v).slice(0, 120) || null;
  const numbers = statement.match(/\d[\d,]*(?:\.\d+)?%?/g) ?? [];
  // a kind of the user's own: kind "other" with a name (`category`; `section` is the same). A name that is a kind's own name is that kind.
  const named = categoryText(b.category ?? b.section);
  const r = resolveCategory(text(b.kind), named, await categoriesOf(userId));
  if (!r.ok) return done(400, { error: r.code });
  const { kind, category } = r;
  // under: the job, project or degree the user puts it under (lib/fact-groups.ts); null: back to the one of its name. One that is not
  // theirs, or is no such fact, is refused
  const place = b.under == null ? null : (await factsOnFile(userId)).find((f) => f.id === b.under && f.id !== id && isPlace(f));
  if (b.under != null && !place) return done(400, { error: "bad_place" });
  const org = s(b.org) ?? (place ? s(place.content.org ?? place.section) : null);
  const content = { statement, org, role: s(b.role), start: s(b.start), end: s(b.end), numbers, ...(category ? { category } : {}), ...(place ? { under: place.id } : {}) };
  if (id) {
    // One statement: the new fields replace the old ones. What the fact said before is kept beside it (was): the words it was read
    // from (quote) back a resume too, here and beside the other facts read from them, and the values the user has changed must
    // count in none of them (lib/corrected.mjs works that out each time facts are read). Saved without a change: nothing
    // is kept, and the moment it was last changed stays. The English
    // rendering (en) belongs to the old wording: when the statement, the organisation or the role changed it is
    // removed, and written again from the new words before the next resume (lib/agent.ts). The
    // user's original spelling of a name the model put into English (org_orig, role_orig) goes when that name is
    // changed. (Removing the key '' removes nothing.) The user's own category name is replaced by the new one, or removed with none.
    const keys = ["statement", "org", "role", "start", "end"];
    const changed = `(${keys.map((k) => `coalesce(content->>'${k}', '') <> coalesce(($5::jsonb)->>'${k}', '')`).join(" or ")})`;
    const before = `jsonb_build_object(${[...keys, "org_orig", "role_orig"].map((k) => `'${k}', content->'${k}'`).join(", ")}, 'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))`;
    const row = await one<{ id: number }>(
      `update facts set kind = $3, section = $4, confirmed = true,
              updated_at = case when ${changed} or kind <> $3 or coalesce(content->>'category', '') <> coalesce(($5::jsonb)->>'category', '') then now() else updated_at end,
              content = (content
                - (case when content->>'statement' is distinct from ($5::jsonb)->>'statement'
                          or content->>'org' is distinct from ($5::jsonb)->>'org'
                          or content->>'role' is distinct from ($5::jsonb)->>'role' then 'en' else '' end)
                - (case when content->>'org' is distinct from ($5::jsonb)->>'org' then 'org_orig' else '' end)
                - (case when content->>'role' is distinct from ($5::jsonb)->>'role' then 'role_orig' else '' end)
                - (case when ($5::jsonb) ? 'category' then '' else 'category' end)
                - (case when $6::boolean or content->>'org' is distinct from ($5::jsonb)->>'org' then 'under' else '' end)
                - (case when ${changed} or kind <> $3 then 'merged' else '' end)
              ) || $5::jsonb
                || (case when ${changed} then jsonb_build_object('was', coalesce(content->'was', '[]'::jsonb) || ${before}) else '{}'::jsonb end)
        where id = $1 and user_id = $2 returning id::int`, [id, userId, kind, org, json(content), b.under === null]);
    if (!row) return done(404, { error: "not_found" });
    return done(200, { ok: true });
  }
  // At most MAX_FACTS per user: the count and the insert are one statement, so the limit cannot be passed by asking
  // twice in a row. No row back means the profile is full.
  const row = await one<{ id: number }>(
    `insert into facts (user_id, kind, section, content, confirmed)
     select $1::uuid, $2::text, $3::text, $4::jsonb, true where (select count(*) from facts where user_id = $1::uuid) < $5::int
     returning id::int`, [userId, kind, org, json({ ...content, quote: statement }), MAX_FACTS]);
  if (!row) return done(409, { error: "facts_full", limit: MAX_FACTS });
  return done(200, { ok: true, id: row.id });
}
