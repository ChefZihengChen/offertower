import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { quotaOf, QuotaFull } from "@/lib/quota";
import { JobClosed, want } from "@/lib/want";

// The pack is made after the answer is sent (after() in lib/want.ts) and may take a few minutes: let the request live
// that long instead of the host's short default (P0-5).
export const maxDuration = 300;

// "想投" from the search page (PRD F17); refused with 429 past today's limit (F22), with 409 when the job has closed.
export async function POST(req: Request) {
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as { job_key?: unknown; force?: unknown } | null;
  const jobKey = typeof b?.job_key === "string" ? b.job_key : "";
  if (!jobKey) return NextResponse.json({ error: "not found" }, { status: 404 });
  try {
    const cardId = await want(u.id, "search", { jobKey }, null, b?.force === true);
    if (cardId === null) return NextResponse.json({ error: "not found" }, { status: 404 });
    return NextResponse.json({ cardId, quota: await quotaOf(u.id) });
  } catch (e) {
    if (e instanceof QuotaFull) return NextResponse.json({ error: "quota_full", quota: e.quota }, { status: 429 });
    if (e instanceof JobClosed) return NextResponse.json({ error: "job_closed", quota: await quotaOf(u.id) }, { status: 409 });
    throw e;
  }
}
