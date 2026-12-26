import "server-only";
import { companyKey, typedCompanyKeys } from "./company-names";
import { one, q } from "./db";
import {
  ageDays, agePenalty, CLEARANCE_CLOSED, directionNear, experienceYears, FEED_TOP, FUNCTION, isStale, levelOf, levelPoints, levelReason,
  OPT_TAG, optWelcome, PAY_FLOOR, PLACES, seekingOf, sponsorTier, sponsorView, STARTER_LEVELS, TITLE_INTERN, TITLE_STAFF_OK, TITLE_STARTER,
  TITLE_STRONG, TITLE_WEAK, TRUSTED_MATCH, whyNot,
} from "./labels";
import type { Seeker, Seeking } from "./labels";
import { isMotivation } from "./fact-kinds";
import type { Fact, Job, Profile } from "./types";
import { isRegion, regionWhere } from "./place-region-core.mjs";
import { majorMatch, searchPlan, skillsIn, wordsPattern } from "./vocab";
import { curveScore } from "./score-curve";
export { curveScore };
import type { SearchGroup } from "./vocab";

// Which jobs to show a user, and why (PRD "每天挑哪 10 个" and "匹配分"). Rules only: no model call, so no AI cost.
//
// Hard filters, in SQL: open and still with its text (a job without text cannot be tailored to); in the United States
// (also when the user chose "anywhere"); the kind the user is looking for (internship, full-time, or both); not mid or
// senior, by label or by title; never shown to this user before; for users who need sponsorship, not "JD says no",
// not limited to citizens or US persons and not needing a security clearance; in a function the user chose; in a place
// the user chose; and, except for PhD profiles, not a job that states no starter level while paying like a job for
// experienced people. Then, row by row (labels.ts whyNot): experience asked against experience held, the degree, and
// the calendar (an internship season that starts after the user graduates, a graduation window the user is outside).
// Score, 0-100, an estimate: role 30 + skills 30 + level 20 + place 10 + major 10, minus what the user's recent
// "not for me" reasons say, minus a few points for the age of the posting: the raw score. A job outside the user's
// directions gets part of the role points when its direction is near one of theirs (ROLE_POINTS). What every page and the
// AI see is the raw score on a gentler scale (score-curve.ts, 10 × its square root); every order goes by the raw score, so
// the curve changes none. Only jobs scoring at least MIN_SCORE (raw) before the age points count as a match: fewer than 10
// is fine, no padding.
// Order: postings older than STALE_DAYS behind all others (and never in the first FEED_TOP places); then, for users
// who need sponsorship, the sponsorship tier (JD yes or a certain record in the latest years on file, then an older
// record, then unknown); then score; then the newer posting. At most 2 jobs from one company a day.

export const MIN_SCORE = 45;
export const PER_DAY = 10;
const PER_COMPANY = 2;

// Plain column names only (a cast is fine): lib/cards.ts and lib/add.ts build their own selects from this list.
export const JOB_COLS = `job_key, company, title, url, ats, board_location, status, first_seen::text, posted::text, parse_source,
  summary, function, seniority, employment_type, workplace, states, cities, exp_min::text, exp_max::text, degree_min, majors, skills,
  skills_preferred, languages, salary_min::text, salary_max::text, salary_period, start_date, grad_window, deadline,
  sponsor_status, sponsor_quote, sponsor_detail, employer_id, clearance, citizenship_only, ugrad_only, source, source_date::text`;

/** The date a job is listed under: when it was posted, else when we first saw it. A job from outside data (source = 'stapply') with no
 *  posting date has none: it must not look new just because the data was downloaded today, so it sorts after every dated job. */
export const SORT_DATE_SQL = `(case when j.source is not null and j.posted is null then date '0001-01-01' else coalesce(j.posted, j.first_seen) end)`;

/** A job row as read with JOB_COLS: the two columns lib/types.ts does not list yet. */
export type MatchJob = Job & { cities?: string[]; clearance?: string | null; citizenship_only?: boolean | null; ugrad_only?: boolean | null };

/** Points off a job whose text says it is only for undergraduates, for a master's or PhD student (db/parts/97_degree_only.sql). */
export const UGRAD_ONLY_PENALTY = 30;
/** The profile with the answer to "what are you looking for" (db/parts/70_match.sql). */
export type MatchProfile = Profile & { seeking?: Seeking | null };

