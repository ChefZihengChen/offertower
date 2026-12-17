import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { json, one, q } from "@/lib/db";
import { untag } from "@/lib/interview";
import { MAX_FACTS } from "@/lib/required";

const KINDS = ["education", "experience", "accomplishment", "project", "skill", "award", "language", "other"];

// The user's own changes to facts (PRD F5): add, edit, delete. An edited or added fact is confirmed: the model may
// not change it. GET lists them (the onboarding page refreshes its count).
export async function GET() {
  const u = await getUser();
  return NextResponse.json(await q("select id::int, kind, section, content, confirmed from facts where user_id = $1 order by id", [u.id]));
}

type Body = { id?: unknown; delete?: unknown; kind?: unknown; org?: unknown; role?: unknown; start?: unknown; end?: unknown; statement?: unknown };

export async function POST(req: Request) {
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as Body | null;
  if (!b || typeof b !== "object") return NextResponse.json({ error: "bad_request" }, { status: 400 });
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
    await q("delete from facts where id = $1 and user_id = $2", [id, userId]);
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
    // One statement: the new fields replace the old ones. What the fact was read from (quote) backs a resume too, so once the
    // user corrects the fact (its statement, or an employer, title or date that was there) it must not: "40,000" would still
    // count after they made it 4,000. It is kept as quote_before, for the profile page only (lib/types.ts). The English
    // rendering (en) belongs to the old wording: when the statement, the organisation or the role changed it is
    // removed, and written again from the new words before the next resume (lib/agent.ts). The
    // user's original spelling of a name the model put into English (org_orig, role_orig) goes when that name is
    // changed. (Removing the key '' removes nothing.)
    const corrected = `(content->>'statement' is distinct from ($5::jsonb)->>'statement' or ${["org", "role", "start", "end"]
      .map((k) => `(coalesce(content->>'${k}', '') <> '' and content->>'${k}' is distinct from ($5::jsonb)->>'${k}')`).join(" or ")})`;
    const row = await one<{ id: number }>(
      `update facts set kind = $3, section = $4, confirmed = true, updated_at = now(),
              content = (content
                - (case when ${corrected} then 'quote' else '' end)
                - (case when content->>'statement' is distinct from ($5::jsonb)->>'statement'
                          or content->>'org' is distinct from ($5::jsonb)->>'org'
                          or content->>'role' is distinct from ($5::jsonb)->>'role' then 'en' else '' end)
                - (case when content->>'org' is distinct from ($5::jsonb)->>'org' then 'org_orig' else '' end)
                - (case when content->>'role' is distinct from ($5::jsonb)->>'role' then 'role_orig' else '' end)
              ) || $5::jsonb
                || (case when ${corrected} and coalesce(content->>'quote', '') <> '' then jsonb_build_object('quote_before', content->'quote') else '{}'::jsonb end)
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
