import "server-only";
import { one, q } from "./db";
import { whyNot } from "./labels";
import {
  CITIZENS_SQL, IN_US_SQL, JOB_COLS_J, meOf, OVER_LEVEL_SQL, searchGroupSql, SPONSOR_KEY_SQL, STARTER_SQL, TITLE_OVER_SQL, score, feedbackOf,
} from "./match";
import type { Feedback, MatchJob, MatchProfile, Me } from "./match";
import type { Fact } from "./types";
import { isRegion, regionWhere } from "./place-region-core.mjs";
import { readPlaceText } from "./place-input-core.mjs";
import { searchPlan } from "./vocab";
import {
  effectiveView, listedAt, NO_FILTERS, orderEntries, pageOf, PAGE_SIZE, SnapshotCache, snapshotKey, withDirection,
} from "./library-core";
import type { Entry, LibraryFilters, LibrarySort } from "./library-core";

// The job library (docs/specs/岗位库和设置页.md): every open US job that fits the user, best match first, one page at a time.
//
// How it is fast (scripts/library-perf.test.mjs measures it on 40,000 jobs):
//   1. ONE query reads the jobs that fit, as narrow rows (only the columns scoring reads, the sponsor record cut to the
//      one field scoring uses, the posting text never), packed by Postgres into one JSON text: the embedded database
//      pays for every row and column it hands over one by one, and one text is read about a third quicker.
//   2. match.ts score() is run on all of them (about 0.1 s for 37,000), the direction part corrected (library-core
//      withDirection), then ordered. That is the snapshot: keys, scores and dates only, a few MB.
//   3. A page is cut from the snapshot, and only its 30 jobs are read in full and scored again with the very same
//      function, which also gives their reasons. Turning a page therefore costs one small query.
// The score in the snapshot and the score on the page come from one function on the same job, one with a cut-down row:
// scripts/library.test.mjs compares them for every job.

/** A job of the library as the page gets it: the job, the score and what the user did with it. */
export type LibraryRow = MatchJob & {
  score: number | null;            // null: no skills on file, the match cannot be told
  score_parts: Record<string, unknown>;
  reason: { zh: string; en: string };
  insufficient: boolean;
  decision: string | null;         // the user's card: pending | want | skip; null when there is none
  cardId: number | null;
  prep: string | null;             // the card's materials: none | running | ready | failed
  applied_at: string | null;
};

export type LibraryResult = {
  rows: LibraryRow[];
  total: number;                   // jobs in the list now (the user's "not for me" ones are not counted)
  more: boolean;                   // there is a next page
  from: number;                    // "jobs from-to", 1-based; 0 when there are none
  to: number;
  page: number;                    // the page shown (0-based): the last one when the address named one past the end
  snapshot: { id: string; builtAt: number; cached: boolean };
  insufficient: boolean;           // no skills on file: no scores, newest first
  view: "mine" | "all";
};

// ---------------------------------------------------------------- the filters as SQL

/** A SQL condition list on the alias "j" with its bound values: every `$n` in `where` is `params[n - 1]`, and no
 *  parameter is left unused (Postgres cannot type one). */
export type SqlWhere = { where: string[]; params: unknown[] };