export type Feedback = {
  companies: Set<string>;                  // "not this company"
  functions: Map<string, number>;          // penalty points by function
  states: Map<string, number>;             // penalty points by state
  tooSenior: number;
  sponsorUnclear: number;
};

export type Scored = {
  job: MatchJob;
  score: number;                           // what the card shows: `raw` on the shown scale (score-curve.ts curveScore)
  raw: number;                             // the parts added up: base minus the age points. Jobs are ORDERED by this, so the
                                           // curve never changes the order (two raws can round to one shown score)
  base: number;                            // before the age points; this is what MIN_SCORE is checked against
  parts: { role: number; skills: number; level: number; place: number; major: number; penalty: number; age: number; raw: number; matched_skills: string[] };
  reason: { zh: string; en: string };
  tier: number;
  stale: boolean;
};

/** The user as the rules see them: skills named in their facts, and the answers the hard rules need. */
export type Me = { skills: Set<string>; seeker: Seeker };

/** The user's skills: names from the shared list found in what they told us (not in why they want this kind of work: a tool named there is a wish). */
export function userSkills(facts: Pick<Fact, "content">[]) {
  const text = facts.filter((f) => !isMotivation(f)).map((f) => [f.content.statement, f.content.quote, f.content.role].filter(Boolean).join(" ")).join("\n");
  return new Set(skillsIn(text));
}

export function meOf(p: MatchProfile, facts: Pick<Fact, "kind" | "content">[], today = new Date()): Me {
  return {
    skills: userSkills(facts),
    seeker: { seeking: seekingOf(p, today), degree: p.degree, grad: p.grad_date, years: experienceYears(facts, today) },
  };
}

/** "student" until three months before graduation; then "graduate" (full-time first). */
export function stageOf(p: Pick<Profile, "grad_date">, today = new Date()) {
  if (!p.grad_date) return "student";
  const g = new Date(p.grad_date);
  return g.getTime() - today.getTime() > 90 * 86400000 ? "student" : "graduate";
}

export async function feedbackOf(userId: string): Promise<Feedback> {
  const rows = await q<{ company: string; function: string | null; states: string[]; skip_reasons: string[] }>(
    `select coalesce(j.company, c.custom->>'company') as company, j.function, coalesce(j.states, '{}') as states, c.skip_reasons
       from cards c left join jobs j on j.job_key = c.job_key
      where c.user_id = $1 and c.decision = 'skip' and c.decided_at > now() - interval '30 days'`, [userId]);
  const fb: Feedback = { companies: new Set(), functions: new Map(), states: new Map(), tooSenior: 0, sponsorUnclear: 0 };
  const add = (m: Map<string, number>, k: string, n: number) => m.set(k, Math.min(30, (m.get(k) ?? 0) + n));
  for (const r of rows) {
    const why = new Set(r.skip_reasons);
    if (why.has("company")) fb.companies.add(r.company);
    if (r.function) add(fb.functions, r.function, why.has("direction") ? 10 : why.size ? 0 : 3);
    if (why.has("location")) for (const s of r.states) add(fb.states, s, 10);
    if (why.has("too_senior")) fb.tooSenior = Math.min(30, fb.tooSenior + 10);
    if (why.has("sponsorship")) fb.sponsorUnclear = Math.min(30, fb.sponsorUnclear + 10);
  }
  return fb;
}

// ---------------------------------------------------------------- the rules of labels.ts as SQL on the alias "j"
// Built from the same constants as the functions, which scripts/match.test.mjs tests; scripts/match-sql.test.mjs runs
// the SQL itself against rows.
const sqlList = (xs: string[]) => xs.map((x) => `'${x.replace(/[^a-z_]/g, "")}'`).join(", ");
/** A labels.ts title pattern as a Postgres regular expression literal (\b there is \y here). */
const pgRe = (s: string) => `'${s.replaceAll("\\b", "\\y").replaceAll("'", "''")}'`;

/** labels.ts titleOver(): the title names a level above entry. */
export const TITLE_OVER_SQL = `(j.title !~* ${pgRe(TITLE_INTERN)}
  and (regexp_replace(j.title, ${pgRe(TITLE_STAFF_OK)}, ' ', 'gi') ~* ${pgRe(TITLE_STRONG)}
       or (j.title ~* ${pgRe(TITLE_WEAK)} and j.title !~* ${pgRe(TITLE_STARTER)})))`;

