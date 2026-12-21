import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { pageOnly, refuseKeys } from "@/lib/guard";
import { changeWith, placeFact, type Body } from "@/lib/facts-change";
import { keepApart, leaveDatesOut, mergeStudies, unmergeStudies } from "@/lib/facts-merge";
import { getFacts } from "@/lib/feed";

// The user's own changes to facts (PRD F5): add, edit, delete (the work is lib/facts-change.ts, which their AI's `facts edit` and
// `facts remove` use too). An edited or added fact is confirmed: the model may not change it. GET lists them (the onboarding page
// refreshes its count); the names of the user's own kinds are at /api/facts/categories.
export async function GET() {
  const u = await getUser();
  return NextResponse.json((await getFacts(u.id)).map(({ id, kind, section, content, confirmed }) =>
    ({ id, kind, section, content: { ...content, quote: content.quote_before ? undefined : content.quote, gone_dates: undefined }, confirmed })));
}

export async function POST(req: Request) {
  // the user's own change, on the page. Their AI adds facts with `node oj.mjs facts add`: that is logged and can be taken back
  const no = pageOnly(req);
  if (no) return no;
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as (Body & { action?: unknown; ids?: unknown; pick?: unknown; which?: unknown; also?: unknown }) | null;
  if (!b || typeof b !== "object") return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const keyBad = refuseKeys(b);   // nothing shaped like a credential is saved (lib/guard/key-shape.ts)
  if (keyBad) return keyBad;
  try {
    // what only the page does, on the user's click: merge a degree told twice (and undo), keep the two, leave a date out, say what belongs where
    const r = b.action === "merge" ? await mergeStudies(u.id, b.ids, b.pick)
      : b.action === "unmerge" ? await unmergeStudies(u.id, b.id)
      : b.action === "apart" ? await keepApart(u.id, b.ids)
      : b.action === "no_dates" ? await leaveDatesOut(u.id, b.id, b.which)
      : b.action === "place" ? await placeFact(u.id, b.id, b.under)
      : b.action !== undefined ? { status: 400, body: { error: "bad_request" } }
      : await changeWith(u.id, b, b.also);
    return NextResponse.json(r.body, { status: r.status });
  } catch (e) {
    console.error("facts change failed", e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
