export type SamplePick = { job_key: string; score?: number | null; score_parts?: unknown; reason?: unknown };
export function replaceSampleCards(
  db: { query: (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]> },
  a: { userId: string; day: string; size: number; expires: string; pickFn: (need: number) => Promise<SamplePick[]> },
): Promise<{ removed: number; added: number }>;
