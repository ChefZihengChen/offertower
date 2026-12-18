import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";
import { pageOnly } from "@/lib/guard";

// The daily job's own switch. POST { on: boolean, tool?, time?: "07:00" }. `on` must be true or false (else 422 { code: "bad_request" }).
// on: true  -> only the launchd job is installed. Not connected yet: the first sync (as POST /api/mail/sync) runs first and the job is
//              installed when it works (returns { ok: true, started: true }, GET /api/mail says enabling: true, enablingSchedule: true).
//              Connected: the job is installed at once ({ ok: true, started: false }). While AI is stopped: 409 { code: "ai_stopped" }.
// on: false -> only the job is taken out. The connection, the record and manual sync stay. (While the first sync is going: the job
//              is simply not installed after it.) 500 { code: "launchctl" } when the job could not be taken out.
export async function POST(req: Request) {
  const no = pageOnly(req);   // the user's own press on the page, never the AI's or another program's call
  if (no) return no;
  const b = ((await req.json().catch(() => null)) ?? {}) as { on?: unknown; tool?: unknown; time?: unknown };
  const r = await mail.schedule({ on: b.on, tool: b.tool, time: b.time });
  return NextResponse.json(r, { status: r.ok ? 200 : r.code === "test_guard" ? 403 : r.code === "ai_stopped" ? 409 : r.code === "launchctl" ? 500 : 422 });
}
