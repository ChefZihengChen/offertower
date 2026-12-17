// The log's hash chain: pure functions, no database, no files. Used by the guard and by its tests.
import crypto from "node:crypto";

export const GENESIS = "0".repeat(64);

/** One log row as it is stored. Every text field is a short code or empty (db/parts/95_guard.sql refuses more). */
export type Entry = {
  seq: number; at: string; event: string; run_id: string | null; actor: string; action: string; subject: string | null;
  tool: string | null; status: string | null; tokens: number | null; billing: string | null; host: string | null;
  digest: string | null; note: string | null; epoch: number | null; prev_hash: string; hash: string;
};
export type NewEntry = Omit<Entry, "seq" | "prev_hash" | "hash">;

export const FIELDS = ["seq", "at", "event", "run_id", "actor", "action", "subject", "tool", "status", "tokens", "billing", "host", "digest", "note", "epoch"] as const;

/** SHA-256 of the row's fields in a fixed order (as JSON, so a field cannot slide into its neighbour) and the hash of
 *  the row before it. Changing any field of any row changes its hash and every hash after it. */
export function hashOf(e: Omit<Entry, "hash">): string {
  const body = JSON.stringify(FIELDS.map((k) => e[k] ?? null));
  return crypto.createHash("sha256").update(e.prev_hash + "\n" + body).digest("hex");
}

export function link(prev: { seq: number; hash: string } | null, n: NewEntry): Entry {
  const base = { ...n, seq: (prev?.seq ?? 0) + 1, prev_hash: prev?.hash ?? GENESIS };
  return { ...base, hash: hashOf(base) };
}

export type Problem = { seq: number; kind: string };

/** Walk the chain; the first row that is not the next number, does not carry the hash of the one before, or does not
 *  hash to what it says, is the problem. */
export function firstBreak(rows: Entry[]): Problem | null {
  let prev: Entry | null = null;
  for (const r of rows) {
    if (r.seq !== (prev?.seq ?? 0) + 1) return { seq: (prev?.seq ?? 0) + 1, kind: "missing_row" };
    if (r.prev_hash !== (prev?.hash ?? GENESIS)) return { seq: r.seq, kind: "broken_link" };
    if (hashOf(r) !== r.hash) return { seq: r.seq, kind: "changed_row" };
    prev = r;
  }
  return null;
}

export const entryLine = (e: Entry) => JSON.stringify(FIELDS.map((k) => e[k] ?? null).concat([e.prev_hash, e.hash])) + "\n";

/** A line of the log file back into a row; null when it is not one. */
export function parseLine(line: string): Entry | null {
  try {
    const a = JSON.parse(line);
    if (!Array.isArray(a) || a.length !== FIELDS.length + 2) return null;
    const e = Object.fromEntries(FIELDS.map((k, i) => [k, a[i]])) as unknown as Entry;
    e.prev_hash = a[FIELDS.length];
    e.hash = a[FIELDS.length + 1];
    return Number.isSafeInteger(e.seq) && typeof e.hash === "string" && typeof e.prev_hash === "string" ? e : null;
  } catch { return null; }
}
