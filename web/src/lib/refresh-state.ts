import "server-only";
import { one, q } from "./db";
import type { RefreshState, RefreshStatus } from "./refresh-core.mjs";

// The table itself is made in db/parts/90_refresh.sql, which is applied every time the database starts.

type Row = {
  last_started_at: Date | string | null; last_success_at: Date | string | null; status: string | null;
  imported: number; closed: number; error_code: string | null; error_tail: string | null; swapped: number; swapped_at: Date | string | null;
  extra_choice: string | null; extra_problem: string | null; extra_data_at: Date | string | null; extra_source_at: Date | string | null;
  extra_ok_at: Date | string | null; extra_first_done_at: Date | string | null; extra_first_added: number | null; extra_due_at: Date | string | null; extra_fails: number; extra_base: number | null;
  extra_prompt_day: string | null; extra_skip_until: Date | string | null; extra_quiet: boolean; extra_retry_day: string | null; extra_retries: number;
  extra_pending_at: Date | string | null; extra_added: number | null; extra_bytes: number | null; extra_busy_day: string | null; extra_in_day: string | null;
};
const ms = (v: Date | string | null) => (v == null ? null : new Date(v).getTime());

export async function readState(): Promise<RefreshState> {
  const r = await one<Row>("select * from public.refresh_state where id = 1");
  return {
    lastStartedAt: ms(r?.last_started_at ?? null), lastSuccessAt: ms(r?.last_success_at ?? null),
    status: (r?.status ?? null) as RefreshStatus | null, imported: r?.imported ?? 0, closed: r?.closed ?? 0,
    errorCode: r?.error_code ?? null, errorTail: r?.error_tail ?? null,
    swapped: r?.swapped ?? 0, swappedAt: ms(r?.swapped_at ?? null),
    extraChoice: r?.extra_choice === "on" || r?.extra_choice === "off" ? r.extra_choice : null,
    extraProblem: r?.extra_problem === "failed" || r?.extra_problem === "partial" || r?.extra_problem === "stale" || r?.extra_problem === "format" ? r.extra_problem : null,
    extraDataAt: ms(r?.extra_data_at ?? null), extraSourceAt: ms(r?.extra_source_at ?? null), extraOkAt: ms(r?.extra_ok_at ?? null),
    extraFirstDoneAt: ms(r?.extra_first_done_at ?? null), extraFirstAdded: r?.extra_first_added ?? null, extraDueAt: ms(r?.extra_due_at ?? null),
    extraFails: r?.extra_fails ?? 0, extraBase: r?.extra_base ?? null,
    extraPromptDay: r?.extra_prompt_day ?? null, extraSkipUntil: ms(r?.extra_skip_until ?? null), extraQuiet: r?.extra_quiet === true,
    extraRetryDay: r?.extra_retry_day ?? null, extraRetries: r?.extra_retries ?? 0, extraPendingAt: ms(r?.extra_pending_at ?? null),
    extraBusyDay: r?.extra_busy_day ?? null, extraInDay: r?.extra_in_day ?? null, extraAdded: r?.extra_added ?? null, extraBytes: r?.extra_bytes == null ? null : Number(r.extra_bytes),
  };
}

const COLS: Record<keyof RefreshState, string> = {
  lastStartedAt: "last_started_at", lastSuccessAt: "last_success_at", status: "status", imported: "imported",
  closed: "closed", errorCode: "error_code", errorTail: "error_tail", swapped: "swapped", swappedAt: "swapped_at",
  extraChoice: "extra_choice", extraProblem: "extra_problem", extraDataAt: "extra_data_at", extraSourceAt: "extra_source_at", extraOkAt: "extra_ok_at",
  extraFirstDoneAt: "extra_first_done_at", extraFirstAdded: "extra_first_added", extraDueAt: "extra_due_at", extraFails: "extra_fails", extraBase: "extra_base",
  extraPromptDay: "extra_prompt_day", extraSkipUntil: "extra_skip_until", extraQuiet: "extra_quiet", extraRetryDay: "extra_retry_day", extraRetries: "extra_retries",
  extraPendingAt: "extra_pending_at", extraAdded: "extra_added", extraBytes: "extra_bytes", extraBusyDay: "extra_busy_day", extraInDay: "extra_in_day",
};
const isTime = (k: string) => k === "lastStartedAt" || k === "lastSuccessAt" || k === "swappedAt" || /^extra\w+(At|Until)$/.test(k);

export async function writeState(patch: Partial<RefreshState>) {
  const keys = Object.keys(patch) as (keyof RefreshState)[];
  if (!keys.length) return;
  const vals = keys.map((k) => (isTime(k) && patch[k] != null ? new Date(patch[k] as number).toISOString() : patch[k]));
  await q(
    `insert into public.refresh_state (id, ${keys.map((k) => COLS[k]).join(", ")}) values (1, ${keys.map((_, i) => `$${i + 1}`).join(", ")})
     on conflict (id) do update set ${keys.map((k, i) => `${COLS[k]} = $${i + 1}`).join(", ")}, updated_at = now()`, vals);
}

/** A manual `node oj.mjs jobs import` that went through also counts as a refresh. */
export async function noteManualImport(r: { imported?: number; closed?: number }) {
  try {
    await writeState({ lastSuccessAt: Date.now(), status: "ok", imported: r.imported ?? 0, closed: r.closed ?? 0, errorCode: null, errorTail: null });
  } catch (e) {
    console.error("[open-jobhunt] could not note the import time", e);
  }
}

