import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { runTest, type TestAction } from "@/lib/testing";

// The test tools' buttons (lib/testing.ts).
const ACTIONS = new Set<TestAction>(["sample_profile", "new_feed", "clear_cards", "limit_3", "limit_default", "ai_full", "ai_clear", "restart"]);

export async function POST(req: Request) {
  const u = await getUser();
  const { action } = (await req.json()) as { action?: TestAction };
  if (!action || !ACTIONS.has(action)) return NextResponse.json({ error: "unknown action" }, { status: 400 });
  return NextResponse.json({ ok: true, result: await runTest(u.id, action) });
}
