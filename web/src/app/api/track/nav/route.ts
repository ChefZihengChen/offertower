import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { track } from "@/lib/track";

// The small number on the navigation: suggestions to confirm plus dates that are close or past.
export async function GET() {
  const u = await getUser();
  return NextResponse.json({ n: await track.navCount(u.id) });
}
