import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";

// Turn it off: the daily job is taken out, a run that is going is stopped, the folder is deleted. No question asked. -> { ok: true }
export async function POST() {
  return NextResponse.json(await mail.disable());
}
