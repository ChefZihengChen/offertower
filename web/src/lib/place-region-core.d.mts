export type Region = { label: string; zh: string; state: string; stateName: string; counties: string[]; cities: string[]; textMatch: string; textStrip: string; aliases: string[]; zhAliases: string[] };
export const REGIONS: Record<string, Region>;
export function isRegion(v: unknown): v is string;
export function regionLabel(id: string): string;
export function regionZh(id: string): string;
export function regionWhere(id: string, alias: string, arg: (v: unknown) => string): string;
export function regionFromText(text: unknown): string | null;
export function regionTyped(typed: unknown): { id: string; explicit: boolean } | null;
export function regionCitiesFirst(id: string, cities: string[] | null | undefined): string[];
