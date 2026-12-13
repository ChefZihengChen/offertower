type Db = { query: (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>; exec: (sql: string) => Promise<void> };
export const BATCH: number;
export function streamJsonl(file: string): AsyncGenerator<Record<string, unknown>>;
export function resolveImport(root: string, rel: unknown): { jobs: string; employers: string | null; error?: undefined } | { error: string; jobs?: undefined; employers?: undefined };
export type ImportResult = { imported: number; updated: number; closed: number; skipped: number; employers: number; samples_removed: number };
export function importJobs(db: Db, files: { jobs: string; employers: string | null }, opts?: { sampleDir?: string | null }): Promise<ImportResult>;
