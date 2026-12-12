import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { makeBase } from "@/lib/base";
import { AiLimit, NoAiError } from "@/lib/claude";
import { getLocale } from "@/lib/locale";

export const maxDuration = 120;

export async function POST() {
  const u = await getUser();
  try {
    return NextResponse.json(await makeBase(u.id, await getLocale()));
  } catch (e) {
    if (e instanceof AiLimit) return NextResponse.json({ error: "ai_limit", code: e.code, purpose: e.purpose, limit: e.limit }, { status: 429 });
    if (e instanceof NoAiError) return NextResponse.json({ error: "no_ai" }, { status: 503 });
    if ((e as Error)?.message === "no_facts") return NextResponse.json({ error: "no_facts" }, { status: 400 });
    console.error("base resume failed", e);
    return NextResponse.json({ error: "ai_failed" }, { status: 502 });
  }
}
