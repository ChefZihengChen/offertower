"use client";
// The page's side of /api/guard/* (lib/guard/README.md). Every request that only the user may make (resume, a single
// resume, API billing on, a take-back) gets its one-time token from guardToken(): when the way tokens are handed out
// changes (web-dev: handed with the page and bound to a cookie), only that function changes.

import type { Kind } from "./guard-text";

export type Answer<D = Record<string, unknown>> = { ok: boolean; status: number; data: D | null };

async function send<D = Record<string, unknown>>(url: string, body?: unknown, ms = 8000): Promise<Answer<D>> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body), signal: ctl.signal, cache: "no-store" });
    const data = (await r.json().catch(() => null)) as D | null;
    return { ok: r.ok, status: r.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally { clearTimeout(timer); }
}

/** The one place a one-time token comes from. */
export async function guardToken(): Promise<string | null> {
  try {
    const r = await fetch("/api/guard/token", { cache: "no-store" });
    if (!r.ok) return null;
    const d = (await r.json()) as { token?: unknown };
    return typeof d.token === "string" ? d.token : null;
  } catch { return null; }
}

export type Scope = { kind?: Kind | null; card?: number | null };

/** Stop all AI: the only call that sends an empty scope. Anyone may stop: no token. */
export const stopAllAi = (ms = 3000) => send("/api/guard/stop", {}, ms);
/** Pause one thing (a kind, a job, or a kind for a job). An empty scope would be "stop all AI" to the app, so it is refused here. */
export const stopAi = (scope: Scope, ms = 3000): Promise<Answer> =>
  scope.kind || scope.card ? send("/api/guard/stop", { kind: scope.kind ?? null, card: scope.card ?? null }, ms) : Promise.resolve({ ok: false, status: 0, data: null });
/** End one run that is going, by its number, and nothing else. ended false: it had finished by itself. */
export const endRun = (run: string, ms = 5000) => send<{ ok: boolean; ended: boolean }>("/api/guard/stop", { run }, ms);

/** Let AI work again: the whole stop (no scope) or one single stop. */
export async function resumeAi(scope: Scope = {}): Promise<Answer> {
  const token = await guardToken();
  if (!token) return { ok: false, status: 0, data: null };
  return send("/api/guard/resume", { ...scope, token });
}

export async function setApiBilling(b: { on: true; ackBudget: boolean; ackBilling: boolean; dailyCap: number; docVersion: string } | { on: false }): Promise<Answer> {
  if (!b.on) return send("/api/guard/api", { on: false });
  const token = await guardToken();
  if (!token) return { ok: false, status: 0, data: null };
  return send("/api/guard/api", { ...b, token });
}

export type UndoAnswer = { done: number; records: number; partial: { why: string; table: string; column?: string }[]; kept: number; refused: { id: number; code: string }[];
  running: { runId: string; who: string; label: string; jobId: number | null }[]; preview: boolean };
export const undoRun = (runId: string, preview = false) => send<UndoAnswer>(`/api/guard/undo/${encodeURIComponent(runId)}${preview ? "?preview=1" : ""}`);
/** 200 { restored, left, records, leftRecords, expiredRecords, details, expired }; 409 failed: true: nothing was put back, nothing changed.
 *  records / leftRecords / expiredRecords are things (as the take-back popup counts them); restored / left / details are places. */
export type CancelAnswer = {
  restored: number; left: number; expired: boolean; failed?: boolean;
  records?: number; leftRecords?: number; expiredRecords?: number;
  details?: { table: string; column?: string; why: "changed_since" | "gone" | "exists" }[];
};
export const undoCancel = (runId: string) => send<CancelAnswer>(`/api/guard/undo/${encodeURIComponent(runId)}/cancel`);

/** Change only the day's number of API-billed materials (1-50). No new yes, no token. */
export const setApiCap = (dailyCap: number) => send("/api/guard/api/cap", { dailyCap });
/** The log's backup file is gone: write it again from the database. */
export const restartBackup = () => send<{ ok: boolean; rows: number }>("/api/guard/backup", {});
/** The AI log as a file (api/guard/export): all of it, one run, or a period (YYYY-MM-DD, both days included). "empty": there is
 *  nothing in that period. null: it was not made. */
export async function exportLog(ask: { format: "csv" | "json"; run?: string; from?: string; to?: string; names?: boolean }): Promise<{ blob: Blob; name: string; entries: number } | "empty" | null> {
  try {
    const r = await fetch("/api/guard/export", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ask), cache: "no-store" });
    if (r.status === 404 && ((await r.json().catch(() => null)) as { error?: string } | null)?.error === "empty") return "empty";
    if (!r.ok) return null;
    return { blob: await r.blob(), name: /filename="([\w.-]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? `ai-log.${ask.format}`, entries: Number(r.headers.get("X-Log-Entries")) || 0 };
  } catch { return null; }
}
/** End only the email check going on now; nothing stays paused. */
export const skipMail = () => send<{ ok: boolean; at: string; killed: number }>("/api/guard/mail-skip", {});
/** Close one entry of "cut short by stop all AI", or all of them. */
export const dismissInterrupted = (scope: Scope | "all") => send("/api/guard/interrupted", scope === "all" ? { all: true } : scope);
