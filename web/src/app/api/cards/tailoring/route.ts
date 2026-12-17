import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { pageOnly } from "@/lib/guard";
import { pause, resume } from "@/lib/tailor-run";

// Stop, or go on with, every job the page is tailoring (lib/tailor-run.ts). The drafts are kept.
export async function POST(req: Request) {
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as { action?: unknown } | null;
  if (b?.action === "pause_all") return NextResponse.json({ changed: await pause(u.id, null) });
  if (b?.action !== "resume_all") return NextResponse.json({ error: "unknown action" }, { status: 400 });
  const no = pageOnly(req);   // anybody may pause; letting the AI go on is the user's own press on the page
  if (no) return no;
  const r = await resume(u.id, null);
  return "error" in r ? NextResponse.json({ error: r.error, changed: 0 }, { status: 409 }) : NextResponse.json(r);
}
