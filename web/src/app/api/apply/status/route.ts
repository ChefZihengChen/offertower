import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { applied, toApply } from "@/lib/cards";
import { applySig, waitsForAi } from "@/lib/queue";

// A light answer for the to-apply pages to poll (app/apply/LiveRefresh.tsx): one string that changes when any job's
// state does. The pages compare it with the one they were drawn from and refresh themselves when it differs.
export async function GET() {
  const u = await getUser();
  const [list, done] = await Promise.all([toApply(u.id), applied(u.id)]);
  return NextResponse.json({ sig: applySig(list, done.length), waiting: list.filter(waitsForAi).length });
}