/** No starter level stated and the lowest pay at the floor or above, in any of the four pay units. */
export const PAY_OVER_SQL = `(coalesce(j.employment_type, '') <> 'internship'
  and coalesce(j.seniority, 'unclear') not in (${sqlList(STARTER_LEVELS)})
  and (${Object.entries(PAY_FLOOR).map(([period, floor]) => `(j.salary_period = '${period.replace(/[^a-z]/g, "")}' and j.salary_min >= ${Number(floor)})`).join(" or ")}))`;

/** labels.ts overLevel() for a profile that is not a PhD: over by title, or over by pay. */
export const OVER_LEVEL_SQL = `(${TITLE_OVER_SQL} or coalesce(${PAY_OVER_SQL}, false))`;

/** The default "intern and entry level" set of search, and the level part of the feed's filter: not mid or senior by
 *  label, not over by title or pay, and at most 2 years asked. */
export const STARTER_SQL = `((j.seniority is null or j.seniority not in ('mid', 'senior'))
  and (j.exp_min is null or j.exp_min <= 2) and coalesce(${OVER_LEVEL_SQL}, false) = false)`;

// Places outside the United States that a board location names. Only looked at when the job has no US state.
const ABROAD = ["india", "canada", "united kingdom", "england", "scotland", "ireland", "germany", "france", "spain", "italy",
  "netherlands", "belgium", "poland", "romania", "portugal", "sweden", "denmark", "norway", "finland", "switzerland", "austria",
  "israel", "turkey", "singapore", "japan", "china", "hong kong", "taiwan", "korea", "australia", "new zealand", "brazil",
  "mexico", "argentina", "colombia", "chile", "philippines", "vietnam", "indonesia", "malaysia", "thailand", "pakistan",
  "united arab emirates", "uae", "saudi arabia", "egypt", "nigeria", "south africa", "emea", "apac", "latam", "europe",
  "london", "dublin", "berlin", "munich", "paris", "amsterdam", "toronto", "vancouver", "montreal", "ottawa", "bangalore",
  "bengaluru", "hyderabad", "pune", "mumbai", "chennai", "gurgaon", "gurugram", "noida", "delhi", "tokyo", "shanghai",
  "beijing", "shenzhen", "seoul", "sydney", "melbourne", "tel aviv", "warsaw", "krakow", "zurich", "madrid", "barcelona",
  "lisbon", "stockholm", "sao paulo", "mexico city", "manila", "dubai"];
const US_COUNTRY = ["US", "USA", "U.S.", "U.S.A.", "UNITED STATES", "UNITED STATES OF AMERICA"];

/** True unless every place the job names is outside the United States. A job with a US state is in; a job that names
 *  no place at all is kept (nothing says it is abroad). Out: every entry of jobs.locations carries a country and none
 *  is the US; or there is no US state and the board location names a place abroad and not the US. */
export const IN_US_SQL = `(cardinality(coalesce(j.states, '{}'::text[])) > 0 or not (
  (jsonb_typeof(j.locations) = 'array' and jsonb_array_length(j.locations) > 0 and not exists (
     select 1 from jsonb_array_elements(case when jsonb_typeof(j.locations) = 'array' then j.locations else '[]'::jsonb end) l
      where coalesce(btrim(l->>'country'), '') = '' or upper(btrim(l->>'country')) in (${US_COUNTRY.map((c) => `'${c}'`).join(", ")})))
  or (coalesce(j.board_location, '') ~* '\\y(${ABROAD.join("|")})\\y'
      and coalesce(j.board_location, '') !~* '(united states|\\yusa?\\y|u\\.s\\.)')))`;

/** labels.ts citizensOnly(): limited to citizens or US persons, or a security clearance is needed. */
export const CITIZENS_SQL = `(coalesce(j.sponsor_status, '') = 'citizens_only' or coalesce(j.citizenship_only, false)
  or coalesce(j.clearance, '') in (${sqlList(CLEARANCE_CLOSED)}))`;

/** labels.ts sponsorKey(): the sponsorship status as shown. */
export const SPONSOR_KEY_SQL = `(case when ${CITIZENS_SQL} then 'citizens_only'
  when j.sponsor_status in ('history_strong', 'history_some', 'history_old')
       and coalesce(j.sponsor_detail->>'match', '') not in (${sqlList(TRUSTED_MATCH)}) then 'possible_match'
  else j.sponsor_status end)`;

