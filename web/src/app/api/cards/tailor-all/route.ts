import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { pageOnly } from "@/lib/guard";
import { QuotaFull } from "@/lib/quota";
import { tailorAll } from "@/lib/tailor-run";

// making the starting packs goes on after the answer is sent (lib/want.ts)
export const maxDuration = 300;

// Tailor every open job of the saved list. Asked once when that goes past the day's goal: 429, then the same with `force`.
export async function POST(req: Request) {
  const no = pageOnly(req);   // starting the user's AI is the user's own press on the page
  if (no) return no;
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as { force?: unknown } | null;
  try {
    const r = await tailorAll(u.id, b?.force === true);
    return "error" in r ? NextResponse.json({ error: r.error, queued: 0 }, { status: 409 }) : NextResponse.json(r);
  } catch (e) {
    if (e instanceof QuotaFull) return NextResponse.json({ error: "quota_full", quota: e.quota }, { status: 429 });
    throw e;
  }
}
