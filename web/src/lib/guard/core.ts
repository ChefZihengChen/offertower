// The guard: one door for every AI action (docs/specs/AI底线.md). No `server-only`, no `@/` imports and the database
// passed in, so a plain Node test can run it on its own embedded database. lib/guard/index.ts wires the real one.
//
//   begin   -> { ok, runId, epoch } | { ok: false, code }       asks the four floors; writes the first log row
//   commit  -> write + log row + the old values, one transaction; refused when stopped or when the epoch is old
//   end     -> the last log row of the run
//   child   -> a process to kill (with its group) when the user stops
//
// See README.md in this folder for how to use it.
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { failNote, type ErrorState, type Known } from "./fail-note.ts";
import type { RunNote } from "./log-export.ts";
import { entryLine, firstBreak, hashOf, link, parseLine, type Entry, type NewEntry, type Problem } from "./chain.ts";
import { clientOf, madeOf, modelCode, outcomeOf, reasonOf, stepOf, sumOf, TRIGGERS, triggerOf, word, type Client, type Made, type Outcome, type Step, type Trigger } from "./log-read.ts";
import { killOnClose, procRegistry } from "./procs.ts";
import { itemKey, KINDS, readStop, scopeCheck, STOP_FILE, writeItem, writeSkip, writeStop, type StopItem, type StopKind, type StopState } from "./stopfile.mjs";

type Row = Record<string, unknown>;
export type Db = { q: <T = Row>(sql: string, params?: unknown[]) => Promise<T[]>; tx: <T>(fn: () => Promise<T>) => Promise<T> };
export type Billing = "subscription" | "api" | "unknown";
export type Actor = "chat_ai" | "background_ai" | "mail" | "extension" | "user" | "system";

/** The version of the API billing notice (docs/api-billing.md). The user agrees to one version; a new version needs a new yes. */
export const API_DOC_VERSION = "2026-12-16";
export const LOG_FILE = "ai-log.jsonl";
export const DENIED_QUEUE = "ai-denied.queue";
/** How long "stop all AI" waits for the database when it looks for the forms that were open (ms). */
const CUT_FORMS_MS = 1500;
/** How many rows of the log one list reads at most, after its conditions (`listRuns`). */
const ROWS_READ = 20_000;

// The tables an AI write can be put back in, and what in them is not the AI's doing (counters, stamps a trigger sets):
// those columns are left out of the comparison and are never put back.
export const WATCHED = {
  profiles: { pk: ["user_id"], ignore: ["updated_at", "pack_inputs_at"] },
  facts: { pk: ["id"], ignore: ["updated_at", "source_turn"] },   // source_turn: taking back the turn the facts came from clears it (foreign key), which is not the user's change
  onboarding_turns: { pk: ["id"], ignore: [] },
  base_resumes: { pk: ["id"], ignore: [] },
  // what the app itself writes afterwards (counters, stamps, the background preparation, the score) is never "the user changed it":
  // table by table, with who writes it. What a person or the AI decides (decision, stage, note, answers, resume, status) is compared.
  packs: { pk: ["id"], ignore: ["updated_at", "cost_usd"] },
  cards: { pk: ["id"], ignore: ["prep", "prep_error", "prep_started", "prep_done",   // lib/cards.ts: the background preparation of the pack
                                "rank", "score", "score_parts", "reason", "expires_on", "custom_hash", "feed_id",   // the picker's own numbers
                                "user_touched_at"] },   // the user's mark (read on its own by the take-back: lib/guard/core.ts, `touched`)
  card_updates: { pk: ["id"], ignore: [] },
  // auto_*: where the page's own run of a task stands (lib/tailor-run.ts): the app's bookkeeping, not a decision of anybody's
  tasks: { pk: ["id"], ignore: ["tries", "last_error", "fetched_at", "auto_state", "auto_step", "auto_error", "auto_at", "auto_draft", "auto_run"] },
  form_drafts: { pk: ["card_id"], ignore: ["state", "error", "cost_usd", "started_at", "done_at"] },   // the form drafting runs in the background
  answer_memory: { pk: ["id"], ignore: [] },   // the user's saved answers to the common form questions (lib/answers.ts): every column is somebody's decision
  writing_prefs: { pk: ["id"], ignore: [] },   // the user's lists of how things are written (lib/writing.ts): every column is somebody's decision (updated_at too: "today" counts from it)
} as const;
export type WatchedTable = keyof typeof WATCHED;
export type Watch = { table: WatchedTable; where: string; params?: unknown[] };
export type UndoSpec<T = unknown> = {
  watch: Watch[];
  user?: string | null;
  card?: number | null;
  label?: string;
  /** what was handed in, as it is; only a keyed fingerprint of it goes in the log */
  content?: unknown;
  status?: (value: T) => string | undefined;
};
type Op = { table: WatchedTable; pk: Row; kind: "insert" | "update" | "delete"; old?: Row; new_digest?: string | Record<string, string>;
  /** the new value of a column in MERGE (kept so that the take-back can put back only the parts the write changed, when the user changed other parts since) */
  merge_new?: Row };

// Columns that hold many separate things in one value (JSON). When the user changed one part since the write, the take-back still puts back
// the parts the write changed that are untouched, instead of refusing the whole column. Only the paths named here are ever put back this way:
// the interview's items and sections (onboarding.interview.items.<item>, .sections.<section>), each one a decision of its own.
const MERGE: Partial<Record<WatchedTable, readonly string[]>> = { profiles: ["onboarding"] };
const isObj = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
const pathGet = (v: unknown, p: string[]): unknown => p.reduce<unknown>((x, k) => (isObj(x) ? x[k] : undefined), v);
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function changedPaths(a: unknown, b: unknown, path: string[] = [], out: string[][] = []): string[][] {
  // a container the write made (the first interview skip makes `interview` and `interview.items`) is compared with an empty one, so that its keys
  // are found one by one (only for the top levels: below them a missing thing is one thing)
  if (path.length < 3) { if ((a === undefined || a === null) && isObj(b)) a = {}; if ((b === undefined || b === null) && isObj(a)) b = {}; }
  if (isObj(a) && isObj(b)) for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) changedPaths(a[k], b[k], [...path, k], out);
  else if (!sameJson(a, b)) out.push(path);
  return out;
}
/** The two small things a skip also sets (the interview has begun, nothing is in focus): put back with the skip only while nobody else
 *  closed anything since, because a later skip by the user sets them too. */
const SIDE = [["interview", "inventory"], ["interview", "focus"]];
/** Put back, one by one, the parts the write changed that are still as the write left them. `kept`: some part was changed since (it stays). */
export function mergeBack(old: unknown, written: unknown, now: unknown): { reverted: number; value: unknown; kept: boolean } {
  const value = structuredClone(now ?? null);
  let reverted = 0, kept = false;
  const put = (p: string[]) => {
    const parent = pathGet(value, p.slice(0, -1)), last = p[p.length - 1], was = pathGet(old, p);
    if (!isObj(parent)) return false;
    if (was === undefined) delete parent[last]; else parent[last] = structuredClone(was);
    return true;
  };
  const paths = changedPaths(old, written);
  for (const p of paths) {
    if (!((p[0] === "interview" && (p[1] === "items" || p[1] === "sections")) && p.length >= 3)) continue;   // the rest of the column is not put back piece by piece
    if (!sameJson(pathGet(now, p), pathGet(written, p))) { kept = true; continue; }
    if (put(p)) reverted++;
  }
  if (reverted > 0) {
    // the container the write made, now empty, goes too
    for (const k of ["items", "sections"]) {
      const c = pathGet(value, ["interview", k]);
      if (pathGet(old, ["interview", k]) === undefined && isObj(c) && !Object.keys(c).length) delete (pathGet(value, ["interview"]) as Row)[k];
    }
    // inventory / focus: only when everything under items and sections is back to what it was before the write
    const rest = (v: unknown) => JSON.stringify([pathGet(v, ["interview", "items"]) ?? {}, pathGet(v, ["interview", "sections"]) ?? {}]);
    if (!kept && rest(value) === rest(old)) for (const p of SIDE) if (paths.some((x) => x.join(".") === p.join(".")) && sameJson(pathGet(now, p), pathGet(written, p))) put(p);
  }
  return { reverted, value, kept };
}

export type { StopKind };
/** `kind` (what sort of AI action) and `card` (which job, a card number) decide which single stops apply to the run;
 *  without `kind` it follows the actor (chat_ai chat, background_ai tailor, extension fill, mail mail). */
export type BeginIn = { actor: Actor; action: string; subject?: string | null; tool?: string | null; billing?: Billing;
  /** `null`: not any kind of AI action (the big-company update): only the whole stop covers it, never a stop of one kind, and "stop all" does not list it as cut-short AI work. */
  kind?: StopKind | null; card?: number | null;
  /** what the run is doing now, for the page's "running" line (a short word or two; memory only, never logged) */
  step?: string;
  /** what started it (log-read.ts TRIGGERS) and, for a command of `node oj.mjs`, the AI tool it says it was started by: on the first row, as codes */
  trigger?: Trigger; client?: Client | null };
/** One finished step of a run (`guard.step`), as codes and numbers. ms: how long it took (left out: since the step before it, or the
 *  begin). round: the second try of the same step. left: how many places did not pass. tokens: null when the tool did not say. */
export type StepIn = { step: string; round?: number; ms?: number; left?: number; status?: string; tokens?: number | null; model?: string | null };
export type Refusal = "stopped" | "log_failed" | "not_subscription" | "api_cap" | "api_consent_old" | "mail_api_login" | "restart_needed";
/** `scope` tells what a "stopped" refusal came from: the whole stop or a kind-wide one ("ai_stopped"), or one job's ("card_stopped"). */
export type Begun = { ok: true; runId: string; epoch: number } | { ok: false; code: Refusal; scope?: "ai_stopped" | "card_stopped"; level?: "all" | "kind" | "job" };
const kindOfActor = (a: Actor): StopKind => (a === "mail" ? "mail" : a === "extension" ? "fill" : a === "background_ai" ? "tailor" : "chat");
const cardOf = (subject: string | null | undefined) => { const m = /^card:(\d{1,12})$/.exec(subject ?? ""); return m ? Number(m[1]) : null; };
export type Committed<T> = { ok: true; value: T; seq: number } | { ok: false; code: "stopped" | "log_failed" | "unknown_run" };

class Stopped extends Error {}
class LogFailed extends Error {}

