import { fromWebPage, guard } from "@/lib/guard";

// G9: the backup file of the log (ai-log.jsonl) was lost and verify says `backupMissing`: the user starts a new one. The whole log
// is written again from the database, and the action is a log row of its own. Only this app's own page may ask; nothing here
// makes a backup by itself when the old one is gone.
export async function POST(req: Request) {
  if (!fromWebPage(req)) return Response.json({ error: "web_page_only" }, { status: 403 });
  const r = await guard.restartBackup();
  if (!r.ok) return Response.json({ error: r.code }, { status: r.code === "not_missing" ? 409 : 500 });
  return Response.json({ ok: true, rows: r.rows }, { headers: { "Cache-Control": "no-store" } });
}
