export type Parsed = { cities: string[]; states: string[]; remote: boolean };
export { STATE_NAMES, stateName, cleanLocation } from "./place-text.mjs";
export const ZH_CITIES: Record<string, string>;
export function normKey(s: unknown): string;
export function cityKnown(value: string): boolean;
export function parsePlaces(raw: unknown): Parsed;
export function canonicalCity(city: string, st: string): string;
export function aliasCity(typed: unknown): string | null;
export function placesForJob(boardLocation: unknown, states?: string[] | null): { cities: string[]; states: string[] };
