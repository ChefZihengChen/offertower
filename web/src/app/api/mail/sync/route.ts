import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";
import { pageOnly } from "@/lib/guard";

// Manual sync ("sync now"). POST { tool?: "claude" | "codex" }. Needs no daily job.
// Not connected yet (GET /api/mail says connected: false): `tool` is required. The runner is written, the AI tool's read-only lock is
//   checked and the first sync (30 days back) runs; NO daily job is installed. A failed first sync leaves nothing on the computer
//   (GET /api/mail says enableFailed: { reason }). Without a tool: 422 { ok: false, code: "no_tool" }.
// Connected: one check now, from the last good sync (manual and daily runs share it; one day more is read and repeats are told apart by memory).
// Returns at once: { ok: true, started } (started false: one is already running, or the first sync is going). Presses at once start one check.
// AI stopped (the whole stop, or the mail kind's): 409 { ok: false, code: "ai_stopped", scope: "all" | "mail" } and nothing is started.
// A failed manual sync is told to this call's polling (GET /api/mail lastRun), never as the daily job's failure pop-up.
export async function POST(req: Request) {
  const no = pageOnly(req);   // the user's own press on the page: it starts their AI and spends their plan, so never the AI's or another program's call
  if (no) return no;
  const b = ((await req.json().catch(() => null)) ?? {}) as { tool?: unknown };
  const r = await mail.sync({ tool: b.tool });
  return NextResponse.json(r, { status: r.ok ? 200 : r.code === "test_guard" ? 403 : r.code === "ai_stopped" || r.code === "not_enabled" ? 409 : 422 });
}
