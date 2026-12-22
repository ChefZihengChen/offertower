import { guard, parseScope } from "@/lib/guard";

// G2: stop AI. The marker file is written before the answer and the processes are killed before it too (lib/guard/core.ts
// stop); the log row follows. Anyone on this computer may stop: stopping is always safe. Only the web page may resume.
//   POST {}                         all AI
//   POST { kind: "fill" }           one kind of action: tailor | fill | mail | chat
//   POST { card: 12 }               every action for job 12
//   POST { kind: "fill", card: 12 } one kind for one job
//   POST { run: "<id>" }            one run that is going, and nothing else; no stop is left behind
// A body that names a run is never read as anything else: a bad number, or a run together with a kind or a job, is a 400,
// and a run that is not going on is answered `ended: false` with nothing stopped.
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  if (b && typeof b === "object" && "run" in b) {
    const { run } = b as { run?: unknown };
    if (typeof run !== "string" || !/^[A-Za-z0-9_-]{1,40}$/.test(run) || "kind" in b || "card" in b) return Response.json({ error: "bad_request" }, { status: 400 });
    await guard.ready();
    return Response.json({ ok: true, ended: await guard.stopRun(run) }, { headers: { "Cache-Control": "no-store" } });
  }
  const sc = parseScope(b);
  if (!sc) return Response.json({ error: "bad_request" }, { status: 400 });
  const st = await guard.stop("user", sc);
  const it = st.items?.find((i) => i.kind === sc.kind && i.card === sc.card);
  return Response.json({ ok: true, stopped: true, stoppedAt: sc.kind || sc.card ? it?.at ?? null : st.at, epoch: sc.kind || sc.card ? it?.epoch ?? 0 : st.epoch,
    scope: { kind: sc.kind, card: sc.card } }, { headers: { "Cache-Control": "no-store" } });
}
