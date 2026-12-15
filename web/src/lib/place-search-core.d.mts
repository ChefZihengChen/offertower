export const MAX_SUGGESTIONS: number;
export type PlaceSuggestion = { value: string; label: string; kind: "city" | "state" | "remote"; count: number };
export function placeSuggestions(db: { query: (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]> }, q: unknown, locale?: string): Promise<PlaceSuggestion[]>;
