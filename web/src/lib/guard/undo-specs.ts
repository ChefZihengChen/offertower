// What each AI write watches, so that it can be taken back (the list of commands is agent-commands.ts). Apart from it, with the
// database call handed in, so that a plain Node test can run these on its own database (scripts/guard-undo-safe.test.mjs).
//
// The rule for every condition: it must name rows by something a write cannot change (the user, a job number, an id above the
// highest one before). A condition on a column the command changes (applied_at is not null, status = 'open') makes a row that
// only entered the condition look like a new one, and taking it back would delete it.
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

export function undoSpecs(one: One): Record<"POST profile" | "POST facts" | "POST task" | "POST jobs +" | "POST track +", UndoFn> {
  const maxId = async (table: string, userId: string) => Number((await one<{ m: number }>(`select coalesce(max(id), 0)::int as m from ${table} where user_id = $1`, [userId]))?.m ?? 0);
  return {
    "POST profile": async (u) => ({ watch: [mine("profiles", "user_id = $1", [u])], user: u, label: "profile" }),
    "POST facts": async (u) => {
      const turn = await maxId("onboarding_turns", u);
      return { watch: [mine("facts", "user_id = $1", [u]), mine("onboarding_turns", "user_id = $1 and id > $2", [u, turn]), mine("profiles", "user_id = $1", [u])], user: u, label: "facts" };
    },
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
    // the jobs the command names, by number (a number does not change); never "the jobs that are applied", which the command itself changes
    "POST track +": async (u, b) => {
      const ids = trackCards(b);
      return { watch: [mine("cards", "user_id = $1 and id = any($2::bigint[])", [u, ids]), mine("tasks", "user_id = $1 and card_id = any($2::bigint[])", [u, ids]),
        mine("card_updates", "user_id = $1", [u])], user: u, label: "track" };   // (no `card`: that would stop a take-back of "applied", which is what this command writes)
    },
  };
}
