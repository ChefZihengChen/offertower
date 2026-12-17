import { FUNCTION, SPONSOR_ORDER } from "./labels";
import type { Scored } from "./match";

// The job library, the pure part (no database, no clock unless one is passed): what the address says, the order, the
// snapshot that keeps the order still while the user pages, and the page arithmetic. lib/library.ts does the reading.
//
// What the library is: every open job in the United States that fits what the user is looking for, best match first.
// "Fits" has two readings, and the address says which (`view`):
//   mine  the profile's own conditions (direction, places, kind of job, level, sponsorship). A filter the user filled
//         in replaces the profile's condition of the same kind ("place=NY" replaces the places of the profile).
//   all   the whole pool, only what the user typed and chose; the level defaults to "intern and entry level" like the
//         old search page, "all levels" lifts that too. This is the "no conditions" list (30,000 jobs and more).
// With nothing filled in the view is mine; as soon as a search word or a filter is filled in it is all, unless the
// address says view=mine ("search inside my conditions").

export const PAGE_SIZE = 30;
/** Longest texts read from the address (the search page's own limits). */
export const LIMITS = { q: 80, company: 80, place: 60 } as const;
/** The most pages the address may name: with 30 a page this is far past the size of the pool. */
export const MAX_PAGE = 5000;

export type LibrarySort = "match" | "new";
export type LibraryView = "mine" | "all";
export type LibraryFilters = {
  q: string;                // job keyword (title); Chinese or English, lib/vocab.ts searchPlan reads both
  company: string;          // company name
  place: string;            // "NY", "remote", a region id, "Chicago, IL"; a typed text the page resolves first
  sponsor: string;          // "" | "ok" | "opt" | a key of SPONSOR_ORDER
  fn: string;               // "" | a key of FUNCTION
  level: "" | "all";        // "" = intern and entry level, "all" = every level
  view: "" | LibraryView;   // "" = automatic (see above)
};
export type LibraryQuery = { filters: LibraryFilters; sort: LibrarySort; page: number };

export const NO_FILTERS: LibraryFilters = { q: "", company: "", place: "", sponsor: "", fn: "", level: "", view: "" };

type Raw = URLSearchParams | Record<string, string | string[] | undefined>;
const first = (raw: Raw, k: string) => {
  const v = raw instanceof URLSearchParams ? raw.get(k) : raw[k];
  return typeof v === "string" ? v : Array.isArray(v) && typeof v[0] === "string" ? v[0] : "";
};
// no control characters (a newline in an address is never a search word), spaces folded, then cut at the limit
const text = (s: string, max: number) => s.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
const SPONSORS = new Set(["ok", "opt", ...SPONSOR_ORDER]);

/** What the address says, with everything outside its set of values put back to the default. `p` is 0-based, as the
 *  old search page's was, so old links keep working. */
export function readLibraryQuery(raw: Raw): LibraryQuery {
  const sponsor = first(raw, "sponsor"), fn = first(raw, "fn"), level = first(raw, "level"), view = first(raw, "view"), sort = first(raw, "sort");
  const p = Number(first(raw, "p"));
  return {
    filters: {
      q: text(first(raw, "q"), LIMITS.q),
      company: text(first(raw, "company"), LIMITS.company),
      place: text(first(raw, "place"), LIMITS.place),
      sponsor: SPONSORS.has(sponsor) ? sponsor : "",
      fn: Object.hasOwn(FUNCTION, fn) ? fn : "",
      level: level === "all" ? "all" : "",
      // "mine" is the only value that is kept as it is: "all" is what a filled-in address means anyway, and is kept too
      view: view === "mine" || view === "all" ? view : "",
    },
    sort: sort === "new" ? "new" : "match",
    page: Number.isInteger(p) && p > 0 ? Math.min(p, MAX_PAGE) : 0,
  };
}

/** Has the user filled in a search word or a filter (the view and the sort are not filters). */
export const isFiltered = (f: LibraryFilters) => !!(f.q || f.company || f.place || f.sponsor || f.fn || f.level);

