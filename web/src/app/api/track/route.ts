import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { trackOverview } from "@/lib/track";

// Everything the /track page shows: the applied jobs (with reminders), the counts for the filters, the suggestions to confirm.
export async function GET() {
  const u = await getUser();
  return NextResponse.json(await trackOverview(u.id));
}
