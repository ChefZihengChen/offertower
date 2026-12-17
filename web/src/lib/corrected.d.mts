import type { Fact, Was } from "./types";

export type CorrectedTools = { numbersSaid: (s: string | null | undefined) => string[]; datesIn: (s: string | null | undefined) => Set<string>; claims: [RegExp, RegExp][][] };
export function asCorrected(given: Fact[], tools: CorrectedTools): Fact[];
export type Changes = { older: Fact[]; then: Fact[]; goneIn: (text: string, ids: number[] | null) => string[]; touched: (id: number) => boolean };
export function changesSince(onFile: Fact[], at: string, tools: CorrectedTools): Changes;
export function leftBehind(fact: Fact, all: Fact[], at: string, tools: CorrectedTools): [number, Was[]][];
