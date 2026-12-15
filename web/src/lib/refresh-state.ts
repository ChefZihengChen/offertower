import "server-only";
import { one, q } from "./db";
import type { RefreshState, RefreshStatus } from "./refresh-core.mjs";

// The table itself is made in db/parts/90_refresh.sql, which is applied every time the database starts.

type Row = {
  last_started_at: Date | string | null; last_success_at: Date | string | null; status: string | null;
  imported: number; closed: number; error_code: string | null; error_tail: string | null; swapped: number; swapped_at: Date | string | null;
};
const ms = (v: Date | string | null) => (v == null ? null : new Date(v).getTime());

export async function readState(): Promise<RefreshState> {
  const r =await one<Row>("select * from public.refresh_state where id = 1");
  return {
    lastStartedAt: ms(r?.last_started_at ?? null), lastSuccessAt: ms(r?.last_success_at ?? null),
    status: (r?.status ?? null) as RefreshStatus | null, imported: r?.imported ?? 0, closed: r?.closed ?? 0,
    errorCode: r?.error_code ?? null, errorTail: r?.error_tail ?? null,
    swapped: r?.swapped ?? 0, swappedAt: ms(r?.swapped_at ?? null),
  };
}

const COLS: Record<keyof RefreshState, string> = {
  lastStartedAt: "last_started_at", lastSuccessAt: "last_success_at", status: "status", imported: "imported",
  closed: "closed", errorCode: "error_code", errorTail: "error_tail", swapped: "swapped", swappedAt: "swapped_at",
};

export async function writeState(patch: Partial<RefreshState>) {
  const keys = Object.keys(patch) as (keyof RefreshState)[];
  if (!keys.length) return;
  const vals = keys.map((k) => ((k === "lastStartedAt" || k === "lastSuccessAt" || k === "swappedAt") && patch[k] != null ? new Date(patch[k] as number).toISOString() : patch[k]));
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

