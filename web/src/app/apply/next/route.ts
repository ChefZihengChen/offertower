import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { toApply } from "@/lib/cards";

// "Next one" after an application: the next card in the to-apply list whose pack is ready, else the list.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const u = await getUser();
  const from = Number(url.searchParams.get("from"));
  const cards = await toApply(u.id);
  const next = cards.find((c) => c.id !== from && c.prep === "ready" && (!c.job || c.job.status === "open")) ?? cards.find((c) => c.id !== from);
  return NextResponse.redirect(new URL(next ? `/apply/${next.id}` : "/apply", url));
}
