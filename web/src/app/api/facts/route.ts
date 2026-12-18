import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { pageOnly, refuseKeys } from "@/lib/guard";
import { json, one, q } from "@/lib/db";
import { factsOnFile, getFacts } from "@/lib/feed";
import { untag } from "@/lib/interview";
import { MAX_FACTS } from "@/lib/required";
import { leftBehind } from "@/lib/resume";

const KINDS = ["education", "experience", "accomplishment", "project", "skill", "award", "language", "other"];

// The user's own changes to facts (PRD F5): add, edit, delete. An edited or added fact is confirmed: the model may
// not change it. GET lists them (the onboarding page refreshes its count).
export async function GET() {
  const u = await getUser();
  return NextResponse.json((await getFacts(u.id)).map(({ id, kind, section, content, confirmed }) =>
    ({ id, kind, section, content: { ...content, quote: content.quote_before ? undefined : content.quote, gone_dates: undefined }, confirmed })));
}

type Body = { id?: unknown; delete?: unknown; kind?: unknown; org?: unknown; role?: unknown; start?: unknown; end?: unknown; statement?: unknown };

export async function POST(req: Request) {
  // the user's own change, on the page. Their AI adds facts with `node oj.mjs facts add`: that is logged and can be taken back
  const no = pageOnly(req);
  if (no) return no;
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as Body | null;
  if (!b || typeof b !== "object") return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const keyBad = refuseKeys(b);   // nothing shaped like a credential is saved (lib/guard/key-shape.ts)
  if (keyBad) return keyBad;
  try {
    return await change(u.id, b);
  } catch (e) {
    console.error("facts change failed", e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}

async function change(userId: string, b: Body) {
  const id = Number.isInteger(b.id) && (b.id as number) > 0 ? (b.id as number) : null;
  if (b.id != null && !id) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  if (id && b.delete) {
    // a fact read from the same words as this one would go on backing what the user takes away here, and what they had put right
    // in it: it is kept beside those (lib/corrected.mjs), in the same statement
    const all = await factsOnFile(userId), fact = all.find((f) => f.id === id);
    const kept = fact ? leftBehind(fact, all, new Date().toISOString()).map(([other, was]) => ({ id: other, was })) : [];
    await q(`with gone as (delete from facts where id = $1 and user_id = $2 returning id)
      update facts f set content = f.content || jsonb_build_object('was', coalesce(f.content->'was', '[]'::jsonb) || g.was)
        from gone, jsonb_to_recordset($3::jsonb) as g(id bigint, was jsonb) where f.id = g.id and f.user_id = $2`, [id, userId, json(kept)]);
    return NextResponse.json({ ok: true });
  }
  // Facts go into every later prompt (interview, base resume, tailoring): the tags that mark the parts of a prompt are
  // taken out of what is typed here, as they are out of a chat message.
  const text = (v: unknown) => (typeof v === "string" ? untag(v).trim() : "");
  const statement = text(b.statement).slice(0, 600);
  if (!statement) return NextResponse.json({ error: "empty" }, { status: 400 });
  const s = (v: unknown) => text(v).slice(0, 120) || null;
  const numbers = statement.match(/\d[\d,]*(?:\.\d+)?%?/g) ?? [];
  const kind = KINDS.includes(text(b.kind)) ? text(b.kind) : "other";
  const content = { statement, org: s(b.org), role: s(b.role), start: s(b.start), end: s(b.end), numbers };
  if (id) {
    // One statement: the new fields replace the old ones. What the fact said before is kept beside it (was): the words it was read
    // from (quote) back a resume too, here and beside the other facts read from them, and the values the user has changed must
    // count in none of them (lib/corrected.mjs works that out each time facts are read). Saved without a change: nothing
    // is kept, and the moment it was last changed stays. The English
    // rendering (en) belongs to the old wording: when the statement, the organisation or the role changed it is
    // removed, and written again from the new words before the next resume (lib/agent.ts). The
    // user's original spelling of a name the model put into English (org_orig, role_orig) goes when that name is
    // changed. (Removing the key '' removes nothing.)
    const keys = ["statement", "org", "role", "start", "end"];
    const changed = `(${keys.map((k) => `coalesce(content->>'${k}', '') <> coalesce(($5::jsonb)->>'${k}', '')`).join(" or ")})`;
    const before = `jsonb_build_object(${[...keys, "org_orig", "role_orig"].map((k) => `'${k}', content->'${k}'`).join(", ")}, 'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'))`;
    const row = await one<{ id: number }>(
      `update facts set kind = $3, section = $4, confirmed = true, updated_at = case when ${changed} or kind <> $3 then now() else updated_at end,
              content = (content
                - (case when content->>'statement' is distinct from ($5::jsonb)->>'statement'
                          or content->>'org' is distinct from ($5::jsonb)->>'org'
                          or content->>'role' is distinct from ($5::jsonb)->>'role' then 'en' else '' end)
                - (case when content->>'org' is distinct from ($5::jsonb)->>'org' then 'org_orig' else '' end)
                - (case when content->>'role' is distinct from ($5::jsonb)->>'role' then 'role_orig' else '' end)
              ) || $5::jsonb
                || (case when ${changed} then jsonb_build_object('was', coalesce(content->'was', '[]'::jsonb) || ${before}) else '{}'::jsonb end)
        where id = $1 and user_id = $2 returning id::int`, [id, userId, kind, s(b.org), json(content)]);
    if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  }
  // At most MAX_FACTS per user: the count and the insert are one statement, so the limit cannot be passed by asking
  // twice in a row. No row back means the profile is full.
  const row = await one<{ id: number }>(
    `insert into facts (user_id, kind, section, content, confirmed)
     select $1::uuid, $2::text, $3::text, $4::jsonb, true where (select count(*) from facts where user_id = $1::uuid) < $5::int
     returning id::int`, [userId, kind, s(b.org), json({ ...content, quote: statement }), MAX_FACTS]);
  if (!row) return NextResponse.json({ error: "facts_full", limit: MAX_FACTS }, { status: 409 });
  return NextResponse.json({ ok: true, id: row.id });
}