// The level a search word can stand for ("实习", "intern": an internship by type, whatever the title says).
const SEARCH_LEVEL_SQL: Record<string, string> = {
  internship: "j.employment_type = 'internship'",
  entry: "j.seniority = 'entry'",
  full_time: "j.employment_type = 'full_time'",
};

/** One group of a search (lib/vocab.ts searchPlan) as a condition on "j": the job's title (never its company: the company
 *  has its own box, companyMatch below), or its function or level when the word stands for one. `arg` adds a parameter, returns its "$n". */
export function searchGroupSql(g: SearchGroup, arg: (v: unknown) => string) {
  if (g.literal) {
    const n = arg(`%${(g.terms[0] ?? "").replace(/[%_\\]/g, "")}%`);
    return `(j.title ilike ${n})`;
  }
  const pattern = arg(wordsPattern(g.terms));
  const any = [`j.title ~* ${pattern}`];
  if (g.fn) any.push(`j.function = ${arg(g.fn)}`);
  if (g.level && SEARCH_LEVEL_SQL[g.level]) any.push(SEARCH_LEVEL_SQL[g.level]);
  return `(${any.join(" or ")})`;
}

/** Open jobs that pass the hard filters for this user, newest first (at most `limit` read from the table). Jobs from outside data
 *  (the optional big-company jobs) are read apart, up to `extraLimit`: a first download adds thousands of jobs seen "today",
 *  and in one list sorted by first_seen they would push every job the program read itself out of the first `limit`. With
 *  none of them in the table the same rows are read, in the same order, as before this feature (the own-jobs query is the old one
 *  plus `source is null`, which every row satisfies then; only one cheap look at the table is added). */
export async function candidates(p: MatchProfile, me: Me, today = new Date(), limit = 4000, extraLimit = 2000): Promise<MatchJob[]> {
  const places = p.target_places ?? [];
  const anywhere = !places.length || places.includes("anywhere");
  const remote = places.includes("remote");
  const states = places.filter((s) => s.length === 2);
  const params = [p.user_id, p.needs_sponsor === true, p.target_roles ?? [], anywhere, states, remote, p.degree === "phd", me.seeker.seeking, p.show_no_sponsor === true];
  const read = (own: boolean, n: number) => q<MatchJob>(
    `select ${JOB_COLS} from jobs j
      where j.status = 'open'
        and ${own ? "j.source is null" : "j.source is not null"}
        and j.jd_text is not null and btrim(j.jd_text) <> ''
        and ${IN_US_SQL}
        and ($8::text = 'both' or ($8::text = 'internship') = (coalesce(j.employment_type, '') = 'internship'))
        and not ${TITLE_OVER_SQL}
        and ($7::boolean or coalesce(${PAY_OVER_SQL}, false) = false)
        and (j.seniority is null or j.seniority not in ('mid', 'senior'))
        and (j.exp_min is null or j.exp_min <= 2)
        and not exists (select 1 from cards c where c.user_id = $1 and c.job_key = j.job_key)
        and ($2::boolean is not true or (not ${CITIZENS_SQL} and ($9::boolean or coalesce(j.sponsor_status, '') <> 'jd_no')))
        and (cardinality($3::text[]) = 0 or j.function = any($3::text[]) or j.function_also && $3::text[])
        and ($4::boolean or j.states && $5::text[] or ($6::boolean and j.workplace = 'remote'))
      order by ${own ? "j.first_seen desc" : `${SORT_DATE_SQL} desc, j.job_key`}
      limit ${Number(n)}`, params);
  const rows = await read(true, limit);
  // no job from outside data in the table (the usual case): nothing more to read
  const any = await one("select 1 as x from jobs where source is not null limit 1");
  if (any) rows.push(...(await read(false, extraLimit)));
  return rows.filter((j) => !whyNot(j, me.seeker, today));
}

/** Direction points: the job's direction is one the user chose; only its second function is; it is close to one; it overlaps one;
 *  no direction could be read from the posting. A job in a direction unrelated to all of the user's (or "other") gets 0; a user
 *  who chose no direction gives every job 15. */
export const ROLE_POINTS = { same: 30, second: 20, close: 18, overlap: 10, unknown: 5 } as const;

