import "server-only";
import { spawn } from "node:child_process";
import path from "node:path";
import { one } from "./db";
import { jobsImport } from "./jobs-import";
import { readState, writeState } from "./refresh-state";
import {
  CHECK_EVERY_MS, refreshNote, refreshOnce, shouldRefresh,
  type RefreshNote,
} from "./refresh-core.mjs";

// The job library refreshes itself in the background while the web app runs (started from instrumentation.ts): 15 seconds
// after start and then every hour it looks, and when the user has a profile and the last good refresh is more than 20
// hours old (or there never was one) it runs `python3 pipeline/run.py` and imports the file. Pages never wait for it.
// OJ_AUTO_REFRESH=0 switches it off (tests, CI). The pipeline needs the internet but no AI and no key.
const ROOT = path.resolve(process.cwd(), "..");
const g = globalThis as unknown as { __refreshRunning?: boolean; __refreshChecked?: boolean; __refreshTimer?: NodeJS.Timeout };

/** What the page and /api/refresh/status show. */
export async function refreshView(): Promise<{ running: boolean; lastSuccessAt: number | null; status: string | null; now: number; note: RefreshNote | null }> {
  const s = await readState();
  const running = !!g.__refreshRunning;
  const now = Date.now();
  return { running, lastSuccessAt: s.lastSuccessAt, status: s.status, now, note: refreshNote({ running, lastSuccessAt: s.lastSuccessAt, status: s.status }, now) };
}

async function check() {
  // Claim the slot before any await, so two checks can never both pass the "not running" test.
  if (g.__refreshRunning) return;
  g.__refreshRunning = true;
  try {
    const firstCheck = !g.__refreshChecked;
    g.__refreshChecked = true;
    const s = await readState();
    const onboarded = !!(await one("select 1 as x from public.profiles where onboarded_at is not null limit 1"));
    const d = shouldRefresh({
      now: Date.now(), onboarded, lastSuccessAt: s.lastSuccessAt, running: false, env: process.env,
      status: s.status, lastStartedAt: s.lastStartedAt, firstCheck,
    });
    if (!d.go) return;
    const r = await refreshOnce({
      now: Date.now, spawn, platform: process.platform, cwd: ROOT, env: process.env,
      state: { set: writeState },
      importJobs: async () => {
        const out = await jobsImport({});
        if (!out.body.ok) throw Object.assign(new Error(String(out.body.message ?? "import failed")), { code: String(out.body.code ?? "failed") });
        return { imported: Number(out.body.imported ?? 0), closed: Number(out.body.closed ?? 0) };
      },
    });
    console.log(`[open-jobhunt] job refresh: ${r.status}${r.code ? ` (${r.code})` : ""}`);
  } catch (e) {
    console.error("[open-jobhunt] job refresh check failed", e);
  } finally {
    g.__refreshRunning = false;
  }
}

/** Start the hourly look. Called once from instrumentation.ts. */
export function startAutoRefresh() {
  if (process.env.OJ_AUTO_REFRESH === "0" || g.__refreshTimer) return;
  const first = setTimeout(() => void check(), 15_000);
  first.unref();
  g.__refreshTimer = setInterval(() => void check(), CHECK_EVERY_MS);
  g.__refreshTimer.unref();
}
