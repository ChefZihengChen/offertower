export function stateSaid(code: string, city: string, raw: string): boolean;
export function placeAsTold(loc: string, raw: string): { kept: string | null; extra: string[] };
export function placesBeyond(said: string, raw: string): { city: string; state: string; text: string }[];
