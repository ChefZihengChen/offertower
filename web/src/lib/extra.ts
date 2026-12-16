import "server-only";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { one, q } from "./db";
import { forgetCompanies } from "./match";
import { readState, writeState } from "./refresh-state";
import { extraOutcome, extraRetryPatch, runExtraReader } from "./refresh-core.mjs";
import type { ExtraPhase, ExtraView, ExtraReaderAnswer, RefreshState } from "./refresh-core.mjs";
import { writeOff } from "./extra-read.mjs";

// The optional extra jobs: public job data that Stapply publishes, for the companies whose career pages this program cannot
// read itself. The switch is the user's: null (never asked) downloads nothing; only the web page changes it
// (POST /api/refresh/extra), never the AI's door (lib/agent.ts, oj.mjs). The reading is lib/extra-read.mjs, a separate
// Node process; the rules are in docs/specs/大公司岗位.md.
const ROOT = path.resolve(process.cwd(), "..");
const g = globalThis as unknown as { __extraPhase?: ExtraPhase; __extraChild?: { kill: () => void } | null; __jobsImport?: boolean };

const workDir = () => process.env.OJ_PIPELINE_WORK || path.join(ROOT, "pipeline", ".work");
export const extraDir = () => path.join(workDir(), "extra");
const libraryFile = () => path.join(process.env.OJ_PIPELINE_OUT || path.join(ROOT, "pipeline", "out"), "jobs.v1.jsonl.gz");
const sourcesFile = () => path.join(ROOT, "pipeline", "extra_sources.json");
const READER = () => path.join(process.cwd(), "src", "lib", "extra-read-main.mjs");


