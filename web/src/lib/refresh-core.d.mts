export const REFRESH_AFTER_MS: number;
export const CHECK_EVERY_MS: number;
export const PIPELINE_TIMEOUT_MS: number;
export const NO_PYTHON_RETRY_MS: number;
export function isPythonShell(text: unknown): boolean;
export type RefreshStatus = "ok" | "offline" | "no_python" | "failed";
export type RefreshState = {
  lastStartedAt: number | null; lastSuccessAt: number | null; status: RefreshStatus | null;
  imported: number; closed: number; errorCode: string | null; errorTail: string | null;
  swapped: number; swappedAt: number | null;
};
export type RefreshNote = { age: { unit: "now" | "hours" | "days"; n: number } | null; running: boolean; problem: "no_python" | "offline" | "failed" | null; refused: boolean };
type Spawn = (cmd: string, args: string[], opts: Record<string, unknown>) => unknown;
export function shouldRefresh(a: { now: number; onboarded: boolean; lastSuccessAt: number | null; running: boolean; env?: Record<string, string | undefined>; status?: string | null; lastStartedAt?: number | null; firstCheck?: boolean }): { go: boolean; why: string };
export function pythonCandidates(platform: string): string[];
export function tailOf(text: unknown): string;
export function runPipeline(a: { spawn: Spawn; platform: string; cwd: string; env?: Record<string, string | undefined>; timeoutMs?: number }): Promise<{ kind: RefreshStatus | "busy"; code?: string; tail: string }>;
export function refreshOnce(deps: {
  now: () => number; spawn: Spawn; platform: string; cwd: string; env?: Record<string, string | undefined>;
  state: { set: (patch: Partial<RefreshState>) => Promise<void> };
  importJobs: () => Promise<{ imported?: number; closed?: number }>;
}): Promise<{ ok: boolean; status: string; code?: string; imported?: number; closed?: number }>;
export function ageOf(updatedAt: number, now: number): { unit: "now" | "hours" | "days"; n: number };
export function refreshNote(s: { running: boolean; lastSuccessAt: number | null; status: string | null; code?: string | null }, now: number): RefreshNote | null;
export function refreshText(note: RefreshNote | null, t: (zh: string, en: string) => string): string;
export function sampleBannerText(s: { auto: boolean; status: string | null; onboarded: boolean; code?: string | null }, t: (zh: string, en: string) => string): string;
export const SWAP_NOTE_MS: number;
export function swappedCount(s: { swapped?: number | null; swappedAt?: number | null }, now: number): number;
export function swappedText(n: number, t: (zh: string, en: string) => string): string;