// after company-search merges: lib/match.ts searchQuery is split there into `searchWhere(o, co): SqlWhere` (the `where`
// array and the values it binds, no userId in them: the page select adds the cards join itself) and the page select. Then:
//   - the keyword, company, place, sponsor, fn and level conditions below (everything in `filterWhere` down to the
//     profile's own conditions) are replaced by one call `searchWhere({ kw, company, place, sponsor, fn, level }, await companyMatch(company))`,
//     and its `where` and `params` are the start of this one (add the profile's conditions after, with the same `arg`);
//   - `SORT_DATE_SQL` replaces `coalesce(j.posted, j.first_seen)` wherever a date is read, and `listedAt` follows it.
// Until then this is a minimal local copy of the same rules, built from the same exported pieces of match.ts.
export function filterWhere(f: LibraryFilters, p: MatchProfile, seeking: string): SqlWhere {
  const where = ["j.status = 'open'", IN_US_SQL];
  const params: unknown[] = [];
  const arg = (v: unknown) => `$${params.push(v)}`;
  const mine = effectiveView(f) === "mine";

  // search words and company, always on top of whatever else holds
  for (const g of searchPlan(f.q)) where.push(searchGroupSql(g, arg));
  // after company-search merges: `j.company = any(${arg(co.all)}::text[])` from companyMatch(f.company); none found is "false"
  if (f.company) where.push(`j.company ilike ${arg(`%${f.company.replace(/[%_\\]/g, "\\$&")}%`)}`);

  // place: the one the user chose, else (mine) the profile's
  const read = readPlaceText(f.place);
  if (f.place && read.kind !== "any") {
    const v = read.value;
    if (read.kind === "remote") where.push("j.workplace = 'remote'");
    else if (read.kind === "region" && isRegion(v)) where.push(regionWhere(v, "j", arg));
    else if (read.kind === "city") where.push(`j.cities @> array[${arg(v)}]::text[]`);
    else if (read.kind === "state") where.push(`j.states && array[${arg(v)}]::text[]`);
    else where.push("false");                      // a text the page could not turn into a place finds nothing, not everything
  } else if (mine) {
    const places = p.target_places ?? [];
    if (places.length && !places.includes("anywhere")) {
      where.push(`(j.states && ${arg(places.filter((s) => s.length === 2))}::text[] or (${arg(places.includes("remote"))}::boolean and j.workplace = 'remote'))`);
    }
  }

  // sponsorship: the filter, else (mine, user needs it) no job closed to them
  if (f.sponsor === "ok") where.push(`coalesce(${SPONSOR_KEY_SQL}, '') not in ('jd_no', 'citizens_only')`);
  else if (f.sponsor === "opt") where.push(`coalesce((j.sponsor_detail->>'opt')::boolean, false) and not ${CITIZENS_SQL}`);
  else if (f.sponsor) where.push(`${SPONSOR_KEY_SQL} = ${arg(f.sponsor)}`);
  else if (mine && p.needs_sponsor === true) {
    where.push(`not ${CITIZENS_SQL}`);
    if (p.show_no_sponsor !== true) where.push("coalesce(j.sponsor_status, '') <> 'jd_no'");
  }

  // direction: the filter, else (mine) the profile's, the job's second function counting
  const targets = p.target_roles ?? [];
  if (f.fn) where.push(`j.function = ${arg(f.fn)}`);
  else if (mine && targets.length) { const t = arg(targets); where.push(`(j.function = any(${t}::text[]) or j.function_also && ${t}::text[])`); }

  // level
  if (mine) {
    where.push("j.jd_text is not null and j.jd_text <> ''");     // a job without text cannot be tailored to (a length check: it does not read the text)
    if (f.level !== "all") {
      const s = arg(seeking);
      where.push(`(${s}::text = 'both' or (${s}::text = 'internship') = (coalesce(j.employment_type, '') = 'internship'))`);
      // a PhD profile keeps the jobs that pay like an experienced hire (match.ts candidates)
      where.push(p.degree === "phd" ? `not ${TITLE_OVER_SQL}` : `coalesce(${OVER_LEVEL_SQL}, false) = false`);
      where.push("(j.seniority is null or j.seniority not in ('mid', 'senior'))", "(j.exp_min is null or j.exp_min <= 2)");
    }
  } else if (f.level !== "all") where.push(STARTER_SQL);
  return { where, params };
}

// ---------------------------------------------------------------- the snapshot

type Snapshot = {
  id: string; builtAt: number;
  order: Entry[];                  // the whole list in order, skipped jobs included (they are hidden on reading)
  p: MatchProfile; me: Me; fb: Feedback; today: Date;
  insufficient: boolean; view: "mine" | "all";
};

const g = globalThis as unknown as { __librarySnaps?: SnapshotCache<Promise<Snapshot>> };
const cache = (g.__librarySnaps ??= new SnapshotCache<Promise<Snapshot>>());
/** For tests, and after something outside this file changed what the list is made of. */
export const forgetLibrary = (userId?: string) => cache.drop(userId);

const PROFILE_COLS = `user_id::text, needs_sponsor, show_no_sponsor, degree, major, grad_date::text, target_roles, target_places, seeking, timezone`;

type Narrow = MatchJob & { in_dir: boolean };

async function build(userId: string, f: LibraryFilters, sort: LibrarySort, p: MatchProfile, me: Me, today: Date, id: string): Promise<Snapshot> {
  const view = effectiveView(f);
  const fb = await feedbackOf(userId);
  const { where, params } = filterWhere(f, p, me.seeker.seeking);
  const targets = p.target_roles ?? [];
  const t = `$${params.push(targets)}`;
  const inDir = `(cardinality(${t}::text[]) = 0 or j.function = any(${t}::text[]) or j.function_also && ${t}::text[])`;
  // the columns the calendar and level rules read, and the company (a company the user turned down is left out), only when those rules apply
  const rules = view === "mine" && f.level !== "all";
  const cols = `j.job_key, j.function, j.skills, j.skills_preferred, j.employment_type, j.seniority, j.exp_min, j.states, j.workplace, j.majors,
    j.sponsor_status, jsonb_build_object('match', j.sponsor_detail->'match') as sponsor_detail, j.clearance, j.citizenship_only,
    j.posted::text as posted, j.first_seen::text as first_seen, ${inDir} as in_dir${view === "mine" ? ", j.company" : ""}
    ${rules ? ", j.title, j.start_date, j.grad_window, j.degree_min, j.salary_min, j.salary_period" : ""}`;
  const [{ j }] = await q<{ j: string }>(
    `select coalesce(json_agg(r), '[]'::json)::text as j from (select ${cols} from jobs j where ${where.join(" and ")}) r`, params);
  let jobs = JSON.parse(j) as Narrow[];
  if (rules) jobs = jobs.filter((x) => !whyNot(x, me.seeker, today));
  // "not this company": a company the user turned down is not in their own list (as it was not in the daily picks)
  if (view === "mine" && !f.company && fb.companies.size) jobs = jobs.filter((x) => !fb.companies.has(x.company));
  const insufficient = me.skills.size === 0;
  const order = orderEntries(jobs.map((x): Entry => {
    const s = withDirection(score(x, p, me, fb, today), x.in_dir);
    return { key: x.job_key, score: insufficient ? null : s.score, at: listedAt(x), inDir: x.in_dir };
  }), sort, insufficient);
  return { id, builtAt: Date.now(), order, p, me, fb, today, insufficient, view };
}

