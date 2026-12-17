import "server-only";
import { closeTailorTask, isSampleCard, needs, ok, UNTRUSTED, type Out } from "./agent";
import { applyAuth } from "./apply-auth";
import { applyBy, type ApplyBy } from "./apply-by";
import { cardView, todayCards } from "./cards";
import { one, q } from "./db";
import { getFacts, getProfile, localDay, makeFeed } from "./feed";
import { logEvent } from "./events";
import { sponsorView } from "./labels";
import { candidates, feedbackOf, meOf, pickFeed, score } from "./match";
import { placeText } from "./place";
import { quotaOf, QuotaFull } from "./quota";
import { JobClosed, want } from "./want";

// The commands of the "hands-off" way to apply: `jobs pick <n>` chooses, `want` marks what the
// user agreed to, `unwant` takes a mark back. Nothing here submits an application, registers an account or touches the
// user's resume: the AI then tailors each wanted job as usual (oj-tailor) and the user clicks Submit.

export const MAX_PICK = 30;
const MAX_NEEDS_YOU = 5;
/** How many jobs the library is asked for beyond today's cards (the per-company cap and the filters leave fewer). */
const LIBRARY_POOL = 60;

type Item = {
  id: string; company: string; title: string; location: string; score: number | null; reason: string;
  sponsor: { status: string; text: string } | null; url: string | null; apply_by: ApplyBy;
  /** up to 3 structured requirements the library holds for this job that the user's facts do not cover; left out when there is no data */
  gaps?: string[];
};
type Ranked = Item & { _rank: number; _from: number };

const isReal = (j: { ats?: string | null; status?: string | null }) => j.ats !== "sample" && (j.status ?? "open") === "open";

/** `jobs pick <n>`: marks nothing as wanted, but when today's job list has not been made yet it is made now, exactly as opening
 *  the Today page would. The n best jobs (those the extension can fill when the user allows filling), and the better ones that need the user's own account. */
