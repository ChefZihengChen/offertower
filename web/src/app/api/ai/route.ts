import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { aiTools, pickAiTool } from "@/lib/tailor-run";

// The AI tools found on this computer and the one "Tailor materials" uses. Looking for them starts nothing.
export async function GET() {
  const u = await getUser();
  return NextResponse.json(await aiTools(u.id));
}

export async function POST(req: Request) {
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as { tool?: unknown } | null;
  if (!(await pickAiTool(u.id, b?.tool))) return NextResponse.json({ ...(await aiTools(u.id)), error: "no_tool" }, { status: 409 });
  return NextResponse.json(await aiTools(u.id));
}
