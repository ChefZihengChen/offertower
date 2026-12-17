import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";

// The failure pop-up was shown: it is not shown again today, nor for this run. -> { ok: true }
export async function POST() {
  return NextResponse.json(await mail.dialogShown());
}