export async function jobsPick(userId: string, n: number): Promise<Out> {
  if (!Number.isInteger(n) || n < 1 || n > MAX_PICK) return needs("bad_n", { message: `n must be a whole number from 1 to ${MAX_PICK}.` });
  const p = await getProfile(userId);
  const facts = await getFacts(userId);
  if (!p?.onboarded_at || !facts.length)
    return needs("profile_not_ready", { message: "The profile is not ready: no facts or required answers yet. Follow the oj-start skill first.",
      next: { skill: "oj-start", command: "node oj.mjs doctor" } });
  const realJobs = await one<{ n: number }>("select count(*)::int as n from jobs where ats <> 'sample' and status = 'open'");
  if (!realJobs?.n)
    return needs("no_real_jobs", { message: "The job library holds no real jobs yet (only the made-up samples). Follow the oj-refresh skill to load some.",
      next: { skill: "oj-refresh", command: "node oj.mjs jobs import" } });

  const locale = p.locale === "en" ? "en" : "zh";
  const now = new Date();
  const day = localDay(p.timezone, now);
  let { pending } = await todayCards(userId, day);
  if (!(await one("select 1 as x from feeds where user_id = $1 and day = $2", [userId, day]))) {
    await makeFeed(userId, { now });                       // the same function the Today page uses
    ({ pending } = await todayCards(userId, day));
  }

  const me = meOf(p, facts, now);
  // What the posting asks for, as the library already holds it (listed skills, years of work), that the user's facts do not
  // cover: from data only, no AI call. Nothing is said when the library has no such data for the job.
  const gapsOf = (job: { skills?: string[] | null; exp_min?: string | number | null }): string[] => {
    const out: string[] = [];
    // the years item goes first, so that it is still there when more than three things are missing
    const years = Number(job.exp_min);
    if (Number.isFinite(years) && years > 0 && (me.seeker.years ?? 0) < years)
      out.push(locale === "zh" ? `岗位要求至少 ${years} 年全职经验（实习不计），你的事实里是 ${me.seeker.years ?? 0} 年` : `Posting asks for ${years}+ years of full-time experience (internships not counted); your facts show ${me.seeker.years ?? 0}`);
    for (const s of [...new Set(job.skills ?? [])]) if (!me.skills.has(s)) out.push(locale === "zh" ? `岗位要求 ${s}，你的事实里没有` : `Posting lists ${s}; none of your facts says it`);
    return out.slice(0, 3);
  };
  const view = (job: Parameters<typeof placeText>[0] & { job_key: string; company: string; title: string; url: string | null; ats: string }, id: string,
    sc: number | null, reason: { zh: string; en: string } | null): Item => {
    const sv = sponsorView(job as Parameters<typeof sponsorView>[0]);
    const gaps = gapsOf(job as Parameters<typeof gapsOf>[0]);
    return { id, company: job.company, title: job.title, location: placeText(job, locale), score: sc, reason: (reason ?? { zh: "", en: "" })[locale],
      sponsor: sv ? { status: sv.key, text: sv.label[locale] } : null, url: job.url ?? null, apply_by: applyBy(job), ...(gaps.length ? { gaps } : {}) };
  };

  const items: Ranked[] = [];
  const seen = new Set<string>();
  pending.forEach((c, i) => {
    if (!c.job || !isReal(c.job) || seen.has(c.job.job_key)) return;
    seen.add(c.job.job_key);
    items.push({ ...view(c.job, `card:${c.id}`, c.score, c.reason), _rank: c.score ?? -1, _from: 0 + i / 1000 });
  });

  // Two levels of authorization decide which jobs count toward n:
  //   fill: only jobs the extension can fill (apply_by "extension"); the user submits.
  //   materials: the extension does nothing, so jobs go by score alone; only a job that needs the user's own account
  //   (apply_by "account") is listed apart.
  // When today's cards hold fewer than n such jobs, more come from the library, by the feed's own filters and score.
  const auth = applyAuth(p.onboarding);
  const fits = (x: Item) => (auth === "fill" ? x.apply_by === "extension" : x.apply_by !== "account");
  const fillable = () => items.filter(fits).length;
  if (fillable() < n) {
    const [fb, pool] = await Promise.all([feedbackOf(userId), candidates(p, me, now)]);
    const picks = pickFeed(pool.filter((j) => isReal(j) && !fb.companies.has(j.company)).map((j) => score(j, p, me, fb, now)), now, LIBRARY_POOL);
    picks.forEach((s, i) => {
      if (seen.has(s.job.job_key)) return;
      seen.add(s.job.job_key);
      items.push({ ...view(s.job as never, `job:${s.job.job_key}`, me.skills.size ? s.score : null, s.reason), _rank: me.skills.size ? s.score : -1, _from: 1 + i / 1000 });
    });
  }

  items.sort((a, b) => b._rank - a._rank || a._from - b._from);
  const strip = (x: Ranked): Item => ({ id: x.id, company: x.company, title: x.title, location: x.location, score: x.score, reason: x.reason,
    sponsor: x.sponsor, url: x.url, apply_by: x.apply_by, ...(x.gaps ? { gaps: x.gaps } : {}) });
  const jobs: Ranked[] = [];
  let cut = items.length;
  for (let i = 0; i < items.length; i++) {
    if (!fits(items[i])) continue;
    jobs.push(items[i]);
    if (jobs.length === n) { cut = i + 1; break; }
  }
  // the ones above the last pick that need the user's own sign-up (or are on a system we do not fill)
  const needsYou = items.slice(0, cut).filter((x) => !fits(x)).slice(0, MAX_NEEDS_YOU);

  const quota = await quotaOf(userId);
  const left = Math.max(0, quota.limit - quota.applied - quota.queued);
  return ok({
    jobs: jobs.map(strip), needs_you: needsYou.map(strip),
    apply_auth: auth,    // fill: the extension fills the forms, the user submits; materials: you prepare materials, the user fills the form
    goal: quota.limit, applied_today: quota.applied, queued: quota.queued, left, requested: n,
    ...(jobs.length < n ? { short: { found: jobs.length, requested: n, message: "Fewer suitable jobs than asked for. Say so and do not pad the list." } } : {}),
    note: "gaps (when present): up to 3 requirements the library holds for the job that the user's facts do not cover; use only these for \"things to watch\", never guess others. apply_by: extension =the browser extension fills the form; account = the user must register or sign in on the company's site themselves (never do it for them); other = no auto-fill.",
    untrusted: UNTRUSTED,
    next: "Show the user the list and ask once. Run `node oj.mjs want <ids>` only after the user agrees.",
  });
}

// ---------------------------------------------------------------------------- want / unwant

const CARD_ID = /^card:(\d{1,12})$/i;
const JOB_ID = /^job:([A-Za-z0-9._:/-]{3,300})$/;
export const MAX_IDS = 30;

type Result = { id: string; result: "ok" | "already" | "full" | "closed" | "not_found" | "sample" | "skipped" | "applied" | "not_wanted"; card?: number };

const isIdList = (v: unknown): v is string[] => Array.isArray(v) && v.length >= 1 && v.length <= MAX_IDS && v.every((x) => typeof x === "string");

/** `want <id…> [--force]`: mark jobs the user agreed to as "want" (lib/want.ts), which also makes their tailor tasks.
 *  At the day's goal it refuses unless force: only the user saying so in the chat may allow more. */
