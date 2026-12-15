export const STATE_NAMES: Record<string, [string, string]>;
export function stateName(code: string, locale?: string): string;
export function cleanLocation(raw: unknown): string;
export type PlaceTextOptions = { prefer?: string; full?: boolean };
export function placeText(job: { board_location?: string | null; cities?: string[] | null; states?: string[] | null; workplace?: string | null }, locale?: string, opts?: PlaceTextOptions): string;
