import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";
import { pageOnly } from "@/lib/guard";

// Turn it on. POST { tool?: "claude" | "codex", time?: "07:00" }. Returns at once: { ok: true, started }; the first run (a minute or
// two) goes on in the background and GET /api/mail says enabling: true, then enabled: true, or enableFailed: { reason }.
// A failed first run leaves nothing on the computer. Refused: { ok: false, code: "unsupported" | "no_tool" | "bad_time" | "test_guard" }.
// While AI is stopped (the whole stop, or the mail kind's): 409 { ok: false, code: "ai_stopped" } and nothing is made or started (GET /api/mail says `aiStopped`).
export async function POST(req: Request) {
  const no = pageOnly(req);   // the user's own press on the page, never the AI's or another program's call
  if (no) return no;
  const b = ((await req.json().catch(() => null)) ?? {}) as { tool?: unknown; time?: unknown };
  const r = await mail.enable({ tool: b.tool, time: b.time });
  return NextResponse.json(r, { status: r.ok ? 200 : r.code === "test_guard" ? 403 : r.code === "ai_stopped" ? 409 : 422 });
}