/** The date on the user's computer clock in their time zone (feed.ts localDay, without its imports). */
function dayOf(timezone: string | null | undefined, now: Date) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: timezone || zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  } catch {
    return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  }
}

/** What changed in the job table: rows and the latest write (the importer and the refresh write updated_at). */
async function libraryVersion() {
  const r = await one<{ n: number; v: string | null }>("select count(*)::int as n, max(updated_at)::text as v from jobs");
  return `${r?.n ?? 0}/${r?.v ?? ""}`;
}

/**
 * One page of the library for a user.
 *   filters  what the address said (library-core readLibraryQuery); missing parts are empty
 *   fresh    work the order out again even when a snapshot is kept: the user opened the library anew
 *   now      the clock (tests)
 * Jobs the user said "not for me" to are not in `rows` or `total`; saved and applied ones are, with their card.
 */
export async function libraryPage(o: {
  userId: string; filters?: Partial<LibraryFilters>; sort?: LibrarySort; page?: number; size?: number; fresh?: boolean; now?: Date;
}): Promise<LibraryResult> {
  const f: LibraryFilters = { ...NO_FILTERS, ...o.filters };
  const sort = o.sort ?? "match", size = o.size ?? PAGE_SIZE, now = o.now ?? new Date();
  const p = await one<MatchProfile>(`select ${PROFILE_COLS} from profiles where user_id = $1`, [o.userId]);
  const empty = (view: "mine" | "all"): LibraryResult => ({ rows: [], total: 0, more: false, from: 0, to: 0, page: 0,
    snapshot: { id: "", builtAt: 0, cached: false }, insufficient: false, view });
  if (!p) return empty(effectiveView(f));
  const facts = await q<Pick<Fact, "kind" | "content">>("select kind, content from facts where user_id = $1 order by id", [o.userId]);
  const me = meOf(p, facts, now);

  // the day on this computer (the age points change with it), the profile fields matching reads, the facts' skills
  const day = dayOf(p.timezone, now);
  const key = snapshotKey({
    userId: o.userId, filters: f, sort, day, library: await libraryVersion(), skills: [...me.skills], years: me.seeker.years,
    profile: [p.needs_sponsor, p.show_no_sponsor, p.degree, p.major, p.grad_date, p.target_roles, p.target_places, me.seeker.seeking],
  });
  let held = o.fresh ? undefined : cache.get(key);
  const cached = !!held;
  if (!held) {
    // the promise is kept, so two requests at once for the same list build it once; a failed build is not kept
    held = build(o.userId, f, sort, p, me, now, `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`);
    cache.set(o.userId, key, held);
    held.catch(() => cache.drop(o.userId));
  }
  const snap = await held;

  // jobs the user turned down since: out of the list at once (the order of the others stays)
  const skipped = new Set((await q<{ job_key: string }>("select job_key from cards where user_id = $1 and decision = 'skip' and job_key is not null", [o.userId])).map((r) => r.job_key));
  const pg = pageOf(snap.order, skipped, o.page ?? 0, size);

  const read = pg.items.length
    ? await q<MatchJob & { card_id: number | null; decision: string | null; prep: string | null; applied_at: string | null }>(
      `select ${JOB_COLS_J}, c.id::int as card_id, c.decision, c.prep, c.applied_at::text as applied_at
         from jobs j left join cards c on c.user_id = $2 and c.job_key = j.job_key
        where j.job_key = any($1::text[]) and j.status = 'open'`, [pg.items.map((e) => e.key), o.userId])
    : [];
  const byKey = new Map(read.map((r) => [r.job_key, r]));
  const rows: LibraryRow[] = [];
  for (const e of pg.items) {
    const r = byKey.get(e.key);
    if (!r) continue;                              // taken off the list since the snapshot
    const { card_id, decision, prep, applied_at, ...job } = r;
    const s = withDirection(score(job, snap.p, snap.me, snap.fb, snap.today), e.inDir);
    rows.push({ ...job, score: snap.insufficient ? null : s.score, score_parts: snap.insufficient ? { ...s.parts, insufficient: true } : s.parts,
      reason: s.reason, insufficient: snap.insufficient, decision, cardId: card_id, prep, applied_at });
  }
  return { rows, total: pg.total, more: pg.more, from: pg.from, to: pg.to, page: pg.page,
    snapshot: { id: snap.id, builtAt: snap.builtAt, cached }, insufficient: snap.insufficient, view: snap.view };
}
