// How the AI log's rows are read back: the words in a row's note, how a run ended, and what a list of runs adds up to.
// Pure functions, no database: used by the guard (core.ts), by the AI activity page and by the tests.
//
// A note holds codes only (db/parts/95_guard.sql: at most 80 of a-z 0-9 _ . : = , -). The words this file knows:
//   begin   trigger=<TRIGGERS>|unsaid, client=<CLIENTS>
//   step    step=<code>,try=<n>,ms=<n>,n=<what did not pass>,model=<code>      (event "step"; status and tokens are columns)
//   commit  changes=<n>,out=pack|base:<id>,from=<version>,to=<version>
//   end     <reason>, ran=<ms>-<ms>, trigger=, model=, at=<step it was at>, after=<last step it finished>

/** What started a run. The first five are the email check's; button: the user pressed Tailor; chat: they asked their AI in a chat;
 *  auto: the app went on with it by itself (after a restart, the next in line). */
export const TRIGGERS = ["manual", "schedule", "catchup", "enable", "retry", "button", "chat", "auto"] as const;
export type Trigger = (typeof TRIGGERS)[number];
/** The AI tools `node oj.mjs` may say it was started by. A tool's own word (an environment variable), never proof. */
export const CLIENTS = ["claude", "codex", "antigravity"] as const;
export type Client = (typeof CLIENTS)[number];
export const clientOf = (v: unknown): Client | null => ((CLIENTS as readonly unknown[]).includes(v) ? (v as Client) : null);

/** The value of one word of a note, or null. */
export function word(note: string | null | undefined, key: string): string | null {
  for (const p of (note ?? "").split(",")) if (p.startsWith(`${key}=`)) return p.slice(key.length + 1) || null;
  return null;
}
const num = (v: string | null) => (v !== null && /^\d{1,12}$/.test(v) ? Number(v) : null);
/** A model's name as a code (at most 24 characters), or null when it looks odd. */
export const modelCode = (v: unknown): string | null => (typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(v) ? v.toLowerCase().slice(0, 24) : null);
export const triggerOf = (note: string | null | undefined): Trigger | null => {
  const v = word(note, "trigger");
  return (TRIGGERS as readonly string[]).includes(v ?? "") ? (v as Trigger) : null;
};
/** The reason in an end row's note: what is left without the words that say something else. */
export const reasonOf = (note: string | null | undefined): string =>
  (note ?? "").split(",").filter((p) => p && !/^(?:ran|trigger|client|model|at|after)=/.test(p)).join(",");

export type Step = { seq: number; at: string; step: string; round: number | null; ms: number | null; left: number | null; status: string; tokens: number | null; model: string | null };
export function stepOf(r: { seq: number; at: string; note: string | null; status: string | null; tokens: number | null }): Step {
  return { seq: r.seq, at: r.at, step: word(r.note, "step") ?? "", round: num(word(r.note, "try")), ms: num(word(r.note, "ms")), left: num(word(r.note, "n")),
    status: r.status ?? "ok", tokens: r.tokens, model: modelCode(word(r.note, "model")) };
}

export type Made = { kind: "pack" | "base"; id: number; from: number | null; to: number | null };
export function madeOf(note: string | null | undefined): Made | null {
  const m = /^(pack|base):(\d{1,12})$/.exec(word(note, "out") ?? "");
  return m ? { kind: m[1] as Made["kind"], id: Number(m[2]), from: num(word(note, "from")), to: num(word(note, "to")) } : null;
}

export const OUTCOMES = ["done", "failed", "stopped", "refused", "running"] as const;
export type Outcome = (typeof OUTCOMES)[number];
const STOPS = ["stopped", "ai_stopped", "card_stopped", "skipped"];
/** What the app's own check or the log turned away: it was tried and did not work, as opposed to "not allowed". The email check's own
 *  reasons (signed out, no mailbox ...) are the same. */
const TRIED = ["check_failed", "key_shaped", "looks_like_key", "log_failed", "signed_out", "no_gmail", "lock", "quota", "timeout", "other", "failed", "no_record"];
/** How a line ended, in the five sorts the page filters and counts by. */
export function outcomeOf(i: { action: string; result: string; why?: string | null; restored?: number | null }): Outcome {
  const why = (i.why ?? "").split(",")[0];
  if (i.result === "running" || i.result === "started") return "running";
  if ((i.action === "undo" || i.action === "undo_cancel") && (i.restored === 0 || i.result === "failed")) return "failed";
  if (["ok", "partly", "restored", "submitted"].includes(i.result)) return "done";
  if (STOPS.includes(why) || i.result === "stopped" || i.result === "killed") return "stopped";
  if (i.result === "blocked") return "refused";
  if (i.result === "refused") return TRIED.includes(why) ? "failed" : "refused";
  return "failed";
}

/** What a list adds up to. Only runs count (a line of its own, such as a stop or a take-back, has an id that begins with "e").
 *  Tokens are the runs' totals, never the steps' as well; `counted` says how many runs told theirs. */
export type Sum = { runs: number; counted: number; tokens: number } & Record<Outcome, number>;
export function sumOf(items: { id: string; seq: number; action: string; result: string; why?: string | null; tokens: number | null }[]): Sum {
  const s: Sum = { runs: 0, counted: 0, tokens: 0, done: 0, failed: 0, stopped: 0, refused: 0, running: 0 };
  for (const i of items) {
    if (i.id === `e${i.seq}`) continue;
    s.runs++; s[outcomeOf(i)]++;
    if (i.tokens !== null) { s.counted++; s.tokens += i.tokens; }
  }
  return s;
}

/** Commands of the AI in a chat that only look and hand out no contact details or salary: several in a row are one line on the page
 *  (opened, each is there). The ones that reveal such details always stand on their own. */
const LOOKS = ["profile_get", "facts_get", "interview_next", "prefs_list", "answers_list", "tasks_list", "applied_list", "task_get", "jobs_pick"];
export const onlyLooked = (i: { who: string; action: string; result: string; undo: string; detail?: unknown }) =>
  i.who === "chat_ai" && i.result === "ok" && i.undo === "no" && !i.detail && LOOKS.includes(i.action);
/** Neighbours that only looked, together; everything else alone. Nothing is left out and the order stays. */
export function foldLooks<X extends { who: string; action: string; result: string; undo: string; detail?: unknown }>(rows: X[]): X[][] {
  const out: X[][] = [];
  for (const r of rows) {
    const g = out.at(-1);
    if (g && onlyLooked(r) && onlyLooked(g[0])) g.push(r); else out.push([r]);
  }
  return out;
}
