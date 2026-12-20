import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { pageOnly, refuseKeys } from "@/lib/guard";
import { LOCAL_ZONE } from "@/lib/feed";
import { AREAS, LOCKED_INTRO, LOCKED_TITLE, lockedFor, MAX_ITEMS, MAX_TEXT, type Area } from "@/lib/writing";
import { writing } from "@/lib/writing-server";

// How resumes and written answers are written (lib/writing.ts), on the page: the two lists, and changing them. Only the user's
// own page changes them (pageOnly); their AI uses `node oj.mjs prefs ...`, which is logged and can be taken back.
//   GET  ?area=resume|answers (none: both)   the list(s): each item with its place (n), words, whether it is an untouched default (then `zh` and `en`
//        are what to show), who changed it last and when, its version, and what the user said when their AI saved it; what the AI changed today; the
//        rules that cannot be changed (`locked`, shown read-only)
//   POST { action, area, ... }
//        add { text } | edit { id, text, version } | remove { id, version } -> answers `removed.version`, which restore needs
//        restore { id, version }   undo a remove: the item comes back at its old place
//        reset {}                  the defaults again; answers `undo`, the old list, for restore_all
//        restore_all { undo }      undo a reset
//   Errors: 422 { code: empty | too_long (length, max) | list_full (max) | key_shaped }, 409 { code: changed (current: the item as it is now) | gone },
//   404 not_found. A save always carries the version it was read at: a changed or deleted item is never written over.
export async function GET(req: Request) {
  const u = await getUser();
  const want = new URL(req.url).searchParams.get("area");
  const areas = (AREAS as readonly string[]).includes(want ?? "") ? [want as Area] : [...AREAS];
  const tz = LOCAL_ZONE;   // clock times are this computer's, as on the AI log page (not the profile's zone)
  const lists = await Promise.all(areas.map(async (a) => ({ ...(await writing.list(u.id, a, tz)), locked: lockedFor(a) })));
  return NextResponse.json({ lists, locked_intro: LOCKED_INTRO, locked_title: LOCKED_TITLE, max_text: MAX_TEXT, max_items: MAX_ITEMS });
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
  const area = (AREAS as readonly unknown[]).includes(b.area) ? (b.area as Area) : null;
  if (!area) return NextResponse.json({ error: "bad_area" }, { status: 400 });
  try {
    const ref = { id: b.id };
    const r = b.action === "add" ? await writing.add(u.id, area, b.text, "user")
      : b.action === "edit" ? await writing.edit(u.id, area, ref, b.text, b.version, "user")
      : b.action === "remove" ? await writing.remove(u.id, area, ref, b.version, "user")
      : b.action === "restore" ? await writing.restore(u.id, area, b.id, b.version, "user")
      : b.action === "reset" ? await writing.reset(u.id, area)
      : b.action === "restore_all" ? await writing.restoreAll(u.id, area, b.undo)
      : null;
    if (!r) return NextResponse.json({ error: "bad_action" }, { status: 400 });
    if (r.ok) return NextResponse.json(r);
    return NextResponse.json({ ...r, error: r.code }, { status: STATUS[r.code] ?? 422 });
  } catch (e) {
    console.error("writing change failed", e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
