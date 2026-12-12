import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { logEvent, MAX_EVENT_DATA } from "@/lib/events";

// Events sent by the page (PRD F18): which view, what was opened or copied. Only a signed-in user can write them,
// only about a card of their own, and only a small note (security review H2: this route used to accept anything from
// anyone, which let a stranger fill the table and bend the metrics).

const KINDS = new Set(["open_card", "view_switch", "copy", "download", "open_today", "open_email", "expand", "quota_block"]);
const VIEWS = new Set(["list", "swipe"]);
const MAX_BODY = 4096;

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

export async function POST(req: Request) {
  const u = await getUser();

  const raw = await req.text().catch(() => "");
  if (raw.length > MAX_BODY) return bad("too_large", 413);
  let b: { kind?: unknown; cardId?: unknown; view?: unknown; data?: unknown };
  try {
    b = JSON.parse(raw);
  } catch {
    return bad("json");
  }
  if (!b || typeof b !== "object") return bad("json");
  if (typeof b.kind !== "string" || !KINDS.has(b.kind)) return bad("kind");
  const view = typeof b.view === "string" && VIEWS.has(b.view) ? b.view : null;

  let data: Record<string, unknown> = {};
  if (b.data != null) {
    if (typeof b.data !== "object" || Array.isArray(b.data)) return bad("data");
    if (JSON.stringify(b.data).length > MAX_EVENT_DATA) return bad("too_large", 413);
    data = b.data as Record<string, unknown>;
  }

  let cardId: number | null = null;
  if (b.cardId != null) {
    if (typeof b.cardId !== "number" || !Number.isSafeInteger(b.cardId) || b.cardId <= 0) return bad("card");
    const mine = await one("select 1 as ok from cards where id = $1 and user_id = $2", [b.cardId, u.id]);
    if (!mine) return bad("card", 404);
    cardId = b.cardId;
  }

  await logEvent(u.id, b.kind, { cardId, view, data });
  return NextResponse.json({ ok: true });
}
