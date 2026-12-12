import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { one, q } from "./db";
import { logEvent } from "./events";
import { cleanStrings } from "./resume";

// Claude calls of the web app: onboarding, reading an uploaded resume, the base resume, tailoring. Sonnet by default
// (a small job, the English rendering of facts, runs on Haiku); CHAT_MODEL in .env.local changes it. Every call is logged in ai_calls
// with its tokens and dollars (PRD F19). Without ANTHROPIC_API_KEY the app runs, and the pieces that need Claude say so.

export const CHAT_MODEL = process.env.CHAT_MODEL || "claude-sonnet-5-5";
export const HAS_AI = !!process.env.ANTHROPIC_API_KEY;
// Dollars per million tokens: input, output (cache reads are 0.1x input, cache writes 1.25x). Used only to estimate
// spending against your daily cap. Prices may change: check Anthropic's official pricing page; your bill is theirs.
const PRICE: Record<string, [number, number]> = {
  "claude-sonnet-5-5": [2, 10], "claude-haiku-5-5": [0.1, 0.5], "claude-opus-5-5": [4, 20],
};

// The spending guard. The key is yours and so is the bill, so there is one limit: AI_DAILY_BUDGET_USD dollars a day
// (default $3), counted on this computer's own calendar day. Every call is checked here, the one place the app calls
// Claude, before it is sent; above the cap it is refused with AiLimit, the page says why, and AI comes back the next
// day. AI_DAILY_BUDGET_USD=0 turns every AI feature off at once.
const budget = Number(process.env.AI_DAILY_BUDGET_USD ?? "");
export const DAILY_BUDGET_USD = process.env.AI_DAILY_BUDGET_USD && Number.isFinite(budget) && budget >= 0 ? budget : 3;

/** budget: today's cap is reached. busy: today's money is not spent, but the calls running right now could spend it,
 *  so this one cannot start yet; the same request works a minute later. */
export type AiLimitCode = "budget" | "busy";
export class AiLimit extends Error {
  constructor(public code: AiLimitCode, public purpose: string, public limit: number) { super(`ai_limit:${code}:${purpose}:${limit}`); }
}

// the database session counts days in this computer's time zone (lib/db.ts), so ::date is the local day
const TODAY = "a.created_at::date = current_date";
// A call that is still running holds its worst-case cost. One "running" for over 10 minutes was cut off (no request
// lives that long): what it holds then counts as spent, for we cannot know what it cost.
const HELD = "(a.error in ('running', 'waiting') and not a.ok and a.created_at > now() - interval '10 minutes')";

/** Today's spend as call `id` must see it: finished calls, and the worst case of the others still running (all of
 *  them on the first look; for a call that waits, the running ones and the waiting ones that came before it). */
