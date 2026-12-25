import "server-only";
import { one, q } from "./db";
import { getFacts } from "./feed";
import { whyNot } from "./labels";
import { companyKey } from "./company-names";
import {
  CITIZENS_SQL, companyMatch, IN_US_SQL, JOB_COLS_J, meOf, OVER_LEVEL_SQL, searchGroupSql, SPONSOR_KEY_SQL, TITLE_OVER_SQL, score, feedbackOf,
} from "./match";
import type { CompanyMatch, Feedback, MatchJob, MatchProfile, Me } from "./match";
import { isRegion, regionWhere } from "./place-region-core.mjs";
import { readPlaceText } from "./place-input-core.mjs";
import { searchPlan } from "./vocab";
import {
  isLimited, isOldPosting, listedAt, NO_FILTERS, NO_LIMITS, orderEntries, pageOf, PAGE_SIZE, placeParts, SnapshotCache, snapshotKey,
} from "./library-core";
import type { Entry, LibraryFilters, LibrarySort, LibraryViewName } from "./library-core";

// The job library (docs/specs/岗位库和设置页.md): every open US job, best match first, cut by the user's own conditions,
// one page at a time. The conditions are the profile's unless the user changed one (library-core.ts says how).
//
// How it is fast (scripts/library-perf.test.mjs measures it on 40,000 jobs):
//   1. ONE query reads the jobs that fit, as narrow rows (only the columns scoring reads, the sponsor record cut to the
//      one field scoring uses, the posting text never), packed by Postgres into one JSON text: the embedded database
//      pays for every row and column it hands over one by one, and one text is read about a third quicker.
//   2. match.ts score() is run on all of them (about 0.1 s for 37,000; a job outside the user's directions gets only the
//      direction points of a near direction, or none: score's `inDirection` option), then ordered by the raw score. That is the snapshot: keys, scores and dates only, a few MB.
//   3. A page is cut from the snapshot, and only its 30 jobs are read in full and scored again with the very same
//      function, which also gives their reasons. Turning a page therefore costs one small query.
// The score in the snapshot and the score on the page come from one function on the same job, one with a cut-down row:
// scripts/library.test.mjs compares them for every job.

/** A job of the library as the page gets it: the job, the score and what the user did with it. */
export type LibraryRow = MatchJob & {
  score: number | null;            // null: no skills on file (or no profile), the match cannot be told
  score_parts: Record<string, unknown>;
  reason: { zh: string; en: string };
  insufficient: boolean;
  decision: string | null;         // the user's card: pending | want | skip; null when there is none
  cardId: number | null;
  prep: string | null;             // the card's materials: none | running | ready | failed
  applied_at: string | null;
  skip_reasons: string[];          // why the user said "not for me" (direction | location | too_senior | sponsorship | company); [] unless view "skipped"
  decided_at: string | null;       // when they said it (view "skipped" only)
};

export type LibraryResult = {
  rows: LibraryRow[];
  total: number;                   // jobs in the list now (the user's "not for me" ones are not counted); in view "skipped": the skipped jobs
  more: boolean;                   // there is a next page
  from: number;                    // "jobs from-to", 1-based among the jobs now in the list (library-core pageOf); 0 when this page is empty
  to: number;
  pages: number;                   // pages of the snapshot's full order (view "skipped": of its own list); at least 1
  blank: boolean;                  // this page is empty only because all its jobs are "not for me" now: say "nothing left on this page", not "none found"
  page: number;                    // the page shown (0-based): the last one when the address named one past the end
  snapshot: { id: string; builtAt: number; cached: boolean };   // id "" in view "skipped" (it has no snapshot)
  insufficient: boolean;           // no skills on file or no profile: no scores, newest first
  skippedTotal: number;            // how many open jobs the user said "not for me" to (the number for the "not for me" link)
  elsewhere: number | null;        // with the same search word and company and all four conditions lifted: how many jobs (null when not worked out:
                                   // only when the list is empty or a word or company is filled in, and a condition is still on)
  view: LibraryViewName;
};

// ---------------------------------------------------------------- the filters as SQL

/** A SQL condition list on the alias "j" with its bound values: every `$n` in `where` is `params[n - 1]`, and no
 *  parameter is left unused (Postgres cannot type one). */
