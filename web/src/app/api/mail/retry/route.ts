import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";
import { pageOnly } from "@/lib/guard";

// "Check now" and "try again" while it is on: finds the AI tool's program again, writes the runner and its read-only lock again, runs once.
// POST { tool?, time?, now?: true } ("now": a manual check).
// Returns at once: { ok: true, started } (started false: one is already running).
// It never turns the check on: when it is off (another tab turned it off) -> 409 { ok: false, code: "not_enabled", reason: "off" } and nothing is installed.
// Turning on for the first time, and "try again" after that failed, are POST /api/mail/enable.
// While AI is stopped: 409 { ok: false, code: "ai_stopped" }, nothing is started. Other failures as /api/mail/enable.
export async function POST(req: Request) {
  const no = pageOnly(req);   // the user's own press on the page, never the AI's or another program's call
  if (no) return no;
  const b = ((await req.json().catch(() => null)) ?? {}) as { tool?: unknown; time?: unknown; now?: unknown };
  const r = await mail.retry({ tool: b.tool, time: b.time }, b.now === true ? "manual" : "retry");
  return NextResponse.json(r, { status: r.ok ? 200 : r.code === "test_guard" ? 403 : r.code === "not_enabled" || r.code === "ai_stopped" ? 409 : 422 });
}