/** The user's direction nearest to the job's ("same" before "close" before "overlap"), and how near it is. */
export function nearestDirection(fn: string | null | undefined, targets: string[]) {
  let best: { how: "same" | "close" | "overlap" | null; target: string | null } = { how: null, target: null };
  const rank = { same: 3, close: 2, overlap: 1 };
  for (const t of targets) {
    const how = directionNear(fn, t);
    if (how && (!best.how || rank[how] > rank[best.how])) best = { how, target: t };
  }
  return best;
}

const listEn = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

export function score(job: MatchJob, p: MatchProfile, me: Me, fb: Feedback, today = new Date(), opts: { inDirection?: boolean } = {}): Scored {
  // direction, 0-30. Every candidate of the feed is in a direction the user chose; when that is only the job's second function
  // it counts for less. The job library also holds jobs outside the user's directions (opts.inDirection === false): those get
  // part of the points when their direction is near one the user chose (labels.ts directionNear), none when it is unrelated.
  const targets = p.target_roles ?? [];
  const near = nearestDirection(job.function, targets);
  const role = !targets.length ? 15 : near.how === "same" ? ROLE_POINTS.same
    : opts.inDirection !== false ? ROLE_POINTS.second : near.how ? ROLE_POINTS[near.how] : job.function ? 0 : ROLE_POINTS.unknown;

  // skills, 0-30: how much of what the posting lists the user has (required skills count double the preferred ones),
  // and how many that is: one skill out of one is not worth as much as four out of five
  const required = [...new Set(job.skills ?? [])];
  const preferred = [...new Set(job.skills_preferred ?? [])].filter((s) => !required.includes(s));
  const matched = [...required, ...preferred].filter((s) => me.skills.has(s));
  const listed = required.length + preferred.length / 2;
  const have = required.filter((s) => me.skills.has(s)).length + preferred.filter((s) => me.skills.has(s)).length / 2;
  const skillPts = listed ? Math.round(30 * (0.6 * (have / listed) + 0.4 * Math.min(1, have / 3))) : 10;

  // level, 0-20: what the user is looking for decides which kind comes first; "both" goes by the graduation date.
  // A starter job that still asks for a year or more is worth a little less than one that asks for none.
  const real = stageOf(p, today);
  const stage = me.seeker.seeking === "internship" ? "student" : me.seeker.seeking === "full_time" ? "graduate" : real;
  const sen = levelOf(job);
  const asksYears = sen !== "internship" && Number(job.exp_min ?? 0) >= 1;
  const level = Math.max(0, levelPoints(stage, sen) - (asksYears ? 3 : 0));

  const places = p.target_places ?? [];
  const inState = (job.states ?? []).find((s) => places.includes(s));
  const remoteFit = places.includes("remote") && job.workplace === "remote";
  const place = inState || remoteFit ? 10 : 7;

  // major, 0-10: 10 when the posting names the user's major, 7 for a wider or narrower field of the same name
  // ("Business" for "Business Analytics"), 5 when either side says nothing, 0 when it names only other majors
  const named = p.major ? (job.majors ?? []).map((m) => ({ m, how: majorMatch(m, p.major!) })) : [];
  const exact = named.find((x) => x.how === "same")?.m;
  const major = !p.major || !(job.majors ?? []).length ? 5 : exact ? 10 : named.some((x) => x.how === "related") ? 7 : 0;

  const view = sponsorView(job);
  let penalty = 0;
  if (job.function) penalty += fb.functions.get(job.function) ?? 0;
  penalty += Math.max(0, ...(job.states ?? []).map((s) => fb.states.get(s) ?? 0));
  if (fb.tooSenior && (sen === "junior" || Number(job.exp_min ?? 0) >= 1)) penalty += fb.tooSenior;
  if (fb.sponsorUnclear && ["history_old", "no_record", "possible_match"].includes(view?.key ?? "no_record")) penalty += fb.sponsorUnclear;

  // the posting says it is only for undergraduates and the user is studying for a master's or a PhD
  const ugradOnly = !!job.ugrad_only && (me.seeker.degree === "master" || me.seeker.degree === "phd");
  if (ugradOnly) penalty += UGRAD_ONLY_PENALTY;

  const days = ageDays(job, today);
  const age = agePenalty(days);
  const base = Math.round(Math.max(0, Math.min(100, role + skillPts + level + place + major - penalty)));
  const raw = Math.max(0, base - age);

  const zh: string[] = [];
  const en: string[] = [];
  if (matched.length) {
    const s = matched.slice(0, 3);
    zh.push(`岗位写了 ${s.join("、")}，你的经历里也提到过`);
    en.push(`Lists ${listEn(s)}, which your profile also mentions`);
  }
  if (role === 30 && job.function && FUNCTION[job.function]) {
    zh.push(`是你选的${FUNCTION[job.function].zh}方向`);
    // the name in the middle of a sentence: "Software engineering" -> "software engineering", but ML and HR stay as they are
    const inSentence = FUNCTION[job.function].en.split(" ").map((w) => (/^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase())).join(" ");
    en.push(`In ${inSentence}, a direction you chose`);
  } else if (role > 0 && role < ROLE_POINTS.second && near.how && near.target && FUNCTION[near.target]) {
    const name = FUNCTION[near.target];
    const inSentence = name.en.split(" ").map((w) => (/^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase())).join(" ");
    if (near.how === "close") { zh.push(`和你选的${name.zh}方向相近`); en.push(`Close to ${inSentence}, a direction you chose`); }
    else { zh.push(`和你选的${name.zh}方向有部分重叠`); en.push(`Overlaps with ${inSentence}, a direction you chose`); }
  }
  const lvl = levelReason(job, real);
  if (lvl) { zh.push(lvl.zh); en.push(lvl.en); }
  if (inState) { zh.push(`在 ${PLACES[inState]?.zh ?? inState}`); en.push(`In ${PLACES[inState]?.en ?? inState}`); }
  else if (job.workplace === "remote" && !(job.states ?? []).length) { zh.push("岗位写的是 remote"); en.push("Listed as remote"); }
  else if (remoteFit) { zh.push(`岗位写的是 remote，地点列的是 ${job.states.join(" / ")}`); en.push(`Listed as remote, with ${job.states.join(" / ")} as its location`); }
  if (exact) { zh.push(`岗位点名的专业里有 ${exact}`); en.push(`Names ${exact} among its majors`); }
  if (ugradOnly) {
    const zhDeg = me.seeker.degree === "phd" ? "博士" : "硕士", enDeg = me.seeker.degree === "phd" ? "PhD" : "master's";
    zh.push(`岗位原文写明只招本科生，你读的是${zhDeg}，所以降了分`);
    en.push(`The posting says it is for undergraduates only and you are studying for a ${enDeg}, so it scores lower`);
  }
  if (p.needs_sponsor && view?.positive) { zh.push(view.label.zh); en.push(view.label.en); }
  if (p.needs_sponsor && optWelcome(job)) { zh.push(OPT_TAG.zh); en.push(OPT_TAG.en); }

  return {
    job, base, raw, score: curveScore(raw), tier: p.needs_sponsor ? sponsorTier(job) : 0, stale: isStale(job, today),
    parts: { role, skills: skillPts, level, place, major, penalty, age, raw, matched_skills: matched },
    reason: { zh: zh.join("；") || "符合你的求职条件", en: en.join("; ") || "Fits what you are looking for" },
  };
}

