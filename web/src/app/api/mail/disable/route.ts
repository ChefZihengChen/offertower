import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";

// Turn it off: the daily job is taken out, a run that is going is stopped, the folder is deleted. No question asked. -> { ok: true }
// When the job could not be taken out or the folder could not be deleted it is NOT reported as done:
// 500 { ok: false, code: "launchctl" | "folder" } (the job stays as it was, so the page can show it as still on and let the user try again).
export async function POST() {
  const r = await mail.disable();
  return NextResponse.json(r, { status: r.ok ? 200 : 500 });
}
