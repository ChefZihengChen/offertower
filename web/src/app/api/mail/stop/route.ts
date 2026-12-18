import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";
import { pageOnly } from "@/lib/guard";

// Stop the check that is going now: the runner and the AI tool (the whole process group) are ended and that run changes nothing.
// It is not a failure: no pop-up, no make-up run today, tomorrow as usual. Stopped during the first run = it was never turned on.
// -> { ok: true, stopped } (stopped false: nothing was running)
export async function POST(req: Request) {
  const no = pageOnly(req);   // the user's own press on the page, never the AI's or another program's call
  if (no) return no;
  return NextResponse.json(await mail.stop());
}
