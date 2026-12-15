export const STATE_NAMES: Record<string, [string, string]>;
export function stateName(code: string, locale?: string): string;
export function stateZh(code: string): string;
export function stateLabel(code: string): string;
export function stateFromText(text: unknown): string | null;
export function cleanLocation(raw: unknown): string;
export type PlaceTextOptions = { prefer?: string; full?: boolean };
export function placeText(job: { board_location?: string | null; cities?: string[] | null; states?: string[] | null; workplace?: string | null }, locale?: string, opts?: PlaceTextOptions): string;
