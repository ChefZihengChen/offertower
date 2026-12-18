import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { makeBase } from "@/lib/base";
import { pageOnly } from "@/lib/guard";

export const maxDuration = 120;

// "Make it again" on the base resume page: a new version from the facts as they are now, in place of the one the user looked at and
// confirmed lines of. The user's own press on the page (lib/guard pageOnly); the user's AI hands a base resume in through `node oj.mjs`.
export async function POST(req: Request) {
  const no = pageOnly(req);
  if (no) return no;
  const u = await getUser();
  try {
    return NextResponse.json(await makeBase(u.id));
  } catch (e) {
    if ((e as Error)?.message === "no_facts") return NextResponse.json({ error: "no_facts" }, { status: 400 });
    console.error("base resume failed", e);
    return NextResponse.json({ error: "failed" }, { status: 502 });
  }
}
