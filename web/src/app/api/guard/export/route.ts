import { guard, pageOnly } from "@/lib/guard";
import { exportFile } from "@/lib/guard/log-export";
import { parseExport } from "@/lib/guard/export-range";

// The AI log as a file for the user to keep: { format: "csv" | "json", run?, from?, to?, names? }. `run`: that one run; `from` / `to`
// (YYYY-MM-DD in this computer's time, both days included): that period; neither: all of it. Anything else in the body is refused: a
// request that is not understood never becomes an export of everything. `names: true` adds company names and job titles. Only this
// app's own page may ask (the user's AI may not), nothing is sent anywhere (the browser saves the answer on this computer), and the
// export is itself a row of the log, written before anything is handed out. Personal information is never in the file.
export async function POST(req: Request) {
  const no = pageOnly(req);
  if (no) return no;
  const ask = parseExport(await req.json().catch(() => null));
  if (!ask.ok) return Response.json({ error: ask.error }, { status: 400 });
  const log = await guard.exportLog(ask.format, ask.query);
  if (log === "empty") return Response.json({ error: "empty" }, { status: 404 });
  if (!log) return Response.json({ error: "log_failed" }, { status: 500 });
  const at = new Date();
  return new Response(exportFile(ask.format, { ...log, range: ask.range }, at), { headers: { "Content-Type": ask.format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
    "Content-Disposition": `attachment; filename="ai-log-${ask.name ?? at.toISOString().slice(0, 10)}.${ask.format}"`, "X-Log-Entries": String(log.rows.length), "Cache-Control": "no-store" } });
}
