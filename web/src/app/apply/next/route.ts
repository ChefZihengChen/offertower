import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { toApply } from "@/lib/cards";
import { nextReady, parseRun } from "@/lib/queue";

// "Submitted, next" and "Skip for now": the next job whose pack the user's AI wrote and that is not yet seen in this
// run (`run` holds the ones already shown, applied or skipped). When none is left, the list says the ready ones are done.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const u = await getUser();
  const from = Number(url.searchParams.get("from"));
  const run = parseRun(url.searchParams.get("run"));
  const next = nextReady(await toApply(u.id), from, [...run, from]);
  return NextResponse.redirect(new URL(next ? `/apply/${next.id}?run=${[...run, from].join(",")}` : "/apply?done=1", url));
}
