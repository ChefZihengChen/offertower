import { NextResponse } from "next/server";
import { pageOnly } from "@/lib/guard";
import { extraAction } from "@/lib/refresh";
import { isOwnPage } from "@/lib/same-origin";

// The switch for the extra jobs (public data from Stapply): the actions of extraAction (lib/refresh.ts). Only this program's own
// pages may call it: the request must carry an Origin that is this very host (a page in the browser always does; the
// proxy in src/proxy.ts already refuses other sites). It is not part of the AI's door (/api/agent, oj.mjs).
// It is the user's own choice (on, off, "not today"), and off removes jobs from their library: so it is also one of the
// addresses that only a page of this app may call (pageOnly: the cookie a page load hands out, no agent token).
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!isOwnPage(req)) return NextResponse.json({ error: "cross-site request refused" }, { status: 403 });
  const no = pageOnly(req);
  if (no) return no;
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b || typeof b !== "object" || Array.isArray(b)) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  try {
    const r = await extraAction(b);
    return NextResponse.json(r, { status: r.ok ? 200 : r.error === "bad_request" ? 400 : 409 });
  } catch (e) {
    console.error("[open-jobhunt] extra jobs switch failed", e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
