import { NextResponse } from "next/server";

// The daily feed is gone (DEC-017): the job library lists every job that fits, best match first, and nothing makes "today's
// jobs" any more. This address used to make them; it answers "gone" so an old caller learns it, and does nothing else.
// (The feeds table and the cards' feed columns stay in old data; lib/feed.ts makeFeed is only used by the developer tools.)
export async function POST() {
  return NextResponse.json({ error: "gone", message: "There is no daily feed any more. The job library is at /library." }, { status: 410 });
}
