import { guard, parseScope } from "@/lib/guard";

// G2: stop AI. The marker file is written before the answer and the processes are killed before it too (lib/guard/core.ts
// stop); the log row follows. Anyone on this computer may stop: stopping is always safe. Only the web page may resume.
//   POST {}                         all AI
//   POST { kind: "fill" }           one kind of action: tailor | fill | mail | chat
//   POST { card: 12 }               every action for job 12
//   POST { kind: "fill", card: 12 } one kind for one job
export async function POST(req: Request) {
  const b = await req.json().catch(() => null);
  const sc = parseScope(b);
  if (!sc) return Response.json({ error: "bad_request" }, { status: 400 });
  const st = await guard.stop("user", sc);
  const it = st.items?.find((i) => i.kind === sc.kind && i.card === sc.card);
  return Response.json({ ok: true, stopped: true, stoppedAt: sc.kind || sc.card ? it?.at ?? null : st.at, epoch: sc.kind || sc.card ? it?.epoch ?? 0 : st.epoch,
    scope: { kind: sc.kind, card: sc.card } }, { headers: { "Cache-Control": "no-store" } });
}