/** The day's picks: scored, filtered at MIN_SCORE, ordered, capped per company and at perDay. A posting older than
 *  STALE_DAYS comes after every fresher one, and only when at least FEED_TOP fresher ones are ahead of it: with fewer,
 *  the feed is shorter instead of putting an old posting at the top. */
export function pickFeed(scored: Scored[], today = new Date(), perDay = PER_DAY) {
  const ok = scored.filter((s) => s.base >= MIN_SCORE);
  ok.sort((a, b) => Number(a.stale) - Number(b.stale) || a.tier - b.tier || b.raw - a.raw
    || ageDays(a.job, today) - ageDays(b.job, today) || a.job.job_key.localeCompare(b.job.job_key));
  const perCompany = new Map<string, number>();
  const out: Scored[] = [];
  for (const s of ok) {
    if (s.stale && out.length < FEED_TOP) break;
    const n = perCompany.get(s.job.company) ?? 0;
    if (n >= PER_COMPANY) continue;
    perCompany.set(s.job.company, n + 1);
    out.push(s);
    if (out.length >= perDay) break;
  }
  return out;
}

/** JOB_COLS qualified with the alias "j", for the pages that show jobs straight from the table (search, the job page).
 *  sponsor_status here is the status as shown (SPONSOR_KEY_SQL), so a job limited to citizens or needing a clearance
 *  never reaches a page with a positive badge, and an uncertain company match reaches it as "possible_match". */
