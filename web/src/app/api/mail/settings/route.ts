import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";

// The time of day and / or the AI tool, saved at once. POST { time?: "07:00", tool?: "claude" | "codex" }
// -> { ok: true } or { ok: false, code: "unsupported" | "not_enabled" | "bad_time" | "no_tool" | "launchctl" | "test_guard" }
export async function POST(req: Request) {
  const b = ((await req.json().catch(() => null)) ?? {}) as { time?: unknown; tool?: unknown };
  const r = await mail.settings({ time: b.time, tool: b.tool });
  return NextResponse.json(r, { status: r.ok ? 200 : r.code === "test_guard" ? 403 : 422 });
}