async function usedToday(id: number, first: boolean) {
  const held = `${HELD} and a.id <> $1${first ? "" : " and (a.error = 'running' or a.id < $1)"}`;
  return (await one<{ spent: number; held: number }>(
    `select coalesce(sum(a.cost_usd) filter (where not ${HELD} and a.id <> $1), 0)::float as spent,
            coalesce(sum(a.cost_usd) filter (where ${held}), 0)::float as held
       from ai_calls a where ${TODAY}`, [id]))!;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Write the call's row first, holding its worst-case cost, then count with every other row included: calls sent at
 *  the same moment cannot together slip past the cap (at worst they are all refused).
 *  When only calls still running stand in the way, wait for them up to waitMs. Returns the row to fill in when the
 *  answer comes back (log() replaces the worst case with the real cost). */
async function reserve(userId: string | null, purpose: string, model: string, worst: number, waitMs: number): Promise<number> {
  const row = await one<{ id: number }>(
    "insert into ai_calls (user_id, purpose, model, ok, error, cost_usd) values ($1, $2, $3, false, 'running', $4) returning id::int",
    [userId, purpose, model, worst]);
  const id = row!.id;
  const until = Date.now() + waitMs;
  for (let first = true; ; first = false) {
    const u = await usedToday(id, first);
    const refuse = u.spent + worst > DAILY_BUDGET_USD ? new AiLimit("budget", purpose, DAILY_BUDGET_USD)
      : u.spent + u.held + worst > DAILY_BUDGET_USD ? new AiLimit("busy", purpose, 0)
      : null;
    if (!refuse) {
      if (!first) await q("update ai_calls set error = 'running' where id = $1", [id]);
      return id;
    }
    if (refuse.code !== "busy" || Date.now() >= until) {
      await q("delete from ai_calls where id = $1", [id]);
      await logEvent(userId, "ai_limit", { data: { purpose, code: refuse.code, limit: refuse.limit } });
      throw refuse;
    }
    if (first) await q("update ai_calls set error = 'waiting' where id = $1", [id]);
    await sleep(3000);
  }
}

/** The most one call can cost: every output token allowed (thinking counts as output), and the input priced as a
 *  cache write, estimated from its length on the high side (a Chinese character can be more than one token). */
function worstCase(model: string, system: string, messages: Turn[], maxTokens: number) {
  const [pin, pout] = PRICE[model] ?? PRICE["claude-sonnet-5-5"];
  let tokens = 0;
  const text = (s: string) => {
    const wide = s.replace(/[\x00-\xff]/g, "").length;
    tokens += (s.length - wide) / 3 + wide * 1.5;
  };
  text(system);
  for (const m of messages) {
    if (typeof m.content === "string") text(m.content);
    else for (const b of m.content) {
      if (b.type === "text") text(b.text);
      else tokens += 60000;   // a file (an uploaded resume of a few pages): far above what one has cost
    }
  }
  return (tokens * pin * 1.25 + maxTokens * pout) / 1e6;
}

let client: Anthropic | null = null;
const anthropic = () => (client ??= new Anthropic());

export type Turn = { role: "user" | "assistant"; content: string | Anthropic.Beta.Messages.BetaContentBlockParam[] };

export class NoAiError extends Error {
  constructor() { super("no_api_key"); }
}

type Usage = { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };

function cost(model: string, u: Usage) {
  const [pin, pout] = PRICE[model] ?? PRICE["claude-sonnet-5-5"];
  return (u.input_tokens * pin + (u.cache_read_input_tokens ?? 0) * pin * 0.1 + (u.cache_creation_input_tokens ?? 0) * pin * 1.25
    + u.output_tokens * pout) / 1e6;
}

/** The call's real outcome over its reservation. `held`: we gave up waiting for the answer, so the request may still
 *  be billed; the worst case stays on the row. */
async function log(id: number, model: string, u: Usage | null, error?: string, held = false) {
  await q(`update ai_calls set input_tokens = $2, output_tokens = $3, cache_read = $4, cache_write = $5,
                  cost_usd = case when $9::boolean then cost_usd else $6 end, ok = $7, error = $8
            where id = $1`,
    [id, u?.input_tokens ?? 0, u?.output_tokens ?? 0, u?.cache_read_input_tokens ?? 0,
     u?.cache_creation_input_tokens ?? 0, u ? cost(model, u) : 0, !error, error ?? null, held]);
}

/** Today's date where the user is, for every prompt (QA P1-8: the chat called a start date three days back
 *  "upcoming", and a pack wrote of a past month as the future). One place, so no prompt has to remember it. It goes
 *  in a block of its own after the cached system prompt, so the cache still holds from one day to the next. */
async function todayLine(userId: string | null) {
  let zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  if (userId) zone = (await one<{ timezone: string | null }>("select timezone from profiles where user_id = $1", [userId]))?.timezone || zone;
  const day = (z: string) => {
    const now = new Date();
    const iso = new Intl.DateTimeFormat("en-CA", { timeZone: z, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
    return `${new Intl.DateTimeFormat("en-US", { timeZone: z, weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(now)} (${iso})`;
  };
  let today: string;
  try { today = day(zone); } catch { today = day("UTC"); }
  return `Today is ${today} where the user is. A date on or before today is in the past: never call it upcoming, \
expected or planned. A date after today has not happened yet. Work out "last summer", "next May" and the like from today.`;
}

/** Thinking switched off, as each model family takes it. */
const noThinking = (model: string) => ({ type: /haiku/.test(model) ? "disabled" : "between_tools" }) as unknown as Anthropic.Beta.Messages.BetaThinkingConfigParam;

/** One structured-output call: the parsed JSON object and its cost in dollars, or an error with a short reason.
 *  timeoutMs: give up on the answer after this long (a pack must end, with a clear failure, before its request is
 *  stopped). waitMs: how long to wait for room when only other running calls stand in the way (see reserve).
 *  model: another model than CHAT_MODEL for a small job (the English rendering of facts runs on Haiku).
 *  An answer that runs into max_tokens is asked for once more by itself, without thinking (QA P1-4: a pack failed
 *  with "the answer was cut off" and the user had to press retry; the second try took 12 s). What the first try
 *  used is written to the events table (ai_cut_off: thinking tokens, output tokens, the end of the text). */
export async function askJson<T>(opts: {
  userId: string | null;
  purpose: string;
  system: string;
  messages: Turn[];
  schema: Record<string, unknown>;
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
  timeoutMs?: number;
  waitMs?: number;
  model?: string;
  thinking?: boolean;
}): Promise<{ data: T; cost: number }> {
  if (!HAS_AI) throw new NoAiError();
  const model = opts.model ?? CHAT_MODEL;
  const maxTokens = opts.maxTokens ?? 6000;
  const today = await todayLine(opts.userId);
  const worst = worstCase(model, `${opts.system}\n${today}`, opts.messages, maxTokens);
  let until = 0, spent = 0;
  for (let attempt = 1; ; attempt++) {
    const callId = await reserve(opts.userId, opts.purpose, model, worst, opts.waitMs ?? 12000);
    if (opts.timeoutMs && !until) until = Date.now() + opts.timeoutMs;
    let res: Anthropic.Beta.Messages.BetaMessage;
    const signal = until ? AbortSignal.timeout(Math.max(1000, until - Date.now())) : undefined;
    try {
      res = await anthropic().beta.messages.create({
        model,
        max_tokens: maxTokens,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        thinking: attempt === 1 && opts.thinking !== false ? { type: "adaptive" } : noThinking(model),
        output_config: { effort: opts.effort ?? "low", format: { type: "json_schema", schema: opts.schema } },
        system: [{ type: "text", text: opts.system, cache_control: { type: "ephemeral" } }, { type: "text", text: today }],
        messages: opts.messages as Anthropic.Beta.Messages.BetaMessageParam[],
      }, signal ? { signal } : undefined);
    } catch (e) {
      await log(callId, model, null, (e as Error).message.slice(0, 300), !!signal?.aborted);
      throw signal?.aborted ? new Error("timeout") : e;
    }
    const usage = res.usage as Usage;
    const text = res.content.find((b) => b.type === "text");
    if (res.stop_reason === "max_tokens" && attempt === 1 && (!until || until - Date.now() > 45_000)) {
      await log(callId, model, usage, "the answer was cut off; asked again");
      spent += cost(model, usage);
      await logEvent(opts.userId, "ai_cut_off", { data: { purpose: opts.purpose, max_tokens: maxTokens, output_tokens: usage.output_tokens,
        thinking_tokens: (res.usage as { output_tokens_details?: { thinking_tokens?: number } | null }).output_tokens_details?.thinking_tokens ?? null,
        tail: text?.type === "text" ? text.text.slice(-160) : null } });
      continue;
    }
    const why = res.stop_reason === "refusal" ? "the model declined this request" : res.stop_reason === "max_tokens" ? "the answer was cut off" : "";
    if (why || !text || text.type !== "text") {
      await log(callId, model, usage, why || "no answer");
      throw new Error(why || "no answer");
    }
    let data: T;
    try {
      data = JSON.parse(text.text) as T;
    } catch {
      await log(callId, model, usage, "the answer was not JSON");
      throw new Error("no answer");
    }
    await log(callId, model, usage);
    const stray: string[] = [];
    data = cleanStrings(data, stray);
    if (stray.length) await logEvent(opts.userId, "ai_stray", { data: { purpose: opts.purpose, removed: stray.join("").slice(0, 20), tail: text.text.slice(-120) } });
    return { data, cost: spent + cost(model, usage) };
  }
}
