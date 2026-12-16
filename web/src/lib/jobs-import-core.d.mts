type Db = { query: (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>; exec: (sql: string) => Promise<void> };
export const BATCH: number;
export const MAX_LINE: number;
export function streamJsonl(file: string, opts?: { onBad?: ((bad: { line: number; reason: "not_json" | "too_large" }) => void) | null; onBytes?: ((n: number) => void) | null }): AsyncGenerator<Record<string, unknown>>;
export function noNul<T>(v: T): T;
export function resolveImport(root: string, rel: unknown): { jobs: string; employers: string | null; error?: undefined } | { error: string; jobs?: undefined; employers?: undefined };
export type ImportResult = { extra_new: number; extra_skipped: number; extra_date: string | null; imported: number; updated: number; closed: number; skipped: number; employers: number; samples_removed: number;
  bad_lines: number; bad_examples: { line: number; reason: "not_json" | "too_large" }[] };
export function importJobs(db: Db, files: { jobs: string; employers: string | null }, opts?: { sampleDir?: string | null; onProgress?: ((n: { part: string; done: number | null; total: number | null }) => void) | null }): Promise<ImportResult>;
