type Db = { query: (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>; exec: (sql: string) => Promise<void> };
export function readJsonl(file: string): Record<string, unknown>[];
export function localToday(now?: Date): string;
export function loadSample(dir: string, today?: string): { jobs: Record<string, unknown>[]; employers: Record<string, unknown>[]; days: number };
export function importSampleIfEmpty(db: Db, dir: string, today?: string): Promise<number>;