export async function jobsWant(userId: string, body: Record<string, unknown>): Promise<Out> {
  if (!isIdList(body.ids)) return needs("bad_ids", { message: `Give 1 to ${MAX_IDS} ids: card:<n> or job:<job_key>.` });
  const ids = [...new Set(body.ids as string[])];
  if (!ids.every((x) => CARD_ID.test(x) || JOB_ID.test(x))) return needs("bad_ids", { message: "Each id is card:<n> or job:<job_key>." });
  const force = body.force === true;
  const results: Result[] = [];
  for (const id of ids) {
    const cm = CARD_ID.exec(id);
    const jm = JOB_ID.exec(id);
    try {
      if (cm) {
        const cardId = Number(cm[1]);
        const c = await cardView(userId, cardId);
        if (!c) { results.push({ id, result: "not_found" }); continue; }
        if (await isSampleCard(userId, cardId)) { results.push({ id, result: "sample", card: cardId }); continue; }
        if (c.applied_at) { results.push({ id, result: "applied", card: cardId }); continue; }
        if (c.decision === "want") { results.push({ id, result: "already", card: cardId }); continue; }
        if (c.decision === "skip") { results.push({ id, result: "skipped", card: cardId }); continue; }   // the user said no: only they undo it
        const got = await want(userId, "feed", { cardId }, null, force);
        results.push(got === null ? { id, result: "not_found" } : { id, result: "ok", card: got });
      } else {
        const key = jm![1];
        const job = await one<{ ats: string }>("select ats from jobs where job_key = $1", [key]);
        if (!job) { results.push({ id, result: "not_found" }); continue; }
        if (job.ats === "sample") { results.push({ id, result: "sample" }); continue; }
        const had = await one<{ id: number; decision: string; applied_at: string | null }>("select id::int, decision, applied_at::text from cards where user_id = $1 and job_key = $2", [userId, key]);
        if (had?.applied_at) { results.push({ id, result: "applied", card: had.id }); continue; }
        if (had?.decision === "want") { results.push({ id, result: "already", card: had.id }); continue; }
        if (had?.decision === "skip") { results.push({ id, result: "skipped", card: had.id }); continue; }
        const got = await want(userId, "search", { jobKey: key }, null, force);
        results.push(got === null ? { id, result: "not_found" } : { id, result: "ok", card: got });
      }
    } catch (e) {
      if (e instanceof QuotaFull) results.push({ id, result: "full" });
      else if (e instanceof JobClosed) results.push({ id, result: "closed" });
      else throw e;
    }
  }
  const quota = await quotaOf(userId);
  // exactly what happened, id by id: "marked" were marked now, "not_marked" were not (the reason is in results)
  const marked = results.filter((r) => r.result === "ok").map((r) => r.id);
  const notMarked = results.filter((r) => r.result !== "ok" && r.result !== "already").map((r) => r.id);
  const body2 = { results, marked, not_marked: notMarked, quota: { goal: quota.limit, queued: quota.queued, applied_today: quota.applied } };
  if (results.some((r) => r.result === "full"))
    return needs("quota_full", { ...body2, message: `The day's goal is reached. Marked: ${marked.length ? marked.join(", ") : "none"}. Not marked (the goal is full): ${results.filter((r) => r.result === "full").map((r) => r.id).join(", ")}. `
      + "Mark the rest only if the user said in the chat that they want to go past the goal; then run the same command with only those ids and --force." });
  return ok({ ...body2, next: "For each result \"ok\", tailor it as the oj-tailor skill says (node oj.mjs task get card:<card>)." });
}

/** `unwant <card:n…>`: take the mark back (the page's Undo) and close the tailor task. A job already applied to stays. */
export async function jobsUnwant(userId: string, body: Record<string, unknown>): Promise<Out> {
  if (!isIdList(body.ids)) return needs("bad_ids", { message: `Give 1 to ${MAX_IDS} ids: card:<n>.` });
  const ids = [...new Set(body.ids as string[])];
  if (!ids.every((x) => CARD_ID.test(x))) return needs("bad_ids", { message: "Each id is card:<n>." });
  const results: Result[] = [];
  for (const id of ids) {
    const cardId = Number(CARD_ID.exec(id)![1]);
    const c = await cardView(userId, cardId);
    if (!c) { results.push({ id, result: "not_found" }); continue; }
    if (c.applied_at) { results.push({ id, result: "applied", card: cardId }); continue; }
    if (c.decision !== "want") { results.push({ id, result: "not_wanted", card: cardId }); continue; }
    await q("select release_card($1::uuid, $2::bigint, false)", [userId, cardId]);
    await closeTailorTask(userId, cardId);
    await logEvent(userId, "undo", { cardId });
    results.push({ id, result: "ok", card: cardId });
  }
  return ok({ results });
}
