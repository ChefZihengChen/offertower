import { NextResponse } from "next/server";
import { refreshView } from "@/lib/refresh";

// The line at the top of "岗位库": when the jobs were last brought in, and whether an update is running now.
export const dynamic = "force-dynamic";
export async function GET() {
  const v = await refreshView();
  return NextResponse.json({ running: v.running, auto: v.auto, lastSuccessAt: v.lastSuccessAt, status: v.status, code: v.code, swapped: v.swapped, now: v.now });
}
