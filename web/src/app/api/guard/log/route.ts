import { guard } from "@/lib/guard";

// G8: the AI-activity list, one line per thing that happened.
//   ?who=chat_ai|background_ai|mail|extension|user|system  ?days=30  ?undoable=1  ?job=<card number>  ?page=1   (50 a page)
//   { items: [{ id, at, who, action, jobId, tokens, billing, domain, result, undo: "can"|"done"|"partial"|"no", undoWhy, blockedKind, tool,
//               ranAt, ranEndAt, model, trigger: "manual"|"schedule"|"catchup"|"enable"|"retry"|"button"|"chat"|"auto"|null,
//               seqTo, rows, ms, recorded, client, at_step, after_step, made, steps }], total, page, pageSize, sum, capped }
//   trigger: what started it. A mail check: manual = the user pressed sync, schedule = the daily job, catchup = a make-up run, enable = the first
//   sync when turning the daily job on, retry = the old "try again". Anything else: button = pressed on the page, chat = asked in the chat,
//   auto = the app went on by itself. null: the line does not say (lib/guard/README.md, "Steps, export, what changed", has the other fields).
// It holds no personal information and no content: the log has only codes (db/parts/95_guard.sql).
export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  const num = (k: string) => { const n = Number(p.get(k)); return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined; };
  const r = await guard.listRuns({ who: p.get("who") ?? undefined, days: num("days"), undoable: p.get("undoable") === "1", job: num("job"), page: num("page") });
  return Response.json(r, { headers: { "Cache-Control": "no-store" } });
}
