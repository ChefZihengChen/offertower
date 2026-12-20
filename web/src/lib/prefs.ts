import "server-only";
import { one } from "./db";
import { LOCAL_ZONE } from "./feed";
import { AREAS, DEFAULTS, LOCKED_INTRO, lockedFor, MAX_ITEMS, MAX_TEXT, flat, type Area, type Fail, type Item } from "./writing";
import { writing } from "./writing-server";

// `node oj.mjs prefs list | add | edit | remove | reset` (lib/agent.ts is the door; lib/guard/agent-commands.ts runs each through the guard):
// the user's lists of how resumes and written answers are written (lib/writing.ts). Every change needs `said`, the user's own words,
// and is kept as the AI's (by "ai", with what the user said); the page shows who changed what. The list's numbers (`n`) are the same
// ones the page shows, so "number 2" means the same item on both.
type Out = { status: number; body: Record<string, unknown> };
const ok = (body: Record<string, unknown>): Out => ({ status: 200, body: { ok: true, ...body } });
const needs = (code: string, body: Record<string, unknown> = {}): Out => ({ status: 422, body: { ok: false, code, ...body } });

const area = (v: unknown): Area | null => (AREAS as readonly unknown[]).includes(v) ? (v as Area) : null;
/** How many finished materials were written before this change: the AI tells the user they can press "Tailor again" on those. */
async function ready(userId: string): Promise<number> {
  return Number((await one<{ n: number }>("select count(*)::int as n from packs p join cards c on c.id = p.card_id where p.user_id = $1 and p.mode = 'agent' and c.applied_at is null", [userId]))?.n ?? 0);
}
const view = (i: Item) => ({ n: i.n, id: i.id, text: i.text, is_default: i.is_default, ...(i.is_default && i.zh && i.en ? { zh: i.zh, en: i.en } : {}), by: i.by, at: i.at, version: i.version, ...(i.said ? { said: i.said } : {}) });
const bad = (f: Fail): Out => needs(f.code, { ...f, ...(f.current ? { current: view(f.current) } : {}) });

export async function prefsList(userId: string): Promise<Out> {
  const tz = LOCAL_ZONE;   // "today" is this computer's day, as the clock times on the pages
  const lists = await Promise.all(AREAS.map((a) => writing.list(userId, a, tz)));
  const [r, a] = lists.map((l) => ({ items: l.items.map(view), count: l.count, max: l.max, changed: l.changed, defaults: l.defaults, ai_today: l.ai_today }));
  return ok({ resume: r, answers: a, max_text: MAX_TEXT, locked: { intro: LOCKED_INTRO.en, resume: lockedFor("resume").map((x) => x.en), answers: lockedFor("answers").map((x) => x.en) },
    ready: await ready(userId),
    how: "Each item is one sentence of how to write. Change one with `prefs edit` ({ area, id or n, text, version, said }), add with `prefs add` ({ area, text, said }), delete with `prefs remove` ({ area, id or n, version, said }), restore the defaults with `prefs reset` ({ area, said }). `said` is the user's own words. Items never override `locked`." });
}

/** add | edit | remove | reset. body: { area, said, ... }. */
export async function prefsWrite(userId: string, sub: string, body: Record<string, unknown>): Promise<Out> {
  const a = area(body.area);
  if (!a) return needs("bad_area", { message: "Send `area`: \"resume\" or \"answers\"." });
  const said = flat(body.said);
  if (!said) return needs("said_required", { message: "Send `said`: the user's own words that asked for this. Nothing was saved." });
  const ref = { id: body.id, n: body.n };
  const note = async (extra: Record<string, unknown>) => ok({ area: a, ready: await ready(userId), ...extra });
  if (sub === "add") {
    const r = await writing.add(userId, a, body.text, "ai", said);
    return r.ok ? note({ added: view(r.item) }) : bad(r);
  }
  if (sub === "edit") {
    const r = await writing.edit(userId, a, ref, body.text, body.version, "ai", said);
    return r.ok ? note({ changed: view(r.item), ...(r.unchanged ? { unchanged: true } : {}) }) : bad(r);
  }
  if (sub === "remove") {
    const r = await writing.remove(userId, a, ref, body.version, "ai", said);
    return r.ok ? note({ removed: { id: r.removed.id, n: r.removed.n, text: r.removed.text } }) : bad(r);
  }
  if (sub === "reset") {
    const r = await writing.reset(userId, a);
    return note({ reset: true, defaults: DEFAULTS[a].length, dropped: r.dropped, unchanged: r.unchanged });
  }
  return needs("unknown_command", { message: "prefs add | edit | remove | reset <file>" });
}

export const PREFS_LIMITS = { max_items: MAX_ITEMS, max_text: MAX_TEXT };
