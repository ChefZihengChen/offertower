import { NextResponse } from "next/server";
import { mail } from "@/lib/mail-auto";

// The daily email check as the page needs it: is this a Mac, the AI tools found and the one to offer, on or off, the time,
// running now, the last run (when, emails read, jobs changed, why it failed), whether to show the failure pop-up today.
// Two independent things: `connected` (the AI tool is chosen, its lock checked, the first sync worked: manual sync, POST /api/mail/sync, needs only this)
// and `schedule` (the daily job is installed: POST /api/mail/schedule). `enabled` is the old name of `schedule` (kept for one round).
// `enabling` / `enablingSchedule` / `enableFailed`: the first sync (the connecting) is going / will install the job when it works / failed (nothing left).
// The failure pop-up (`showFailDialog`) only appears while `schedule` is on and for a failed daily or make-up run, never for a failed manual sync.
// Only reads. The first run takes a minute or two: the page asks again every few seconds while "enabling" or "running" is true.
//   -> { supported, tools: [{ id, name, supported, found, path }], recommended, enabled, enabling, enableFailed: { reason, tool } | null,
//        tool, time, running, lastRun: { startedAt, finishedAt, ok, reason, paused, noJobs, read, updates, dropped, trigger, runId,
//        lastSuccessAt, changed: [{ card, company }], undoable, updated, undone, toPick, tool, why? } | null, showFailDialog,
//        caughtUp: "missed" | "paused" | null }
//   lastRun.updated: jobs this run changed by itself (stays when they are taken back); changed: those still changed; undone: those taken back;
//   toPick: ALL questions still waiting (the badge and the box count the same); picked: this run's questions the user answered (a job picked or
//   "not any of them"; one taken back waits again); updates: what the runner handed in (changes and questions together, as before).
export async function GET() {
  return NextResponse.json(await mail.state());
}
