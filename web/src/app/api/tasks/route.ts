import { NextResponse } from "next/server";
import { createTailorTask, isSampleCard } from "@/lib/agent";
import { getUser } from "@/lib/auth";

// "Hand it to your AI" on the web page: a task for the user's own AI (lib/agent.ts). Only from this app's own pages
// (src/proxy.ts refuses other sites).
export async function POST(req: Request) {
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as { kind?: unknown; card_id?: unknown } | null;
  if (b?.kind !== "tailor" || !Number.isInteger(b.card_id)) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  if (await isSampleCard(u.id, b.card_id as number)) return NextResponse.json({ error: "sample_job" }, { status: 409 });
  const t = await createTailorTask(u.id, b.card_id as number);
  if (!t) return NextResponse.json({ error: "not_wanted" }, { status: 409 });
  return NextResponse.json({ ok: true, id: t.id });
}
