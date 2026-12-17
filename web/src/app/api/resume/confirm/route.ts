import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { baseStillRight } from "@/lib/base";

// 【这句还对】 for a line of the base resume, and taking it back (api/cards/[id]/confirm does both for a job's materials).
export async function POST(req: Request) {
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as { confirm?: unknown; undo?: unknown } | null;
  const undo = b?.undo !== undefined, mark = undo ? b!.undo : b?.confirm;
  if (typeof mark !== "string" || !mark) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  return (await baseStillRight(u.id, mark, undo)) ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "changed" }, { status: 409 });
}
