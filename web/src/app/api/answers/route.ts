import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { pageOnly, refuseKeys } from "@/lib/guard";
import { LOCAL_ZONE } from "@/lib/feed";
import { NEVER, NEVER_NOTE } from "@/lib/answers";
import { answers } from "@/lib/answers-server";

// The user's saved answers to the common form questions (lib/answers.ts), on the page. Only the user's own page changes them (pageOnly); their AI
// uses `node oj.mjs answers ...`, which is logged, needs the user's own words and can be taken back.
//   GET   every kind of question, in order: its answer when one is saved (who saved it, when, its version, the day it runs out), else what the app does
//         without one; and the kinds that are never kept (`never`)
//   POST { action, key, ... }
//        set { key, answer } | { key, mode, min, max, period, at, adjust, floor, fallback } (salary, lib/answers.ts cleanSalary), version, expires_on?   save an answer
//        remove { key, version }        back to the default way; answers `removed.version`, which restore needs
//        restore { key, version }       undo a remove
//   Errors: 422 { error: bad_value | empty | too_long | key_shaped | never_stored | unknown_key | from_profile }, 409 { error: changed (current) | gone }, 404 not_found.
//   A save carries the version it was read at (0 for a kind never saved): a changed or deleted answer is never written over.
export async function GET() {
  const u = await getUser();
  const l = await answers.list(u.id, LOCAL_ZONE);
  return NextResponse.json({ ...l, never: NEVER, never_note: NEVER_NOTE });
}

const STATUS: Record<string, number> = { changed: 409, gone: 409, not_found: 404 };

export async function POST(req: Request) {
  const no = pageOnly(req);
  if (no) return no;
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b || typeof b !== "object" || Array.isArray(b)) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const keyBad = refuseKeys(b);   // nothing shaped like a credential is saved (lib/guard/key-shape.ts)
  if (keyBad) return keyBad;
  try {
    const r = b.action === "set" ? await answers.set(u.id, b.key, b, b.version, "user", undefined, LOCAL_ZONE)
      : b.action === "remove" ? await answers.remove(u.id, b.key, b.version, "user", undefined, LOCAL_ZONE)
      : b.action === "restore" ? await answers.restore(u.id, b.key, b.version, "user", LOCAL_ZONE)
      : null;
    if (!r) return NextResponse.json({ error: "bad_action" }, { status: 400 });
    if (r.ok) return NextResponse.json(r);
    return NextResponse.json({ ...r, error: r.code }, { status: STATUS[r.code] ?? 422 });
  } catch (e) {
    console.error("answers change failed", e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