export type SqlWhere = { where: string[]; params: unknown[] };

// This is the same set of rules as the old search page's query (lib/match.ts searchQuery, kept as the oracle of
// scripts/library.test.mjs), built from the same exported pieces of match.ts. `co` is what companyMatch made of the company box
// text (the caller reads it once per page; it is only needed when the company box is filled).
//
// `p` is null for a user with no profile: then nothing of "the profile's" applies (all four are lifted).
export function filterWhere(f: LibraryFilters, p: MatchProfile | null, seeking: string, co?: CompanyMatch): SqlWhere {
  const where = ["j.status = 'open'", IN_US_SQL];
  const params: unknown[] = [];
  const arg = (v: unknown) => `$${params.push(v)}`;

  // search words and company: a layer on top, they lift nothing
  for (const g of searchPlan(f.q)) where.push(searchGroupSql(g, arg));
  // the company box: only the names companyMatch found, by exact spelling; none found is no job (never "no condition"). A text with
  // no letter or digit in it ("%", "-") counts as not filled.
  if (companyKey(f.company)) where.push(co?.all.length ? `j.company = any(${arg(co.all)}::text[])` : "false");

  // place: "any" none; the places the user chose (a job in any one of them); else the profile's
  const chosen = placeParts(f.place);
  if (chosen.length && chosen[0] !== "any" && !chosen.some((x) => readPlaceText(x).kind === "any")) {
    const placeSql = (x: string) => {
      const read = readPlaceText(x), v = read.value;
      if (read.kind === "remote") return "j.workplace = 'remote'";
      if (read.kind === "region" && isRegion(v)) return regionWhere(v, "j", arg);
      if (read.kind === "city") return `j.cities @> array[${arg(v)}]::text[]`;
      if (read.kind === "state") return `j.states && array[${arg(v)}]::text[]`;
      return "false";                      // a text the page could not turn into a place finds nothing, not everything
    };
    const all = chosen.map(placeSql);
    where.push(all.length === 1 ? all[0] : `(${all.map((w) => `(${w})`).join(" or ")})`);
  } else if (!f.place && p) {
    const places = p.target_places ?? [];
    if (places.length && !places.includes("anywhere")) {
      where.push(`(j.states && ${arg(places.filter((s) => s.length === 2))}::text[] or (${arg(places.includes("remote"))}::boolean and j.workplace = 'remote'))`);
    }
  }

  // sponsorship: "any" none; a value the user chose; else (the user needs it) no job closed to them
  if (f.sponsor === "ok") where.push(`coalesce(${SPONSOR_KEY_SQL}, '') not in ('jd_no', 'citizens_only')`);
  else if (f.sponsor === "opt") where.push(`coalesce((j.sponsor_detail->>'opt')::boolean, false) and not ${CITIZENS_SQL}`);
  else if (f.sponsor && f.sponsor !== "any") where.push(`${SPONSOR_KEY_SQL} = ${arg(f.sponsor)}`);
  else if (!f.sponsor && p?.needs_sponsor === true) {
    where.push(`not ${CITIZENS_SQL}`);
    if (p.show_no_sponsor !== true) where.push("coalesce(j.sponsor_status, '') <> 'jd_no'");
  }

  // direction: "any" none; a value the user chose; else the profile's, the job's second function counting
  const targets = p?.target_roles ?? [];
  if (f.fn && f.fn !== "any") where.push(`j.function = ${arg(f.fn)}`);
  else if (!f.fn && targets.length) { const t = arg(targets); where.push(`(j.function = any(${t}::text[]) or j.function_also && ${t}::text[])`); }

  // kind of job and level: "all" none; else the profile's (the calendar and degree rules run on the rows, in JS)
  if (!f.level && p) {
    where.push("j.jd_text is not null and j.jd_text <> ''");     // a job without text cannot be tailored to (a length check: it does not read the text)
    const s = arg(seeking);
    where.push(`(${s}::text = 'both' or (${s}::text = 'internship') = (coalesce(j.employment_type, '') = 'internship'))`);
    // a PhD profile keeps the jobs that pay like an experienced hire (match.ts candidates)
    where.push(p.degree === "phd" ? `not ${TITLE_OVER_SQL}` : `coalesce(${OVER_LEVEL_SQL}, false) = false`);
    where.push("(j.seniority is null or j.seniority not in ('mid', 'senior'))", "(j.exp_min is null or j.exp_min <= 2)");
  }
  return { where, params };
}

