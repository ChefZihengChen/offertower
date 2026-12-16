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
  // the optional extra jobs (lib/extra.ts); all times in ms
  extraChoice: "on" | "off" | null; extraProblem: "failed" | "partial" | "stale" | "format" | null;
  extraDataAt: number | null; extraSourceAt: number | null; extraOkAt: number | null;
  extraFirstDoneAt: number | null; extraFirstAdded: number | null; extraDueAt: number | null; extraFails: number; extraBase: number | null;
};
export type RefreshNote = { age: { unit: "now" | "hours" | "days"; n: number } | null; running: boolean; problem: "no_python" | "offline" | "failed" | null; refused: boolean };
type Spawn = (cmd: string, args: string[], opts: Record<string, unknown>) => unknown;
export function shouldRefresh(a: { now: number; onboarded: boolean; lastSuccessAt: number | null; running: boolean; env?: Record<string, string | undefined>; status?: string | null; lastStartedAt?: number | null; firstCheck?: boolean; force?: boolean }): { go: boolean; why: string };
export function pythonCandidates(platform: string): string[];
export function tailOf(text: unknown): string;
export function runPipeline(a: { spawn: Spawn; platform: string; cwd: string; env?: Record<string, string | undefined>; timeoutMs?: number }): Promise<{ kind: RefreshStatus | "busy"; code?: string; tail: string }>;
export function refreshOnce(deps: {
  now: () => number; spawn: Spawn; platform: string; cwd: string; env?: Record<string, string | undefined>;
  state: { set: (patch: Partial<RefreshState>) => Promise<void> };
  importJobs: () => Promise<{ imported?: number; closed?: number }>;
  extra?: {
    enabled: () => Promise<boolean>; read: () => Promise<ExtraReaderAnswer>; phase: (p: ExtraPhase) => Promise<void>;
    noted: (a: ExtraReaderAnswer) => Promise<void>; discard?: () => Promise<void>; imported: (a: ExtraReaderAnswer, n: { imported?: number; closed?: number }) => Promise<void>;
  };
}): Promise<{ ok: boolean; status: string; code?: string; imported?: number; closed?: number }>;
export function ageOf(updatedAt: number, now: number): { unit: "now" | "hours" | "days"; n: number };
export function refreshNote(s: { running: boolean; lastSuccessAt: number | null; status: string | null; code?: string | null }, now: number): RefreshNote | null;
export function refreshText(note: RefreshNote | null, t: (zh: string, en: string) => string): string;
export function sampleBannerText(s: { auto: boolean; status: string | null; onboarded: boolean; code?: string | null }, t: (zh: string, en: string) => string): string;
export const SWAP_NOTE_MS: number;
export function swappedCount(s: { swapped?: number | null; swappedAt?: number | null }, now: number): number;
export function swappedText(n: number, t: (zh: string, en: string) => string): string;
export const EXTRA_READ_TIMEOUT_MS: number;
export const EXTRA_MAX_WAIT_MS: number;
export const EXTRA_DONE_NOTE_MS: number;
export type ExtraReaderAnswer = {
  status: "ok" | "stale" | "offline" | "failed" | "off"; code?: string; format?: boolean; message?: string;
  unchanged?: boolean; dataDate?: string | null; dataAt?: string | null; sourceAt?: string | null; jobs?: number; boards?: Record<string, number>; failed?: string[];
  bytes?: number; requests?: number; maxRssMb?: number;
};
export function extraBackoffMs(fails: number): number;
export function extraRetryPatch(st: Pick<RefreshState, "extraChoice" | "extraDueAt" | "extraFails">, now: number): Partial<RefreshState> | null;
export function runExtraReader(a: { spawn: Spawn; execPath: string; script: string; nodeArgs?: string[]; cwd: string; env?: Record<string, string | undefined>; timeoutMs?: number; onChild?: (c: { kill: () => void } | null) => void }): Promise<ExtraReaderAnswer>;
export function extraOutcome(res: ExtraReaderAnswer, st: Pick<RefreshState, "extraFails">, now: number): Partial<RefreshState>;
export type ExtraPhase = "queued" | "downloading" | "merging" | null;
export type ExtraProblem = "failed" | "partial" | "stale" | "format" | null;
/** What refreshView() and GET /api/refresh/status give as `extra` (dates are YYYY-MM-DD in the user's time zone). */
export type ExtraView = {
  choice: "on" | "off" | null; phase: ExtraPhase; ever_ok: boolean; first_done_at: number | null; first_added: number | null;
  problem: ExtraProblem; data_date: string | null; source_date: string | null;
  companies: string[]; can_ask: boolean;
  counts: { in_library: number; will_remove: number; will_remove_undecided: number; will_keep: number };
};
export type ExtraLine = { id: string; tone: "blue" | "green" | "gray"; text: string; append: boolean; search: boolean };
export function extraLine(s: { note: RefreshNote | null; swapped?: number; extra: Pick<ExtraView, "choice" | "phase" | "ever_ok" | "first_done_at" | "first_added" | "problem" | "data_date" | "source_date"> | null; now: number },
  t: (zh: string, en: string) => string, date?: (iso: string) => string): ExtraLine | null;
