import { NextResponse } from "next/server";
import { interviewSkip } from "@/lib/agent";
import { getUser } from "@/lib/auth";
import { pageOnly } from "@/lib/guard";

// The onboarding page's "nothing more on this one, next" button: the user closes one experience (or a section) of the interview.
// The same change the user's AI makes with `node oj.mjs interview skip` (lib/agent.ts interviewSkip, which is logged and can be taken
// back there), here by the user's own hand on the page: no fact is added, only the plan moves on.
export async function POST(req: Request) {
  const no = pageOnly(req);
  if (no) return no;
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as { item?: unknown } | null;
  if (!b || typeof b !== "object" || typeof b.item !== "string") return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const r = await interviewSkip(u.id, { item: b.item });
  return NextResponse.json(r.body, { status: r.status === 200 ? 200 : 422 });
}
