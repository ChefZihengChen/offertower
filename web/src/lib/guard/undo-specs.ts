// What each AI write watches, so that it can be taken back (the list of commands is agent-commands.ts). Apart from it, with the
// database call handed in, so that a plain Node test can run these on its own database (scripts/guard-undo-safe.test.mjs).
//
// The rule for every condition: it must name rows by something a write cannot change (the user, a job number, an id above the
// highest one before). A condition on a column the command changes (applied_at is not null, status = 'open') makes a row that
// only entered the condition look like a new one, and taking it back would delete it.
import crypto from "node:crypto";
import type { UndoSpec, Watch } from "./core.ts";

type One = <T>(sql: string, params?: unknown[]) => Promise<T | null | undefined>;
type Ctx = { userId?: string; cmd: string[]; body: Record<string, unknown> | null };
export type UndoFn = (userId: string, body: Record<string, unknown>, ctx: Ctx) => Promise<Omit<UndoSpec<unknown>, "status">>;

const mine = (table: Watch["table"], where = "user_id = $1", params?: unknown[]): Watch => ({ table, where, ...(params ? { params } : {}) });

/** The job numbers a track submit names (card, and the candidates of an unsure suggestion): whole numbers only. */
export function trackCards(body: Record<string, unknown>): number[] {
  const items = Array.isArray(body.items) ? body.items : [];
  const ids = new Set<number>();
  for (const it of items) if (it && typeof it === "object") {
    const o = it as Record<string, unknown>;
    for (const v of [o.card, ...(Array.isArray(o.candidates) ? o.candidates : [])]) if (Number.isSafeInteger(v) && (v as number) > 0) ids.add(v as number);
  }
  return [...ids].slice(0, 200);
}

/** Where the run id of such a submit stands in the command's body (set by the undo spec, read by lib/agent.ts trackSubmit). */
export const RUN_KEY = "__run";
/** Does a track submit hold emails about applications that no job number names (a company instead)? */
export const namesNoJob = (body: Record<string, unknown>): boolean => (Array.isArray(body.items) ? body.items : []).some((it) => {
  const o = (it && typeof it === "object" ? it : {}) as Record<string, unknown>;
  return o.source === "ai_email" && typeof o.company === "string" && (o.card === undefined || o.card === null) && !(Array.isArray(o.candidates) && o.candidates.length);
});

/** The card numbers `want` / `unwant` name (card:<n>), whole numbers only; `job:<key>` ids name no card yet (the new card is "an id above the highest one before"). */
export function wantCards(body: Record<string, unknown>): number[] {
  const ids = Array.isArray(body.ids) ? body.ids : [];
  const out = new Set<number>();
  for (const v of ids) { const m = typeof v === "string" ? /^card:(\d{1,12})$/.exec(v) : null; if (m && Number.isSafeInteger(Number(m[1])) && Number(m[1]) > 0) out.add(Number(m[1])); }
  return [...out].slice(0, 200);
}

/** What the page's own tailoring of one job (lib/tailor-run.ts) writes when its result passes the check: that job's pack (the resume, the
 *  answers, made_from and the marks kept in them), its form answers, the job's row, and the English of the user's facts. The job is named
 *  by its number. Not its task: where the page's run stands is the app's bookkeeping, and taking the materials back must not hand the
 *  job to an AI again by itself (the user presses "Tailor materials" for that). */
export const pageTailorSpec = (userId: string, cardId: number): Omit<UndoSpec<unknown>, "status"> => ({
  watch: [mine("packs", "card_id = $1 and user_id = $2", [cardId, userId]), mine("cards", "id = $1 and user_id = $2", [cardId, userId]),
    mine("form_drafts", "card_id = $1 and user_id = $2", [cardId, userId]), mine("facts", "user_id = $1", [userId])],
  user: userId, card: cardId, label: "materials" });

