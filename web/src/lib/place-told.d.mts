export function stateSaid(code: string, city: string, raw: string): boolean;
export function placeAsTold(loc: string, raw: string): { kept: string | null; extra: string[] };
export function isWorkplace(loc: string, statement: string | null | undefined, names: (string | null | undefined)[]): boolean;
export function workplaceOf(statement: string | null | undefined, names: (string | null | undefined)[]): string | null;
export function placesBeyond(said: string, raw: string): { city: string; state: string; text: string }[];
