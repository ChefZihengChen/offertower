import "server-only";
import { LOCAL_ZONE } from "./feed";
import { catOf, flat, NEVER, type Fail, type Item } from "./answers";
import { answers } from "./answers-server";

// `node oj.mjs answers list | set | remove` (lib/agent.ts is the door; lib/guard/agent-commands.ts runs each through the guard): the user's saved
// answers to the common form questions (lib/answers.ts). Reading them is a private read (the answers are the user's own words); every change needs
// `said`, the user's own words, and is kept as the AI's (by "ai", with what the user said); the page shows who changed what. The expected salary is
// not identity information, so the AI reads it as it is. The log row says the action and the kind of question (a key like "salary"), never the answer.
type Out = { status: number; body: Record<string, unknown> };
const ok = (body: Record<string, unknown>): Out => ({ status: 200, body: { ok: true, ...body } });
const needs = (code: string, body: Record<string, unknown> = {}): Out => ({ status: 422, body: { ok: false, code, ...body } });

const view = (i: Item) => ({ key: i.key, name: i.name.en, kind: i.kind, set: i.set, ...(i.profile ? { from_profile: true } : {}),
  ...(i.set ? { answer: i.answer, ...(i.data ? { salary: i.data } : {}), by: i.by, at: i.at, ...(i.said ? { said: i.said } : {}) } : { default: i.fallback.en }),
  ...(i.expires_on ? { expires_on: i.expires_on, ...(i.expired ? { expired: true } : {}) } : {}), version: i.version });
const bad = (f: Fail): Out => needs(f.code, { ...f, ...(f.current ? { current: view(f.current) } : {}) });

export async function answersList(userId: string): Promise<Out> {
  const l = await answers.list(userId, LOCAL_ZONE);
  return ok({ items: l.items.map(view), count: l.count, never_kept: NEVER.map((n) => n.name.en),
    how: "Each item is one common question every form asks. `set: false` means nothing is saved: the default in `default` is what happens. Save one with `answers set` ({ key, said (the user's own words, required), version (from this list, left out when `set` is false and `version` is 0) } and the answer: { answer: \"Yes\" | \"No\" } for yes/no kinds, { answer: \"...\" } (the user's words, at most 200 characters) for text kinds, and for key salary { mode: \"default\" | \"fixed\" | \"self\", min, max, period: \"year\" | \"hour\" } (fixed needs the user's own figure, written in `said`). Optional expires_on (YYYY-MM-DD, or \"none\"): start_date and return_school expire after 90 days when you say nothing. Delete one with `answers remove` ({ key, version, said }). Never save an answer the user did not give. Sponsorship, work authorization, identity, a criminal record, relatives, a non-compete, signatures and voluntary questions are never kept here." });
}

// the numbers the user wrote in `said`: 120,000 / 120000 / 120k / 12万 / 45.5 ("k" is a thousand, "万" ten thousand)
function numbersIn(said: string): number[] {
  const out: number[] = [];
  for (const m of said.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k|K|千|万|w|W)?/g)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (!Number.isFinite(n)) continue;
    out.push(m[2] ? n * (/^[kK千]$/.test(m[2]) ? 1000 : 10000) : n);
  }
  return out;
}

/** set | remove. body: { key, said, version, ... }. */
export async function answersWrite(userId: string, sub: string, body: Record<string, unknown>): Promise<Out> {
  const said = flat(body.said);
  if (!said) return needs("said_required", { message: "Send `said`: the user's own words that asked for this. Nothing was saved." });
  const key = typeof body.key === "string" ? body.key : "";
  if (sub === "set") {
    // the figures of a salary are the user's: each must be in their own words (an AI cannot make up a number)
    if (catOf(key)?.kind === "salary" && body.mode === "fixed") {
      const said2 = numbersIn(said);
      const given = [body.min, body.max].filter((v) => v != null && v !== "").map((v) => Number(String(v).replace(/[,$\s]/g, "")));
      if (given.some((n) => Number.isFinite(n) && !said2.includes(n)))
        return needs("not_in_said", { message: "A figure you sent is not in `said`. Save only the numbers the user wrote or said; ask them for the figure, then put their sentence in `said`. Nothing was saved." });
    }
    const r = await answers.set(userId, key, body, body.version, "ai", said, LOCAL_ZONE);
    return r.ok ? ok({ changed: view(r.item), ...(r.unchanged ? { unchanged: true } : {}), note: "Materials already made follow this answer on their own: nothing needs to be tailored again." }) : bad(r);
  }
  if (sub === "remove") {
    const r = await answers.remove(userId, key, body.version, "ai", said, LOCAL_ZONE);
    return r.ok ? ok({ removed: { key: r.removed.key }, note: "That kind of question is back to the default way." }) : bad(r);
  }
  return needs("unknown_command", { message: "answers list | set <file> | remove <file>" });
}
