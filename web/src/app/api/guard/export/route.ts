import { guard, pageOnly } from "@/lib/guard";
import { exportFile } from "@/lib/guard/log-export";

// The AI log as a file for the user to keep: { format: "csv" | "json" }. Only this app's own page may ask (the user's AI may not), nothing is
// sent anywhere (the browser saves the answer on this computer), and the export is itself a row of the log, written before anything is handed out.
// It holds what the log holds: codes, numbers and check codes, no company name and no personal information.
export async function POST(req: Request) {
  const no = pageOnly(req);
  if (no) return no;
  const body = (await req.json().catch(() => null)) as { format?: unknown } | null;
  const format = body?.format === "csv" || body?.format === "json" ? body.format : null;
  if (!format) return Response.json({ error: "bad_format" }, { status: 400 });
  const log = await guard.exportLog(format);
  if (!log) return Response.json({ error: "log_failed" }, { status: 500 });
  const at = new Date();
  return new Response(exportFile(format, log, at), { headers: { "Content-Type": format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
    "Content-Disposition": `attachment; filename="ai-log-${at.toISOString().slice(0, 10)}.${format}"`, "Cache-Control": "no-store" } });
}
