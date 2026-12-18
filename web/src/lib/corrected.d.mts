import type { Fact, Told, Was } from "./types";

export type CorrectedTools = { numbersSaid: (s: string | null | undefined) => string[]; datesIn: (s: string | null | undefined) => Set<string>; claims: [RegExp, RegExp][][] };
export function asCorrected(given: Fact[], tools: CorrectedTools): Fact[];
export type Changes = { older: Fact[]; then: Fact[]; touched: (id: number, held?: Told[]) => boolean;
  review: (parts: string[], ids: number[] | null, held?: Told[], o?: { heads?: string[]; lost?: number[]; under?: string }) => { now: string[]; mark: string } | null;
  told: (ids: number[] | null, held?: Told[], lost?: number[]) => Told[]; wrote: (ids: number[] | null, held?: Told[]) => Told[] };
export function changesSince(onFile: Fact[], at: string, tools: CorrectedTools, read?: string | null): Changes;
export function leftBehind(fact: Fact, all: Fact[], at: string, tools: CorrectedTools): [number, Was[]][];
