import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { refuseKeys } from "@/lib/guard";
import { saveProfile } from "@/lib/profile-save";

// Changes to the profile from the profile and onboarding pages; the rules are in lib/profile-save.ts.
export async function POST(req: Request) {
  const u = await getUser();
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b || typeof b !== "object" || Array.isArray(b)) return NextResponse.json({ error: "bad_request" }, { status: 400 });
  const keyBad = refuseKeys(b);   // nothing shaped like a credential is saved (lib/guard/key-shape.ts)
  if (keyBad) return keyBad;
  try {
    return await saveProfile(u.id, b);
  } catch (e) {
    console.error("profile save failed", e);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
