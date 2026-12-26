import "server-only";
import { one } from "../db";
import type { Out } from "../agent";
import { guard } from "./index";
import { stopBody } from "./stop-texts.mjs";
import { RESTART_MESSAGE } from "./code-version";
import { refreshPii } from "./pii";
import { code, type Actor, type UndoSpec } from "./core.ts";
import { clientOf } from "./log-read.ts";
import { trackCards, undoSpecs } from "./undo-specs.ts";
import { CATS } from "../answers.ts";

// Every command of `node oj.mjs` (api/agent/[...cmd]) is listed here. A command that is not listed cannot be called, and a
// test (scripts/guard-bypass.test.mjs) fails when the route has a command this list does not know. For each: what it is
// (read, a read of personal data, a write, or housekeeping), and for a write what is watched so that it can be taken back.
//
//   read          logged (begin, end); nothing changes
//   private_read  logged; hands out personal information or the user's own text
//   write         logged; the write, its log row and the old values are one transaction (guard.commit)
//   meta          answers even when stopped (doctor, stop)

export type Kind = "read" | "private_read" | "write" | "meta";
export type Spec = { action: string; kind: Kind; undo?: (userId: string, body: Record<string, unknown>, ctx: Ctx) => Promise<Omit<UndoSpec<Out>, "status">> };
export type Ctx = { userId: string; subject: string | null; cmd: string[]; body: Record<string, unknown> | null;
  /** the AI tool `node oj.mjs` says it was started by (the header x-oj-client): one of log-read.ts CLIENTS, anything else is left out */
  client?: string | null };

const UNDO = undoSpecs(one);

export const COMMANDS: Record<string, Spec> = {
  "GET doctor": { action: "doctor", kind: "meta" },
  "POST stop": { action: "stop", kind: "meta" },
  "POST refused": { action: "refused", kind: "meta" },   // oj.mjs turned a command away on this computer (the marker says stopped): the app adds the log row
  "GET profile": { action: "profile_get", kind: "private_read" },   // `--reveal` makes it "profile_reveal"
  "GET facts": { action: "facts_get", kind: "private_read" },
  "GET interview": { action: "interview_next", kind: "read" },
  "POST interview +": { action: "interview_skip", kind: "write", undo: UNDO["POST interview +"] },   // `interview skip` | `note` | `deep`: interview_skip, interview_note, interview_deep (actionOf)
  // the old resume the user gave in the chat, kept in the project's .oj/ (lib/old-resume.ts): a file, nothing in the database to take back
  "POST resume +": { action: "resume_keep", kind: "write", undo: async (u) => ({ watch: [], user: u }) },
  "GET tasks": { action: "tasks_list", kind: "read" },
  "GET applied +": { action: "applied_list", kind: "private_read" },
  "GET task": { action: "task_get", kind: "private_read" },
  // what each write watches is in undo-specs.ts (apart from this file so that a plain test can run it)
  "POST profile": { action: "profile_set", kind: "write", undo: UNDO["POST profile"] },
  // `profile auth <materials|fill>` (lib/apply-auth-cmd.ts): the record says which level, and whether the user allowed more in the window
  "POST profile +": { action: "apply_auth", kind: "write", undo: UNDO["POST profile"] },
  "POST facts": { action: "facts_add", kind: "write", undo: UNDO["POST facts"] },
  "POST facts +": { action: "facts_edit", kind: "write", undo: UNDO["POST facts +"] },   // `facts edit` | `facts remove`: the action is facts_edit / facts_remove (actionOf)
  // how resumes and written answers are written (lib/writing.ts): reading the lists holds the user's own words (private_read); each change keeps the user's words (`said`) and is one that can be taken back
  "GET prefs +": { action: "prefs_list", kind: "private_read" },
  "POST prefs +": { action: "prefs_edit", kind: "write", undo: UNDO["POST prefs +"] },   // `prefs add` | `edit` | `remove` | `reset`: prefs_add, prefs_edit, prefs_remove, prefs_reset (actionOf)
  // the user's saved answers to the common form questions (lib/answers.ts): the same way as the writing lists; the log keeps the action and the kind of question, never the answer
  "GET answers +": { action: "answers_list", kind: "private_read" },
  "POST answers +": { action: "answers_set", kind: "write", undo: UNDO["POST answers +"] },   // `answers set` | `remove`: answers_set, answers_remove (actionOf)
  "POST task": { action: "task_submit", kind: "write", undo: UNDO["POST task"] },
  "POST jobs +": { action: "jobs", kind: "write", undo: UNDO["POST jobs +"] },
  "POST track +": { action: "track_submit", kind: "write", undo: UNDO["POST track +"] },
  // hands-off applying: the AI picks the day's jobs, marks them wanted (the day's goal applies) and takes a mark back
  "GET jobs +": { action: "jobs_pick", kind: "read" },
  "POST want": { action: "jobs_want", kind: "write", undo: UNDO["POST want"] },
  "POST unwant": { action: "jobs_unwant", kind: "write", undo: UNDO["POST unwant"] },
};

