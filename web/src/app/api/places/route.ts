import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { q as query } from "@/lib/db";
import { getLocale } from "@/lib/locale";
import { IN_US_SQL } from "@/lib/match";
import { placeSuggestions } from "@/lib/place-search-core.mjs";

// The search page's place box: GET /api/places?q=Chic -> [{ value, label, kind: "city" | "state" | "remote", count }],
// at most 8. value is what /search?place= takes ("Chicago, IL", "CA", "remote"); count is the open jobs there.
export async function GET(req: Request) {
  await requireUser();
  const url = new URL(req.url);
  try {
    const locale = url.searchParams.get("lang") === "en" ? "en" : url.searchParams.get("lang") === "zh" ? "zh" : await getLocale();
    return NextResponse.json(await placeSuggestions({ query: (s, p) => query(s, p) }, url.searchParams.get("q") ?? "", locale, { inUsSql: IN_US_SQL }));
  } catch (e) {
    console.error("places failed", e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
