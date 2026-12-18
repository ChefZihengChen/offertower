import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { categoriesOf } from "@/lib/facts-change";

// The names of their own kinds the user has used for facts ("Certificates", "志愿者"), the first used first: for the list in the
// facts form. A name is gone with the last fact that has it. Read only.
export async function GET() {
  const u = await getUser();
  return NextResponse.json({ categories: await categoriesOf(u.id) });
}