export const actionOf = (spec: Spec, key: string, cmd: string[], reveal: boolean) =>
  key === "GET profile" && reveal ? "profile_reveal" : key === "GET answers +" && reveal ? "answers_reveal" : key === "POST jobs +" ? `jobs_${cmd[1] === "add" ? "add" : "import"}`
  : key === "POST prefs +" ? `prefs_${["add", "edit", "remove", "reset"].includes(cmd[1]) ? cmd[1] : "edit"}`
  : key === "POST answers +" ? `answers_${cmd[1] === "remove" ? "remove" : "set"}`
  : key === "POST interview +" ? `interview_${["note", "deep"].includes(cmd[1]) ? cmd[1] : "skip"}`
  : key === "POST facts +" ? `facts_${cmd[1] === "remove" ? "remove" : "edit"}` : spec.action;

// The words are in stop-texts.mjs, shared with `node oj.mjs` and the hook: everything stopped, only the chat AI stopped, one job stopped.
export const stoppedBody = stopBody("all");
export const kindStoppedBody = stopBody("kind");
/** One job's AI is stopped (not everything): the same refusal for the user's AI, naming the job. */
export const cardStoppedBody = stopBody("job");
/** The refusal for what `guard.check` / `guard.begin` said (`level` from scopeCheck; the codes are unchanged). */
export const bodyForLevel = (level?: string | null) => (level === "job" ? cardStoppedBody : level === "kind" ? kindStoppedBody : stoppedBody);
const refusedBody = (scope?: string | null, level?: string | null) => bodyForLevel(level ?? (scope === "card_stopped" ? "job" : "all"));

export const cardOfSubject = (s: string | null | undefined) => { const m = /^card:(\d{1,12})$/.exec(s ?? ""); return m ? Number(m[1]) : null; };
const statusOf = (o: Out) => (o.status === 200 ? "ok" : o.status === 422 ? "refused" : "error");

/** Run one agent command through the guard: begin, then the handler (a write inside guard.commit), then end. Returns what
 *  the command answers; when the guard says no, the answer says why (exit code 2 in oj.mjs). */
