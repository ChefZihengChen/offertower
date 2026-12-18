import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";

// Disconnect (all the way off): a run that is going is stopped, the daily job is taken out, the runner folder is deleted. No question asked.
// -> { ok: true }. When the job could not be taken out or the folder could not be deleted: 500 { ok: false, code: "launchctl" | "folder" }.
// (POST /api/mail/disable is the old name of this.)  Only the daily job off, with the connection kept: POST /api/mail/schedule { on: false }.
export async function POST() {
  const r = await mail.disconnect();
  return NextResponse.json(r, { status: r.ok ? 200 : 500 });
}
