import { NextResponse } from "next/server";
import { refreshView } from "@/lib/refresh";

// The line at the top of "岗位库": when the jobs were last brought in, and whether an update is running now.
// boards: how far the reading of the career pages is, and what it waits for (null when none is under way).
// extra: the optional big-company jobs (lib/extra.ts ExtraView).
export const dynamic = "force-dynamic";
export async function GET() {
  const v = await refreshView();
  return NextResponse.json({ running: v.running, auto: v.auto, lastSuccessAt: v.lastSuccessAt, status: v.status, code: v.code, swapped: v.swapped, imported: v.imported, now: v.now, boards: v.boards, extra: v.extra });
}