// ---------------------------------------------------------------- the snapshot

type Snapshot = {
  id: string; builtAt: number;
  order: Entry[];                  // the whole list in order, skipped jobs included (they are hidden on reading)
  p: MatchProfile; me: Me; fb: Feedback; today: Date;
  insufficient: boolean;
  key: string;
  elsewhere?: Promise<number>;     // worked out the first time a page needs it
};

const g = globalThis as unknown as { __librarySnaps?: SnapshotCache<Promise<Snapshot>> };
const cache = (g.__librarySnaps ??= new SnapshotCache<Promise<Snapshot>>());
/** For tests, and after something outside this file changed what the list is made of. */
export const forgetLibrary = (userId?: string) => cache.drop(userId);

const PROFILE_COLS = `user_id::text, needs_sponsor, show_no_sponsor, degree, major, grad_date::text, target_roles, target_places, seeking, timezone`;
const NO_PROFILE = { user_id: "", needs_sponsor: null, degree: null, major: null, grad_date: null, target_roles: [], target_places: [] } as unknown as MatchProfile;

type Narrow = MatchJob & { in_dir: boolean };

/** "Only jobs I haven't handled" (filter `todo`): no card of the user's is saved, being tailored or ready, applied to, or marked
 *  "not for me". `u` is the SQL for the user id (a bound parameter). A card the user only opened (pending, no materials) does not count. */
const notHandled = (u: string) => `not exists (select 1 from cards c where c.user_id = ${u}::uuid and c.job_key = j.job_key
    and (c.decision in ('saved', 'want', 'skip') or c.prep <> 'none' or c.applied_at is not null))`;