export const JOB_COLS_J = JOB_COLS.split(",").map((c) => c.trim())
  .map((c) => (c === "sponsor_status" ? `${SPONSOR_KEY_SQL} as sponsor_status` : `j.${c}`)).join(", ");

// kept on globalThis like the other state of this program: each route of the web app may load its own copy of this file, and an
// import or a switch-off in one must be seen by a search in another
const gc = globalThis as unknown as { __companyCache?: { at: number; byKey: Map<string, string[]>; count: Map<string, number> } | null };
/** For tests and after an import: forget the list of company names below. */
export function forgetCompanies() { gc.__companyCache = null; }

/** The companies a company box text stands for, as open jobs spell them ("Google LLC"): `first` are those whose name IS the text
 *  (or what it is short for), `all` is `first` and then the rest that count. `label` is the one of `first` with the most
 *  jobs, spelled as the jobs spell it (empty when `first` is): what a hint calls the company. Only companies with an open job
 *  in the United States (IN_US_SQL, as the search itself) are in any of them. */
export type CompanyMatch = { all: string[]; first: string[]; label: string };

/**
 * What the company box finds (lib/company-names.ts writes both sides the same way: lower case, no ".com", no Inc/LLC):
 *  a. the companies whose name is the text, or what it is short for (tiktok: TikTok, ByteDance): `first`;
 *  b. the companies whose name has the text as whole words in a row ("amazon" finds "Amazon Robotics"; "meta" does not find
 *     "Metabase"), after those;
 *  c. only when there is no a and no b: the companies whose name begins with the text ("goog" finds Google).
 * Nothing found is an empty `all`: the search then finds no job (the caller must not drop the condition). Text with no letter or
 * digit in it is "not filled" and is the same empty answer: the caller reads that with companyKey. The list of the names of open
 * jobs is kept for a minute: about 7,000 names, one cheap read; the query then only compares text for equality.
 */
export async function companyMatch(text: string): Promise<CompanyMatch> {
  const key = companyKey(text);
  if (!key) return { all: [], first: [], label: "" };
  if (!gc.__companyCache || Date.now() - gc.__companyCache.at > 60_000) {
    const r = await q<{ company: string; n: number }>(`select j.company, count(*)::int as n from jobs j where j.status = 'open' and ${IN_US_SQL} group by j.company`);
    const byKey = new Map<string, string[]>();
    const count = new Map<string, number>();
    for (const x of r) { const k = companyKey(x.company); byKey.set(k, [...(byKey.get(k) ?? []), x.company]); count.set(x.company, x.n); }
    gc.__companyCache = { at: Date.now(), byKey, count };
  }
  const byKey = gc.__companyCache.byKey;
  const named = typedCompanyKeys(text);
  const first = [...new Set(named.flatMap((k) => byKey.get(k) ?? []))];
  const keep = new Set(first);
  const pick = (test: (k: string) => boolean) => {
    const out: string[] = [];
    for (const [k, names] of byKey) if (k && !named.includes(k) && test(k)) for (const n of names) if (!keep.has(n)) { keep.add(n); out.push(n); }
    return out;
  };
  const words = ` ${key} `;
  let rest = pick((k) => ` ${k} `.includes(words));
  if (!first.length && !rest.length) rest = pick((k) => k.startsWith(key));
  const count = gc.__companyCache.count;
  const label = first.reduce((best, n) => ((count.get(n) ?? 0) > (count.get(best) ?? 0) ? n : best), first[0] ?? "");
  return { all: [...first, ...rest], first, label };
}

/** The search page's query (app/search/page.tsx): open US jobs matching the keyword (the title only) and the company (its name
 *  only) and filters, newest first, one page of `size` (plus one, to know there is a next page), with the user's own decision on
 *  each. `company` is the text of the company box and `co` what companyMatch made of it: a company text with letters or digits
 *  and no `co` (or an empty one) finds no job. */