/** The view that applies: the one the address names, else mine until something is filled in. */
export const effectiveView = (f: LibraryFilters): LibraryView => (f.view || (isFiltered(f) ? "all" : "mine"));

/** The address for a query: only what differs from the default is written, in a fixed order, so the same query is
 *  always the same address (links, back and forward). `change` replaces parts of the query; a change to the filters,
 *  the sort or the view goes back to the first page. */
export function libraryQs(query: LibraryQuery, change: { filters?: Partial<LibraryFilters>; sort?: LibrarySort; page?: number } = {}) {
  const filters = { ...query.filters, ...change.filters };
  const sort = change.sort ?? query.sort;
  const page = change.page ?? (change.filters || change.sort ? 0 : query.page);
  const sp = new URLSearchParams();
  for (const k of ["q", "company", "place", "sponsor", "fn", "level"] as const) if (filters[k]) sp.set(k, filters[k]);
  if (sort !== "match") sp.set("sort", sort);
  // the view is written only when it is not what the filters alone would give
  const auto = isFiltered({ ...filters, view: "" }) ? "all" : "mine";
  if (filters.view && filters.view !== auto) sp.set("view", filters.view);
  if (page > 0) sp.set("p", String(page));
  return sp.toString();
}

// ---------------------------------------------------------------- the order

/** One job of the ordered list: all that ordering and paging need, nothing else (37,000 of these are held at a time). */
export type Entry = {
  key: string;                    // job_key
  score: number | null;           // null when the profile has no skills: the match cannot be told
  at: string;                     // the date the job is listed under, YYYY-MM-DD (posted, else first seen)
  inDir: boolean;                 // the job is in a direction the user chose (or the user chose none)
};

const byNew = (a: Entry, b: Entry) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
// score high to low, then the newer posting, then the key; the sponsorship tier no longer comes first
const byMatch = (a: Entry, b: Entry) => (b.score ?? 0) - (a.score ?? 0) || byNew(a, b);

/** The entries in the order the library shows them. `insufficient` (no skills on file, so no score): newest first,
 *  whatever the sort asked for. */
export function orderEntries(entries: Entry[], sort: LibrarySort, insufficient: boolean) {
  return [...entries].sort(sort === "new" || insufficient ? byNew : byMatch);
}

/** The job's own date for ordering: posted, else first seen. */
export const listedAt = (j: { posted?: string | null; first_seen?: string | null }) => String(j.posted ?? j.first_seen ?? "").slice(0, 10);

/**
 * The direction part of the score of a job that is NOT in a direction the user chose.
 *
 * lib/match.ts score() gives such a job 12 of the 30 direction points, because for the daily feed every candidate was
 * already in a direction (a second function counts for 12). In the library a job outside the directions is listed too
 * (a search, "no conditions"), and there the points are 0. match.ts must not change in this round, so this rebuilds the
 * number from the parts score() returns, with exactly its formula (match.ts, "const base = Math.round(...)").
 *
 * WHEN match.ts CAN BE CHANGED, in lib/match.ts:
 *   score(job, p, me, fb, today = new Date(), opts: { inDirection?: boolean } = {})
 *   const role = !targets.length ? 15 : job.function && targets.includes(job.function) ? 30 : opts.inDirection === false ? 0 : 12;
 * then library.ts passes { inDirection } and this function goes away (its test in scripts/library-core.test.mjs says so).
 */
export function withDirection(s: Scored, inDirection: boolean): Scored {
  if (inDirection || s.parts.role === 0 || s.parts.role === 30 || s.parts.role === 15) return s;
  const p = { ...s.parts, role: 0 };
  const base = Math.round(Math.max(0, Math.min(100, p.role + p.skills + p.level + p.place + p.major - p.penalty)));
  return { ...s, base, score: Math.max(0, base - p.age), parts: p };
}

// ---------------------------------------------------------------- paging

export type Paged<T> = { items: T[]; total: number; page: number; from: number; to: number; more: boolean };

/** One page of the ordered list without the jobs in `hidden` (a job the user just said "not for me" to: it leaves the
 *  list, the others keep their places). `page` past the end is the last page. from/to are 1-based, "jobs a-b"; both
 *  0 when the list is empty. */
