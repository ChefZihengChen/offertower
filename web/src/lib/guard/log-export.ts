// The exported file of the AI log (api/guard/export): the rows as they are stored, and where the check first found something wrong.
import { FIELDS, type Entry } from "./chain.ts";

export type ExportedLog = { rows: Entry[]; ok: boolean; from: number | null; why: string | null };
const COLS = [...FIELDS, "prev_hash", "hash"] as const;
/** A cell of the CSV. The log holds codes only; a cell that a spreadsheet could take for a formula is still made plain text. */
const cell = (v: unknown) => { const s = v === null || v === undefined ? "" : String(v), p = /^[=+@-]/.test(s) ? `'${s}` : s; return /[",\n]/.test(p) ? `"${p.replaceAll('"', '""')}"` : p; };

/** csv: one row a line, with a last column `check` ("ok", or "mismatch" from the first row that does not match on). json: the same rows, and
 *  the check's result on top. */
export function exportFile(format: "csv" | "json", log: ExportedLog, at: Date): string {
  const bad = (seq: number) => !log.ok && log.from !== null && seq >= log.from;
  if (format === "csv") return [[...COLS, "check"].join(","), ...log.rows.map((r) => [...COLS.map((k) => cell(r[k])), bad(r.seq) ? "mismatch" : "ok"].join(","))].join("\r\n") + "\r\n";
  return JSON.stringify({ exported_at: at.toISOString(), check: { ok: log.ok, mismatch_from: log.from, reason: log.why }, fields: COLS, rows: log.rows.map((r) => Object.fromEntries(COLS.map((k) => [k, r[k] ?? null]))) }, null, 1) + "\n";
}
