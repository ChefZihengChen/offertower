import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";
import { pageOnly } from "@/lib/guard";

// The failure pop-up was shown: it is not shown again today, nor for this run. -> { ok: true }
export async function POST(req: Request) {
  const no = pageOnly(req);   // the user's own press on the page, never the AI's or another program's call
  if (no) return no;
  return NextResponse.json(await mail.dialogShown());
}