/** A date as YYYY-MM-DD in the user's time zone (the source gives UTC times; in the evening in the US that is already "tomorrow"). */
export function dateIn(ms: number | null, tz: string | null | undefined): string | null {
  if (ms == null) return null;
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

let namesCache: { at: number; names: string[] } | null = null;
/** The companies of pipeline/extra_sources.json, once each, in file order. No network. */
export function companyNames(): string[] {
  try {
    const f = sourcesFile();
    const m = fs.statSync(f).mtimeMs;
    if (namesCache?.at === m) return namesCache.names;
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    const names = [...new Set<string>((Array.isArray(j.companies) ? j.companies : []).map((c: { name?: unknown }) => c?.name).filter((n: unknown): n is string => typeof n === "string" && !!n))];
    namesCache = { at: m, names };
    return names;
  } catch {
    return [];
  }
}

// A card that must stay: the user decided on it (want, skip), applied or clicked apply, had materials made, or follows it
// up. The job under it stays too. Only a card the user never answered and nothing was made for can go.
const KEPT_CARD = (c: string) => `(${c}.decision <> 'pending' or ${c}.applied_at is not null or ${c}.apply_clicked is not null
  or ${c}.prep <> 'none' or ${c}.stage is not null
  or exists (select 1 from public.packs p where p.card_id = ${c}.id)
  or exists (select 1 from public.card_updates u where u.card_id = ${c}.id)
  or exists (select 1 from public.form_drafts f where f.card_id = ${c}.id)
  or exists (select 1 from public.tasks t where t.card_id = ${c}.id))`;

/** What switching off would remove and keep; the two never overlap. */
export async function extraCounts() {
  const a = await one<{ in_library: number; will_keep: number }>(
    `select count(*) filter (where status = 'open')::int as in_library,
            count(*) filter (where status = 'open' and kept)::int as will_keep
       from (select j.status, exists (select 1 from public.cards c where c.job_key = j.job_key and ${KEPT_CARD("c")}) as kept
               from public.jobs j where j.source = 'stapply') j`);
  const b = await one<{ n: number }>(
    `select count(*)::int as n from public.cards c join public.jobs j on j.job_key = c.job_key
      where j.source = 'stapply' and c.decision = 'pending' and coalesce(c.expires_on, current_date) >= current_date and not ${KEPT_CARD("c")}`);
  const in_library = a?.in_library ?? 0, will_keep = a?.will_keep ?? 0;
  return { in_library, will_remove: in_library - will_keep, will_remove_undecided: b?.n ?? 0, will_keep };
}

// "Add them" / "Try now" make a refresh due this very moment and start it within seconds: with nothing else running, only then is
// "downloading" true; a due time that has waited longer is the next hourly look and the page says nothing of a download. While another
// update runs, the download waits for it however long that takes, and the page says so ("queued").
const FRESH_DUE_MS = 30_000;

/** The `extra` of refreshView(): everything the pages need, in the user's time zone. */
export async function extraView(s: RefreshState, o: { running: boolean; auto: boolean; now: number; swapped: number }): Promise<ExtraView> {
  const p = await one<{ timezone: string | null; notice: string | null }>(
    "select timezone, onboarding->>'notice_read_at' as notice from public.profiles where onboarded_at is not null limit 1");
  const tz = p?.timezone ?? "UTC";
  const on = s.extraChoice === "on";
  const derived: ExtraPhase = on && o.auto && s.status !== "no_python" && s.extraProblem == null && s.extraDueAt != null && s.extraDueAt <= o.now
    ? (o.running ? "queued" : o.now - s.extraDueAt < FRESH_DUE_MS ? "downloading" : null) : null;
  let canAsk = false;
  if (s.extraChoice == null && p && p.notice && o.auto && !o.running && s.status === "ok" && s.lastSuccessAt != null && o.swapped === 0) {
    const sample = await one("select 1 as x from public.cards c join public.jobs j on j.job_key = c.job_key where j.ats = 'sample' and c.decision = 'pending' limit 1");
    canAsk = !sample;
  }
  return {
    choice: s.extraChoice, phase: g.__extraPhase ?? derived, ever_ok: s.extraOkAt != null,
    first_done_at: s.extraFirstDoneAt, first_added: s.extraFirstAdded, problem: on ? s.extraProblem : null,
    data_date: dateIn(s.extraDataAt, tz), source_date: dateIn(s.extraSourceAt, tz),
    companies: companyNames(), can_ask: canAsk,
    counts: on || s.extraChoice === "off" ? await extraCounts() : { in_library: 0, will_remove: 0, will_remove_undecided: 0, will_keep: 0 },
  };
}

/** Start the reader as its own Node process and wait for its answer. */
const readOnce = (): Promise<ExtraReaderAnswer> => runExtraReader({
  spawn, execPath: process.execPath, script: READER(), cwd: process.cwd(),
  // measured: these two keep the process about a quarter smaller (the live data is about 150 MB; the rest is memory V8 would hold on to)
  nodeArgs: ["--max-old-space-size=400", "--max-semi-space-size=8"],
  env: { ...process.env, OJ_EXTRA_DIR: extraDir(), OJ_EXTRA_SOURCES: sourcesFile(), OJ_EXTRA_LIBRARY: libraryFile() },
  onChild: (c) => { g.__extraChild = c; },
});

/** The hooks refreshOnce (refresh-core.mjs) calls around its reading step. */
export function extraHooks() {
  return {
    enabled: async () => (await readState()).extraChoice === "on",
    phase: async (p: ExtraPhase) => { g.__extraPhase = p; },
    read: async (): Promise<ExtraReaderAnswer> => {
      const t0 = Date.now();
      const a = await readOnce();
      console.log(`[open-jobhunt] extra jobs: ${a.status}${a.code ? ` (${a.code})` : ""}, ${a.jobs ?? 0} jobs, ${Math.round((a.bytes ?? 0) / 1e6)} MB in ${a.requests ?? 0} requests, ${Math.round((Date.now() - t0) / 1000)} s, peak memory ${a.maxRssMb ?? "?"} MB`);
      return a;
    },
    discard: async () => { try { writeOff(extraDir()); } catch { /* nothing to remove */ } },
    noted: async (a: ExtraReaderAnswer) => {
      const st = await readState();
      // switched off while the answer was coming: leave the state alone
      if (st.extraChoice !== "on") return;
      await writeState(extraOutcome(a, st, Date.now()));
    },
    retry: async () => {
      const st = await readState();
      const patch = extraRetryPatch(st, Date.now());
      if (patch) await writeState(patch);
    },
    imported: async (a: ExtraReaderAnswer) => {
      const st = await readState();
      if (st.extraChoice !== "on" || a.status !== "ok") return;
      const patch: Partial<RefreshState> = { extraOkAt: Date.now() };
      // "first time done" and the number added are for a read that took every company; one with a source missing says so instead
      const whole = !a.failed?.length;
      if (whole) patch.extraFails = 0;
      if (whole && st.extraFirstDoneAt == null) {
        const n = await one<{ n: number }>("select count(*)::int as n from public.jobs where source = 'stapply' and status = 'open'");
        // jobs the library kept from an earlier time on do not count as added
        Object.assign(patch, { extraFirstDoneAt: Date.now(), extraFirstAdded: Math.max(0, (n?.n ?? 0) - (st.extraBase ?? 0)) });
      }
      await writeState(patch);
    },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Switch on: the choice is saved and a refresh is due now (the caller starts it). Already on: nothing changes. */
export async function turnOn() {
  const st = await readState();
  if (st.extraChoice === "on") return;
  const held = await one<{ n: number }>("select count(*)::int as n from public.jobs where source = 'stapply' and status = 'open'");
  await writeState({
    extraBase: held?.n ?? 0,
    extraChoice: "on", extraProblem: null, extraFails: 0, extraDueAt: Date.now(), extraDataAt: null, extraOkAt: null,
    extraFirstDoneAt: null, extraFirstAdded: null,
  });
}

/** "Try now": a refresh with the extra jobs is due now, whatever happened before. */
export async function retryNow() {
  const st = await readState();
  if (st.extraChoice !== "on") return false;
  await writeState({ extraDueAt: Date.now(), extraFails: 0 });
  return true;
}

/**
 * Switch off: the choice is saved first (an import that is running looks at it again for every batch), the reader that is
 * downloading is stopped, then the jobs from outside go, except those the user decided on or has materials for.
 * Safe to repeat. Returns { removed, kept } (jobs).
 */
export async function turnOff() {
  await writeState({
    extraChoice: "off", extraProblem: null, extraFails: 0, extraDueAt: null, extraDataAt: null, extraOkAt: null,
    extraFirstDoneAt: null, extraFirstAdded: null,
  });
  // the reader this program started: stopped, and waited for, so it cannot write the files again
  const child = g.__extraChild;
  if (child) {
    child.kill();
    for (let i = 0; i < 50 && g.__extraChild; i++) await sleep(100);
  }
  try { writeOff(extraDir()); } catch (e) { console.error("[open-jobhunt] could not write the extra jobs switch file", e); }
  // an import under way was told by the saved choice; wait until it has finished before removing what it wrote
  for (let i = 0; i < 1200 && g.__jobsImport; i++) await sleep(100);
  // the cards nobody answered go first (a card whose job is deleted would be left pointing at nothing), then the jobs
  await q(`delete from public.cards c using public.jobs j
            where c.job_key = j.job_key and j.source = 'stapply' and c.decision = 'pending' and not ${KEPT_CARD("c")}`);
  const gone = await q<{ job_key: string }>(
    `delete from public.jobs j where j.source = 'stapply'
        and not exists (select 1 from public.cards c where c.job_key = j.job_key and ${KEPT_CARD("c")}) returning j.job_key`);
  const left = await one<{ n: number }>("select count(*)::int as n from public.jobs where source = 'stapply'");
  forgetCompanies();   // the companies that went must not be put first in a search any more
  return { removed: gone.length, kept: left?.n ?? 0 };
}
