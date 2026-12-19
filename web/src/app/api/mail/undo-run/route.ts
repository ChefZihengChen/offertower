import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";
import { pageOnly } from "@/lib/guard";

// Take back everything one run of the daily check changed by itself. POST { runId } (lastRun.runId from GET /api/mail).
// A job that changed again since is left as it is (skipped). What the run left for the user to choose is NOT touched: those questions stay
// (kept = how many of this run still wait). That email is never taken again.
// -> { ok: true, undone, skipped, kept } or 400 { ok: false, code: "bad_run" }
export async function POST(req: Request) {
  const no = pageOnly(req);   // the user's own press on the page, never the AI's or another program's call
  if (no) return no;
  const b = ((await req.json().catch(() => null)) ?? {}) as { runId?: unknown };
  const r = await mail.undoRun(b.runId);
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
