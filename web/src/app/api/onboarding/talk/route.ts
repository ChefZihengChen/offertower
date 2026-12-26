import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { pageOnly } from "@/lib/guard";
import { addOwn, again, enough, go, say, talkView } from "@/lib/setup-run";

// The onboarding page's own talk about the user's experience (lib/setup-run.ts). Only the user's own page: a POST can start the user's AI in the background.
//   GET                                   where it stands and the question to show now
//   POST { action: "go" }                 do what is due (read the resume, write the questions, the base resume)
//        { action: "say", id, text }      the answer to the question shown; { action: "say", id, none: true }: "I don't remember / nothing"
//        { action: "enough", what }       nothing more about one experience (its key), one section, or "all"
//        { action: "again" }              try again what failed
//        { action: "add", ... }           an experience typed in by hand
//   every answer is the new state; 409 { error: "gone" }: the question was answered elsewhere meanwhile; left_out: a plan about a visa or going home was in the answer and was not kept
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const no = pageOnly(req);
  if (no) return no;
  return NextResponse.json(await talkView((await getUser()).id));
}

export async function POST(req: Request) {
  const no = pageOnly(req);
  if (no) return no;
  const { id: user } = await getUser();
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const s = (k: string) => (typeof b?.[k] === "string" ? (b[k] as string) : "");
  let error: string | null = null, left_out = false;
  switch (b?.action) {
    case "go": go(user); break;
    case "again": await again(user); break;
    case "say": { const r = await say(user, s("id"), s("text"), b.none === true); if ("error" in r) error = r.error; else left_out = r.left_out; break; }
    case "enough": { const r = await enough(user, s("what")); if (!r.body.ok) error = "gone"; break; }
    case "add": { const r = await addOwn(user, b); if (!r.body.ok) error = String(r.body.code ?? "bad_request"); break; }
    default: return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }
  return NextResponse.json({ ...(await talkView(user)), ...(left_out ? { left_out } : {}), ...(error ? { error } : {}) }, { status: error === "gone" ? 409 : error ? 422 : 200 });
}
