import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";

// The interface calls this when a page opens (not the layout, not on every poll): takes in what the daily runs left, brings the job
// list the runs read up to date, notes that the user is here (30 days without it pauses the runs), and runs a check that was missed.
// Same-site only: src/proxy.ts refuses a POST from another website.   -> the same as GET /api/mail
export async function POST() {
  return NextResponse.json(await mail.open({ touch: true }));
}