export function searchQuery(o: { userId: string; kw: string; company?: string; place: string; sponsor: string; fn: string; level: string; page: number; size: number }, co?: CompanyMatch) {
  const where = ["j.status = 'open'", IN_US_SQL];
  const params: unknown[] = [o.userId];
  const arg = (v: unknown) => `$${params.push(v)}`;
  const add = (sql: string, v: unknown) => { const n = arg(v); where.push(sql.replaceAll("$?", n)); };
  where.push(...searchPlan(o.kw).map((g) => searchGroupSql(g, arg)));
  // the company box: only the names companyMatch found, by exact spelling; none found is no job (never "no condition")
  let names: string[] = [];
  if (companyKey(o.company ?? "")) {
    if (co?.all.length) {
      where.push(`j.company = any(${arg(co.all)}::text[])`);
      if (co.first.length < co.all.length) names = co.first;   // when every name is a first one there is nothing to put after
    } else where.push("false");
  }
  if (o.place === "remote") where.push("j.workplace = 'remote'");
  // a region ("bay-area"): the one condition the place box counts with (place-region-core.mjs)
  else if (isRegion(o.place)) where.push(regionWhere(o.place, "j", arg));
  // "Chicago, IL": the job's cities hold exactly that text (a bound parameter, like every value here)
  else if (/^.{1,60}, [A-Z]{2}$/.test(o.place)) add("j.cities @> array[$?]::text[]", o.place);
  else if (o.place && o.place !== "anywhere") add("j.states && array[$?]::text[]", o.place);
  // the status as shown (lib/match.ts SPONSOR_KEY_SQL): a job needing a clearance counts as citizens-only here too
  if (o.sponsor === "ok") where.push(`coalesce(${SPONSOR_KEY_SQL}, '') not in ('jd_no', 'citizens_only')`);
  // the posting says OPT/CPT students are welcome (sponsor_detail.opt, read by rules), on a job not closed to them
  else if (o.sponsor === "opt") where.push(`coalesce((j.sponsor_detail->>'opt')::boolean, false) and not ${CITIZENS_SQL}`);
  else if (o.sponsor) add(`${SPONSOR_KEY_SQL} = $?`, o.sponsor);
  if (o.fn) add("j.function = $?", o.fn);
  // The same level rules as the daily feed (lib/match.ts STARTER_SQL): not mid or senior by label or by title, and
  // not a job that pays like an experienced hire without saying it is for starters. "All levels" still finds those.
  if (o.level !== "all") where.push(STARTER_SQL);
  // The page of job keys first (narrow rows, the newest-first index), then the columns and the user's own decision
  // for those 31 rows only: joining cards before the limit made the planner loop over every matching job (37,000
  // open jobs took 300 ms a page; scripts/perf.test.mjs keeps it in check).
  // With a company box, a job whose company IS what was typed (Meta, Google, or a short name such as "facebook" for Meta Platforms;
  // the legal ending and ".com" do not count: lib/company-names.ts) comes before the companies that only contain it ("Amazon
  // Robotics" for "amazon"). `names` is empty without a company box, and when every company found is such a first one: the query is
  // then the plain one, newest first. With names, the two kinds are each read newest first, only as many as the page needs (so the
  // date index still stops early), then put together.
  const wanted = o.size + 1 + o.page * o.size;
  const branch = (first: 0 | 1, n: string) => `(select j.job_key, ${SORT_DATE_SQL} as at, ${first} as first from jobs j
                         where ${where.join(" and ")} and ${first ? "not " : ""}(j.company = any(${n}::text[])) order by ${SORT_DATE_SQL} desc, j.job_key limit ${wanted})`;
  let page: string;
  if (names.length) {
    const n = arg(names);
    page = `select * from (${branch(0, n)} union all ${branch(1, n)}) u order by first, at desc, job_key limit ${o.size + 1} offset ${o.page * o.size}`;
  } else {
    page = `select j.job_key, ${SORT_DATE_SQL} as at from jobs j
                         where ${where.join(" and ")} order by ${SORT_DATE_SQL} desc, j.job_key
                         limit ${o.size + 1} offset ${o.page * o.size}`;
  }
  const sql = `select ${JOB_COLS_J}, c.decision as mine
                   from (${page}) hit
                   join jobs j on j.job_key = hit.job_key
                   left join cards c on c.user_id = $1 and c.job_key = j.job_key
                   order by ${names.length ? "hit.first, " : ""}hit.at desc, hit.job_key`;
  return { sql, params };
}