export function undoSpecs(one: One): Record<"POST profile" | "POST interview +" | "POST facts" | "POST facts +" | "POST prefs +" | "POST answers +" | "POST task" | "POST jobs +" | "POST track +" | "POST want" | "POST unwant", UndoFn> {
  const maxId = async (table: string, userId: string) => Number((await one<{ m: number }>(`select coalesce(max(id), 0)::int as m from ${table} where user_id = $1`, [userId]))?.m ?? 0);
  return {
    "POST profile": async (u) => ({ watch: [mine("profiles", "user_id = $1", [u])], user: u, label: "profile" }),
    // `interview skip`: where the interview stands is kept in the profile row
    "POST interview +": async (u) => ({ watch: [mine("profiles", "user_id = $1", [u])], user: u, label: "profile" }),
    "POST facts": async (u) => {
      const turn = await maxId("onboarding_turns", u);
      return { watch: [mine("facts", "user_id = $1", [u]), mine("onboarding_turns", "user_id = $1 and id > $2", [u, turn]), mine("profiles", "user_id = $1", [u])], user: u, label: "facts" };
    },
    // `facts edit` / `facts remove`: the user's facts (an edit also clears the English written for the old words, which is in the fact row)
    "POST facts +": async (u) => ({ watch: [mine("facts", "user_id = $1", [u])], user: u, label: "facts" }),
    // `prefs add | edit | remove | reset`: the user's writing lists, whole (a row is named by the user, never by what the command changes)
    "POST prefs +": async (u) => ({ watch: [mine("writing_prefs", "user_id = $1", [u])], user: u, label: "prefs" }),
    // `answers set | remove`: the user's saved answers, whole (a row is named by the user, never by what the command changes)
    "POST answers +": async (u) => ({ watch: [mine("answer_memory", "user_id = $1", [u]), mine("profiles", "user_id = $1", [u])], user: u, label: "answers" }),
    "POST task": async (u, _b, c) => {
      const id = Number(c.cmd[1] === "card" ? undefined : c.cmd[1]);
      // by job number the task may not exist yet (it is made inside the command, after the run began): it is the job's tailor task
      const t = c.cmd[1] === "card" ? { id: 0, kind: "tailor", card_id: Number(c.cmd[2]) || null }
        : await one<{ id: number; kind: string; card_id: number | null }>("select id::int, kind, card_id::int from tasks where user_id = $1 and id = $2", [u, Number.isInteger(id) ? id : 0]);
      const w: Watch[] = [mine("tasks", "user_id = $1", [u]), mine("facts", "user_id = $1", [u])];
      if (t?.kind === "base") w.push(mine("base_resumes", "user_id = $1", [u]));
      if (t?.card_id) w.push(mine("packs", "card_id = $1", [t.card_id]), mine("cards", "id = $1", [t.card_id]), mine("form_drafts", "card_id = $1", [t.card_id]));
      return { watch: w, user: u, card: t?.card_id ?? null, label: t?.kind === "base" ? "base_resume" : "materials" };
    },
    "POST jobs +": async (u, _b, c) => {
      if (c.cmd[1] !== "add") return { watch: [], user: u };   // the library import changes jobs, not the user's own data: logged, nothing to take back
      return { watch: [mine("cards", "user_id = $1 and id > $2", [u, await maxId("cards", u)]), mine("tasks", "user_id = $1 and id > $2", [u, await maxId("tasks", u)])], user: u, label: "job_added" };
    },
    // `want`: the cards it names by number, and the card a `job:<key>` makes (an id above the highest before), with the tailor task and prep it starts
    "POST want": async (u, b) => {
      const ids = wantCards(b);
      const cardMax = await maxId("cards", u), taskMax = await maxId("tasks", u);
      return { watch: [mine("cards", "user_id = $1 and (id = any($2::bigint[]) or id > $3)", [u, ids, cardMax]),
        mine("tasks", "user_id = $1 and (card_id = any($2::bigint[]) or id > $3)", [u, ids, taskMax]),
        mine("packs", "card_id = any($1::bigint[])", [ids]), mine("form_drafts", "card_id = any($1::bigint[])", [ids])], user: u, label: "want" };
    },
    // `unwant`: the cards it names and their tailor tasks
    "POST unwant": async (u, b) => {
      const ids = wantCards(b);
      return { watch: [mine("cards", "user_id = $1 and id = any($2::bigint[])", [u, ids]), mine("tasks", "user_id = $1 and card_id = any($2::bigint[])", [u, ids])], user: u, label: "unwant" };
    },
    // the jobs the command names, by number (a number does not change); never "the jobs that are applied", which the command itself changes
    "POST track +": async (u, b) => {
      const ids = trackCards(b);
      // Emails about applications the app does not know (a company, no job number): they mark jobs that no number names, or make new ones. They are
      // taken back by the tracking page's own code (label `mail_run:<id>`, core.ts viaUndo), so the submit writes under a run id made here (never one from outside).
      delete b[RUN_KEY];
      if (namesNoJob(b)) {
        const run = `chat-${crypto.randomBytes(8).toString("hex")}`;
        b[RUN_KEY] = run;
        return { watch: [mine("cards", "user_id = $1", [u]), mine("tasks", "user_id = $1", [u]), mine("card_updates", "user_id = $1", [u])], user: u, label: `mail_run:${run}` };
      }
      // packs: marking a job applied writes into its resume the months the pages were showing (lib/keep-sent.ts), so that write is in the log too
      return { watch: [mine("cards", "user_id = $1 and id = any($2::bigint[])", [u, ids]), mine("tasks", "user_id = $1 and card_id = any($2::bigint[])", [u, ids]),
        mine("packs", "user_id = $1 and card_id = any($2::bigint[])", [u, ids]), mine("card_updates", "user_id = $1", [u])], user: u, label: "track" };   // (no `card`: that would stop a take-back of "applied", which is what this command writes)
    },
  };
}
