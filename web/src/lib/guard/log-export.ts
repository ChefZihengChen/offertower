// The exported file of the AI log (api/guard/export): the rows as they are stored, each run's version and error words, and where
// the check first found something wrong.
import { FIELDS, type Entry } from "./chain.ts";

/** A row of the table ai_run_note: what is kept beside the log about one run. */
export type RunNote = { run_id: string; version: string | null; error_state: "saved" | "none" | "withheld" | "unchecked" | null; error: string | null; removed: string | null };
/** `notes`: by run number; `names`: company and job title by job number, only when the user asked for them; `part`: not the whole
 *  log (`range` then says which part). */
export type ExportedLog = { rows: Entry[]; ok: boolean; from: number | null; why: string | null;
  notes?: Map<string, RunNote>; names?: Map<number, { company: string | null; title: string | null }>; part?: boolean; range?: { run?: string; from?: string; to?: string } };

/** A cell of the CSV. A cell that a spreadsheet could take for a formula is still made plain text; one with a comma, a quote or a
 *  line break (the error words) is quoted. */
const cell = (v: unknown) => { const s = v === null || v === undefined ? "" : String(v), p = /^[=+@-]/.test(s) ? `'${s}` : s; return /[",\r\n]/.test(p) ? `"${p.replaceAll('"', '""')}"` : p; };

/** The tamper check is always of the whole log, whichever part of it is in the file. */
const PART_NOTE = "This file holds a part of the log. The tamper check covers the whole log, not only these rows.";

/** csv: one row a line, with a last column `check` ("ok", or "mismatch" from the first row that does not match on). json: the same rows, and
 *  the check's result on top. A run's version and error stand on the last of its rows that is in the file. */
export function exportFile(format: "csv" | "json", log: ExportedLog, at: Date): string {
  const bad = (seq: number) => !log.ok && log.from !== null && seq >= log.from;
  const last = new Map(log.rows.filter((r) => r.run_id && !r.event.startsWith("undo")).map((r) => [r.run_id, r.seq]));
  const cols = [...FIELDS, ...(log.names ? ["company", "title"] : []), "version", "error_state", "error", "prev_hash", "hash"];
  const rows = log.rows.map((r) => {
    const n = r.run_id && last.get(r.run_id) === r.seq ? log.notes?.get(r.run_id) : undefined;
    const name = log.names?.get(Number(/^card:(\d{1,12})$/.exec(r.subject ?? "")?.[1] ?? 0));
    return { ...r, company: name?.company ?? null, title: name?.title ?? null, version: n?.version ?? null, error_state: n?.error_state ?? null, error: n?.error ?? null } as unknown as Record<string, unknown> & { seq: number };
  });
  if (format === "csv") return [[...cols, "check"].join(","), ...rows.map((r) => [...cols.map((k) => cell(r[k])), bad(r.seq) ? "mismatch" : "ok"].join(",")), ...(log.part ? [`# ${PART_NOTE}`] : [])].join("\r\n") + "\r\n";
  return JSON.stringify({ exported_at: at.toISOString(), ...(log.part ? { range: log.range ?? {}, note: PART_NOTE } : {}), check: { ok: log.ok, mismatch_from: log.from, reason: log.why }, fields: cols,
    rows: rows.map((r) => Object.fromEntries(cols.map((k) => [k, r[k] ?? null]))) }, null, 1) + "\n";
}
