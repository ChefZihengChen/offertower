import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { baseStillRight } from "@/lib/base";

// 【这句还对】 for a line of the base resume (api/cards/[id]/confirm does it for a job's materials).
export async function POST(req: Request) {
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as { confirm?: unknown } | null;
  if (typeof b?.confirm !== "string" || !b.confirm) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  return (await baseStillRight(u.id, b.confirm)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "changed" }, { status: 409 });
}
