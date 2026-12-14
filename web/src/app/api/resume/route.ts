import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { makeBase } from "@/lib/base";

export const maxDuration = 120;

export async function POST() {
  const u = await getUser();
  try {
    return NextResponse.json(await makeBase(u.id));
  } catch (e) {
    if ((e as Error)?.message === "no_facts") return NextResponse.json({ error: "no_facts" }, { status: 400 });
    console.error("base resume failed", e);
    return NextResponse.json({ error: "failed" }, { status: 502 });
  }
}
