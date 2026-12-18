import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { pageOnly } from "@/lib/guard";
import { tailorAll } from "@/lib/tailor-run";

// making the starting packs goes on after the answer is sent (lib/want.ts)
export const maxDuration = 300;

// Tailor every open job of the saved list. The page says how many first and the user confirms once (the cost is shown before it
// is called); there is no daily limit to ask about.
export async function POST(req: Request) {
  const no = pageOnly(req);   // starting the user's AI is the user's own press on the page
  if (no) return no;
  const u = await getUser();
  const r = await tailorAll(u.id);
  return "error" in r ? NextResponse.json({ error: r.error, queued: 0 }, { status: 409 }) : NextResponse.json(r);
}
