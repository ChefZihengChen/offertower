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
  // downloads that start by themselves (lib/refresh.ts): the day the pop-up was shown, "not today", "no pop-up each day", retries today, data waiting to go into the library
  extraPromptDay: string | null; extraSkipUntil: number | null; extraQuiet: boolean; extraRetryDay: string | null; extraRetries: number;
  extraPendingAt: number | null; extraAdded: number | null; extraBytes: number | null; extraBusyDay: string | null;
  /** the user's day on which jobs went into the library last; extraAdded is the sum of that day (null: none known) */
  extraInDay: string | null;
};
export type RefreshNote = { age: { unit: "now" | "hours" | "days"; n: number } | null; running: boolean; problem: "no_python" | "offline" | "failed" | null; refused: boolean; boards?: RefreshBoards | null };
/** The reading of the job boards as the page shows it: waiting = how many slow ones are left (names: up to three of them); early = what
 *  was read is in the library already; reading false = all read, the jobs are being sorted. */
export type RefreshBoards = { done: number | null; total: number | null; waiting: number; names: string[]; early: boolean; reading: boolean };
type PipelineNote = { part: string; done: number | null; total: number | null; names?: unknown };
type PipelineAnswer = { kind: RefreshStatus | "busy"; code?: string; tail: string };
type RefreshAnswer = { ok: boolean; status: string; code?: string; imported?: number; closed?: number };
export const READ_ONLY: string[];
export const BUILD_ONLY: string[];
export const EARLY_BUILD_MS: number;
export function refreshBoards(deps: {
  now: () => number; state: { set: (patch: Partial<RefreshState>) => Promise<void> };
  read: (onNote: (n: PipelineNote) => void) => Promise<PipelineAnswer>;
  build: (o: { boardsRead: boolean; before?: { imported?: number } }) => Promise<RefreshAnswer>;
  onBoards?: (b: RefreshBoards | null) => void; earlyMs?: number;
}): Promise<RefreshAnswer>;
export function boardsText(b: RefreshBoards | null | undefined, t: (zh: string, en: string) => string): string;
type Spawn = (cmd: string, args: string[], opts: Record<string, unknown>) => unknown;
export function shouldRefresh(a: { now: number; onboarded: boolean; lastSuccessAt: number | null; running: boolean; env?: Record<string, string | undefined>; status?: string | null; lastStartedAt?: number | null; firstCheck?: boolean; force?: boolean }): { go: boolean; why: string };
export function pythonCandidates(platform: string): string[];
export function tailOf(text: unknown): string;
export function runPipeline(a: { spawn: Spawn; platform: string; cwd: string; env?: Record<string, string | undefined>; args?: string[]; timeoutMs?: number; onProgress?: ((n: PipelineNote) => void) | null }): Promise<PipelineAnswer>;
export function refreshOnce(deps: {
  now: () => number; spawn: Spawn; platform: string; cwd: string; env?: Record<string, string | undefined>;
  state: { set: (patch: Partial<RefreshState>) => Promise<void> };
  importJobs: () => Promise<{ imported?: number; closed?: number; extra_new?: number; extra_skipped?: number }>;
  onProgress?: (n: { part: string; done: number | null; total: number | null }) => void;
  args?: string[]; boardsRead?: boolean; before?: { imported?: number };
  extra?: { retry?: () => Promise<void>; imported?: (n: { imported?: number; closed?: number; extra_new?: number; extra_skipped?: number }) => Promise<void> };
}): Promise<{ ok: boolean; status: string; code?: string; imported?: number; closed?: number }>;
export function ageOf(updatedAt: number, now: number): { unit: "now" | "hours" | "days"; n: number };
export function refreshNote(s: { running: boolean; lastSuccessAt: number | null; status: string | null; code?: string | null; boards?: RefreshBoards | null }, now: number): RefreshNote | null;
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
export function runExtraReader(a: { spawn: Spawn; execPath: string; script: string; nodeArgs?: string[]; cwd: string; env?: Record<string, string | undefined>; timeoutMs?: number; onChild?: (c: { pid?: number; kill: () => boolean; once?: (e: string, f: () => void) => unknown } | null) => void; onProgress?: (n: unknown) => void }): Promise<ExtraReaderAnswer>;
export function extraOutcome(res: ExtraReaderAnswer, st: Pick<RefreshState, "extraFails"> & Partial<Pick<RefreshState, "extraProblem">>, now: number, inToday?: boolean): Partial<RefreshState>;
export type ExtraPhase = "queued" | "downloading" | "merging" | null;
export type ExtraProblem = "failed" | "partial" | "stale" | "format" | null;
/** What refreshView() and GET /api/refresh/status give as `extra` (dates are YYYY-MM-DD in the user's time zone). */
export type ExtraProgress = {
  /** download = fetching the data (part look: the lists, unit "sources"; part jobs: the job texts, unit "jobs"); sort = the pipeline
   *  (part wait: another update runs; boards: what was read of the other companies before, from this computer, unit "pages"; filter: unit "jobs"; merge, write: no numbers);
   *  import = into the library (part bytes: unit "bytes" of the file; part index: the last step, no numbers) */
  step: "download" | "sort" | "import"; part: "look" | "jobs" | "wait" | "boards" | "filter" | "merge" | "write" | "bytes" | "index";
  done: number | null; total: number | null; unit: "sources" | "jobs" | "pages" | "bytes" | null;
  /** bytes fetched from the source so far (download only) */
  bytes: number;
  /** inside the source being looked at (part look): how much of its list was read, 0 to 1 */
  frac?: number | null;
  /** ms since 1970 when `done` last grew or the part changed: the page says "still waiting" when this is old */
  movedAt: number;
};
export type ExtraView = {
  /** never asked counts as "on" */
  choice: "on" | "off"; asked: boolean; phase: ExtraPhase;
  progress: ExtraProgress | null; quiet: boolean; skipped_today: boolean; prompted_today: boolean; retries_today: number;
  /** data waits for the library: only a try that failed has planned another (retry_due); one the user stopped has not */
  pending: boolean; retry_due: boolean; added: number | null;
  /** "stop all AI" is on (lib/guard): the update is paused, and whatever an earlier run said about itself is not shown */
  ai_stopped: boolean;
  /** today's update began and did not end well, and nothing runs now */
  cut_short: boolean;
  /** the count of the last import, whatever day it was (`added` is today's); only the line that says how it went uses it */
  last_added: number | null;
  /** this run fills in the rest of a part that went in earlier today (kept for the whole run) */
  rest: boolean; last_bytes: number | null;
  /** ms since 1970 of the last time jobs were put into the library (null: never); `added` is for that import only, 0 when the last run imported nothing */
  ok_at: number | null; ever_ok: boolean; first_done_at: number | null; first_added: number | null;
  problem: ExtraProblem; data_date: string | null; source_date: string | null;
  companies: string[];
  counts: { in_library: number; will_remove: number; will_remove_undecided: number; will_keep: number };
};
export type ExtraLine = { id: string; tone: "blue" | "green" | "gray"; text: string; append: boolean; search: boolean; action: "retry" | "continue" | null };
export function extraLine(s: { note: RefreshNote | null; swapped?: number; now: number;
    extra: Pick<ExtraView, "choice" | "phase" | "ever_ok" | "first_done_at" | "first_added" | "added" | "last_added" | "pending" | "retry_due" | "skipped_today" | "retries_today" | "progress" | "problem" | "source_date" | "ok_at"> & Partial<Pick<ExtraView, "ai_stopped" | "cut_short">> | null },
  t: (zh: string, en: string) => string, date?: (iso: string) => string): ExtraLine | null;
export function aiStoppedClosingText(t: (zh: string, en: string) => string): string;
export function aiStoppedText(t: (zh: string, en: string) => string): string;
export function stoppedToday(t: (zh: string, en: string) => string): string;
