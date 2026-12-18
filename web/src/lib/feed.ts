import "server-only";
import { json, one, q } from "./db";
import { candidates, feedbackOf, feedSize, meOf, pickFeed, score } from "./match";
import type { MatchProfile } from "./match";
import { asCorrected } from "./resume";
import type { Fact } from "./types";
import { replaceSampleCards } from "./feed-sample-core.mjs";

// Today's feed: once a day, up to 10 jobs become cards. It is made the first time the user opens "today" on a new
// local day; there is no background job and no email (this app runs on the user's own computer).
//
// There are no transactions here, so each step that must not happen twice is one SQL statement: the feed row and all
// its cards are written by one statement, so a feed never exists with some of its cards missing.

const KEEP_DAYS = 7; // an undecided card stays on "today" this many days

/** The computer's own time zone (the one the app counts days in when the profile has none). */
export const LOCAL_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

/** The stored time zone if the runtime knows it, otherwise the computer's own. */
export function safeZone(tz: string | null | undefined): string {
  if (!tz) return LOCAL_ZONE;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return LOCAL_ZONE;
  }
}

/** The local date in a time zone, as YYYY-MM-DD. */
export function localDay(timezone: string | null | undefined, now = new Date()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: safeZone(timezone), year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export async function getProfile(userId: string) {
  // seeking: what the user is looking for (db/parts/70_match.sql); null until they answer
  return one<MatchProfile>(`select user_id::text, display_name, needs_sponsor, show_no_sponsor, visa_status, school, degree, major, grad_date::text,
    target_roles, target_places, seeking, locale, timezone, pref_view, resume_header, onboarding, onboarded_at::text, daily_limit
    from profiles where user_id = $1`, [userId]);
}

/** A moment the way content.was has it (app/api/facts), to be compared with the ones of the facts. */
export const stamp = (col: string) => `to_char(${col} at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
/** The facts as they are on file (app/api/facts changes them). For a few days an edit moved the quote to quote_before on file: it is the
 *  quote again here, and asCorrected takes out of it what the user corrected, beside the other facts read from it too. */
const FACTS_ON_FILE = `select id::int, kind, section, source_turn::int, confirmed,
    to_char(created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at, to_char(updated_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as updated_at,
    case when content ? 'quote_before' then (content - 'quote_before') || jsonb_build_object('quote', coalesce(content->'quote', content->'quote_before')) else content end as content
  from facts where user_id = $1 order by id`;
export const factsOnFile = (userId: string) => q<Fact>(FACTS_ON_FILE, [userId]);
/** The facts as everything that prints, checks or shows them has to have them: what the user corrected counts nowhere any more. */
export const getFacts = async (userId: string) => asCorrected(await factsOnFile(userId));

export type FeedResult = { feedId: number | null; n: number; day: string; existed: boolean; skipped?: string };

/** Make today's feed for one user, unless it exists. */
export async function makeFeed(userId: string, opts: { now?: Date } = {}): Promise<FeedResult> {
  const now = opts.now ?? new Date();
  const p = await getProfile(userId);
  if (!p) return { feedId: null, n: 0, day: "", existed: false, skipped: "no_profile" };
  const day = localDay(p.timezone, now);
  if (!p.onboarded_at) return { feedId: null, n: 0, day, existed: false, skipped: "not_onboarded" };
  const had = await one<{ id: number; n: number }>("select id::int, n from feeds where user_id = $1 and day = $2", [userId, day]);
  if (had) return { feedId: had.id, n: had.n, day, existed: true };

  const facts = await getFacts(userId);
  const me = meOf(p, facts, now);
  const skills = me.skills;
  const [fb, pool] = await Promise.all([feedbackOf(userId), candidates(p, me, now)]);
  const scored = pool.filter((j) => !fb.companies.has(j.company)).map((j) => score(j, p, me, fb, now));
  const picks = pickFeed(scored, now, feedSize(p.daily_limit));

  const expires = localDay(p.timezone, new Date(now.getTime() + KEEP_DAYS * 86400000));
  const rows = picks.map((s, i) => ({
    job_key: s.job.job_key, rank: i + 1,
    // no skills on file: the skill part of the score is unknown, so the card says so instead of showing a number (PRD F8)
    score: skills.size ? s.score : null,
    score_parts: skills.size ? s.parts : { ...s.parts, insufficient: true },
    reason: s.reason,
  }));
  // one statement: the feed row and its cards exist together or not at all. If another call made the feed a moment
  // ago, "f" is empty and no card is written.
  const made = await one<{ id: number | null; cards: number }>(
    `with f as (
       insert into feeds (user_id, day, n) values ($1::uuid, $2::date, $3)
       on conflict (user_id, day) do nothing returning id),
     c as (
       insert into cards (user_id, job_key, feed_id, source, rank, score, score_parts, reason, expires_on)
       select $1::uuid, x.job_key, f.id, 'feed', x.rank, x.score, x.score_parts, x.reason, $4::date
         from f cross join jsonb_to_recordset($5::jsonb) as x(job_key text, rank integer, score integer, score_parts jsonb, reason jsonb)
       on conflict (user_id, job_key) do nothing returning 1)
     select (select id::int from f) as id, (select count(*)::int from c) as cards`,
    [userId, day, rows.length, expires, json(rows)]);
  if (!made?.id) return { feedId: null, n: 0, day, existed: true }; // another call made it a moment ago
  // a job the user added by hand in the same second is already a card: keep the count true
  if (made.cards !== rows.length) await q("update feeds set n = $3 where id = $1 and user_id = $2", [made.id, userId, made.cards]);
  return { feedId: made.id, n: made.cards, day, existed: false };
}

/**
 * After real jobs came in (an import): swap the undecided sample cards of today's feed for real picks. Cards the user
 * already acted on stay; a feed with no sample card is not touched. Never throws (the import itself already worked).
 */
export async function replaceSampleFeeds(opts: { now?: Date } = {}): Promise<{ removed: number; added: number }> {
  const total = { removed: 0, added: 0 };
  try {
    const now = opts.now ?? new Date();
    const users = await q<{ user_id: string }>("select user_id::text from profiles where onboarded_at is not null");
    for (const u of users) {
      const p = await getProfile(u.user_id);
      if (!p) continue;
      const day = localDay(p.timezone, now);
      const r = await replaceSampleCards({ query: (sql, params) => q(sql, params) }, {
        userId: u.user_id, day, size: feedSize(p.daily_limit),
        expires: localDay(p.timezone, new Date(now.getTime() + KEEP_DAYS * 86400000)),
        pickFn: async (need) => {
          const me = meOf(p, await getFacts(u.user_id), now);
          const [fb, pool] = await Promise.all([feedbackOf(u.user_id), candidates(p, me, now)]);
          const picks = pickFeed(pool.filter((j) => !fb.companies.has(j.company)).map((j) => score(j, p, me, fb, now)), now, need);
          return picks.map((s) => ({
            job_key: s.job.job_key, score: me.skills.size ? s.score : null,
            score_parts: me.skills.size ? s.parts : { ...s.parts, insufficient: true }, reason: s.reason,
          }));
        },
      });
      total.removed += r.removed; total.added += r.added;
    }
  } catch (e) {
    console.error("[open-jobhunt] could not replace the sample cards", e);
  }
  return total;
}