async function build(userId: string, f: LibraryFilters, sort: LibrarySort, p: MatchProfile | null, me: Me, today: Date, id: string, key: string, co?: CompanyMatch): Promise<Snapshot> {
  const prof = p ?? NO_PROFILE;
  const fb = await feedbackOf(userId);
  const { where, params } = filterWhere(f, p, me.seeker.seeking, co);
  if (f.todo) where.push(notHandled(`$${params.push(userId)}`));
  const targets = prof.target_roles ?? [];
  const t = `$${params.push(targets)}`;
  // coalesce: a job with no direction read is not in the user's (without it the answer is null, which scoring took for "in")
  const inDir = `coalesce(cardinality(${t}::text[]) = 0 or j.function = any(${t}::text[]) or j.function_also && ${t}::text[], false)`;
  // the columns the calendar and level rules read, only when those rules apply
  const rules = !f.level && !!p;
  const cols = `j.job_key, j.function, j.skills, j.skills_preferred, j.employment_type, j.seniority, j.exp_min, j.states, j.workplace, j.majors,
    j.sponsor_status, jsonb_build_object('match', j.sponsor_detail->'match') as sponsor_detail, j.clearance, j.citizenship_only, j.ugrad_only,
    j.posted::text as posted, j.first_seen::text as first_seen, j.source, ${inDir} as in_dir, j.company
    ${rules ? ", j.title, j.start_date, j.grad_window, j.degree_min, j.salary_min, j.salary_period" : ""}`;
  const [{ j }] = await q<{ j: string }>(
    `select coalesce(json_agg(r), '[]'::json)::text as j from (select ${cols} from jobs j where ${where.join(" and ")}) r`, params);
  let jobs = JSON.parse(j) as Narrow[];
  if (rules) jobs = jobs.filter((x) => !whyNot(x, me.seeker, today));
  // "not this company": a company the user turned down is not in their list, unless they typed a company name
  if (!f.company && fb.companies.size) jobs = jobs.filter((x) => !fb.companies.has(x.company));
  const insufficient = !p || me.skills.size === 0;
  // the company box: the companies whose name IS the text come first, when others only contain it (companyMatch)
  const lead = co && co.first.length > 0 && co.first.length < co.all.length ? new Set(co.first) : null;
  const order = orderEntries(jobs.map((x): Entry => {
    const s = score(x, prof, me, fb, today, { inDirection: x.in_dir });
    // ordered by the raw score (the shown one is only its curve, and two raws can round to one shown score)
    return { key: x.job_key, score: insufficient ? null : s.raw, at: listedAt(x), inDir: x.in_dir, ...(isOldPosting(x.posted, today) ? { old: true } : {}), ...(lead?.has(x.company) ? { lead: true } : {}) };
  }), sort, insufficient);
  return { id, builtAt: Date.now(), order, p: prof, me, fb, today, insufficient, key };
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

/** The open jobs the user said "not for me" to. */
async function skippedCount(userId: string) {
  const r = await one<{ n: number }>(
    `select count(*)::int as n from cards c join jobs j on j.job_key = c.job_key where c.user_id = $1 and c.decision = 'skip' and j.status = 'open'`, [userId]);
  return r?.n ?? 0;
}

type Read = MatchJob & { function_also?: string[]; card_id: number | null; decision: string | null; prep: string | null; applied_at: string | null; skip_reasons?: string[]; decided_at?: string | null };

/** How many jobs the same search word and company find with all four conditions lifted, not counting the ones turned down. */
async function elsewhereCount(userId: string, f: LibraryFilters, p: MatchProfile | null, seeking: string, co?: CompanyMatch) {
  const { where, params } = filterWhere({ ...f, ...NO_LIMITS }, p, seeking, co);
  const u = `$${params.push(userId)}`;
  if (f.todo) where.push(notHandled(u));
  const r = await one<{ n: number }>(
    `select count(*)::int as n from jobs j where ${where.join(" and ")}
        and not exists (select 1 from cards c where c.user_id = ${u}::uuid and c.job_key = j.job_key and c.decision = 'skip')`, params);
  return r?.n ?? 0;
}

/**
 * One page of the library for a user.
 *   filters   what the address said (library-core readLibraryQuery); missing parts are empty
 *   view      "list" (default), or "skipped": the jobs they said "not for me" to, latest first, with their reasons (the
 *             filters and the sort are not used there; the rows are scored as in the list)
 *   fresh     work the order out again even when a snapshot is kept (the address had no snapshot id: library-core libraryQs)
 *   snapshot  the id the address carried: that snapshot is used if it is still kept and still fits (same conditions,
 *             same profile, same job table, same day), otherwise a new one is built
 *   now       the clock (tests)
 * Jobs the user said "not for me" to are not in the list's `rows` or `total`; saved and applied ones are, with their card.
 * A user with no profile gets every open job, newest first, no scores.
 */
export async function libraryPage(o: {
  userId: string; filters?: Partial<LibraryFilters>; sort?: LibrarySort; page?: number; size?: number; view?: LibraryViewName;
  fresh?: boolean; snapshot?: string; now?: Date;
}): Promise<LibraryResult> {
  const f: LibraryFilters = { ...NO_FILTERS, ...o.filters };
  // a company text with no letter or digit in it ("%", "-") is not filled in: searched as if empty
  if (!companyKey(f.company)) f.company = "";
  const co = f.company ? await companyMatch(f.company) : undefined;
  const sort = o.sort ?? "match", size = o.size ?? PAGE_SIZE, now = o.now ?? new Date(), view = o.view ?? "list";
  const p = (await one<MatchProfile>(`select ${PROFILE_COLS} from profiles where user_id = $1`, [o.userId])) ?? null;
  // the facts as everything that shows or checks them reads them (lib/feed.ts getFacts)
  const facts = await getFacts(o.userId);
  const me = meOf(p ?? NO_PROFILE, facts, now);
  const insufficient = !p || me.skills.size === 0;
  const skippedTotal = await skippedCount(o.userId);

  if (view === "skipped") return skippedPage(o.userId, p, me, now, o.page ?? 0, size, skippedTotal, insufficient);

  // the day on this computer (the age points change with it), the profile fields matching reads, the facts' skills
  const day = dayOf(p?.timezone, now);
  const key = snapshotKey({
    userId: o.userId, filters: f, sort, day, library: await libraryVersion(), skills: [...me.skills], years: me.seeker.years,
    profile: p ? [p.needs_sponsor, p.show_no_sponsor, p.degree, p.major, p.grad_date, p.target_roles, p.target_places, me.seeker.seeking] : null,
  });
  const pinned = o.snapshot ? cache.find(o.userId, o.snapshot) : undefined;
  let held = pinned && pinned.key === key ? pinned.value : o.fresh ? undefined : cache.get(key);
  const cached = !!held;
  if (!held) {
    // the promise is kept, so two requests at once for the same list build it once; a failed build is not kept
    const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    held = build(o.userId, f, sort, p, me, now, id, key, co);
    cache.set(o.userId, key, held, Date.now(), id);
    held.catch(() => cache.drop(o.userId));
  }
  const snap = await held;

  // jobs the user turned down since: out of the list at once (the order of the others stays)
  const skipped = new Set((await q<{ job_key: string }>("select job_key from cards where user_id = $1 and decision = 'skip' and job_key is not null", [o.userId])).map((r) => r.job_key));
  const pg = pageOf(snap.order, skipped, o.page ?? 0, size);

  const read = pg.items.length
    ? await q<Read>(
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
    const s = score(job, snap.p, snap.me, snap.fb, snap.today, { inDirection: e.inDir });
    rows.push({ ...job, score: snap.insufficient ? null : s.score, score_parts: snap.insufficient ? { ...s.parts, insufficient: true } : s.parts,
      reason: s.reason, insufficient: snap.insufficient, decision, cardId: card_id, prep, applied_at, skip_reasons: [], decided_at: null });
  }

  // "outside your conditions there are N": only when the list is empty or the user searched, and a condition is still on
  let elsewhere: number | null = null;
  if ((pg.total === 0 || f.q || f.company) && isLimited(f) && p) {
    snap.elsewhere ??= elsewhereCount(o.userId, f, p, me.seeker.seeking, co);
    elsewhere = await snap.elsewhere;
  }
  return { rows, total: pg.total, more: pg.more, from: pg.from, to: pg.to, blank: pg.blank, pages: pg.pages, page: pg.page,
    snapshot: { id: snap.id, builtAt: snap.builtAt, cached }, insufficient: snap.insufficient, skippedTotal, elsewhere, view };
}

/** The "not for me" list: the user's skipped jobs that are still open, the latest first. */
async function skippedPage(userId: string, p: MatchProfile | null, me: Me, now: Date, page: number, size: number, total: number, insufficient: boolean): Promise<LibraryResult> {
  const last = Math.max(0, Math.ceil(total / size) - 1);
  const at = Math.min(Math.max(0, Math.floor(page) || 0), last);
  const read = total
    ? await q<Read>(
      `select ${JOB_COLS_J}, j.function_also, c.id::int as card_id, c.decision, c.prep, c.applied_at::text as applied_at, c.skip_reasons, c.decided_at::text as decided_at
         from cards c join jobs j on j.job_key = c.job_key
        where c.user_id = $1 and c.decision = 'skip' and j.status = 'open'
        order by c.decided_at desc nulls last, c.id desc limit ${Number(size)} offset ${at * size}`, [userId])
    : [];
  const prof = p ?? NO_PROFILE, fb = await feedbackOf(userId), targets = prof.target_roles ?? [];
  const rows: LibraryRow[] = read.map((r) => {
    const { card_id, decision, prep, applied_at, skip_reasons, decided_at, function_also, ...job } = r;
    const inDir = !targets.length || (!!job.function && targets.includes(job.function)) || (function_also ?? []).some((x) => targets.includes(x));
    const s = score(job, prof, me, fb, now, { inDirection: inDir });
    return { ...job, score: insufficient ? null : s.score, score_parts: insufficient ? { ...s.parts, insufficient: true } : s.parts,
      reason: s.reason, insufficient, decision, cardId: card_id, prep, applied_at, skip_reasons: skip_reasons ?? [], decided_at: decided_at ?? null };
  });
  const from = rows.length ? at * size + 1 : 0;
  return { rows, total, more: at < last, from, to: rows.length ? at * size + rows.length : 0, blank: false, pages: last + 1, page: at,
    snapshot: { id: "", builtAt: 0, cached: false }, insufficient, skippedTotal: total, elsewhere: null, view: "skipped" };
}
