export const MAX_SUGGESTIONS: number;
export type PlaceSuggestion = { value: string; label: string; kind: "city" | "state" | "region" | "remote"; count: number; hint?: string };
export function placeSuggestions(db: { query: (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]> }, q: unknown, locale?: string, opts?: { inUsSql?: string }): Promise<PlaceSuggestion[]>;
