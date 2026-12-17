export type PiiIndex = {
  v: 1; salt: string; built_at: string; name_lens: number[]; whole_lens: number[];
  h: { email: string[]; phone: string[]; url: string[]; name: string[]; passage: string[]; whole: string[] };
};
export const INDEX_FILE: string;
export const SHINGLE: number;
export function buildIndex(o?: { salt?: string; names?: string[]; emails?: string[]; phones?: string[]; urls?: string[];passages?: string[]; answers?: string[] }): PiiIndex;
export function emptyIndex(): PiiIndex;
export function indexIsUsable(x: unknown): x is PiiIndex;
export function scan(text: string, index: PiiIndex | null | undefined): string[];
