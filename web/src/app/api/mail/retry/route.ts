import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";

// "Try again" and "check now": finds the AI tool's program again, writes the runner and its read-only lock again, runs once.
// When it is not on yet this is the same as /api/mail/enable. POST { tool?, time?, now?: true } ("now": a manual check).
// Returns at once: { ok: true, started } (started false: one is already running), or { ok: false, code } as /api/mail/enable.
export async function POST(req: Request) {
  const b = ((await req.json().catch(() => null)) ?? {}) as { tool?: unknown; time?: unknown; now?: unknown };
  const r = await mail.retry({ tool: b.tool, time: b.time }, b.now === true ? "manual" : "retry");
  return NextResponse.json(r, { status: r.ok ? 200 : r.code === "test_guard" ? 403 : 422 });
}
