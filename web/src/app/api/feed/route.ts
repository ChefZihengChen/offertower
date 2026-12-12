import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { makeFeed } from "@/lib/feed";

// Today's feed for the signed-in user, now (the first one right after onboarding; the local demo's button).
// Does nothing when today's exists. No email: the user is already looking.
export async function POST() {
  const u = await getUser();
  try {
    return NextResponse.json(await makeFeed(u.id));
  } catch (e) {
    console.error("feed failed", e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
