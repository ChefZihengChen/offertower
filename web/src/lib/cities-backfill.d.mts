export function backfillCities(db: { query: (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]> }, log?: (...a: unknown[]) => void): Promise<number>;
