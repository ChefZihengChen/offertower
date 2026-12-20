import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { applied, liveCards, toApply } from "@/lib/cards";
import { applySig, stageCounts, waitingCount } from "@/lib/queue";

// A light answer for the pages to poll (app/apply/LiveRefresh.tsx): one string that changes when any job's state does,
// how many jobs are at each stage, and where each one stands. The pages compare the string with the one they were drawn
// from and refresh themselves when it differs.
export async function GET() {
  const u = await getUser();
  const [list, done, live] = await Promise.all([toApply(u.id), applied(u.id), liveCards(u.id)]);
  return NextResponse.json({ sig: applySig(list, done.length), waiting: waitingCount(list), ...stageCounts(live),
    cards: live.map((c) => ({ id: c.id, job_key: c.job_key, stage: c.stage, auto: c.auto, chat: c.chat })) });
}