const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
/** A log field: lower-case letters, digits and . _ : = , - only, so no sentence (and no name or address) fits in it. */
export const code = (s: unknown, max = 80) => String(s ?? "").toLowerCase().replace(/[^a-z0-9_.:=,-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, max) || null;

type RunInfo = { actor: Actor; action: string; subject: string | null; tool: string | null; epoch: number; billing: Billing; started: number; kind: StopKind | null; card: number | null; sig: string; step: string | null;
  /** the code of the step it is at; when the last step ended; the steps' tokens together (null: a step's tool did not say); a step could not be logged */
  at?: string | null; stepAt?: number; tokens?: number | null; broken?: boolean };
type ChildLike = { pid?: number; kill?: (signal?: NodeJS.Signals | number) => boolean; once?: (event: string, cb: () => void) => unknown };

export type Deps = {
  db: Db;
  /** the data folder: the stop marker, the log file and the keys live here */
  dir: string;
  /** folders (the mail job's) that get a copy of the stop marker when they exist */
  mailDirs?: (string | null)[];
  now?: () => Date;
  /** put the system's append-only flag on the log file (macOS); tests switch it off or fake it */
  appendOnlyFlag?: boolean | ((file: string) => Promise<string>);
  /** the version line of docs/api-billing.md (index.ts reads it from the file); defaults to API_DOC_VERSION */
  docVersion?: () => string;
  /** Writes that are taken back by the code that made them, not by putting old column values back (the daily email check: an email taken
   *  back must stay a record that it was taken back, or it would be read and applied again). The key is the start of the record's label
   *  (`mail_run:<id>`); the function takes it back the way that code does and says how many places it took back and how many it left
   *  because the user had changed them since. A key in VIA_KEYS with no function here is never taken back by the generic path. */
  undoVia?: Record<string, (userId: string | null, arg: string) => Promise<{ undone: number; skipped: number }>>;
  /** the version of the code this process runs (code-version.ts), written beside each run */
  version?: () => string | null;
  /** the kinds of personal information in a text (pii.ts), null when that cannot be told now: without it no error words are kept */
  checkText?: (text: string) => Promise<string[] | null>;
  /** Has Open JobHunt been updated on disk since this server started (code-version.ts restartNeeded)? `fresh`: look now. While it
   *  has, no AI run of the app's or command of the user's AI begins (`restart_needed`), and the pages say to restart the website. */
  restartNeeded?: (fresh?: boolean) => { deps: boolean } | null;
};

/** Labels (the part before the colon) whose records are taken back through `Deps.undoVia` only. */
export const VIA_KEYS = ["mail_run"] as const;

export function createGuard(deps: Deps) {
  const { db, dir } = deps;
  const q = db.q;
  const now = deps.now ?? (() => new Date());
  const mirrors = () => deps.mailDirs ?? [];
  const runs = new Map<string, RunInfo>();
  /** Runs the user ended one by one (`stopRun`): their end row is written already; nothing of theirs is kept from then on. */
  const endedRuns = new Set<string>();
  const children = new Set<{ runId: string; proc: ChildLike; group: boolean }>();
  const denied = new Set<string>();
  let seen: { key: string; st: StopState } | null = null;
  let sticky: StopState | null = null;
  const stickyItems = new Map<string, StopItem>();   // single stops seen as stopped: they stay so until the user resumes them on the page
  let watcher: NodeJS.Timeout | null = null;
  let exitHooked = false;
  let closing = false;   // the app is being closed: what is ended from here on was not stopped by anyone
  const procs = procRegistry(dir);
  const stepText = (s: unknown) => (typeof s === "string" ? s.replace(/[^\p{L}\p{N} ._:/-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60) || null : null);
  /** What "stop all AI" cut short, kept over a resume until that work is started again or the user dismisses it (ai_settings.interrupted). */
  type Cut = { kind: StopKind | null; card: number | null; at: string };
  let interrupted: Cut[] = [];
  async function setInterrupted(list: Cut[]) {
    interrupted = list;
    try { await q("update ai_settings set interrupted = $1::jsonb where id", [JSON.stringify(list)]); } catch { /* the list in memory still serves */ }
  }
  /** Runs the whole stop ended (chat commands are one-off calls, nothing to "continue"). */
  function cutShort(rs: RunInfo[]) {
    const list = [...interrupted];
    for (const r of rs) {
      if (r.kind === "chat" || r.kind === null || list.some((c) => c.kind === r.kind && c.card === r.card)) continue;
      list.push({ kind: r.kind, card: r.card, at: now().toISOString() });
    }
    if (list.length !== interrupted.length) void setInterrupted(list.slice(-200));
  }
  async function dismissInterrupted(o: { kind?: StopKind | null; card?: number | null } | null = null) {
    await setInterrupted(o ? interrupted.filter((c) => !(c.kind === (o.kind ?? null) && c.card === (o.card ?? null))) : []);
  }
  /** Forms handed to the extension a short while ago (card -> when, ms). A form is not a run, so "stop all AI" cannot see it in `runs`: this is how
   *  it knows which forms were open (filled or being filled) when it came. In memory only: after a restart the extension holds nothing either. */
  const OPEN_FORM_MS = 45 * 60_000;
  const handedAt = new Map<number, number>();
  /** A card's pack went to the extension: that form is open now, and it is "started again" (no longer cut short). */
  function handedOver(card: number) {
    if (!Number.isSafeInteger(card) || card <= 0) return;
    handedAt.set(card, Date.now());
    if (handedAt.size > 200) for (const [k, at] of handedAt) if (at < Date.now() - OPEN_FORM_MS) handedAt.delete(k);
    if (interrupted.some((c) => c.kind === "fill" && c.card === card)) void setInterrupted(interrupted.filter((c) => !(c.kind === "fill" && c.card === card)));
  }
  /** The whole stop ended the forms that were open: each is listed (kind fill, its card) as cut short, unless it was sent (marked applied). */
  async function cutForms() {
    const cutoff = Date.now() - OPEN_FORM_MS;
    const cards = [...handedAt].filter(([, at]) => at >= cutoff).map(([c]) => c);
    handedAt.clear();
    if (!cards.length) return;
    try {
      const open = (await q<{ id: number }>("select id::int as id from cards where id = any($1::bigint[]) and applied_at is null", [cards])).map((r) => r.id);
      const list = [...interrupted];
      for (const card of open) if (!list.some((c) => c.kind === "fill" && c.card === card)) list.push({ kind: "fill", card, at: now().toISOString() });
      if (list.length !== interrupted.length) await setInterrupted(list.slice(-200));
    } catch { /* the forms are still stopped; only the note about them is missing */ }
  }
  let readyP: Promise<void> | null = null;
  let flagState = "not_tried";
  let fileLast = -1;
  let fileQueue: Promise<unknown> = Promise.resolve();
  let lock: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => { const r = lock.then(fn, fn); lock = r.catch(() => {}); return r; };

  // ------------------------------------------------------------------------------------------------ the stop marker

  /** The marker, as cheap as a stat: a read only when the file changed since the last look. A stopped marker that
   *  later disappears or is rewritten as "not stopped" stays stopped until the user resumes on the web page. */
  function stopState(): StopState {
    let key: string;
    try { const s = fs.statSync(path.join(dir, STOP_FILE)); key = `${s.mtimeMs}:${s.size}:${s.ino}`; } catch (e) { key = (e as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable"; }
    if (!seen || seen.key !== key) seen = { key, st: key === "unreadable" ? { stopped: true, epoch: 0, at: "", broken: true, items: [] } : readStop(dir) };
    const st = seen.st;
    if (st.stopped && !st.broken && (!sticky || sticky.epoch < st.epoch)) sticky = st;
    const out: StopState = !st.stopped && sticky ? { ...sticky, broken: false, items: st.items } : st;
    if (out.broken) return out;
    // single stops: seen stopped once, stopped until the page resumes them (a file rewritten or deleted does not)
    const items = out.items ?? [];
    for (const i of items) if (i.stopped) { const s = stickyItems.get(itemKey(i.kind, i.card)); if (!s || s.epoch < i.epoch) stickyItems.set(itemKey(i.kind, i.card), i); }
    if (!stickyItems.size) return out;
    const by = new Map(items.map((i) => [itemKey(i.kind, i.card), i]));
    for (const [k, s] of stickyItems) { const i = by.get(k); if (!i || (!i.stopped && s.epoch >= i.epoch)) by.set(k, { ...s, resumedAt: i?.resumedAt ?? s.resumedAt }); }
    return { ...out, items: [...by.values()] };
  }
  const dropCache = () => { seen = null; };
  /** Would an action of this kind, for this job (card number), be stopped now? `code` says which kind of 403 the plug-in gets. */
  const check = (kind: StopKind | null, card: number | null, issuedAt?: number) => scopeCheck(stopState(), kind, card, issuedAt);
  const anyStopped = (st: StopState) => st.stopped || (st.items ?? []).some((i) => i.stopped);

  /** Called after every stop made through the app (the marker is written and the processes are ended by then), one for each name:
   *  a module loaded twice by the dev server replaces its own. Never for a resume: nothing starts again by itself. */
  const stopHooks = new Map<string, () => unknown>();
  const onStop = (name: string, fn: () => unknown) => { stopHooks.set(name, fn); };

  type Scope = { kind?: StopKind | null; card?: number | null };
  const isScope = (s?: Scope): boolean => !!s &&((s.kind ?? null) !== null || (s.card ?? null) !== null);

  async function stop(by: Actor = "user", o: { markerAlready?: boolean; kind?: StopKind | null; card?: number | null } = {}): Promise<StopState> {
    // the marker first; `node oj.mjs stop` has written it already when it then tells the app
    const cur = stopState();
    let st: StopState, epoch: number, subject: string | null = null, noteText: string | undefined, wholeStop = false;
    if (isScope(o)) {
      const sc = { kind: o.kind ?? null, card: o.card ?? null };
      const there = cur.items?.find((i) => i.kind === sc.kind && i.card === sc.card);
      // already paused (another tab, a second press): nothing new happened, so nothing is written to the record a second time. A stop
      // that `node oj.mjs stop` wrote itself (markerAlready) is still recorded: it is the first the app hears of.
      if (!o.markerAlready && there?.stopped) return cur;
      st = o.markerAlready && there?.stopped ? cur : writeItem(dir, sc, true, { mirrors: mirrors(), now: now(), by: by === "chat_ai" ? "ai" : "web" });
      dropCache();
      const it = stopState().items?.find((i) => i.kind === sc.kind && i.card === sc.card);
      epoch = it?.epoch ?? 0; subject = sc.card ? `card:${sc.card}` : null; noteText = `kind=${sc.kind ?? "all"}`;
    } else {
      st = o.markerAlready && cur.stopped && !cur.broken ? cur : writeStop(dir, true, { mirrors: mirrors(), now: now(), floor: await lastEpoch(), by: by === "chat_ai" ? "ai" : "web" });
      dropCache();
      sticky = st; epoch = st.epoch;
      cutShort([...runs.values()]);                                                                 // what the whole stop ends: listed in status().interrupted
      wholeStop = true;
    }
    // The "stop" line is queued BEFORE the processes are ended: what the stop cuts off writes its own "end" line when it dies, and that line
    // must come after the stop's in the record (the log keeps the order things happened in). The answer does not wait for a long write that
    // holds the log: the row is added as soon as it can be (two seconds at most are waited)
    const logged = exclusive(async () => { try { await appendLog({ event: "stop", actor: by, action: "stop", subject, status: "ok", note: noteText, epoch }); } catch { /* stopped all the same */ } });
    killStopped();                                                                                  // then the processes (only those the stop covers)
    // and the forms the extension had open (it drops its packs by itself). It asks the database, so it gets a short time only: when it
    // does not answer, the stop is recorded and returned all the same (only the note "forms cut short" is missing)
    // code that keeps work in line is told (lib/tailor-run.ts marks what the stop covers as paused, so the page says so at once and nothing starts later)
    const told = Promise.all([...stopHooks.values()].map(async (fn) => { try { await fn(); } catch { /* stopped all the same */ } }));
    if (wholeStop) await Promise.race([cutForms().catch(() => {}), new Promise((ok) => setTimeout(ok, CUT_FORMS_MS).unref())]);
    await Promise.race([Promise.all([logged, told]), new Promise((ok) => setTimeout(ok, 2000).unref())]);
    return stopState();
  }

  /** Only for a request the web page's user made (api/guard/resume checks that): lets the AI work again. Work that was
   *  running when the user stopped stays dead: its epoch is old. With a scope, only that single stop is lifted; without,
   *  the whole stop is, and single stops stay as they are. */
  async function resume(o: Scope = {}): Promise<StopState | null> {
    return exclusive(async () => {
      const cur = stopState();
      if (isScope(o)) {
        const sc = { kind: o.kind ?? null, card: o.card ?? null };
        const it = cur.items?.find((i) => i.kind === sc.kind && i.card === sc.card);
        try { await appendLog({ event: "resume", actor: "user", action: "resume", subject: sc.card ? `card:${sc.card}` : null, status: "ok", note: `kind=${sc.kind ?? "all"}`, epoch: it?.epoch ?? 0 }); } catch { return null; }
        const st = writeItem(dir, sc, false, { mirrors: mirrors(), now: now() });
        stickyItems.delete(itemKey(sc.kind, sc.card)); dropCache(); denied.clear();
        return { ...st, items: stopState().items };
      }
      try { await appendLog({ event: "resume", actor: "user", action: "resume", status: "ok", epoch: cur.epoch }); } catch { return null; }
      const st = writeStop(dir, false, { mirrors: mirrors(), now: now(), floor: cur.epoch });
      sticky = null; dropCache(); denied.clear();
      return st;
    });
  }

  async function lastEpoch() {
    try { return (await q<{ e: number | null }>("select max(epoch)::int as e from ai_log where event = 'stop' and coalesce(note, '') not like 'kind=%'"))[0]?.e ?? 0; } catch { return 0; }
  }

  // ------------------------------------------------------------------------------------------------ the log

  async function appendLog(n: Partial<NewEntry> & Pick<NewEntry, "event" | "actor" | "action">): Promise<Entry> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await db.tx(async () => {
          const last = (await q<{ seq: number; hash: string }>("select seq::int as seq, hash from ai_log order by seq desc limit 1"))[0] ?? null;
          const e = link(last, {
            at: now().toISOString(), event: n.event, run_id: n.run_id ?? null, actor: n.actor, action: n.action, subject: n.subject ?? null,
            tool: code(n.tool, 40), status: code(n.status, 40), tokens: n.tokens ?? null, billing: n.billing ?? null, host: code(n.host, 100),
            digest: n.digest ?? null, note: code(n.note, 80), epoch: n.epoch ?? null,
          });
          await q(`insert into ai_log (seq, at, event, run_id, actor, action, subject, tool, status, tokens, billing, host, digest, note, epoch, prev_hash, hash)
                   values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)`,
            [e.seq, e.at, e.event, e.run_id, e.actor, e.action, e.subject, e.tool, e.status, e.tokens, e.billing, e.host, e.digest, e.note, e.epoch, e.prev_hash, e.hash]);
          return e;
        });
      } catch (err) {
        // two writers on a real server can pick the same place in the chain: the database refuses the second, which tries again
        if (attempt < 3 && /does not follow|duplicate key|unique/i.test(String((err as Error).message))) continue;
        throw err;
      }
    }
  }

  /** The keyed fingerprint of what was handed in: nobody without this computer's key file can test a guess against it. */
  function fingerprint(v: unknown): string {
    const f = path.join(dir, "guard.key");
    let key: string;
    try { key = fs.readFileSync(f, "utf8").trim(); if (key.length < 32) throw new Error("short"); } catch {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      key = crypto.randomBytes(32).toString("hex");
      fs.writeFileSync(f, key + "\n", { mode: 0o600 });
    }
    return crypto.createHmac("sha256", key).update(JSON.stringify(v ?? null)).digest("hex");
  }

  async function denyOnce(p: { actor: Actor; action: string; subject?: string | null }, epoch: number, why: string) {
    const k = `${epoch}:${p.actor}:${why}:${p.subject ?? ""}`;
    if (denied.has(k)) return;
    denied.add(k);
    try { await exclusive(() => appendLog({ event: "denied", actor: p.actor, action: p.action, subject: p.subject ?? null, status: "refused", note: why, epoch })); } catch { /* no log, no action anyway */ }
  }

  // ------------------------------------------------------------------------------------------------ settings, API

  type Settings = { api_enabled: boolean; api_consented_at: string | null; api_doc_version: string | null; api_daily_cap: number };
  async function settings(): Promise<Settings> {
    const r = (await q<Settings>("select api_enabled, api_consented_at::text, api_doc_version, api_daily_cap from ai_settings where id"))[0];
    return r ?? { api_enabled: false, api_consented_at: null, api_doc_version: null, api_daily_cap: 10 };
  }
  /** API billing is allowed only when the user agreed to this version of the notice. */
  const docNow = () => deps.docVersion?.() ?? API_DOC_VERSION;
  const apiOn = (s: Settings) => s.api_enabled && s.api_doc_version === docNow();
  /** The user's own time zone (their profile's), or undefined = this computer's. "Today" is counted in it. */
  async function userZone(): Promise<string | undefined> {
    try {
      const z = (await q<{ t: string | null }>("select timezone as t from profiles limit 1"))[0]?.t;
      if (z) { new Intl.DateTimeFormat("en-CA", { timeZone: z }); return z; }
    } catch { /* no profile yet, or an unknown zone name */ }
    return undefined;
  }
  const localDay = (zone: string | undefined, at: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  function zoneOffsetMs(zone: string, at: Date): number {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(at).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at.getTime() / 1000) * 1000;
  }
  /** The moment today began in the zone. */
  function dayStartIn(zone: string | undefined, at: Date): Date {
    if (!zone) { const d = new Date(at); d.setHours(0, 0, 0, 0); return d; }
    const midnight = Date.parse(`${localDay(zone, at)}T00:00:00Z`);
    let t = midnight - zoneOffsetMs(zone, at);
    t = midnight - zoneOffsetMs(zone, new Date(t));   // once more: the offset at midnight itself (summer time changes)
    return new Date(t);
  }
  const today = async () => localDay(await userZone(), now());
  async function apiToday(): Promise<number> {
    const from = dayStartIn(await userZone(), now()).toISOString();
    return (await q<{ n: number }>("select count(*)::int as n from ai_log where event = 'end' and billing = 'api' and at >= $1", [from]))[0]?.n ?? 0;
  }

  /** The user turns API billing on or off (the web page's request, checked by api/guard/api). Both acknowledgements
   *  and a daily number are needed to turn it on. Turning it off stops what is running on the API. */
  async function setApi(p: { on: boolean; ackBudget?: boolean; ackBilling?: boolean; dailyCap?: unknown; docVersion?: string }) {
    if (p.on) {
      if (p.ackBudget !== true || p.ackBilling !== true) return { ok: false as const, code: "need_ack" };
      const cap = p.dailyCap === undefined ? 10 : p.dailyCap;
      if (typeof cap !== "number" || !Number.isInteger(cap) || cap < 1 || cap > 50) return { ok: false as const, code: "bad_cap" };
      if (p.docVersion !== docNow()) return { ok: false as const, code: "bad_doc_version" };
      await exclusive(() => db.tx(async () => {
        await q("update ai_settings set api_enabled = true, api_consented_at = now(), api_doc_version = $1, api_daily_cap = $2, updated_at = now() where id", [docNow(), cap]);
        await appendLog({ event: "api_on", actor: "user", action: "api_on", status: "ok", note: `cap=${cap},doc=${docNow()}` });
      }));
      return { ok: true as const };
    }
    await exclusive(() => db.tx(async () => {
      await q("update ai_settings set api_enabled = false, updated_at = now() where id");
      await appendLog({ event: "api_off", actor: "user", action: "api_off", status: "ok" });
    }));
    for (const c of [...children]) if (runs.get(c.runId)?.billing === "api") killChild(c);
    return { ok: true as const };
  }

  // ------------------------------------------------------------------------------------------------ a run

  async function begin(p: BeginIn): Promise<Begun> {
    await ready();
    const st = stopState();
    const kind = p.kind === undefined ? kindOfActor(p.actor) : p.kind, card = p.card ?? cardOf(p.subject);
    const sc = scopeCheck(st, kind, card);
    if (sc.stopped) { await denyOnce(p, st.epoch, sc.code === "card_stopped" ? "card_stopped" : "stopped"); return { ok: false, code: "stopped", scope: sc.code ?? "ai_stopped", level: sc.level ?? "all" }; }
    // the code on disk is newer than the code running: a run would mix the two and fail in odd ways. Held until the website is restarted
    // (the app's own tailoring and the user's AI; the email check runs as a program of its own, the big-company update is no AI)
    if ((p.actor === "background_ai" || p.actor === "chat_ai") && deps.restartNeeded?.(true)) { await denyOnce(p, st.epoch, "restart_needed"); return { ok: false, code: "restart_needed" }; }
    if (p.billing === "api") {
      const s = await settings();
      if (s.api_enabled && !apiOn(s)) { await denyOnce(p, st.epoch, "api_consent_old"); return { ok: false, code: "api_consent_old" }; }
      if (!apiOn(s)) { await denyOnce(p, st.epoch, "not_subscription"); return { ok: false, code: "not_subscription" }; }
      if ((await apiToday()) >= s.api_daily_cap) { await denyOnce(p, st.epoch, "api_cap"); return { ok: false, code: "api_cap" }; }
    }
    const runId = crypto.randomBytes(9).toString("base64url");
    try {
      await exclusive(() => appendLog({ event: "begin", run_id: runId, actor: p.actor, action: p.action, subject: p.subject ?? null, tool: p.tool ?? null, billing: p.billing ?? null, status: "started", epoch: st.epoch,
        // `unsaid`: this version was not told what started it, which is not the same as an older row that has no such word
        note: [`trigger=${p.trigger && TRIGGERS.includes(p.trigger) ? p.trigger : "unsaid"}`, clientOf(p.client) ? `client=${p.client}` : ""].filter(Boolean).join(",") }));
    } catch { return { ok: false, code: "log_failed" }; }
    runs.set(runId, { actor: p.actor, action: p.action, subject: p.subject ?? null, tool: p.tool ?? null, epoch: st.epoch, billing: p.billing ?? "unknown", started: Date.now(), kind, card, sig: sc.sig, step: stepText(p.step) });
    // beside the log, not waited for: the run is listed (and can be stopped) at once; the end's note fills other columns of the same row
    void keep(runId, { version: deps.version?.() ?? null });
    if (interrupted.some((i) => i.kind === kind && i.card === card)) void setInterrupted(interrupted.filter((i) => !(i.kind === kind && i.card === card)));   // started again: no longer "cut short"
    const again = stopState(), sc2 = scopeCheck(again, kind, card);
    if (again.stopped || again.epoch !== st.epoch || sc2.stopped || sc2.sig !== sc.sig) { await end(runId, { status: "stopped" }); return { ok: false, code: "stopped", scope: sc2.code ?? "ai_stopped", level: again.stopped ? "all" : sc2.level ?? "all" }; }
    void syncFile();
    return { ok: true, runId, epoch: st.epoch };
  }

  /** End one run and nothing else (the list's "End this run"): its programs are killed, `commit` and `step` refuse it from here on,
   *  its end row is written now. No stop is left behind and no other run is touched. false: there is no such run going on
   *  (unknown number, or it has ended by itself): nothing at all is done. */
  async function stopRun(runId: string): Promise<boolean> {
    if (!runs.has(runId)) return false;
    // (all of this before the first wait: a write under way sees it on its way out and is rolled back)
    endedRuns.add(runId);
    if (endedRuns.size > 500) endedRuns.delete(endedRuns.values().next().value!);
    const theirs = [...children].filter((c) => c.runId === runId);
    for (const c of theirs) children.delete(c);
    const written = finish(runId, { status: "stopped", note: "ended_run" });
    for (const c of theirs) killChild(c);
    await Promise.race([written, new Promise((ok) => setTimeout(ok, 2000).unref())]);
    return true;
  }
  /** True when the user ended this run with `stopRun`. */
  const runEnded = (runId: string) => endedRuns.has(runId);

  /** `detail`: the tool's or the program's own words about a failure; `asked`: what it was asked and answered. Neither is stored as it
   *  is: fail-note.ts takes out what is personal, or keeps nothing. */
  async function end(runId: string, o: { status?: string; tokens?: number | null; billing?: Billing; host?: string | null; note?: string; content?: unknown; detail?: string | null; asked?: string[] } = {}): Promise<boolean> {
    if (endedRuns.has(runId)) return true;
    const done = await finish(runId, o);
    // after the log row, which does not wait for this and does not depend on it
    if ((o.status ?? "ok") !== "ok") {
      const n = await failNote(o.detail, { known: knownWords, asked: o.asked, check: deps.checkText });
      await keep(runId, { error_state: n.state, error: n.error, removed: n.removed.join(",").slice(0, 120) || null });
    }
    return done;
  }

  /** What is kept beside the log about a run (table ai_run_note). It never stands in the way of the run or of its end. */
  async function keep(runId: string, v: { version?: string | null; error_state?: string; error?: string | null; removed?: string | null }) {
    const cols = Object.keys(v) as (keyof typeof v)[];
    try {
      await q(`insert into ai_run_note (run_id, ${cols.join(", ")}) values ($1, ${cols.map((_, i) => `$${i + 2}`).join(", ")})
        on conflict (run_id) do update set ${cols.map((c) => `${c} = excluded.${c}`).join(", ")}`, [runId, ...cols.map((c) => v[c] ?? null)]);
    } catch (e) { console.error("what happened in this AI run was not kept", (e as Error).name); }
  }
  async function notesFor(ids: string[]): Promise<Map<string, RunNote>> {
    if (!ids.length) return new Map();
    try { return new Map((await q<RunNote>("select run_id, version, error_state, error, removed from ai_run_note where run_id = any($1::text[])", [ids])).map((n) => [n.run_id, n])); } catch { return new Map(); }
  }
  /** The user's own names and words, to be taken out of an error text. Thrown when they cannot be read: then nothing is kept. */
  async function knownWords(): Promise<Known> {
    const jobs = await q<{ company: string | null; title: string | null }>("select coalesce(j.company, c.custom->>'company') as company, coalesce(j.title, c.custom->>'title') as title from cards c left join jobs j on j.job_key = c.job_key");
    const facts = await q<{ content: Record<string, unknown> | null }>("select content from facts");
    const people = await q<{ display_name: string | null; name: string | null }>("select display_name, resume_header->>'name' as name from profiles");
    const words = (...v: unknown[]) => v.filter((x): x is string => typeof x === "string" && !!x.trim());
    let user = "";
    try { user = os.userInfo().username; } catch { /* no name for this user */ }
    return { companies: words(...jobs.map((r) => r.company), ...facts.map((f) => f.content?.org)), titles: words(...jobs.map((r) => r.title), ...facts.map((f) => f.content?.role)),
      names: words(...people.flatMap((p) => [p.display_name, p.name, ...(p.name ?? p.display_name ?? "").split(/\s+/)]), user), content: words(...facts.flatMap((f) => [f.content?.statement, f.content?.quote])) };
  }

  async function finish(runId: string, o: { status?: string; tokens?: number | null; billing?: Billing; host?: string | null; note?: string; content?: unknown }): Promise<boolean> {
    const run = runs.get(runId);
    runs.delete(runId);
    for (const c of [...children]) if (c.runId === runId) children.delete(c);
    const ok = (o.status ?? "ok") === "ok";
    try {
      await exclusive(() => appendLog({ event: "end", run_id: runId, actor: run?.actor ?? "system", action: run?.action ?? "unknown", subject: run?.subject ?? null, tool: run?.tool ?? null,
        // the total is what the steps add up to, unless whoever ends the run says it; the step it was at goes behind the reason when it did not finish
        status: o.status ?? "ok", tokens: o.tokens ?? run?.tokens ?? null, billing: o.billing ?? (run?.billing === "unknown" ? null : run?.billing) ?? null, host: o.host ?? null,
        note: !ok && run?.at ? [code(o.note, 60), `at=${run.at}`].filter(Boolean).join(",") : o.note,
        digest: o.content === undefined ? null : fingerprint(o.content), epoch: run?.epoch ?? null }));
      void syncFile();
      return true;
    } catch { return false; }
  }

  /** One step of a run is over: a row of its own under the run's id (event "step"), in the same chain as every other row. Codes and
   *  numbers only. false when it could not be written: the run is then over (its programs are ended and `commit` refuses it), because
   *  what cannot be recorded is not done; whoever runs it stops too. */
  async function step(runId: string, s: StepIn): Promise<boolean> {
    const run = runs.get(runId);
    if (!run || run.broken) return false;
    const t = Date.now(), whole = (n: unknown, max: number) => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), max) : null);
    const name = code(s.step, 16)?.replace(/[^a-z_]/g, "") || "other", ms = whole(s.ms ?? t - (run.stepAt ?? run.started), 99_999_999);
    const round = whole(s.round, 99), left = whole(s.left, 999), tokens = whole(s.tokens, 2_000_000_000), model = modelCode(s.model), status = code(s.status, 40) ?? "ok";
    // (at its longest 77 characters: nothing is ever cut off)
    const words = [`step=${name}`, round && `try=${round}`, `ms=${ms}`, left !== null && `n=${left}`, model && `model=${model}`].filter(Boolean).join(",");
    try {
      await exclusive(() => appendLog({ event: "step", run_id: runId, actor: run.actor, action: run.action, subject: run.subject, tool: run.tool, status, tokens, note: words, epoch: run.epoch }));
    } catch {
      run.broken = true;
      for (const c of [...children]) if (c.runId === runId) { killChild(c); children.delete(c); }
      return false;
    }
    // the total: known only while every step that asked an AI (it names a model, or tokens) told its tokens
    if (tokens !== null || model) run.tokens = tokens === null || run.tokens === null ? null : (run.tokens ?? 0) + tokens;
    run.stepAt = t; run.at = status === "ok" ? null : name;
    void syncFile();
    return true;
  }

  /** Take up again a run an earlier start of the app began and never ended, when whoever began it can still finish it (the daily email check: its
   *  runner went on or left a result file, which is read after a restart). Only a run of this actor, with a begin and no end, that this process does not
   *  hold; the stop that is in force still applies. Not the startup sweep's (it leaves the actor "mail" to its owner). */
  async function adopt(runId: string, actor: Actor): Promise<{ ok: true; epoch: number } | { ok: false; code: "live" | "unknown_run" | "stopped" | "ended" }> {
    await ready();
    if (runs.has(runId)) return { ok: false, code: "live" };
    const b = (await q<{ action: string; subject: string | null; tool: string | null; actor: Actor; ended: boolean }>(
      `select b.action, b.subject, b.tool, b.actor, exists (select 1 from ai_log e where e.run_id = b.run_id and e.event = 'end') as ended
         from ai_log b where b.run_id = $1 and b.event = 'begin' limit 1`, [runId]))[0];
    if (!b || b.actor !== actor) return { ok: false, code: "unknown_run" };
    if (b.ended) return { ok: false, code: "ended" };
    const st = stopState(), kind = kindOfActor(actor), sc = scopeCheck(st, kind, null);
    if (sc.stopped) return { ok: false, code: "stopped" };
    runs.set(runId, { actor, action: b.action, subject: b.subject, tool: b.tool, epoch: st.epoch, billing: "unknown", started: Date.now(), kind, card: null, sig: sc.sig, step: null });
    return { ok: true, epoch: st.epoch };
  }

  /** A single log row that is not part of a run (the plug-in's handoff, a refusal). false when it could not be written. */
  async function note(e: { event: string; actor: Actor; action: string; subject?: string | null; status?: string; host?: string | null; note?: string; content?: unknown;
    /** a past run reported afterwards (the daily email check run while the page was closed): its tool, billing and token count, as codes and numbers */
    tool?: string | null; billing?: Billing; tokens?: number | null }): Promise<boolean> {
    try {
      await exclusive(() => appendLog({ event: e.event, actor: e.actor, action: e.action, subject: e.subject ?? null, status: e.status ?? "ok", host: e.host ?? null, note: e.note,
        tool: e.tool ?? null, billing: e.billing ?? null, tokens: e.tokens ?? null,
        digest: e.content === undefined ? null : fingerprint(e.content), epoch: stopState().epoch }));
      void syncFile();
      return true;
    } catch { return false; }
  }

  function gate(epoch: number, run?: RunInfo, runId?: string) {
    if (runId && endedRuns.has(runId)) throw new Stopped();
    const st = stopState();
    if (st.stopped || st.epoch !== epoch) throw new Stopped();
    if (run) { const sc = scopeCheck(st, run.kind, run.card); if (sc.stopped || sc.sig !== run.sig) throw new Stopped(); }   // this run's own single stop, pressed since it began
  }

  /** The write, its log row and the old values it replaced, in one transaction. Checked on the way in and again on the
   *  way out: a stop that came while the write was running undoes the write. A log row that cannot be written undoes it too. */
  async function commit<T>(runId: string, epoch: number, write: () => Promise<T>, undo: UndoSpec<T> = { watch: [] }): Promise<Committed<T>> {
    const run = runs.get(runId);
    if (!run) return { ok: false, code: endedRuns.has(runId) ? "stopped" : "unknown_run" };
    if (run.broken) return { ok: false, code: "log_failed" };
    try {
      const out = await exclusive(() => db.tx(async () => {
        gate(epoch, run, runId);
        const before = undo.watch.length ? await snapshot(undo.watch) : null;
        // while the AI writes, the database does not take a change of a job's progress for the user's doing (db/parts/95_guard.sql, user_touched_at)
        await q("select set_config('oj.ai', 'on', true)");
        let value: T;
        try { value = await write(); } finally { await q("select set_config('oj.ai', 'off', true)").catch(() => undefined); }
        const after = before ? await snapshot(undo.watch) : null;
        const ops = before && after ? diff(before, after) : [], made = after ? madeWord(ops, after) : "";
        gate(epoch, run, runId);
        let e: Entry;
        try {
          e = await appendLog({ event: "commit", run_id: runId, actor: run.actor, action: run.action, subject: run.subject, tool: run.tool, status: undo.status?.(value) ?? "ok",
            digest: undo.content === undefined ? null : fingerprint(undo.content), note: ops.length ? `changes=${ops.length}${made}` : "no_change", epoch });
        } catch { throw new LogFailed(); }
        if (ops.length) await q("insert into ai_undo (log_seq, user_id, day, card_id, label, ops, summary, tx_at) values ($1, $2, $6, $3, $4, $5::jsonb, $7::jsonb, now())",
          [e.seq, undo.user ?? null, undo.card ?? null, code(undo.label, 40), JSON.stringify(ops), await today(), JSON.stringify(summarize(ops, undo.card))]);
        return { value, seq: e.seq };
      }));
      void syncFile();
      return { ok: true, ...out };
    } catch (e) {
      if (e instanceof Stopped) return { ok: false, code: "stopped" };
      if (e instanceof LogFailed) return { ok: false, code: "log_failed" };
      throw e;
    }
  }

  // ------------------------------------------------------------------------------------------------ watching rows

  type Snap = Map<string, { table: WatchedTable; pk: Row; row: Row }>;
  async function snapshot(watch: Watch[]): Promise<Snap> {
    const m: Snap = new Map();
    for (const w of watch) {
      const spec = WATCHED[w.table];
      if (!spec) throw new Error(`table ${String(w.table)} is not watched`);
      for (const r of await q<{ r: Row }>(`select to_jsonb(t) as r from public.${w.table} t where ${w.where}`, w.params ?? [])) {
        const pk = Object.fromEntries(spec.pk.map((k) => [k, r.r[k]]));
        m.set(w.table + JSON.stringify(pk), { table: w.table, pk, row: r.r });
      }
    }
    return m;
  }
  const rowDigest = (t: WatchedTable, row: Row) => sha(JSON.stringify(Object.entries(row).filter(([k]) => !(WATCHED[t].ignore as readonly string[]).includes(k)).sort(([a], [b]) => (a < b ? -1 : 1))));
  const colDigest = (v: unknown) => sha(JSON.stringify(v ?? null));

  function diff(before: Snap, after: Snap): Op[] {
    const ops: Op[] = [];
    for (const [k, a] of after) {
      const b = before.get(k);
      if (!b) { ops.push({ table: a.table, pk: a.pk, kind: "insert", new_digest: rowDigest(a.table, a.row) }); continue; }
      const skip = new Set<string>([...WATCHED[a.table].ignore, ...WATCHED[a.table].pk]);
      const changed = Object.keys(a.row).filter((c) => !skip.has(c) && JSON.stringify(a.row[c] ?? null) !== JSON.stringify(b.row[c] ?? null));
      const mergeCols = changed.filter((c) => MERGE[a.table]?.includes(c));
      if (changed.length) ops.push({ table: a.table, pk: a.pk, kind: "update", old: Object.fromEntries(changed.map((c) => [c, b.row[c] ?? null])),
        new_digest: Object.fromEntries(changed.map((c) => [c, colDigest(a.row[c])])),
        ...(mergeCols.length ? { merge_new: Object.fromEntries(mergeCols.map((c) => [c, a.row[c] ?? null])) } : {}) });
    }
    for (const [k, b] of before) if (!after.has(k)) ops.push({ table: b.table, pk: b.pk, kind: "delete", old: b.row });
    return ops;
  }

  /** What a write made, as its number and versions: `,out=pack:12,from=1,to=2` (a job's resume and answers) or `,out=base:3,to=1` (the base
   *  resume, a new row each time). "" when it made neither, or several. */
  function madeWord(ops: Op[], after: Snap): string {
    const of = (v: unknown) => (Number.isSafeInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
    const hit = ops.filter((o) => (o.table === "packs" && (o.kind === "insert" || (o.kind === "update" && !!o.old && "version" in o.old))) || (o.table === "base_resumes" && o.kind === "insert"));
    if (hit.length !== 1) return "";
    const o = hit[0], to = of(after.get(o.table + JSON.stringify(o.pk))?.row.version), id = of(o.pk.id);
    if (!to || !id) return "";
    const from = o.kind === "update" ? of(o.old?.version) : o.table === "base_resumes" && to > 1 ? to - 1 : null;
    return `,out=${o.table === "packs" ? "pack" : "base"}:${id}${from ? `,from=${from}` : ""},to=${to}`;
  }

  /** What a write touched, as counts and column names only (no content): for the log page, and kept after the old values are cleared. */
  type Summary = { tables: { table: string; added: number; changed: number; removed: number; columns?: string[] }[]; jobIds: number[] };
  function summarize(ops: Op[], card?: number | null): Summary {
    const by = new Map<string, Summary["tables"][number]>();
    const jobs = new Set<number>();
    for (const o of ops) {
      const t = by.get(o.table) ?? { table: o.table, added: 0, changed: 0, removed: 0 };
      by.set(o.table, t);
      if (o.kind === "insert") t.added++;
      else if (o.kind === "update") { t.changed++; t.columns = [...new Set([...(t.columns ?? []), ...Object.keys(o.old ?? {})])].sort(); }
      else t.removed++;
      if (o.table === "cards") jobs.add(Number(o.pk.id));
      if (o.table === "form_drafts") jobs.add(Number(o.pk.card_id));
    }
    if (card) jobs.add(card);
    return { tables: [...by.values()], jobIds: [...jobs].filter((n) => Number.isSafeInteger(n) && n > 0).sort((a, b) => a - b) };
  }

  // ------------------------------------------------------------------------------------------------ undo

  /** Parents before the rows that point at them (foreign keys): the order tables are filled in. */
  const TABLE_RANK: Record<string, number> = { profiles: 0, onboarding_turns: 1, facts: 2, base_resumes: 3, cards: 4, tasks: 5, packs: 6, form_drafts: 7, card_updates: 8 };
  /** The order to take a write back in: first the rows it added, children before parents; then the columns it changed; last the
   *  rows it removed, parents before children (so that a row is never put back before the row it points at). */
  function undoOrder(ops: Op[]): Op[] {
    const rank = (o: Op) => TABLE_RANK[o.table] ?? 99;
    const at = new Map(ops.map((o, i) => [o, i] as const));
    const phase = (o: Op) => (o.kind === "insert" ? 0 : o.kind === "update" ? 1 : 2);
    return [...ops].sort((a, b) => phase(a) - phase(b)
      || (phase(a) === 0 ? rank(b) - rank(a) || at.get(b)! - at.get(a)! : phase(a) === 2 ? rank(a) - rank(b) || at.get(a)! - at.get(b)! : at.get(a)! - at.get(b)!));
  }

  type Skip = { table: string; column?: string; reason: "changed_since" | "changed_by_later_ai" | "gone" | "exists" | "not_made_by_run" | "has_later_work" | "kept_with_group"; blockedBy?: string[] };
  /** Columns that only make sense together: put back all of them or none (the progress of an application: stage with its date, applied_at and
   *  what "unapplied" remembers; a job's decision with its date; a task's status with its date). Counted as one place. */
  const GROUPS: Partial<Record<WatchedTable, string[][]>> = {
    cards: [["stage", "stage_at", "applied_at", "unapplied", "apply_clicked"], ["next_step", "due_on"], ["decision", "decided_at", "skip_reasons"]],
    tasks: [["status", "done_at"]],
    card_updates: [["status", "decided_at", "undone_at"]],
    // a resume and what says whose it is and what it was made from: when the user has changed a line since (resume, issues, version), "how it
    // was made" stays with it too, or the page would call "not tailored, the base resume" what the PDF prints from the AI's lines
    packs: [["resume", "mode", "version", "issues", "keywords", "gaps", "made_from"]],
  };
  const groupOf = (t: WatchedTable, c: string) => (GROUPS[t] ?? []).findIndex((g) => g.includes(c));
  /** `ok`: the columns that can go back one by one; a group goes back only when all its columns (of those the write changed) can. */
  function adjustGroups(t: WatchedTable, cols: string[], ok: string[]): string[] {
    let r = ok;
    for (const g of GROUPS[t] ?? []) { const inG = cols.filter((c) => g.includes(c)); if (inG.some((c) => !r.includes(c))) r = r.filter((c) => !inG.includes(c)); }
    return r;
  }
  /** How many places these columns are: a group counts once. */
  function places(t: WatchedTable, cols: string[]): number {
    const seen = new Set<number>(); let n = 0;
    for (const c of cols) { const gi = groupOf(t, c); if (gi < 0) n++; else if (!seen.has(gi)) { seen.add(gi); n++; } }
    return n;
  }
  /** The reason that comes up most (ties: the order below) for the log line of a take-back. */
  const mainWhy = (whys: string[]) => {
    const order = ["has_later_work", "changed_by_later_ai", "changed_since", "not_made_by_run", "exists", "gone", "kept_with_group"];
    const n = new Map<string, number>(); for (const w of whys) n.set(w, (n.get(w) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1] || order.indexOf(a[0]) - order.indexOf(b[0]))[0]?.[0] ?? null;
  };

  /** The column that says when a row was made (default now(), so the start of the transaction that made it). */
  const MADE_AT: Partial<Record<WatchedTable, string>> = { form_drafts: "started_at" };

  // ---- what a delete would take with it, read from the database's own foreign keys (no list to keep up to date) ----
  type Fk = { child: string; cols: string[]; pcols: string[]; action: string };
  const IDENT = /^[a-z_][a-z0-9_]*$/;
  async function fksTo(parent: string): Promise<Fk[]> {
    return (await q<Fk>(`select cl.relname as child, c.confdeltype::text as action,
        (select array_agg(a.attname::text order by k.ord) from unnest(c.conkey) with ordinality k(n, ord) join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.n) as cols,
        (select array_agg(a.attname::text order by k.ord) from unnest(c.confkey) with ordinality k(n, ord) join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.n) as pcols
      from pg_constraint c join pg_class cl on cl.oid = c.conrelid join pg_namespace ns on ns.oid = cl.relnamespace
      where c.contype = 'f' and ns.nspname = 'public' and c.confrelid = ('public.' || $1)::regclass`, [parent]));
  }
  async function pkCols(table: string): Promise<string[]> {
    return (await q<{ c: string }>(`select a.attname::text as c from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
      where i.indrelid = ('public.' || $1)::regclass and i.indisprimary`, [table])).map((r) => r.c);
  }
  type Pointer = { table: string; pk: Row; cols: Row };
  /** Before a row is deleted: the rows that would go with it (cascade, or that stop the delete) block it; the rows that only point at it
   *  (set null / set default) are listed with their old pointer, so that a change of mind can point them back. */
  type AutoRow = { table: string; pk: Row; row: Row };
  /** What the app makes for a job by itself, which goes with the job while the user has not done anything on it (the job's `user_touched_at` is
   *  null, set by the database for every change of its progress or decision and by the retry and resume-edit routes), and the row is still as
   *  the app made it. Read with the list of what writes these tables (README, "What counts as the user's work"):
   *    packs       the app writes it once (version 1, mode no_ai / ai); a resume edit by the user, or the AI's hand-in, raises the version / sets mode agent
   *    form_drafts only the background drafting writes it; the user's "write the answers again" touches the job; one still running is not touched
   *    tasks       made open when the job is wanted; closed (done, cancelled) means the AI handed in or the user acted on the job
   *  Anything else built on a job (card_updates, a table this list does not know) is never taken along. */
  const AUTO: Record<string, (child: Row, parent: Row) => boolean> = {
    "cards>packs": (c) => c.version === 1 && c.mode !== "agent",
    "cards>form_drafts": (c) => c.state !== "running",
    "cards>tasks": (c) => c.status === "open",
  };
  const rowKey = (table: string, pk: Row, cols: string[]) => `${table}:${cols.map((c) => String(pk[c])).join("|")}`;
  async function weighDelete(table: string, cur: Row, gone: Set<string> = new Set(), depth = 0): Promise<{ blockedBy: string[]; pointers: Pointer[]; auto: AutoRow[] }> {
    const blockedBy = new Set<string>(); const pointers: Pointer[] = []; const auto: AutoRow[] = [];
    for (const fk of await fksTo(table)) {
      if (!IDENT.test(fk.child) || !fk.cols.every((c) => IDENT.test(c))) { blockedBy.add(fk.child); continue; }
      const vals = fk.pcols.map((c) => cur[c]);
      if (vals.some((v) => v === null || v === undefined)) continue;
      const where = fk.cols.map((c, i) => `(to_jsonb(t)->>'${c}') = $${i + 1}`).join(" and ");
      const pk = await pkCols(fk.child);
      const rows = (await q<{ r: Row }>(`select to_jsonb(t) as r from public.${fk.child} t where ${where} limit 501`, vals.map((v) => String(v)))).filter((x) => !gone.has(rowKey(fk.child, x.r, pk)));
      if (!rows.length) continue;
      if (rows.length > 500 || !pk.length) { blockedBy.add(fk.child); continue; }
      for (const x of rows) {
        const rowPk = Object.fromEntries(pk.map((c) => [c, x.r[c]]));
        if (fk.action === "n" || fk.action === "d") { pointers.push({ table: fk.child, pk: rowPk, cols: Object.fromEntries(fk.cols.map((c) => [c, x.r[c]])) }); continue; }
        // cascade / restrict / no action: something is built on this row; only what the app made by itself, untouched, goes along
        const rule = AUTO[`${table}>${fk.child}`];
        if (table === "cards" && (cur.user_touched_at || cur.prep === "running")) { blockedBy.add(fk.child); continue; }
        if (!rule || !rule(x.r, cur) || depth >= 3) { blockedBy.add(fk.child); continue; }
        const sub = await weighDelete(fk.child, x.r, gone, depth + 1);
        if (sub.blockedBy.length) { for (const b of sub.blockedBy) blockedBy.add(b); continue; }
        auto.push({ table: fk.child, pk: rowPk, row: x.r }, ...sub.auto);
        pointers.push(...sub.pointers);
      }
    }
    return { blockedBy: [...blockedBy].sort(), pointers, auto };
  }
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- same call shape as pkParams
  const pkWhere = (t: WatchedTable, _pk?: Row) => WATCHED[t].pk.map((k, i) => `${k} = $${i + 1}`).join(" and ");
  const pkParams = (t: WatchedTable, pk: Row) => WATCHED[t].pk.map((k) => pk[k]);

  /** Put one logged write back. Only what is still as the AI left it is put back: a column or row the user changed
   *  since is left alone and listed in `skipped`. A job already applied to is never touched. */
  type Redo = { table: WatchedTable; pk: Row; kind: "set" | "remove" | "reinsert" | "fkset"; cols?: Row; expect?: Record<string, string> | string; row?: Row };
  async function undoOne(undoId: number, o: { dry?: boolean; batch?: string; nested?: boolean } = {}): Promise<{ ok: true; restored: number; skipped: Skip[]; runId: string | null; summary: Summary } | { ok: false; code: "not_found" | "already_undone" | "already_applied" | "log_failed" }> {
    const dry = o.dry === true;
    const body = async () => {
      try {
        return await db.tx(async () => {
          await q("select set_config('oj.ai', 'on', true)");   // a take-back is not the user's work on the job (user_touched_at)
          const rec = (await q<{ id: number; log_seq: number; user_id: string | null; card_id: number | null; label: string | null; ops: Op[]; undone_at: string | null; run_id: string | null; summary: Summary | null }>(
            "select id::int, log_seq::int, user_id::text, card_id::int, label, ops, undone_at::text, (select run_id from ai_log where seq = ai_undo.log_seq) as run_id, summary from ai_undo where id = $1", [undoId]))[0];
          // When the run's write began: the database's own stamp; the oldest records have none, so the run's first log row stands in for it.
          const since = rec ? (await q<{ t: string | null }>("select coalesce(u.tx_at::text, (select b.at from ai_log b join ai_log c on c.run_id = b.run_id where c.seq = u.log_seq and b.event = 'begin' order by b.seq limit 1)::text) as t from ai_undo u where u.id = $1", [undoId]))[0]?.t ?? null : null;
          // a row is deleted only when this run made it (created at or after the run's write began); the record's word "added" is not enough
          const madeByRun = async (op: Op): Promise<boolean> => {
            if (!since) return false;
            return (await q<{ ok: boolean }>(`select ${MADE_AT[op.table] ?? "created_at"} >= $${WATCHED[op.table].pk.length + 1}::timestamptz as ok from public.${op.table} where ${pkWhere(op.table, op.pk)}`, [...pkParams(op.table, op.pk), since]))[0]?.ok === true;
          };
          if (!rec) return { ok: false as const, code: "not_found" as const };
          if (rec.undone_at) return { ok: false as const, code: "already_undone" as const };
          if (rec.card_id && (await q("select 1 from cards where id = $1 and applied_at is not null", [rec.card_id])).length) return { ok: false as const, code: "already_applied" as const };
          const viaKey = (rec.label ?? "").split(":")[0];
          if ((VIA_KEYS as readonly string[]).includes(viaKey)) return await viaUndo(rec, viaKey, dry, o.batch);
          let later: Op[] | undefined;
          // One pass over the record's rows. `apply` false: only decide (nothing is written; a row that would be deleted is counted as gone, so that what was
          // built on it by this record does not block it). `keep`: rows the same job's other changes hold back (see `bundle`).
          // The same pass then does it for real, only when the plan has no row that is held back by later work: all or nothing for the record.
          type Member = { card: number; op: Op; ok: boolean };
          const pass = async (apply: boolean, keep: Set<Op>) => {
          let restored = 0;
          const skipped: Skip[] = [];
          const members: Member[] = [];
          const ofCard: { card: number; op: Op }[] = [];   // the record's rows that belong to a job (task, pack, draft, history)
          const heldCards = new Set<number>();
          const gone = new Set<string>();
          const redo: Redo[] = [];   // what puts it back as the AI had it, for the twelve seconds in which the user may change their mind
          for (const op of undoOrder(rec.ops)) {
            const t = op.table;
            if (!WATCHED[t]) continue;
            const cur = (await q<{ r: Row }>(`select to_jsonb(t) as r from public.${t} t where ${pkWhere(t, op.pk)}`, pkParams(t, op.pk)))[0]?.r;
            if (cur && t !== "cards" && cur.card_id != null) ofCard.push({ card: Number(cur.card_id), op });
            const nSkipped = skipped.length;
            if (op.kind === "insert") {
              if (!cur) skipped.push({ table: t, reason: "gone" });
              else if (keep.has(op)) skipped.push({ table: t, reason: "kept_with_group" });   // the job's progress (or its task) stays, so this record of it stays
              else if (t === "cards" && (await madeByRun(op)) && (cur.user_touched_at || cur.prep === "running" || rowDigest(t, cur) !== op.new_digest))
                // a job this run made, that someone has worked on since (the user, by whatever route; or the preparation is still going): the whole record stays
                skipped.push({ table: t, reason: "has_later_work", blockedBy: ["cards"] });
              else if (rowDigest(t, cur) !== op.new_digest) { skipped.push({ table: t, reason: "changed_since" }); if (t === "card_updates") members.push({ card: Number(cur.card_id), op, ok: false }); }
              else if (!(await madeByRun(op))) skipped.push({ table: t, reason: "not_made_by_run" });   // not this run's row: never deleted
              else if (t === "card_updates" && cur.source === "ai_email" && cur.auto === true && cur.status === "confirmed" && cur.undone_at == null) {
                // An email's change that took effect is not deleted: it stays on record as taken back (undone_at), the way the tracking page does it,
                // so that the same email read again later does not change the job again. The way back (change of mind) clears the mark.
                if (apply) {
                  const v = (await q<{ v: unknown }>(`update public.${t} set undone_at = now() where ${pkWhere(t, op.pk)} returning to_jsonb(${t}) -> 'undone_at' as v`, pkParams(t, op.pk)))[0]?.v;
                  redo.push({ table: t, pk: op.pk, kind: "set", cols: { undone_at: null }, expect: { undone_at: colDigest(v) } });
                }
                restored += 1;
                members.push({ card: Number(cur.card_id), op, ok: true });
              }
              else {
                // what the delete would take with it: what the app made by itself and nobody touched goes along, anything else built on this row keeps it
                const w = await weighDelete(t, cur, gone);
                if (w.blockedBy.length) skipped.push({ table: t, reason: "has_later_work", blockedBy: w.blockedBy });
                else {
                  // (pushed in this order, the way back runs it in the opposite one: the job first, then the pointers, then what the app made, parents first)
                  for (const a of [...w.auto].reverse()) redo.push({ table: a.table as WatchedTable, pk: a.pk, kind: "reinsert", row: a.row });
                  for (const p of w.pointers) redo.push({ table: p.table as WatchedTable, pk: p.pk, kind: "fkset", cols: p.cols });
                  redo.push({ table: t, pk: op.pk, kind: "reinsert", row: cur });
                  gone.add(rowKey(t, cur, WATCHED[t].pk as unknown as string[]));
                  for (const a of w.auto) gone.add(rowKey(a.table, a.row, await pkCols(a.table)));
                  if (apply) await q(`delete from public.${t} where ${pkWhere(t, op.pk)}`, pkParams(t, op.pk));
                  restored += 1 + w.auto.length;
                  if (t === "card_updates") members.push({ card: Number(cur.card_id), op, ok: true });
                }
              }
              // a job this run made that cannot be deleted (for whatever reason): nothing else of this record that belongs to it moves either
              if (t === "cards" && cur && skipped.length > nSkipped && skipped[skipped.length - 1].reason !== "kept_with_group") heldCards.add(Number(cur.id));
            } else if (op.kind === "update") {
              if (!cur) { skipped.push({ table: t, reason: "gone" }); continue; }
              const digests = op.new_digest as Record<string, string>;
              const back = Object.keys(op.old ?? {}).filter((c) => /^[a-z_][a-z0-9_]*$/.test(c) && c in cur);
              let ok = adjustGroups(t, back, back.filter((c) => colDigest(cur[c]) === digests[c]));
              // a column of many separate parts (MERGE): the parts the write changed that are still as it left them go back; the parts changed since stay
              const target: Row = { ...(op.old ?? {}) };
              const keptParts = new Set<string>();
              for (const c of back) if (!ok.includes(c) && MERGE[t]?.includes(c) && op.merge_new && c in op.merge_new) {
                const m = mergeBack(op.old![c], op.merge_new[c], cur[c]);
                if (m.reverted > 0) { target[c] = m.value; ok = [...ok, c]; if (m.kept) keptParts.add(c); }
              }
              // a task goes back to "open" only while its job has no newer open one (a job has one open task: the user asked for it again since)
              if (t === "tasks" && op.old?.status === "open" && cur.status !== "open" && ok.includes("status")
                && (await q("select 1 from tasks where user_id = $1 and kind = $2 and coalesce(card_id, 0) = coalesce($3::bigint, 0) and status = 'open' and id <> $4 limit 1", [cur.user_id, cur.kind, cur.card_id ?? null, cur.id])).length)
                ok = ok.filter((c) => !GROUPS.tasks![0].includes(c));
              // the same job's progress, its history and its task are one: when one of them is held back, the others of this record are too
              const heldBack = keep.has(op);
              const progress = t === "cards" ? GROUPS.cards![0] : t === "tasks" ? GROUPS.tasks![0] : [];
              const mine = back.filter((c) => progress.includes(c));
              if (heldBack) ok = t === "cards" ? ok.filter((c) => !progress.includes(c)) : [];   // (a job's other rows: nothing of them moves when the job stays)
              if (mine.length) members.push({ card: t === "cards" ? Number(op.pk.id) : Number(cur.card_id), op, ok: mine.every((c) => ok.includes(c)) && !heldBack });
              const reported = new Set<number>();
              if (heldBack && mine.length) skipped.push({ table: t, column: mine[0], reason: "kept_with_group" });
              for (const c of back) if (!ok.includes(c) && !(heldBack && (t !== "cards" || progress.includes(c)))) {
                const gi = groupOf(t, c);
                if (gi >= 0) { if (reported.has(gi)) continue; reported.add(gi); }   // a group is one place
                // changed after: by a later run of the AI (its own record, not taken back, ends in exactly this value) or by the user
                later ??= (await q<{ ops: Op[] }>("select ops from ai_undo where log_seq > $1 and undone_at is null and purged_at is null", [rec.log_seq])).flatMap((x) => x.ops);
                const byAi = later.some((l) => l.table === t && l.kind === "update" && JSON.stringify(l.pk) === JSON.stringify(op.pk) && (l.new_digest as Record<string, string> | undefined)?.[c] === colDigest(cur[c]));
                skipped.push({ table: t, column: c, reason: byAi ? "changed_by_later_ai" : "changed_since" });
              }
              for (const c of keptParts) skipped.push({ table: t, column: c, reason: "changed_since" });
              if (ok.length) {
                const n = WATCHED[t].pk.length;
                redo.push({ table: t, pk: op.pk, kind: "set", cols: Object.fromEntries(ok.map((c) => [c, cur[c]])), expect: Object.fromEntries(ok.map((c) => [c, colDigest(target[c])])) });
                if (apply) await q(`update public.${t} x set ${ok.map((c) => `${c} = r.${c}`).join(", ")}
                           from (select (jsonb_populate_record(null::public.${t}, $${n + 1}::jsonb)).*) r where ${WATCHED[t].pk.map((k, i) => `x.${k} = $${i + 1}`).join(" and ")}`,
                  [...pkParams(t, op.pk), JSON.stringify(Object.fromEntries(ok.map((c) => [c, target[c]])))]);
                restored += places(t, ok);
              }
            } else {
              if (cur) skipped.push({ table: t, reason: "exists" });
              else { redo.push({ table: t, pk: op.pk, kind: "remove", expect: rowDigest(t, op.old!) }); if (apply) await q(`insert into public.${t} select * from jsonb_populate_record(null::public.${t}, $1::jsonb) on conflict do nothing`, [JSON.stringify(op.old)]); restored++; }
            }
          }
          // `kept_with_group` is the same thing as the held-back progress it goes with: it is not counted on its own (the page counts places the user changed)
          return { restored, skipped: skipped.filter((s) => s.reason !== "kept_with_group"), members, redo, ofCard, heldCards };
          };
          // 1. decide (nothing written). The same job's progress, its history and its task of this record are one: while one of them is held back, so are the others.
          let keep = new Set<Op>();
          let plan = await pass(false, keep);
          for (let i = 0; i < 5; i++) {
            const bad = new Set(plan.members.filter((m) => !m.ok).map((m) => m.card));
            const more = [...plan.members.filter((m) => m.ok && bad.has(m.card)).map((m) => m.op), ...plan.ofCard.filter((m) => plan.heldCards.has(m.card)).map((m) => m.op)].filter((o) => !keep.has(o));
            if (!more.length) break;
            keep = new Set([...keep, ...more]);
            plan = await pass(false, keep);
          }
          // 2. a job (or anything) that something of the user's keeps from being deleted: the record is not taken back at all, no half result
          const blocked = plan.skipped.some((s) => s.reason === "has_later_work");
          let { restored, skipped, redo } = plan;
          if (blocked) { restored = 0; redo = []; }
          else if (!dry) ({ restored, skipped, redo } = await pass(true, keep));
          if (dry) return { ok: true as const, restored, skipped, runId: rec.run_id, summary: rec.summary ?? summarize(rec.ops, rec.card_id) };
          redo.reverse();   // the way back runs in the opposite order: what was removed last is put back first (parents before the rows that point at them)
          let e: Entry;
          // the row names the run it took back (run_id), so that the log page can say which
          // the line says how much really went back (restored, in places; 0 = nothing) and the main reason for what did not
          const why = mainWhy(skipped.map((s) => s.reason));
          try { e = await appendLog({ event: "undo", run_id: rec.run_id, actor: "user", action: "undo", subject: null, status: !skipped.length ? "ok" : restored === 0 ? "failed" : "partly",
            note: `restored=${restored},skipped=${skipped.length}${why ? `,why=${why}` : ""},of=${rec.log_seq}`, epoch: stopState().epoch }); } catch { throw new LogFailed(); }
          // nothing went back (restored 0): the record is not marked as taken back, so that it can still be taken back later (the line in the log says it failed)
          if (restored > 0) await q("update ai_undo set undone_at = now(), undone_log_seq = $2, result = $3::jsonb where id = $1", [undoId, e.seq, JSON.stringify({ restored, skipped, redo, batch: o.batch ?? null })]);
          return { ok: true as const, restored, skipped, runId: rec.run_id, summary: rec.summary ?? summarize(rec.ops, rec.card_id) };
        });
      } catch (e) {
        if (e instanceof LogFailed) return { ok: false as const, code: "log_failed" as const };
        throw e;
      }
    };
    // `nested`: already inside the lock and a transaction (the preview of several records, which is done for real and then rolled back)
    return o.nested ? body() : exclusive(body).finally(() => void syncFile());
  }

  /** A record whose label names a taker-back in `Deps.undoVia` (the daily email check): that code takes the write back (what the user
   *  changed since stays, what the run left for the user to choose is not touched, an email taken back is never applied again). What it
   *  changed is watched the usual way, so that the 12 seconds of changing one's mind put it back. Nothing to take back at all
   *  (done on the tracking page already) marks the record as done, so the log page shows it the same everywhere. Inside undoOne's transaction. */
  async function viaUndo(rec: { user_id: string | null; log_seq: number; label: string | null; run_id: string | null; summary: Summary | null; ops: Op[]; card_id: number | null },
    key: string, dry: boolean, batch?: string) {
    const fn = deps.undoVia?.[key];
    const arg = (rec.label ?? "").slice(key.length + 1);
    const undoId = (await q<{ id: number }>("select id::int from ai_undo where log_seq = $1", [rec.log_seq]))[0]?.id;
    if (!fn || !arg || !rec.user_id || !undoId) return { ok: false as const, code: "not_found" as const };
    const summary = rec.summary ?? summarize(rec.ops, null);
    if (dry) return { ok: true as const, restored: 0, skipped: [] as Skip[], runId: rec.run_id, summary };
    const watch: Watch[] = [{ table: "cards", where: "user_id = $1", params: [rec.user_id] }, { table: "card_updates", where: "user_id = $1", params: [rec.user_id] }];
    const before = await snapshot(watch);
    const r = await fn(rec.user_id, arg);
    const ops = diff(before, await snapshot(watch));
    // the way back (change of mind): what the taker-back changed, as it was before and as it is now, in the shape undoCancel reads
    const redo: Redo[] = ops.map((p): Redo => p.kind === "insert" ? { table: p.table, pk: p.pk, kind: "remove", expect: p.new_digest as string }
      : p.kind === "update" ? { table: p.table, pk: p.pk, kind: "set", cols: p.old, expect: p.new_digest as Record<string, string> }
      : { table: p.table, pk: p.pk, kind: "reinsert", row: p.old });
    redo.reverse();
    const skipped: Skip[] = Array.from({ length: Math.max(0, r.skipped) }, () => ({ table: "cards", column: "stage", reason: "changed_since" as const }));
    const restored = Math.max(0, r.undone);
    const why = mainWhy(skipped.map((s) => s.reason));
    let e: Entry;
    try { e = await appendLog({ event: "undo", run_id: rec.run_id, actor: "user", action: "undo", subject: null, status: !skipped.length ? "ok" : restored === 0 ? "failed" : "partly",
      note: `restored=${restored},skipped=${skipped.length}${why ? `,why=${why}` : ""},of=${rec.log_seq}`, epoch: stopState().epoch }); } catch { throw new LogFailed(); }
    // like any take-back: marked as taken back when something went back, or when there was nothing left to take back; not when everything was kept
    if (restored > 0 || !skipped.length) await q("update ai_undo set undone_at = now(), undone_log_seq = $2, result = $3::jsonb where id = $1", [undoId, e.seq, JSON.stringify({ restored, skipped, redo, batch: batch ?? null })]);
    return { ok: true as const, restored, skipped, runId: rec.run_id, summary };
  }

  /** How long the user may change their mind after a take-back. The log only grows: changing the mind is one more row. */
  const UNDO_WINDOW_MS = 12_000;
  const UNDO_KEEP_DAYS = 30;
  const undoIdsOf = async (runId: string | "today", undone: boolean) => q<{ id: number }>(
    `select u.id::int as id from ai_undo u join ai_log l on l.seq = u.log_seq
      where u.purged_at is null and (u.undone_at is not null) = $2::boolean and ($1::text = 'today' and u.day = $3::text or l.run_id = $1::text) order by u.id desc`, [runId, undone, await today()]);

  /** Take back everything one run wrote (`runId`), or everything of today. `preview` only says what would happen. */
  async function undoRun(runId: string | "today", o: { preview?: boolean } = {}) {
    const ids = await undoIdsOf(runId, false);
    const done: number[] = [], partial: { why: string; table: string; column?: string; blockedBy?: string[] }[] = [], refused: { id: number; code: string }[] = [];
    let kept = 0, restored = 0;
    const batch = crypto.randomBytes(6).toString("hex");   // what this take-back did, together: the change of mind about "all of today" covers just this
    const items: { runId: string | null; tables: Summary["tables"]; jobIds: number[]; kept: number }[] = [];   // per thing, as the log page shows it (codes and counts only)
    const each = async (nested: boolean) => {
      for (const { id } of ids) {
        const r = await undoOne(id, { batch, nested });
        if (!r.ok) { refused.push({ id, code: r.code }); continue; }
        done.push(id); restored += r.restored; kept += r.skipped.length;
        for (const s of r.skipped) partial.push({ why: s.reason, table: s.table, ...(s.column ? { column: s.column } : {}), ...(s.blockedBy ? { blockedBy: s.blockedBy } : {}) });
        items.push({ runId: r.runId, tables: r.summary.tables, jobIds: r.summary.jobIds, kept: r.skipped.length });
      }
    };
    if (o.preview) {
      // The preview does it for real, newest first as the take-back would, inside a transaction that is rolled back: so a later record sees what
      // the earlier ones put back, and what the AI itself piled up is not called "you changed it". Nothing stays: not the rows, not the log row.
      class Preview extends Error {}
      try { await exclusive(() => db.tx(async () => { await each(true); throw new Preview(); })); } catch (e) { if (!(e instanceof Preview)) throw e; } finally { void syncFile(); }
    } else await each(false);
    const running = [...runs.entries()].filter(([id, r]) => r.kind !== null && (runId === "today" || id === runId)).map(([id, r]) => ({ runId: id, who: r.actor, label: r.action, jobId: jobOf(r.subject) }));
    return { done: restored, records: done.length, items, partial, kept, refused, running, preview: o.preview === true };
  }

  /** Change of mind within twelve seconds: put back what the take-back removed, where the user has not touched it since. */
  async function undoCancel(runId: string | "today") {
    let ids = await undoIdsOf(runId, true);
    if (runId === "today" && ids.length) {
      // "all of today": the change of mind is about the latest take-back (its batch) only, not about older single ones
      const rows = await q<{ id: number; batch: string | null }>(`select id::int, result->>'batch' as batch from ai_undo where id in (${ids.map((i) => Number(i.id)).join(",")}) order by undone_at desc, id desc`);
      const newest = rows[0];
      // (newest take-back first in `rows`; `ids` keeps the order the take-back itself ran in, newest record first, which the loop below turns around)
      ids = (newest?.batch ? rows.filter((r) => r.batch === newest.batch) : newest ? [newest] : []).map((r) => ({ id: r.id })).sort((a, b) => b.id - a.id);
    }
    let back = 0, left = 0, failed = false, records = 0, leftRecords = 0, expiredRecords = 0;
    type Why = "changed_since" | "gone" | "exists" | "has_later_work";
    const details: { table: string; column?: string; why: Why }[] = [];
    const gone = (table: string, why: Why, column?: string) => { left++; details.push({ table, ...(column ? { column } : {}), why }); };
    try {
      // all records in one transaction, oldest take-back first (the take-back of "today" went newest first): all or nothing
      await exclusive(() => db.tx(async () => {
        await q("select set_config('oj.ai', 'on', true)");
        for (const { id } of [...ids].reverse()) await (async () => {
            const rec = (await q<{ undone_at: string; result: { redo?: Redo[] } | null }>("select undone_at::text, result from ai_undo where id = $1 and undone_at is not null", [id]))[0];
            // too late (the twelve seconds are over): counted on its own, and nothing is called "changed by the user" for it
            if (!rec || Date.now() - new Date(rec.undone_at).getTime() > UNDO_WINDOW_MS) { expiredRecords++; return; }
            const leftBefore = left, backBefore = back, detailsBefore = details.length;
            for (const r of rec.result?.redo ?? []) {
              const t = r.table;
              if (r.kind === "fkset") {
                // a row that only pointed at a deleted row (set null): point it back, when it still points nowhere
                const ct = String(t), cols = Object.keys(r.cols ?? {});
                if (!IDENT.test(ct) || !cols.every((c) => IDENT.test(c)) || !Object.keys(r.pk).every((c) => IDENT.test(c))) continue;
                const pks = Object.keys(r.pk);
                const row = (await q<{ r: Row }>(`select to_jsonb(t) as r from public.${ct} t where ${pks.map((c, i) => `${c}::text = $${i + 1}`).join(" and ")}`, pks.map((c) => String(r.pk[c]))))[0]?.r;
                if (row && cols.every((c) => row[c] === null || row[c] === undefined)) {
                  await q(`update public.${ct} set ${cols.map((c, i) => `${c} = $${i + 1}`).join(", ")} where ${pks.map((c, i) => `${c}::text = $${cols.length + i + 1}`).join(" and ")}`, [...cols.map((c) => r.cols![c]), ...pks.map((c) => String(r.pk[c]))]);
                  back++;
                } else if (row) gone(ct, "changed_since");
                continue;
              }
              const cur = (await q<{ r: Row }>(`select to_jsonb(t) as r from public.${t} t where ${pkWhere(t, r.pk)}`, pkParams(t, r.pk)))[0]?.r;
              if (r.kind === "reinsert") { if (!cur) { await q(`insert into public.${t} select * from jsonb_populate_record(null::public.${t}, $1::jsonb) on conflict do nothing`, [JSON.stringify(r.row)]); back++; } else gone(t, "exists"); }
              else if (r.kind === "remove") { if (cur && rowDigest(t, cur) === r.expect && (await weighDelete(t, cur)).blockedBy.length) gone(t, "has_later_work"); else if (cur && rowDigest(t, cur) === r.expect) { await q(`delete from public.${t} where ${pkWhere(t, r.pk)}`, pkParams(t, r.pk)); back++; } else gone(t, cur ? "changed_since" : "gone"); }
              else if (cur) {
                const ex = r.expect as Record<string, string>;
                const all = Object.keys(r.cols ?? {}).filter((c) => /^[a-z_][a-z0-9_]*$/.test(c));
                const ok = adjustGroups(t, all, all.filter((c) => colDigest(cur[c]) === ex[c]));
                const told = new Set<number>();
                for (const c of all) if (!ok.includes(c)) { const gi = groupOf(t, c); if (gi >= 0) { if (told.has(gi)) continue; told.add(gi); } gone(t, "changed_since", c); }   // a group is one place
                if (ok.length) {
                  const n = WATCHED[t].pk.length;
                  await q(`update public.${t} x set ${ok.map((c) => `${c} = r.${c}`).join(", ")}
                             from (select (jsonb_populate_record(null::public.${t}, $${n + 1}::jsonb)).*) r where ${WATCHED[t].pk.map((k, i) => `x.${k} = $${i + 1}`).join(" and ")}`,
                    [...pkParams(t, r.pk), JSON.stringify(Object.fromEntries(ok.map((c) => [c, r.cols![c]])))]);
                  back += places(t, ok);
                }
              } else gone(t, "gone");
            }
            records++;
            if (left > leftBefore) leftRecords++;
            let target: string | null = null;
            try { target = (await q<{ run_id: string | null }>("select l.run_id from ai_undo u join ai_log l on l.seq = u.log_seq where u.id = $1", [id]))[0]?.run_id ?? null; } catch { /* the row is written without it */ }
            // the line says how much really came back (restored, in places; 0 = nothing) and why not more; never "ok" when something stayed
            const putBack = back - backBefore, notBack = left - leftBefore, whyNot = mainWhy(details.slice(detailsBefore).map((d) => d.why));
            try { await appendLog({ event: "undo_cancel", run_id: target, actor: "user", action: "undo_cancel", status: !notBack ? "ok" : putBack === 0 ? "failed" : "partly",
              note: `restored=${putBack},left=${notBack}${whyNot ? `,why=${whyNot}` : ""},of=${id}`, epoch: stopState().epoch }); } catch { throw new LogFailed(); }
            await q("update ai_undo set undone_at = null, undone_log_seq = null, result = null where id = $1", [id]);
        })();
      }));
    } catch {
      // a row that cannot come back (something else took its place, a log row that could not be written): nothing is changed, and the answer says so
      back = 0; left = 0; failed = true; records = 0; leftRecords = 0; expiredRecords = 0; details.length = 0;
    }
    void syncFile();
    // restored / left: places (a table cell or a row); records / leftRecords / expiredRecords: things (one logged write each), as the page counts them.
    // `left` is only what the user changed since; running out of time is `expired` (nothing was put back for those, and nothing is called changed).
    // `details`: where something was not put back, table and column codes only.
    return { restored: back, left, records, leftRecords, expiredRecords, details, expired: ids.length === 0 || (expiredRecords > 0 && records === 0), ...(failed ? { failed: true } : {}) };
  }

  /** Old values are kept 30 days after the AI's write (UNDO_KEEP_DAYS); the way back from a take-back only until the twelve seconds
   *  to change one's mind are over. After that the rows hold nothing to put back: the log still says what was done, the
   *  list says the take-back "expired". Called at start-up and, at most every ten minutes, from status(). */
  let lastPurge = 0;
  async function purgeUndo(force = false): Promise<{ values: number; redo: number }> {
    if (!force && Date.now() - lastPurge < 600_000) return { values: 0, redo: 0 };
    lastPurge = Date.now();
    try {
      return await exclusive(async () => {
        const redo = await q("update ai_undo set result = result - 'redo' where result ? 'redo' and undone_at < now() - interval '15 seconds' returning id");
        const values = await q("update ai_undo set ops = '[]'::jsonb, result = null, purged_at = now() where purged_at is null and created_at < now() - ($1::int * interval '1 day') returning id", [UNDO_KEEP_DAYS]);
        return { values: values.length, redo: redo.length };
      });
    } catch { return { values: 0, redo: 0 }; }
  }

  /** `skip_e:1` / `skip_skills` (the part of the interview a skip closed: a plan id or a section name, a code only; agent-commands.ts subjectOf) */
  const partOf = (subject: string | null) => {
    const s = /^skip_([epd]):(\d{1,3})$/.exec(subject ?? ""), w = /^skip_(education|skills|extras|motivation|all|target)$/.exec(subject ?? ""), a = /^answers:(\d{1,2})$/.exec(subject ?? "");
    if (a) return { part: `a${a[1]}` };   // which saved form answer (its number in the list of kinds): the log page names it, never what it says
    // a step of setting up on the page (setup_read), or which level of the apply permission a chat command set (auth_fill): a code, never what the user said
    const c = /^(?:setup|auth)_([a-z]{3,10})$/.exec(subject ?? "");
    if (c) return { part: c[1] };
    return s ? { part: `${s[1]}${s[2]}` } : w ? { part: w[1] === "target" ? "target_check" : w[1] } : {};
  };
  const jobOf = (subject: string | null) => { const m = /^card:(\d+)$/.exec(subject ?? ""); return m ? Number(m[1]) : null; };

  /** The log, one line per thing that happened: a run (its start, writes and end together) or a single event.
   *  Filters: who, days (look back), undoable, job; outcome (log-read.ts OUTCOMES), tool (its code, also the one a chat command says it was
   *  started by), jobs (any of these numbers: the jobs whose name was searched for), entry (the line that holds this row number) and run
   *  (its id); these two look through the whole log. Page of 50 (`size`: up to 2000).
   *  The conditions are asked of the database, the steps are read only for the lines of the page, so the most recent ROWS_READ rows that
   *  fit the conditions go a long way; `capped` says there were more. `sum`: what the whole list adds up to, not only this page. */
  async function listRuns(o: { who?: string; days?: number; undoable?: boolean; job?: number; page?: number; outcome?: Outcome; tool?: string; jobs?: number[]; entry?: number; run?: string; size?: number } = {}) {
    const whole = o.entry !== undefined || o.run !== undefined;
    const since = whole ? "" : new Date(now().getTime() - Math.min(Math.max(o.days ?? 30, 1), 3650) * 86400_000).toISOString();
    const params: unknown[] = [since], conds = ["at >= $1", "event <> 'step'"];
    const p = (v: unknown) => `$${params.push(v)}`;
    const inRuns = (sql: string) => `(run_id is not null and run_id in (${sql}))`;
    if (o.who) { const a = p(o.who); conds.push(`(actor = ${a} or ${inRuns(`select run_id from ai_log where event = 'begin' and actor = ${a}`)})`); }
    const jobs = [...(o.jobs ?? []), ...(o.job ? [o.job] : [])].filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 5000);
    if (o.jobs || o.job) {
      const names = p(jobs.map((n) => `card:${n}`)), ids = p(jobs);
      conds.push(`(subject = any(${names}::text[]) or ${inRuns(`select run_id from ai_log where subject = any(${names}::text[])`)} or ${inRuns(
        `select l.run_id from ai_undo u join ai_log l on l.seq = u.log_seq where exists (select 1 from jsonb_array_elements_text(coalesce(u.summary->'jobIds', '[]'::jsonb)) j where j::bigint = any(${ids}::bigint[]))`)})`);
    }
    if (o.tool) { const a = p(o.tool), c = p(`%,client=${clientOf(o.tool) ?? "-"}`); conds.push(`(tool = ${a} or ${inRuns(`select run_id from ai_log where event = 'begin' and (tool = ${a} or note like ${c})`)})`); }
    if (o.undoable) conds.push(inRuns("select l.run_id from ai_undo u join ai_log l on l.seq = u.log_seq where u.purged_at is null"));
    if (o.run !== undefined) conds.push(`run_id = ${p(o.run)}`);
    if (o.entry !== undefined) { const a = p(o.entry); conds.push(`(seq = ${a} or ${inRuns(`select run_id from ai_log where seq = ${a}`)})`); }
    const rows = await q<Entry>(`select seq::int, at, event, run_id, actor, action, subject, tool, status, tokens, billing, host, digest, note, epoch, prev_hash, hash from ai_log where ${conds.join(" and ")} order by seq desc limit ${ROWS_READ}`, params);
    const undos = await q<{ log_seq: number; undone_at: string | null; purged_at: string | null; result: { skipped?: unknown[] } | null; summary: Summary | null }>("select log_seq::int, undone_at::text, purged_at::text, result, summary from ai_undo");
    const undoBy = new Map<number, typeof undos[number]>(undos.map((u) => [u.log_seq, u]));
    type Item = { id: string; at: string; seq: number; who: string; action: string; jobId: number | null; tokens: number | null; billing: string | null; domain: string | null; result: string;
      undo: "can" | "done" | "partial" | "no"; undoWhy: string | null; blockedKind: string | null; tool: string | null;
      /** on stop / resume rows: what was stopped or resumed (kind null = every kind, card null = every job) */
      scope?: { kind: string | null; card: number | null };
      /** what a write run touched, as counts and column codes (no content): tables added / changed / removed, the jobs it is about */
      detail?: Summary;
      /** on a line that was refused or failed: why, as a code (card_stopped, ai_stopped, check_failed, key_shaped, log_failed, error, ...) */
      why?: string;
      /** on take-back and change-of-mind lines: how many places really went back (0 = none); `why` is then the main reason for what did not */
      restored?: number;
      /** on take-back and change-of-mind rows: the run they are about */
      targetRun?: string;
      /** when a check that was reported afterwards (the daily email check run while the page was closed) really began and ended (ISO), from `ran=<ms>-<ms>` in the
       *  row's note; null when the row does not say. `at` stays the moment the row was written (the hash chain needs it). */
      ranAt: string | null; ranEndAt: string | null;
      /** the model a check used, as its code (`model=<code>` in the row's note); null when the row does not say */
      model: string | null;
      /** what started a check: "manual" (the user pressed sync), "schedule" (the daily job), "catchup" (a make-up run), "enable" (the first sync of turning the
       *  daily job on), "retry" (the old "try again"); "button" / "chat" / "auto" for the other runs (log-read.ts TRIGGERS); from `trigger=<word>`
       *  in the row's note; null when the row does not say (older rows, or code that was not told) */
      trigger: string | null;
      /** the number of the run's last row (its first is `seq`), and how long it took in ms: from its first to its last row, or as `ran=` says;
       *  null while it runs, and when one of the two rows is missing */
      seqTo: number; ms: number | null;
      /** the numbers of all its rows (other runs' rows may lie between them) */
      rows: number[];
      /** the run began under a version that writes down the start's words and the steps: what is missing on it was not told, on others it was never recorded */
      recorded: boolean;
      /** the AI tool a chat command says it was started by; the step a run that did not finish was at, or the last one it had finished */
      client: Client | null; at_step: string | null; after_step: string | null;
      made: Made | null; steps: Step[];
      /** the version of the code the run was made with, and for one that did not finish the tool's words (ai_run_note); absent on older rows */
      version?: string | null; error?: { state: ErrorState; text: string | null; removed: string[] } };
    const byRun = new Map<string, Item>(), beganAt = new Map<string, string>();
    const items: Item[] = [];
    for (const r of [...rows].reverse()) {
      // `ran=<start ms>-<end ms>` in a note: when a check reported afterwards really ran (the note's other words are the reason, as before)
      const ran = /(?:^|,)ran=(\d{10,14})-(\d{10,14})(?=,|$)/.exec(r.note ?? "");
      const iso = (ms: string | undefined) => { const d = ms ? new Date(Number(ms)) : null; return d && Number.isFinite(d.getTime()) ? d.toISOString() : null; };
      // the note's words (log-read.ts): the model, what started it (a word that is not on the list reads as "not said"), and the reason without them
      const noteWhy = reasonOf(r.note);
      const base = { at: r.at, seq: r.seq, who: r.actor, action: r.action, jobId: jobOf(r.subject), ...partOf(r.subject), tokens: r.tokens, billing: r.billing, domain: r.host, tool: r.tool,
        ranAt: iso(ran?.[1]), ranEndAt: iso(ran?.[2]), model: modelCode(word(r.note, "model")), trigger: triggerOf(r.note),
        seqTo: r.seq, rows: [r.seq], ms: null, recorded: r.event === "begin" && word(r.note, "trigger") !== null, client: clientOf(word(r.note, "client")), at_step: null, after_step: null, made: null, steps: [] };
      if (r.run_id && (r.event === "undo" || r.event === "undo_cancel")) {
        // a take-back (or a change of mind) is its own line; the run id on it says which run it is about
        const rn = /(?:^|,)restored=(\d+)/.exec(r.note ?? ""), wn = /(?:^|,)why=([a-z_]+)/.exec(r.note ?? "");
        items.push({ ...base, id: `e${r.seq}`, result: r.status ?? "ok", undo: "no", undoWhy: "not_undoable", blockedKind: null, targetRun: r.run_id,
          ...(rn ? { restored: Number(rn[1]) } : {}), ...(wn ? { why: wn[1] } : {}) });
      } else if (r.run_id) {
        let it = byRun.get(r.run_id);
        if (!it) { it = { ...base, id: r.run_id, result: "running", undo: "no", undoWhy: "no_changes", blockedKind: null }; byRun.set(r.run_id, it); items.push(it); if (r.event === "begin") beganAt.set(r.run_id, r.at); }
        else it.rows.push(r.seq);
        it.seqTo = r.seq;
        if (r.event === "commit") it.made = madeOf(r.note) ?? it.made;
        if (r.event === "end") {
          const from = Date.parse((base.ranAt && base.ranEndAt ? base.ranAt : beganAt.get(r.run_id)) ?? ""), to = Date.parse(base.ranAt && base.ranEndAt ? base.ranEndAt : r.at);
          it.ms = to >= from ? to - from : null;
          it.at_step = word(r.note, "at"); it.after_step = word(r.note, "after");
        }
        // `why` says why a run did not complete; a check that did not look at the mailbox at all (no jobs to look for, paused for a month away) is `ok`
        // (nothing failed) and still says so: `no_jobs` / `paused`
        if (r.event === "end" && noteWhy && r.status && (r.status !== "ok" || noteWhy === "no_jobs" || noteWhy === "paused")) it.why = noteWhy;
        if (r.event === "end") { it.ranAt = base.ranAt ?? it.ranAt; it.ranEndAt = base.ranEndAt ?? it.ranEndAt; it.model = base.model ?? it.model; it.trigger = base.trigger ?? it.trigger; }
        if (r.event === "end") { it.result = r.status ?? "ok"; it.tokens = r.tokens ?? it.tokens; it.billing = r.billing ?? it.billing; it.domain = r.host ?? it.domain; }
        // a run a stop cut off while it was running (cut_all / cut_kind / cut_job): the line is about the moment it was cut, so it takes the
        // end's time and place in the list (after the "stopped all AI" line it belongs to), not the time it began
        if (r.event === "end" && r.status === "stopped" && /^cut_(?:all|kind|job)$/.test(noteWhy)) {
          const k = items.indexOf(it);
          if (k >= 0) { items.splice(k, 1); items.push(it); }
          it.at = r.at;
        }
        if (r.event === "commit") {
          const u = undoBy.get(r.seq);
          if (u?.summary) {
            const d = (it.detail ??= { tables: [], jobIds: [] });
            for (const t of u.summary.tables) {
              const m = d.tables.find((x) => x.table === t.table);
              if (!m) d.tables.push({ ...t, ...(t.columns ? { columns: [...t.columns] } : {}) });
              else { m.added += t.added; m.changed += t.changed; m.removed += t.removed; if (t.columns) m.columns = [...new Set([...(m.columns ?? []), ...t.columns])].sort(); }
            }
            d.jobIds = [...new Set([...d.jobIds, ...u.summary.jobIds])].sort((a, b) => a - b);
            if (it.jobId === null && d.jobIds.length) it.jobId = d.jobIds[0];   // a new job (jobs add) has no number until it is written
          }
          if (u?.purged_at) { if (it.undo !== "can" && it.undo !== "partial" && it.undo !== "done") { it.undo = "no"; it.undoWhy = "expired"; } }
          else if (u) {
            const part = !!u.result?.skipped?.length;
            if (u.undone_at) { if (it.undo === "no" || it.undo === "done") it.undo = part ? "partial" : "done"; }
            else if (it.undo !== "partial") it.undo = "can";
            it.undoWhy = null;
          }
        }
      } else {
        const blocked = r.event === "denied" && /found=([a-z]+)/.exec(r.note ?? "");
        const it: Item = { ...base, id: `e${r.seq}`, result: r.event === "denied" ? "blocked" : (r.status ?? "ok"), undo: "no", undoWhy: "not_undoable", blockedKind: blocked ? blocked[1] : null };
        if (r.event === "denied" && r.note && !blocked) it.why = r.note;
        if (r.event === "stop" || r.event === "resume") {
          const k = /^kind=([a-z]+)$/.exec(r.note ?? "")?.[1];
          it.scope = { kind: k && k !== "all" ? k : null, card: jobOf(r.subject) };
        }
        items.push(it);
      }
    }
    let list = items.reverse();
    if (o.who) list = list.filter((i) => i.who === o.who);
    if (o.job) list = list.filter((i) => i.jobId === o.job);
    if (o.undoable) list = list.filter((i) => i.undo === "can");
    if (o.jobs) { const named = new Set(o.jobs); list = list.filter((i) => (i.jobId !== null && named.has(i.jobId)) || i.detail?.jobIds.some((n) => named.has(n))); }
    if (o.tool) list = list.filter((i) => (i.client ?? i.tool) === o.tool);
    if (o.outcome) list = list.filter((i) => outcomeOf(i) === o.outcome);
    // a row's number: its own line only (a take-back carries the run id of the run it is about, and is a line of its own)
    if (o.entry !== undefined) { const n = o.entry, own = list.filter((i) => i.id === `e${n}`); list = own.length ? own : list.filter((i) => i.id !== `e${i.seq}`); }
    const page = Math.max(Math.floor(o.page ?? 1), 1), size = Math.min(Math.max(Math.floor(o.size ?? 50), 1), 2000);
    const shown = list.slice((page - 1) * size, page * size);
    const ids = shown.filter((i) => i.id !== `e${i.seq}`).map((i) => i.id);
    if (ids.length) {
      const by = new Map(shown.map((i) => [i.id, i]));
      for (const s of await q<Pick<Entry, "seq" | "at" | "run_id" | "note" | "status" | "tokens">>("select seq::int, at, run_id, note, status, tokens from ai_log where event = 'step' and run_id = any($1::text[]) order by seq", [ids])) {
        const it = by.get(s.run_id!)!, st = stepOf(s);
        it.steps.push(st); it.model ??= st.model; it.rows.push(s.seq); it.seqTo = Math.max(it.seqTo, s.seq);
      }
    }
    const notes = await notesFor(ids);
    for (const it of shown) {
      const n = notes.get(it.id);
      if (!n) continue;
      it.version = n.version;
      if (n.error_state) it.error = { state: n.error_state, text: n.error, removed: n.removed ? n.removed.split(",") : [] };
    }
    return { items: shown, total: list.length, page, pageSize: size, sum: sumOf(list), capped: rows.length >= ROWS_READ };
  }

  /** The rows of the log for the user to keep, with the result of the check: codes, numbers and check codes as they are stored, with each
   *  run's version and error words. All of it, or one run (`run`), or the rows from `since` up to (not including) `until`. `names` adds
   *  each row's company and job title, which are otherwise not in the file; nothing else of the user's ever is. The export is a row of
   *  the log itself, written first; nothing is handed out when it cannot be. "empty": there is no such row, and then nothing is done.
   *  Only the page may ask (api/guard/export). */
  async function exportLog(format: "csv" | "json", o: { run?: string; since?: string; until?: string; names?: boolean } = {}) {
    const params: unknown[] = [], conds: string[] = [];
    const add = (sql: string, v: unknown) => conds.push(`${sql} $${params.push(v)}`);
    if (o.run !== undefined) add("run_id =", o.run);
    if (o.since !== undefined) add("at >=", o.since);
    if (o.until !== undefined) add("at <", o.until);
    const where = conds.length ? ` where ${conds.join(" and ")}` : "";
    if (!(await q<{ n: number }>(`select count(*)::int as n from ai_log${where}`, params))[0].n) return "empty" as const;
    const part = o.run !== undefined ? "run" : conds.length ? "dates" : null;
    if (!await note({ event: "export", actor: "user", action: "log_export", note: [`format=${format}`, part && `part=${part}`, o.names && "names=1"].filter(Boolean).join(",") })) return null;
    const checked = await verify();
    const rows = await q<Entry>(`select seq::int, at, event, run_id, actor, action, subject, tool, status, tokens, billing, host, digest, note, epoch, prev_hash, hash from ai_log${where} order by seq`, params);
    const notes = await notesFor([...new Set(rows.map((r) => r.run_id).filter((x): x is string => !!x))]);
    await recheck([...notes.values()]);
    const names = o.names ? await jobNames(rows.map((r) => jobOf(r.subject))) : undefined;
    return { rows, ok: checked.ok, from: checked.firstBad?.id ?? null, why: checked.firstBad?.label ?? null, notes, ...(names ? { names } : {}), part: part !== null };
  }

  /** Error words were cleaned when they were kept; before they leave in a file they are read once more, against what is personal today. */
  async function recheck(notes: RunNote[]) {
    const held = notes.filter((n) => n.error);
    if (!held.length) return;
    const known = knownWords();
    known.catch(() => null);
    for (const n of held) {
      const again = await failNote(n.error, { known: () => known, check: deps.checkText });
      n.error_state = again.state;
      n.error = again.error;
    }
  }

  /** What one run changed, cell by cell, for the page that shows before and after (/changes/<run>). `before` comes from the old values kept
   *  for the take-back (30 days), `after` is read from the user's data as it is NOW: `state` says whether that is still what the run wrote
   *  ("same"), was changed later ("later") or is gone ("gone"). Nothing of it is in the log. Only this user's own changes. */
  async function changesOf(runId: string, user: string) {
    const rows = await q<{ seq: number; at: string; ops: Op[] | string; undone: boolean; purged: boolean; summary: Summary | null; note: string | null }>(
      `select l.seq::int as seq, l.at, u.ops, u.undone_at is not null as undone, u.purged_at is not null as purged, u.summary, l.note
         from ai_undo u join ai_log l on l.seq = u.log_seq where l.run_id = $1 and l.event = 'commit' and u.user_id = $2 order by l.seq`, [runId, user]);
    type Cell = { column: string; before: unknown; after: unknown; state: "same" | "later" | "gone" };
    const writes: { seq: number; at: string; undone: boolean; purged: boolean; summary: Summary | null; made: Made | null; changes: { table: WatchedTable; pk: Row; kind: Op["kind"]; cells: Cell[] }[] }[] = [];
    for (const w of rows) {
      const changes: typeof writes[number]["changes"] = [];
      for (const op of (typeof w.ops === "string" ? JSON.parse(w.ops) : w.ops) as Op[]) {
        const spec = WATCHED[op.table];
        if (!spec) continue;
        const live = (await q<{ r: Row }>(`select to_jsonb(t) as r from public.${op.table} t where ${spec.pk.map((k, i) => `t.${k}::text = $${i + 1}`).join(" and ")}`, spec.pk.map((k) => String(op.pk[k]))))[0]?.r ?? null;
        const hide = new Set<string>([...spec.ignore, ...spec.pk]);
        const cols = op.kind === "insert" ? Object.keys(live ?? {}) : Object.keys(op.old ?? {});
        const same = op.kind === "insert" && live && rowDigest(op.table, live) === op.new_digest;
        changes.push({ table: op.table, pk: op.pk, kind: op.kind, cells: cols.filter((c) => !hide.has(c)).map((c) => ({
          column: c, before: op.kind === "insert" ? null : op.old?.[c] ?? null, after: op.kind === "delete" ? null : live?.[c] ?? null,
          state: op.kind === "delete" ? "same" : !live ? "gone" : op.kind === "insert" ? (same ? "same" : "later") : colDigest(live[c]) === (op.new_digest as Record<string, string> | undefined)?.[c] ? "same" : "later" })) });
      }
      writes.push({ seq: w.seq, at: w.at, undone: w.undone, purged: w.purged, summary: w.summary, made: madeOf(w.note), changes });
    }
    return writes;
  }

  // ------------------------------------------------------------------------------------------------ the log file

  async function setAppendOnly(file: string) {
    const how = deps.appendOnlyFlag ?? true;
    if (how === false || process.platform !== "darwin" && how === true) { flagState = "unsupported"; return; }
    if (typeof how === "function") { flagState = await how(file); return; }
    flagState = await new Promise<string>((ok) => execFile("chflags", ["uappnd", file], { timeout: 5000 }, (err) => ok(err ? "failed" : "set")));
  }

  /** The number of the last row in the file (0 when there is none), read from its last few KB. */
  function tailSeq(file: string): number {
    let fd: number | null = null;
    try {
      fd = fs.openSync(file, "r");
      const size = fs.fstatSync(fd).size;
      const len = Math.min(size, 16384);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      const lines = buf.toString("utf8").split("\n").filter(Boolean);
      for (let i = lines.length - 1; i >= 0; i--) { const e = parseLine(lines[i]); if (e) return e.seq; }
      return 0;
    } catch { return 0; } finally { if (fd !== null) fs.closeSync(fd); }
  }

  /** Append the rows the file does not have yet, in order. The file may be behind the database (a crash between the
   *  two), never ahead of it: a row goes to the file only after its transaction committed. */
  const dirHash = sha(path.resolve(dir));
  let marked = false;
  /** The database remembers that the backup file was made in this folder; a file that is gone after that is reported, not made again. */
  async function backupWasMade(): Promise<boolean> {
    return (await q<{ d: string | null }>("select log_file_dir as d from ai_settings where id"))[0]?.d === dirHash;
  }
  async function markBackup() {
    if (marked) return;
    await q("update ai_settings set log_file_dir = $1 where id and log_file_dir is distinct from $1", [dirHash]);
    marked = true;
  }
  /** The user starts a new backup file after the old one was lost (the page offers it when verify says `backupMissing`). The
   *  whole log is written again from the database; the action is a log row of its own. */
  async function restartBackup(): Promise<{ ok: true; rows: number } | { ok: false; code: "not_missing" | "log_failed" }> {
    const file = path.join(dir, LOG_FILE);
    if (fs.existsSync(file)) return { ok: false, code: "not_missing" };
    try { await exclusive(async () => { await appendLog({ event: "backup_restart", actor: "user", action: "backup_restart", status: "ok", epoch: stopState().epoch }); await q("update ai_settings set log_backup_restarted_at = now() where id"); }); }
    catch { return { ok: false, code: "log_failed" }; }
    marked = false;
    await syncFile({ force: true });
    return { ok: true, rows: tailSeq(file) };
  }

  function syncFile(o: { force?: boolean } = {}): Promise<void> {
    fileQueue = fileQueue.then(async () => {
      try {
        const file = path.join(dir, LOG_FILE);
        if (!fs.existsSync(file) && !o.force && await backupWasMade()) return;   // it was there and is gone: said by verify(), not hidden by a new one
        fileLast = tailSeq(file);   // asked of the file every time: whatever else appended to it counts
        if (fs.existsSync(file)) await markBackup();
        const rows = await q<Entry>("select seq::int, at, event, run_id, actor, action, subject, tool, status, tokens, billing, host, digest, note, epoch, prev_hash, hash from ai_log where seq > $1 order by seq", [fileLast]);
        if (!rows.length) return;
        const fresh = !fs.existsSync(file);
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.appendFileSync(file, rows.map(entryLine).join(""), { mode: 0o600 });
        fileLast = rows[rows.length - 1].seq;
        await markBackup();
        if (fresh || flagState === "not_tried") {
          await setAppendOnly(file);
          if (flagState === "failed") await note({ event: "file_flag", actor: "system", action: "log_file", status: "failed", note: "append_flag_not_set" });
        }
      } catch (e) {
        console.error("ai log file not written", (e as Error).message);
      }
    });
    return fileQueue as Promise<void>;
  }

  async function appendFlag(): Promise<boolean | null> {
    if (process.platform !== "darwin") return null;
    return new Promise((ok) => execFile("stat", ["-f", "%f", path.join(dir, LOG_FILE)], { timeout: 5000 }, (err, out) => ok(err ? null : (Number(String(out).trim()) & 0x4) !== 0)));
  }

  /** Compare the database chain, the file and each other. `problem` is the first row that is wrong (the lowest number).
   *  A file that is only behind the database is not a problem: the missing rows are written at once. */
  async function verify() {
    await syncFile();
    const rows = await q<Entry>("select seq::int, at, event, run_id, actor, action, subject, tool, status, tokens, billing, host, digest, note, epoch, prev_hash, hash from ai_log order by seq");
    const problems: Problem[] = [];
    const bad = firstBreak(rows);
    if (bad) problems.push(bad);
    const file = path.join(dir, LOG_FILE);
    let fileRows = 0;
    if (!fs.existsSync(file)) { if (rows.length) problems.push({ seq: 1, kind: "file_missing" }); }
    else {
      const lines = fs.readFileSync(file, "utf8").split("\n").filter((l) => l !== "");
      // Every line is checked on its own, so one line of rubbish is reported and the lines after it are still checked: a line
      // is good when it hashes to what it says and is the very row the database holds (same number, link and hash).
      const byseq = new Map(rows.map((r) => [r.seq, r]));
      let expect = 1, skipped = 0;
      for (let i = 0; i < lines.length; i++) {
        const e = parseLine(lines[i]);
        if (!e) { problems.push({ seq: expect, kind: "file_unreadable_line" }); skipped++; expect++; continue; }   // it stood in the place of the next row
        fileRows++;
        if (e.seq > expect) { problems.push({ seq: expect, kind: "file_missing_row" }); }
        expect = e.seq + 1;
        const r = byseq.get(e.seq);
        if (!r) problems.push({ seq: e.seq, kind: "database_missing_row" });
        else if (hashOf(e) !== e.hash) problems.push({ seq: e.seq, kind: "file_changed_row" });
        else if (r.hash !== e.hash || r.prev_hash !== e.prev_hash) problems.push({ seq: e.seq, kind: "file_differs" });
      }
      void skipped;
    }
    problems.sort((a, b) => a.seq - b.seq);
    const first = problems[0] ?? null;
    const at = first ? rows.find((r) => r.seq === first.seq)?.at ?? null : null;
    // the shape G9 asks for; the rest is for the tests and for people who want the detail
    return { ok: problems.length === 0, checked: rows.length, firstBad: first ? { id: first.seq, at, label: first.kind } : null, backupMissing: problems.some((p) => p.kind === "file_missing"),
      problems: problems.slice(0, 50).map((p) => ({ id: p.seq, label: p.kind })),
      rows: rows.length, problem: first, file_rows: fileRows, file_behind: Math.max(0, rows.length - fileRows), append_flag: await appendFlag(), flag_set: flagState };
  }

  // ------------------------------------------------------------------------------------------------ start-up

  /** Once per process: the marker and the log agree (a stop written by `node oj.mjs stop` while the app was off gets its
   *  log row; a marker that was deleted or reset while the log says stopped is put back), refusals the Claude Code hook
   *  queued get their log rows, and the log file catches up. */
  function ready(): Promise<void> {
    readyP ??= (async () => {
      try {
        // background AI processes an app that was killed (kill -9, a crash) left behind: ended, and said in the log
        const swept = procs.sweep();
        if (swept.killed) await exclusive(() => appendLog({ event: "orphan_cleanup", actor: "system", action: "orphan_cleanup", status: "ok", note: `killed=${swept.killed}`, epoch: stopState().epoch }));
        // ...and the runs it left: begun, never ended. Each gets its end now ("stopped", app_closed), or the record would say "still
        // running" for ever. This process has begun none yet (begin waits for this), so every run without an end is an earlier app's.
        const left = await q<{ run_id: string; actor: Actor; action: string; subject: string | null; tool: string | null }>(
          `select b.run_id, b.actor, b.action, b.subject, b.tool from ai_log b
            where b.event = 'begin' and b.run_id is not null and b.actor <> 'mail' and not exists (select 1 from ai_log e where e.run_id = b.run_id and e.event = 'end') order by b.seq`);
        for (const r of left) {
          if (runs.has(r.run_id)) continue;
          // how far it had come: the last step it finished (nothing was written about the one it was in)
          const done = word((await q<{ note: string | null }>("select note from ai_log where run_id = $1 and event = 'step' order by seq desc limit 1", [r.run_id]))[0]?.note, "step");
          await exclusive(() => appendLog({ event: "end", run_id: r.run_id, actor: r.actor, action: r.action, subject: r.subject, tool: r.tool, status: "stopped", note: done ? `app_closed,after=${done}` : "app_closed", epoch: stopState().epoch }));
        }
        try {
          const cuts = (await q<{ i: unknown }>("select interrupted as i from ai_settings where id"))[0]?.i;
          interrupted = Array.isArray(cuts) ? cuts.filter((c): c is Cut => !!c && (c.kind === null || KINDS.includes(c.kind)) && (c.card === null || Number.isSafeInteger(c.card)) && typeof c.at === "string") : [];
        } catch { /* an older database without the column: nothing cut short */ }
        const last = (await q<{ event: string; epoch: number | null }>("select event, epoch::int from ai_log where event in ('stop', 'resume') and coalesce(note, '') not like 'kind=%' order by seq desc limit 1"))[0];
        const st = stopState();
        if (st.stopped && !st.broken && (!last || last.event === "resume")) await exclusive(() => appendLog({ event: "stop", actor: "user", action: "stop", status: "ok", note: "from_file", epoch: st.epoch }));
        else if (!st.stopped && last?.event === "stop") {
          const back = writeStop(dir, true, { mirrors: mirrors(), now: now(), floor: (last.epoch ?? 0) + 1 });
          dropCache(); sticky = back;
          await exclusive(() => appendLog({ event: "denied", actor: "system", action: "stop_file", status: "restored", note: "stop_marker_was_reset", epoch: back.epoch }));
        }
        // a single stop the log says is on but the marker has lost (file deleted or rewritten, then a restart): put back, like the whole stop
        const lastItem = await q<{ subject: string | null; note: string; event: string; epoch: number | null }>(
          "select distinct on (subject, note) subject, note, event, epoch::int as epoch from ai_log where event in ('stop', 'resume') and note like 'kind=%' order by subject, note, seq desc");
        for (const r of lastItem) {
          if (r.event !== "stop") continue;
          const kind = r.note.slice(5) === "all" ? null : (r.note.slice(5) as StopKind);
          const card = /^card:(\d+)$/.exec(r.subject ?? "") ? Number(r.subject!.slice(5)) : null;
          if (kind === null && card === null) continue;
          if (stopState().items?.some((i) => i.kind === kind && i.card === card && i.stopped)) continue;
          try {
            writeItem(dir, { kind, card }, true, { mirrors: mirrors(), now: now(), floor: r.epoch ?? 0 });
          } catch { continue; }
          dropCache();
          await exclusive(() => appendLog({ event: "denied", actor: "system", action: "stop_file", subject: r.subject, status: "restored", note: "stop_marker_was_reset", epoch: r.epoch ?? 0 }));
        }
        // single stops that `node oj.mjs stop card:12` wrote while the app was off get their log row too
        for (const i of stopState().items ?? []) {
          if (!i.stopped) continue;
          const subject = i.card ? `card:${i.card}` : null, note = `kind=${i.kind ?? "all"}`;
          const has = (await q("select 1 from ai_log where event = 'stop' and epoch = $1 and note = $2 and subject is not distinct from $3 limit 1", [i.epoch, note, subject])).length;
          if (!has) await exclusive(() => appendLog({ event: "stop", actor: i.by === "ai" ? "chat_ai" : "user", action: "stop", subject, status: "ok", note, epoch: i.epoch }));
        }
        await drainQueue();
        await purgeUndo(true);
      } catch (e) { console.error("guard start-up check failed", (e as Error).message); }
      await syncFile();
    })();
    return readyP;
  }

  /** The hook (tools/ai-guard-hook.mjs) cannot write to the database: it appends a line per refusal to a queue file. */
  async function drainQueue() {
    const f = path.join(dir, DENIED_QUEUE), tmp = `${f}.${process.pid}.work`;
    try { fs.renameSync(f, tmp); } catch { return; }
    try {
      for (const l of fs.readFileSync(tmp, "utf8").split("\n").slice(0, 500)) {
        let o: { tool?: unknown; why?: unknown; kinds?: unknown } | null = null;
        try { o = JSON.parse(l); } catch { /* skip */ }
        if (!o) continue;
        await exclusive(() => appendLog({ event: "denied", actor: "chat_ai", action: "hook", tool: code(o!.tool, 40), status: "refused",
          note: [code(o!.why, 20), Array.isArray(o!.kinds) ? `found=${o!.kinds.map((k) => code(k, 12)).join("+")}` : ""].filter(Boolean).join(","), epoch: stopState().epoch }));
      }
    } finally { fs.rmSync(tmp, { force: true }); }
  }

  // ------------------------------------------------------------------------------------------------ processes

  function killChild(c: { proc: ChildLike; group: boolean }) {
    const pid = c.proc.pid;
    if (c.group && pid && process.platform !== "win32") { try { process.kill(-pid, "SIGKILL"); } catch { /* gone, or not a group leader */ } }
    try { c.proc.kill?.("SIGKILL"); } catch { /* gone */ }
  }
  function killAll() { for (const c of [...children]) { killChild(c); children.delete(c); } }
  /** Kill the processes whose run is covered by a stop now (the whole stop covers all; a single stop only its own runs). */
  function killStopped() {
    const st = stopState();
    for (const c of [...children]) {
      const run = runs.get(c.runId);
      if (st.stopped || !run || scopeCheck(st, run.kind, run.card).stopped) {
        if (st.stopped && run) cutShort([run]);   // the stop came by `node oj.mjs stop`, not through the page
        killChild(c); children.delete(c);
      }
    }
  }

  /** Register a process of this run, so that stopping kills it. Start it with `detached: true` to have its whole group
   *  (the CLI and what it started) killed: without that only the process itself is. Also killed within a quarter of a
   *  second when the marker file says stopped without the web app having been asked (`node oj.mjs stop`). */
  function child(runId: string, proc: ChildLike, o: { group?: boolean } = {}) {
    const c = { runId, proc, group: o.group ?? true };
    children.add(c);
    // closing the app (Ctrl+C, kill, closed terminal, a normal exit) takes the processes with it; kill -9 cannot be caught:
    // the written-down list (procs.ts) is how the next start ends what was left
    if (!exitHooked) { exitHooked = true; killOnClose(() => { closing = true; for (const x of children) killChild(x); procs.removeMine(); }); }
    procs.add(proc.pid, c.group);
    proc.once?.("exit", () => { children.delete(c); procs.remove(proc.pid); });
    killStopped();
    watcher ??= setInterval(() => {
      if (!children.size) { clearInterval(watcher!); watcher = null; return; }
      if (anyStopped(stopState())) killStopped();
    }, 250).unref();
  }

  /** Billing as the AI tool itself reports it (lib/guard/ai-launch.ts reads it from the tool's own output). Anything but the
   *  subscription, while API billing is off or past the day's number, kills the run's processes and is logged. */
  async function billingSeen(runId: string, mode: Billing): Promise<{ ok: true } | { ok: false; code: "not_subscription" | "api_cap" | "api_consent_old" | "mail_api_login" }> {
    const run = runs.get(runId);
    if (!run) return { ok: false, code: "not_subscription" };
    let why: "not_subscription" | "api_cap" | "api_consent_old" | "mail_api_login" | null = null;
    if (mode === "api") {
      const s = await settings();
      if (run.actor === "mail") why = "mail_api_login";   // Gmail is reached through a subscription login only
      else if (s.api_enabled && !apiOn(s)) why = "api_consent_old";
      else if (!apiOn(s)) why = "not_subscription";
      else if ((await apiToday()) >= s.api_daily_cap) why = "api_cap";
    } else if (mode !== "subscription") why = "not_subscription";
    if (!why) { run.billing = mode; return { ok: true }; }
    for (const c of [...children]) if (c.runId === runId) { killChild(c); children.delete(c); }
    await note({ event: "denied", actor: run.actor, action: run.action, subject: run.subject, status: "killed", note: `${why},seen=${mode}` });
    return { ok: false, code: why };
  }

  /** A call the route turned away because AI was stopped (before any run began): one log row for each kind of call a minute,
   *  so that a program asking over and over cannot fill the log. false when no row was added. */
  const refusedAt = new Map<string, number>();
  async function refusedCall(p: { actor: Actor; action: string; subject?: string | null; why: string }): Promise<boolean> {
    const k = `${p.actor}:${p.action}:${p.why}`, t = Date.now();
    if ((refusedAt.get(k) ?? 0) > t - 60_000) return false;
    if (refusedAt.size > 500) refusedAt.clear();
    refusedAt.set(k, t);
    return note({ event: "denied", actor: p.actor, action: p.action, subject: p.subject ?? null, status: "refused", note: code(p.why, 40) ?? undefined });
  }

  async function status() {
    void purgeUndo();
    const st = stopState();
    const s = await settings();
    // what the AI tool reported on its last finished run (any time), and what it reported since API billing was last turned on
    const lastEnd = (await q<{ billing: string }>("select billing from ai_log where event = 'end' and billing is not null order by seq desc limit 1"))[0]?.billing ?? null;
    const lastBilling = (await q<{ billing: string }>("select billing from ai_log where event = 'end' and billing is not null and seq > coalesce((select max(seq) from ai_log where event = 'api_on'), 0) order by seq desc limit 1"))[0]?.billing ?? null;
    const items = (st.items ?? []).filter((i) => i.stopped);
    const names = await jobNames([...runs.values()].map((r) => r.card), items.map((i) => i.card), interrupted.map((c) => c.card));
    const nm = (card: number | null) => ({ company: (card && names.get(card)?.company) || null, title: (card && names.get(card)?.title) || null });
    // the shape docs/specs/AI底线_设计.md G1 asks for. Company and title are looked up now and are not in the log.
    return { stopped: st.stopped, stoppedAt: st.stopped ? st.at || null : null, stoppedBy: st.stopped ? (st.broken ? "unreadable" : st.by === "ai" ? "ai" : "web") : null,
      running: [...runs.entries()].filter(([, r]) => r.kind !== null).map(([id, r]) => ({ runId: id, who: r.actor, label: r.action, jobId: jobOf(r.subject), kind: r.kind, card: r.card, ...nm(r.card), step: r.step, startedAt: new Date(r.started).toISOString() })),
      stoppedItems: items.map((i) => ({ kind: i.kind, card: i.card, at: i.at || null, by: i.by === "ai" ? "ai" : "web", ...nm(i.card) })),
      /** what "stop all AI" cut short, kept until it is started again or dismissed (POST /api/guard/interrupted) */
      interrupted: interrupted.map((c) => ({ kind: c.kind, card: c.card, at: c.at, ...nm(c.card) })),
      api: { allowed: apiOn(s), cap: s.api_daily_cap, usedToday: await apiToday(), lastBilling, consentVersion: s.api_doc_version, docVersion: docNow(),
        consentOld: s.api_enabled && s.api_doc_version !== docNow(), consentedAt: s.api_consented_at, toolLogin: lastEnd },
      /** the website must be restarted (Open JobHunt was updated under it); `deps`: run `npm install` first */
      restart: deps.restartNeeded?.() ?? null };
  }

  async function jobNames(...lists: (number | null)[][]): Promise<Map<number, { company: string | null; title: string | null }>> {
    const ids = [...new Set(lists.flat().filter((n): n is number => Number.isSafeInteger(n) && (n as number) > 0))];
    const out = new Map<number, { company: string | null; title: string | null }>();
    if (!ids.length) return out;
    try {
      for (const r of await q<{ id: number; company: string | null; title: string | null }>(
        `select c.id::int as id, coalesce(j.company, c.custom->>'company') as company, coalesce(j.title, c.custom->>'title') as title
           from cards c left join jobs j on j.job_key = c.job_key where c.id in (${ids.join(",")})`)) out.set(r.id, { company: r.company, title: r.title });
    } catch { /* names are a courtesy */ }
    return out;
  }

  /** Say what a running run is doing now ("reading the posting", "writing"); shown in status().running[].step, never logged. `at`: the same
   *  as a step's code ("write"): when the run ends without finishing, its last row says it was at that step. */
  function progress(runId: string, step: string, at?: string) { const r = runs.get(runId); if (r) { r.step = stepText(step); if (at) r.at = code(at, 16)?.replace(/[^a-z_]/g, "") || null; } }

  /** Change the day's number of API-billed materials alone: no new yes is needed (it is not turning API on), and a number
   *  that was lower than what is used today simply blocks more until tomorrow. Logged. */
  async function setDailyCap(cap: unknown) {
    if (typeof cap !== "number" || !Number.isInteger(cap) || cap < 1 || cap > 50) return { ok: false as const, code: "bad_cap" };
    await exclusive(() => db.tx(async () => {
      await q("update ai_settings set api_daily_cap = $1, updated_at = now() where id", [cap]);
      await appendLog({ event: "api_cap_set", actor: "user", action: "api_cap_set", status: "ok", note: `cap=${cap}` });
    }));
    return { ok: true as const };
  }

  // ------------------------------------------------------------------------------------------------ mail: skip this run

  /** "Skip this run" for the mail job: ends the mail processes that are running now (registered ones) and writes a one-line
   *  marker (`mail-skip.json`: when) to the data folder and the mail folder. The mail script reads it with `skipSince`
   *  (stopfile.mjs) against its own start time: a marker made after it began means "end this run"; a run that begins later
   *  ignores it. Nothing stays paused, nothing is stopped. */
  async function skipMail(): Promise<{ ok: true; at: string; killed: number }> {
    const at = now().toISOString();
    writeSkip(dir, at, mirrors());
    let killed = 0;
    for (const c of [...children]) if (runs.get(c.runId)?.kind === "mail") { cutNone(c); killed++; }
    await note({ event: "mail_skip", actor: "user", action: "mail_skip", status: "ok" });
    return { ok: true, at, killed };
  }
  function cutNone(c: { runId: string; proc: ChildLike; group: boolean }) { killChild(c); children.delete(c); }

  /** May a run be paid by API now: the user turned it on, and agreed to this version of the notice. */
  const apiAllowed = async () => apiOn(await settings());
  /** True once the app is being closed (Ctrl+C, kill, a closed terminal): a run whose process is ended then was not stopped and not
   *  refused; whoever started it leaves it as it is, so that the next start can go on with it. */
  const isClosing = () => closing;

  return { stopRun, runEnded, adopt, onStop, apiAllowed, isClosing, progress, setDailyCap, skipMail, dismissInterrupted, handedOver, purgeUndo, restartBackup, refusedCall, stopState, check, stop, resume, begin, step, exportLog, changesOf, end, note, commit, child, killAll, billingSeen, setApi, settings, status, undoOne, undoRun, undoCancel, listRuns, verify, syncFile, ready, fingerprint, drainQueue,
    openRuns: () => runs.size, childCount: () => children.size };
}

export type Guard = ReturnType<typeof createGuard>;