export async function runCommand(key: string, ctx: Ctx & { reveal?: boolean }, handler: () => Promise<Out>): Promise<Out> {
  const spec = COMMANDS[key];
  if (!spec) return { status: 404, body: { ok: false, code: "unknown_command" } };
  const action = actionOf(spec, key, ctx.cmd, ctx.reveal === true);
  if (spec.kind === "meta") return handler();
  const actor: Actor = "chat_ai";
  const b = await guard.begin({ actor, action, subject: ctx.subject, tool: "oj", trigger: "chat", client: clientOf(ctx.client) });
  if (!b.ok) {
    if (b.code === "stopped") return { status: 422, body: refusedBody(b.scope, b.level) };
    if (b.code === "restart_needed") return { status: 422, body: { ok: false, code: b.code, message: RESTART_MESSAGE } };
    return { status: 422, body: { ok: false, code: b.code, message: b.code === "log_failed" ? "The action could not be recorded, so it was not done. Nothing changed." : "Not done." } };
  }
  let out: Out = { status: 500, body: { ok: false, code: "failed" } };
  let fail: unknown = null;
  try {
    // the job library import is the pipeline's own data, minutes long and nothing of the user's: logged like a read, not held in a transaction
    if (spec.kind === "write" && !(key === "POST jobs +" && ctx.cmd[1] === "import")) {
      const undo = spec.undo ? await spec.undo(ctx.userId, ctx.body ?? {}, ctx) : { watch: [] };
      const r = await guard.commit(b.runId, b.epoch, handler, { ...undo, content: ctx.body, status: (o) => statusOf(o) });
      if (r.ok) { out = r.value; void refreshPii(); }
      else if (guard.runEnded(b.runId)) out = { status: 422, body: { ok: false, code: "run_ended", message: "The user ended this command on the web page. Nothing was saved." } };
      else out = r.code === "stopped" ? { status: 422, body: bodyForLevel(guard.check("chat", cardOfSubject(ctx.subject)).level) } : { status: 422, body: { ok: false, code: r.code, message: "The action could not be recorded, so it was not done. Nothing changed." } };
    } else {
      out = await handler();
    }
  } catch (e) { fail = e; }
  // why it was turned away or failed, as a code (check_failed, ai_stopped, card_stopped, log_failed, ...): the log page says "refused" and why
  const bodyCode = (out.body as { code?: unknown } | null)?.code;
  const why = fail ? "error" : out.status === 200 ? undefined : typeof bodyCode === "string" ? code(bodyCode, 40) ?? "refused" : "refused";
  // the program's own error words, never the answer's text; what the command was given is held against them (fail-note.ts)
  await guard.end(b.runId, { status: fail ? "error" : statusOf(out), ...(why ? { note: why } : {}),
    ...(fail instanceof Error ? { detail: `${fail.name}: ${fail.message}`, asked: [JSON.stringify(ctx.body ?? {}), ctx.cmd.join(" ")] } : {}) });
  if (fail) throw fail;
  return out;
}

/** The subject of a command for the log: the job it is about, when it is about one. */
export async function subjectOf(cmd: string[], userId: string, taskNo: number | null, cardNo: number | null, body?: Record<string, unknown> | null): Promise<string | null> {
  if (cardNo) return `card:${cardNo}`;
  if (cmd[0] === "track" && body) { const ids = trackCards(body); if (ids.length === 1) return `card:${ids[0]}`; }   // one job named: the record says which
  if (cmd[0] === "task" && taskNo) {
    const r = await one<{ card_id: number | null }>("select card_id::int from tasks where id = $1 and user_id = $2", [taskNo, userId]);
    return r?.card_id ? `card:${r.card_id}` : `task:${taskNo}`;
  }
  // `interview skip <id>`: which part of the interview (a plan id or section name: a code, never what the user said) is written on the record
  if (cmd[0] === "interview" && cmd[1] === "skip") {
    const item = String(typeof body?.item === "string" ? body.item : cmd[2] ?? "").trim().toLowerCase();
    // (the record's subject is letters, then an optional `:number`: e1 is `skip_e:1`, a section is `skip_skills`; core.ts partOf reads it back)
    const m = /^([epd])(\d{1,3})$/.exec(item);
    if (m) return `skip_${m[1]}:${m[2]}`;
    if (/^(?:education|skills|extras|motivation|all)$/.test(item)) return `skip_${item}`;
  }
  // `answers set|remove`: which kind of question, as its number in the list (answers:3), never what the answer was; the log page turns the number into the name
  if (cmd[0] === "answers" && (cmd[1] === "set" || cmd[1] === "remove")) {
    const at = typeof body?.key === "string" ? CATS.findIndex((c) => c.key === body.key) : -1;
    if (at >= 0) return `answers:${at + 1}`;
  }
  return ["profile", "facts", "prefs", "answers", "tasks", "track", "jobs", "applied", "interview", "resume", "want", "unwant"].includes(cmd[0]) ? cmd[0] : null;
}