export function pageOf<T extends { key: string }>(order: T[], hidden: ReadonlySet<string>, page: number, size = PAGE_SIZE): Paged<T> {
  const visible = hidden.size ? order.filter((e) => !hidden.has(e.key)) : order;
  const total = visible.length;
  const last = Math.max(0, Math.ceil(total / size) - 1);
  const at = Math.min(Math.max(0, Math.floor(page) || 0), last);
  const items = visible.slice(at * size, at * size + size);
  return { items, total, page: at, from: items.length ? at * size + 1 : 0, to: items.length ? at * size + items.length : 0, more: at < last };
}

// ---------------------------------------------------------------- the snapshot

/**
 * Why a snapshot: the score of a job changes when the user says "not for me" (the reasons count), so an order worked out
 * again for every page would move jobs between pages while the user pages. The order is worked out once and kept; the
 * next page is cut from the kept order. It is worked out again (a new snapshot) when:
 *   - the key changes: another user, another search or filter, another sort, another day (the age points), another
 *     profile (any field matching reads, or the skills the facts name), or another library (jobs.updated_at / count);
 *   - the snapshot is older than `ttlMs` since it was last used (the user left and came back), or was pushed out
 *     because more than `max` snapshots are kept (`perUser` of them for one user);
 *   - the caller asks for a fresh one (the user opened the library again, or pressed "sort again").
 * What does NOT change it: "not for me" and its reasons (until one of the above), saving or tailoring a job. A job
 * the user said "not for me" to leaves the list at once (pageOf `hidden`), and comes back where it was on undo.
 */
export type SnapshotKeyParts = {
  userId: string;
  filters: LibraryFilters;
  sort: LibrarySort;
  profile: unknown;          // the profile fields matching reads, as plain values
  skills: string[];          // the skills the facts name
  years: number;             // the years of work the facts add up to
  library: string;           // the job table's version: row count and latest updated_at
  day: string;               // today, YYYY-MM-DD, on this computer
};

/** A text that is the same exactly when two keys are the same. The view is written as it applies, so that "" and the
 *  view it stands for are one snapshot. */
export function snapshotKey(k: SnapshotKeyParts) {
  const f = k.filters;
  return JSON.stringify([k.userId, [f.q, f.company, f.place, f.sponsor, f.fn, f.level, effectiveView(f)], k.sort, k.profile, [...k.skills].sort(), k.years, k.library, k.day]);
}

type Held<T> = { userId: string; value: T; used: number };

/** A small least-recently-used cache with an idle time limit. The clock is passed in (tests). */
export class SnapshotCache<T> {
  private held = new Map<string, Held<T>>();
  private o: { max: number; perUser: number; ttlMs: number };
  constructor(o: { max: number; perUser: number; ttlMs: number } = { max: 8, perUser: 3, ttlMs: 20 * 60_000 }) { this.o = o; }
  get size() { return this.held.size; }
  private expire(now: number) {
    for (const [k, h] of this.held) if (now - h.used > this.o.ttlMs) this.held.delete(k);
  }
  get(key: string, now = Date.now()): T | undefined {
    this.expire(now);
    const h = this.held.get(key);
    if (!h) return undefined;
    h.used = now;
    return h.value;
  }
  set(userId: string, key: string, value: T, now = Date.now()) {
    this.expire(now);
    this.held.set(key, { userId, value, used: now });
    const oldest = (filter: (h: Held<T>) => boolean) => [...this.held].filter(([, h]) => filter(h)).sort((a, b) => a[1].used - b[1].used)[0]?.[0];
    while ([...this.held.values()].filter((h) => h.userId === userId).length > this.o.perUser) this.held.delete(oldest((h) => h.userId === userId)!);
    while (this.held.size > this.o.max) this.held.delete(oldest(() => true)!);
  }
  /** Forget what is kept for one user (a profile saved elsewhere), or everything. */
  drop(userId?: string) {
    for (const [k, h] of this.held) if (!userId || h.userId === userId) this.held.delete(k);
  }
}
