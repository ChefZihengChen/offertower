// Following the jobs the user applied to (docs/specs/投递跟进.md): the stage of each job, the reminders, the
// suggestions the user's AI hands in (the user confirms them on the web page), the daily "did you apply?" question.
// No server imports and the database passed in, so the tests run it on a plain PGlite (lib/track.ts binds the real one).
//
// DEC-007: a suggestion keeps one sentence of conclusion and the email's subject line. Never an email body, a sender
// address or any mailbox access: the checks below refuse text that carries an email address, and the columns are short.

import crypto from "node:crypto";
import { letterTitle, norm, normCompany, placeLetter, placeReceipt } from "../../mail-runner/runner-core.mjs";

/** The id the mail tool gave an email: 8 to 64 letters, digits, "-" and "_". Anything else counts as no id (the entry is taken all the same). */
export const EMAIL_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;
/** The fingerprint of an email id (sha256, first 32 hex characters) or null. The id itself is never kept. Same as the runner's. */
export const emailKeyOf = (id: unknown): string | null => (typeof id === "string" && EMAIL_ID_RE.test(id) ? crypto.createHash("sha256").update(id).digest("hex").slice(0, 32) : null);

export const STAGES = ["applied", "assessment", "interview", "offer", "rejected", "dropped"] as const;
export type Stage = (typeof STAGES)[number];
export const SOURCES = ["user", "ai_email", "ai_chat", "extension", "daily_ask"] as const;
export type Source = (typeof SOURCES)[number];
export type UpdateStatus = "confirmed" | "proposed" | "dismissed";

/** The stages the user is still in; "rejected" and "dropped" are over. */
export const ACTIVE: readonly Stage[] = ["applied", "assessment", "interview", "offer"];
/** Applied this many days ago with no change of stage: "no news" reminder. */
export const QUIET_DAYS = 14;
/** A date (test deadline, interview day, offer reply) this close, or already past, is a reminder. */
export const DUE_SOON_DAYS = 7;
/** "Wait two more weeks". */
export const SNOOZE_DAYS = 14;
/** The daily question only asks about jobs opened this recently; it lists at most ASK_SHOW of them. */
export const ASK_DAYS = 7;
export const ASK_SHOW = 5;
/** Longest texts kept (also the column checks in db/parts/90_track.sql). */
export const MAX = { summary: 300, subject: 200, note: 2000, next: 500, items: 50 } as const;

export type Db = {
  q: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;
  one: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T | null>;
  /** A job was just marked as applied (lib/track.ts keeps its materials as they were handed in). Not called when an earlier
   *  "applied" is only put back (reapply, undoing "not applied"): that one was kept the first time, or is older than the keeping. */
  onApplied?: (userId: string, cardId: number) => Promise<void>;
};
export type Clock = { today: string; tz: string };

export const isStage = (s: unknown): s is Stage => typeof s === "string" && (STAGES as readonly string[]).includes(s);
export function isDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s);
}

export type Reminder = { kind: "quiet" | "due_soon" | "due_past"; days: number } | null;
/** Why a job needs the user's eye today. quietDays: days since the stage last changed; dueIn: days until due_on (negative: past). */
export function reminderOf(o: { stage: Stage; quietDays: number; snoozeUntil: string | null; dueIn: number | null }, today: string): Reminder {
  if (o.dueIn !== null && (o.stage === "assessment" || o.stage === "interview" || o.stage === "offer")) {
    if (o.dueIn < 0) return { kind: "due_past", days: -o.dueIn };
    if (o.dueIn <= DUE_SOON_DAYS) return { kind: "due_soon", days: o.dueIn };
  }
  if (o.stage === "applied" && o.quietDays >= QUIET_DAYS && (!o.snoozeUntil || o.snoozeUntil <= today)) return { kind: "quiet", days: o.quietDays };
  return null;
}

/** A suggestion that moves a job backwards, or out of "rejected" / "dropped": the page warns before the user agrees. */
export function isRegress(from: Stage, to: Stage) {
  if (from === to) return false;
  if (from === "rejected" || from === "dropped") return true;
  const order = ACTIVE as readonly string[];
  return order.includes(to) && order.indexOf(to) < order.indexOf(from);
}

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/;
const URL_LIKE = /https?:\/\/|www\.|\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|org|net|io|co|edu|gov|ai|app|dev|me|us|ca|cn|uk|info|biz|xyz|jobs|careers)\b/i;
const tidyText = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

export type Problem = { index: number; where: string; problem: string; zh: string };

export type JobLine = { id: number; company: string; title: string; ats: string | null; stage: Stage };
/** The change an email made by itself (DEC-013), kept in view this many days, or until the user changes the stage. */
export const MAIL_CHANGE_DAYS = 7;
export type MailChange = { id: number; from: Stage | null; to: Stage; subject: string | null; date: string | null; unsure: boolean; summary: string | null; at: string };
export type TrackItem = JobLine & {
  url: string | null; applied_at: string; stage_at: string; note: string | null; next_step: string | null; due_on: string | null;
  snooze_until: string | null; same_company: number; pending: number; reminder: Reminder; mail_change: MailChange | null;
  /** where "I did not apply" puts it: the saved list (it came from there and is still as the mark left it), the to-apply list, or no list ("none": it was
   *  made from a confirmation email and has no posting) */
  back_to: "saved" | "ready" | "none";
};
export type Proposal = {
  id: number; source: Source; to_stage: Stage; summary: string | null; email_subject: string | null; email_date: string | null; due_on: string | null;
  created_at: string; card: JobLine | null; candidates: JobLine[]; regress: boolean;
  /** the user set the stage themselves after the email's day: the email did not overwrite it */
  user_changed: boolean; unsure: boolean;
  /** the email is older than the day the user applied to this job: it may belong to another application (the page says so) */
  before_applied: boolean;
  /** why the user is asked, when it is a second reading of an email already on record: "reread_stage" (the same email now reads as another step the
   *  next day; `why_stage` = the step it was last read as) or "reread_job" (the same email now names other jobs); null for any other question */
  why: "reread_stage" | "reread_job" | null; why_stage: Stage | null;
  /** for "reread_job": the job the same email was matched to before (company and title, looked up when asked); null otherwise or when it is gone */
  why_job: { id: number; company: string; title: string } | null;
  /** a letter that confirms an application, which the program would not place alone: the employer and the job title as the letter names them (title "" when it
   *  names none). `candidates` are then jobs NOT marked as applied yet (maybe none); the user picks one, a new one, or nothing. Null for any other question */
  new_job: NewJob | null;
};
/** An application as a confirmation letter names it. */
export type NewJob = { company: string; title: string };
export type HistoryLine = {
  id: number; from_stage: Stage | null; to_stage: Stage; source: Source; status: UpdateStatus; summary: string | null;
  email_subject: string | null; email_date: string | null; created_at: string; undone: boolean; auto: boolean; unsure: boolean;
};

const LINE = `c.id::int as id, coalesce(j.company, c.custom->>'company', '') as company, coalesce(j.title, c.custom->>'title', '') as title,
  j.ats as ats, coalesce(c.stage, 'applied') as stage`;
const FROM = `from cards c left join jobs j on j.job_key = c.job_key`;
const clean = (s: string) => s.replace(/\s+-\s+(Website|LinkedIn|Indeed|Careers?)\b.*$/i, "").trim();
/** A subject made the same for comparing (the same rule as the mail runner's): lower case, no "Re:" / "Fwd:" in front, no punctuation, dash or space. */
export function normSubject(s: string | null | undefined): string {
  let t = String(s ?? "").toLowerCase().trim();
  for (let i = 0; i < 5; i++) { const n = t.replace(/^\s*(?:re|fwd?|aw|sv)\s*[:：]\s*/u, ""); if (n === t) break; t = n; }
  return t.replace(/[^\p{L}\p{N}]+/gu, "");
}
const dayAfter = (ymd: string) => new Date(Date.parse(`${ymd}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
/** The application number inside a job's link or key, when it is plain to see (Workday "_R12345" / "R-10442", "JR2201", "REQ-123", Greenhouse
 *  "?gh_jid=123" / "/jobs/123", iCIMS "/jobs/123/"). "" when nothing is obvious: never a guess. */
export function applicationId(url: string | null | undefined, jobKey: string | null | undefined): string {
  const text = [url, jobKey].filter((x): x is string => typeof x === "string" && !!x);
  for (const t of text) {
    let path = t;
    try { const u = new URL(t); path = decodeURIComponent(u.pathname); const gh = u.searchParams.get("gh_jid"); if (gh && /^\d{3,12}$/.test(gh)) return gh; } catch { /* a key, not a link */ }
    const wd = path.match(/_((?:JR|R|REQ|P)[-_]?\d{3,10})(?:[^A-Za-z0-9]|$)/);   // Workday: .../Data-Analyst_R-10442 or _JR2201
    if (wd) return wd[1].replace(/_/g, "-");
    const req = path.match(/(?:^|[^A-Za-z0-9])((?:JR|REQ|R)[-_]?\d{3,10})(?:[^A-Za-z0-9]|$)/);   // REQ-123, R-10442, JR2201 on their own
    if (req) return req[1].replace(/_/g, "-");
  }
  for (const t of text) {
    let path = t;
    try { path = new URL(t).pathname; } catch { /* a key */ }
    const num = path.match(/\/(?:jobs?|job|postings?|positions?|requisitions?|careers?)\/(\d{4,12})(?:[/?#]|$)/i) ?? t.match(/^(?:greenhouse|icims|lever):[^:]*:(\d{4,12})$/i);
    if (num) return num[1];
  }
  return "";
}
const lineOf = (r: JobLine): JobLine => ({ ...r, company: clean(r.company) });

export function trackWith({ q, one, onApplied }: Db) {
  const mine = (userId: string, cardId: number) => one<{ stage: Stage; stage_at: string | null; next_step: string | null; due_on: string | null }>(
    "select coalesce(stage, 'applied') as stage, stage_at::text, next_step, due_on::text from cards where id = $1 and user_id = $2 and applied_at is not null", [cardId, userId]);

  // ------------------------------------------------------------------------------------------------ reading

  /** Jobs the user applied to, with reminders; sorted: reminders first, then the newest change. */
  async function appliedList(userId: string, { today, tz }: Clock): Promise<TrackItem[]> {
    const rows = await q<Omit<TrackItem, "reminder" | "same_company" | "mail_change"> & { quiet_days: number; due_in: number | null }>(
      `select ${LINE}, coalesce(j.url, c.custom->>'url') as url, c.applied_at::text, coalesce(c.stage_at, c.applied_at)::text as stage_at,
              c.note, c.next_step, c.due_on::text, c.snooze_until::text,
              ($2::date - (coalesce(c.stage_at, c.applied_at) at time zone $3)::date)::int as quiet_days,
              (c.due_on - $2::date)::int as due_in,
              (select count(*)::int from card_updates u where u.card_id = c.id and u.status = 'proposed' and u.to_stage <> coalesce(c.stage, 'applied')) as pending,
              case when c.decision = 'want' and exists (select 1 from (select from_decision, to_decided_at from card_updates m where m.card_id = c.id and m.user_id = c.user_id
                     and m.from_stage is null and m.to_stage = 'applied' and m.status = 'confirmed' and m.undone_at is null order by m.id desc limit 1) k
                     where k.from_decision = 'saved' and (k.to_decided_at is null or k.to_decided_at = c.decided_at)) then 'saved' when c.source = 'mail' then 'none' else 'ready' end as back_to
         ${FROM} where c.user_id = $1 and c.applied_at is not null`, [userId, today, tz]);
    const per = new Map<string, number>();
    for (const r of rows) { const k = clean(r.company).toLowerCase(); per.set(k, (per.get(k) ?? 0) + 1); }
    const changes = await mailChanges(userId, rows.map((r) => r.id));
    const items = rows.map(({ quiet_days, due_in, ...r }): TrackItem => ({
      ...r, company: clean(r.company), same_company: per.get(clean(r.company).toLowerCase()) ?? 1,
      reminder: reminderOf({ stage: r.stage, quietDays: quiet_days, snoozeUntil: r.snooze_until, dueIn: due_in }, today),
      mail_change: changes.get(r.id) ?? null,
    }));
    const rank = (i: TrackItem) => (i.reminder ? (i.reminder.kind === "quiet" ? 1 : 0) : 2);
    return items.sort((a, b) => rank(a) - rank(b)
      || (a.reminder && b.reminder && a.reminder.kind !== "quiet" && b.reminder.kind !== "quiet" ? (a.due_on ?? "").localeCompare(b.due_on ?? "") : 0)
      || (a.reminder?.kind === "quiet" && b.reminder?.kind === "quiet" ? b.reminder.days - a.reminder.days : 0)
      || b.stage_at.localeCompare(a.stage_at) || b.id - a.id);
  }

  /** The change an email made by itself in the last MAIL_CHANGE_DAYS days, per job: only while it is still the job's latest change
   *  (the user changing the stage afterwards, or undoing it, takes it away). */
  async function mailChanges(userId: string, cardIds: number[]): Promise<Map<number, MailChange>> {
    const out = new Map<number, MailChange>();
    if (!cardIds.length) return out;
    const rows = await q<{ card_id: number; id: number; from_stage: Stage | null; to_stage: Stage; email_subject: string | null; email_date: string | null; unsure: boolean;
      summary: string | null; created_at: string; recent: boolean; auto: boolean; source: Source }>(
      `select distinct on (u.card_id) u.card_id::int, u.id::int, u.from_stage, u.to_stage, u.email_subject, u.email_date::text, u.unsure, u.summary, u.created_at::text,
              (u.created_at > now() - make_interval(days => $3)) as recent, u.auto, u.source
         from card_updates u where u.user_id = $1 and u.card_id = any($2::bigint[]) and u.status = 'confirmed' and u.undone_at is null and (u.from_stage is not null or u.new_job is not null)
        order by u.card_id, u.id desc`, [userId, cardIds, MAIL_CHANGE_DAYS]);
    for (const r of rows)
      if (r.auto && r.source === "ai_email" && r.recent)
        out.set(r.card_id, { id: r.id, from: r.from_stage, to: r.to_stage, subject: r.email_subject, date: r.email_date, unsure: r.unsure, summary: r.summary, at: r.created_at });
    return out;
  }

  /** Did the user (or the user's words in the chat) change this job's stage after the day of the email? Then the email does not overwrite it. */
  async function userChangedAfter(userId: string, cardId: number, emailDate: string | null, tz: string) {
    if (!emailDate) return false;
    return !!(await one(
      `select 1 as k from card_updates where user_id = $1 and card_id = $2 and status = 'confirmed' and undone_at is null and from_stage is not null and not auto
          and (coalesce(decided_at, created_at) at time zone $4)::date > $3::date limit 1`, [userId, cardId, emailDate, tz]));
  }

  /** Is the email older than the day the user applied to this job (night-run question 5, Zane 2026-12-20)? Then it most likely belongs to another
   *  application (or another job of the same company): it is never put on this job by itself, the user is asked. No email date, or a job without
   *  an applied date: false, as before. Same day is not older. */
  async function emailBeforeApplied(userId: string, cardId: number, emailDate: string | null, tz: string) {
    if (!emailDate) return false;
    return !!(await one(
      `select 1 as k from cards where id = $2 and user_id = $1 and applied_at is not null and $3::date < (applied_at at time zone $4)::date limit 1`, [userId, cardId, emailDate, tz]));
  }

  /** Counts for the filter buttons. remind: jobs with a reminder; active: not rejected or dropped. */
  function countsOf(items: TrackItem[]) {
    const by = Object.fromEntries(STAGES.map((s) => [s, items.filter((i) => i.stage === s).length])) as Record<Stage, number>;
    return { all: items.length, active: items.filter((i) => ACTIVE.includes(i.stage)).length, remind: items.filter((i) => i.reminder).length, ...by };
  }

  // ---- letters that confirm an application (docs/specs/每天自动看邮件.md): the rules that place one are in mail-runner/runner-core.mjs (placeReceipt)

  type LetterRow = { card: number; company: string; title: string; ats: string | null; application_id: string; applied_on: string | null; opened_on: string | null; said_no: boolean };
  /** The jobs such a letter can be about: the ones followed, and the ones the user wants, saved or opened the application page of. said_no: the user said
   *  they did not apply to it, or turned it down: a letter never marks that one by itself. */
  async function letterJobs(userId: string, tz: string) {
    const rows = await q<LetterRow & { url: string | null; job_key: string | null }>(
      `select c.id::int as card, coalesce(j.company, c.custom->>'company', '') as company, coalesce(j.title, c.custom->>'title', '') as title, j.ats, j.url, c.job_key,
              (c.applied_at at time zone $2)::date::text as applied_on, (c.apply_clicked at time zone $2)::date::text as opened_on,
              (c.ask_dismissed_at is not null or c.unapplied is not null or c.decision = 'skip') as said_no
         ${FROM} where c.user_id = $1 and coalesce(j.ats, '') <> 'sample' and (c.applied_at is not null or c.decision in ('want', 'saved') or c.apply_clicked is not null) order by c.id`, [userId, tz]);
    const all: LetterRow[] = rows.map(({ url, job_key, ...r }) => ({ ...r, company: clean(r.company), application_id: applicationId(url, job_key) }));
    return { applied: all.filter((r): r is LetterRow & { applied_on: string } => !!r.applied_on), waiting: all.filter((r) => !r.applied_on) };
  }
  type LetterJobs = Awaited<ReturnType<typeof letterJobs>>;
  /** The choices a question about such a letter still has, or null when there is nothing left to ask: the user marked the job themselves since. */
  function letterQuestion(n: NewJob, date: string | null, cand: number[], jobs: LetterJobs): JobLine[] | null {
    if (jobs.applied.some((j) => cand.includes(j.card))) return null;
    if (placeReceipt({ company: n.company, words: n.title, date: date ?? "" }, { applied: jobs.applied }).do === "tracked") return null;
    return jobs.waiting.filter((j) => cand.includes(j.card)).map((j) => ({ id: j.card, company: j.company, title: j.title, ats: j.ats, stage: "applied" as Stage }));
  }
  /** The user's time zone, for the counts that are not handed one ("UTC" when none is set or the name is not one). */
  async function zoneOf(userId: string) {
    const tz = (await one<{ timezone: string | null }>("select timezone from profiles where user_id = $1", [userId]))?.timezone;
    try { if (tz) { new Intl.DateTimeFormat("en-CA", { timeZone: tz }); return tz; } } catch { /* not a time zone */ }
    return "UTC";
  }
  /** How many such questions wait (of one check, or all). */
  async function letterQuestions(userId: string, tz: string, runId?: string) {
    const rows = await q<{ new_job: NewJob; email_date: string | null; cand: number[] }>(
      `select new_job, email_date::text, candidates::int[] as cand from card_updates where user_id = $1 and status = 'proposed' and new_job is not null and ($2::text is null or run_id = $2)`, [userId, runId ?? null]);
    if (!rows.length) return 0;
    const jobs = await letterJobs(userId, tz);
    return rows.filter((r) => letterQuestion(r.new_job, r.email_date, r.cand, jobs)).length;
  }
  /** The moment a letter's application is dated: noon of the letter's day in the user's time zone, never in the future. */
  const LETTER_AT = (day: string, tz: string) => `least(now(), ((${day}::date + time '12:00') at time zone ${tz}))`;
  /** Mark a job as applied because of a letter. A saved job becomes a wanted one, as "I applied" on the page does. Returns what the record keeps, or null when it is applied already. */
  async function markByLetter(userId: string, cardId: number, date: string | null, tz: string) {
    const c = await one<{ decision: string; decided_at: string | null }>("select decision, decided_at::text from cards where id = $1 and user_id = $2 and applied_at is null", [cardId, userId]);
    if (!c) return null;
    const saved = c.decision === "saved", stamp = new Date().toISOString();
    await q(`update cards set applied_at = ${LETTER_AT("coalesce($3, now()::date::text)", "$4")}, stage = 'applied', stage_at = ${LETTER_AT("coalesce($3, now()::date::text)", "$4")}, ask_dismissed_at = null, unapplied = null,
                    decision = case when $5 then 'want' else decision end, decided_at = case when $5 then $6::timestamptz else decided_at end
              where id = $1 and user_id = $2`, [cardId, userId, date, tz, saved, stamp]);
    await onApplied?.(userId, cardId);
    return { card: cardId, from_decision: saved ? c.decision : null, from_decided_at: saved ? c.decided_at : null, to_decided_at: saved ? stamp : null };
  }
  /** A new followed job from a letter: the company and the title it names (there is no posting). cards.source = 'mail'. */
  async function makeByLetter(userId: string, n: NewJob, date: string | null, tz: string) {
    const r = await one<{ id: number }>(
      `insert into cards (user_id, source, custom, decision, applied_at, stage, stage_at)
       values ($1, 'mail', $2::jsonb, 'want', ${LETTER_AT("coalesce($3, now()::date::text)", "$4")}, 'applied', ${LETTER_AT("coalesce($3, now()::date::text)", "$4")}) returning id::int`,
      [userId, JSON.stringify({ company: n.company, title: n.title, url: null, jd_text: "", location: null, sponsor_status: null, sponsor_detail: null }), date, tz]);
    return { card: r!.id, from_decision: null, from_decided_at: null, to_decided_at: null };
  }
  type Letter = { company: string; words: string; summary: string; subject: string | null; date: string | null; sure: boolean; key: string | null };
  /** One letter that confirms an application: the waiting job it is about is marked as applied, an application the app does not know becomes a new followed
   *  job, a job followed already stays as it is, and what cannot be told is left for the user. The same letter, or another one about the same application
   *  within three days, is taken once, whatever became of it. `made`: rows made by this very call (one email can confirm two jobs). */
  async function takeReceipt(userId: string, v: Letter, tz: string, runId: string | null, made: Set<number>): Promise<{ did: "marked" | "made" | "asked"; card: number | null } | { did: "same_stage" | "duplicate" }> {
    const n: NewJob = { company: v.company, title: letterTitle(v.words) };
    const old = await q<{ id: number; email_key: string | null; email_date: string | null; new_job: NewJob; gone: boolean; waiting: boolean }>(
      `select id::int, email_key, email_date::text, new_job, (undone_at is not null or status = 'dismissed') as gone, status = 'proposed' as waiting from card_updates
        where user_id = $1 and source = 'ai_email' and new_job is not null and (($2::text is not null and email_key = $2::text) or email_date between $3::date - 3 and $3::date + 3)`, [userId, v.key, v.date]);
    const sameJob = (m: (typeof old)[number]) => normCompany(m.new_job.company) === normCompany(n.company)
      && (norm(m.new_job.title) === norm(n.title) || ((m.gone || m.waiting) && (!m.new_job.title || !n.title)));
    if (old.some((m) => (!!v.key && m.email_key === v.key && !made.has(m.id)) || sameJob(m))) return { did: "duplicate" };
    const jobs = await letterJobs(userId, tz);
    const p = placeReceipt({ company: v.company, words: v.words, date: v.date ?? "", sure: v.sure }, jobs);
    if (p.do === "tracked") {
      // the job was made from a letter that named no title, and this one does
      if (n.title) await q("update cards set custom = jsonb_set(custom, '{title}', to_jsonb($3::text)) where id = $1 and user_id = $2 and source = 'mail' and coalesce(custom->>'title', '') = ''", [p.card, userId, n.title]);
      return { did: "same_stage" };
    }
    const m = p.do === "mark" ? await markByLetter(userId, p.card, v.date, tz) : p.do === "new" ? await makeByLetter(userId, n, v.date, tz) : null;
    const row = await one<{ id: number }>(
      `insert into card_updates (card_id, user_id, from_stage, to_stage, source, status, summary, email_subject, email_date, candidates, decided_at, from_decision, from_decided_at, to_decided_at, unsure, auto, run_id, email_key, new_job)
       values ($1, $2, null, 'applied', 'ai_email', $3, $4, $5, $6::date, $7::bigint[], case when $3 = 'confirmed' then now() end, $8, $9::timestamptz, $10::timestamptz, $11, $3 = 'confirmed', $12, $13, $14::jsonb) returning id::int`,
      [m?.card ?? null, userId, m ? "confirmed" : "proposed", v.summary, v.subject, v.date, p.do === "ask" ? p.cards : [], m?.from_decision ?? null, m?.from_decided_at ?? null, m?.to_decided_at ?? null, !v.sure, runId, v.key, JSON.stringify(n)]);
    made.add(row!.id);
    return { did: p.do === "mark" ? "marked" : p.do === "new" ? "made" : "asked", card: m?.card ?? null };
  }
  /** Take a job marked or made by a letter back to what it was before. A job the letter made is put away (turned down, shown nowhere; its row stays, so that a
   *  change of mind can bring it back). False when it moved on since. */
  async function unmarkLetter(userId: string, u: { id: number; card_id: number; from_decision: string | null; from_decided_at: string | null; to_decided_at: string | null }) {
    const c = await one<{ source: string; ok: boolean }>(
      `select source, (applied_at is not null and coalesce(stage, 'applied') = 'applied' and note is null and next_step is null and due_on is null
              and not exists (select 1 from card_updates x where x.card_id = cards.id and x.id > $3 and x.status = 'confirmed' and x.undone_at is null)) as ok
         from cards where id = $1 and user_id = $2`, [u.card_id, userId, u.id]);
    if (!c?.ok) return false;
    const back = u.from_decision === "saved";
    await q(`update cards set applied_at = null, stage = null, stage_at = null, snooze_until = null, unapplied = null,
                    decision = case when source = 'mail' then 'skip' when $3 and decision = 'want' and decided_at is not distinct from $5::timestamptz then 'saved' else decision end,
                    decided_at = case when source = 'mail' then null when $3 and decision = 'want' and decided_at is not distinct from $5::timestamptz then $4::timestamptz else decided_at end
              where id = $1 and user_id = $2`, [u.card_id, userId, back, u.from_decided_at, u.to_decided_at]);
    return true;
  }

  /** The suggestions waiting for the user. A suggestion that says what the job already is, is left out. */
  async function proposals(userId: string, tz = "UTC"): Promise<Proposal[]> {
    const rows = await q<Omit<Proposal, "card" | "candidates" | "regress" | "user_changed" | "before_applied" | "why_job"> & { card_id: number | null; cand: number[]; was_card: number | null }>(
      `select u.id::int, u.source, u.to_stage, u.summary, u.email_subject, u.email_date::text, u.due_on::text, u.created_at::text, u.card_id::int,
              u.candidates::int[] as cand, u.unsure, u.why, u.why_stage, u.new_job,
              case when u.why = 'reread_job' and u.email_key is not null then
                coalesce(
                  (select p.card_id::int from card_updates p where p.user_id = u.user_id and p.email_key = u.email_key and p.id <> u.id and p.source = 'ai_email'
                      and p.card_id is not null order by p.id desc limit 1),
                  (select s.card_id::int from email_seen s where s.user_id = u.user_id and s.email_key = u.email_key
                      and s.card_id is distinct from u.card_id and not (s.card_id = any(coalesce(u.candidates, '{}'))) order by s.at desc limit 1)) end as was_card
         from card_updates u where u.user_id = $1 and u.status = 'proposed' order by u.id`, [userId]);
    if (!rows.length) return [];
    const ids = [...new Set(rows.flatMap((r) => [...(r.card_id ? [r.card_id] : []), ...r.cand, ...(r.was_card ? [r.was_card] : [])]))];
    const lines = new Map((await q<JobLine>(`select ${LINE} ${FROM} where c.user_id = $1 and c.applied_at is not null and c.id = any($2::bigint[])`, [userId, ids]))
      .map((l) => [l.id, lineOf(l)]));
    const out: Proposal[] = [];
    const jobs = rows.some((r) => r.new_job) ? await letterJobs(userId, tz) : null;
    for (const { card_id, cand, was_card, ...r } of rows) {
      if (r.new_job && jobs) {
        const left = letterQuestion(r.new_job, r.email_date, cand, jobs);
        if (left) out.push({ ...r, card: null, candidates: left, regress: false, user_changed: false, before_applied: false, why_job: null });
        continue;
      }
      // the job the same email was matched to before (looked up now, for the page to say; not kept anywhere else)
      const wl = was_card ? lines.get(was_card) : undefined;
      const why_job = wl ? { id: wl.id, company: wl.company, title: wl.title } : null;
      if (card_id) {
        const card = lines.get(card_id);
        if (!card || card.stage === r.to_stage) continue;
        const user_changed = r.source === "ai_email" && (await userChangedAfter(userId, card_id, r.email_date, tz));
        const before_applied = r.source === "ai_email" && (await emailBeforeApplied(userId, card_id, r.email_date, tz));
        out.push({ ...r, card, candidates: [], regress: isRegress(card.stage, r.to_stage), user_changed, before_applied, why_job });
      } else {
        const candidates = cand.map((i) => lines.get(i)).filter((l): l is JobLine => !!l && l.stage !== "dropped");
        // a question whose jobs are ALL at that step already has nothing left to ask: it is not shown or counted (the row stays; if one of those jobs
        // goes back to another step, the question is there again with its choices)
        if (candidates.length && !candidates.every((l) => l.stage === r.to_stage)) out.push({ ...r, card: null, candidates, regress: false, user_changed: false, before_applied: false, why_job });
      }
    }
    return out;
  }

  /** The number on the navigation: suggestions to confirm plus dates that are close or past. Not the 14-day quiet ones. One query. */
  async function navCount(userId: string): Promise<number> {
    const sql = (today: string) => `select
        (select count(*)::int from card_updates u left join cards c on c.id = u.card_id
          where u.user_id = $1 and u.status = 'proposed' and u.new_job is null
            and ((u.card_id is not null and c.applied_at is not null and u.to_stage <> coalesce(c.stage, 'applied'))
              or (u.card_id is null and exists (select 1 from cards x where x.id = any(u.candidates) and x.user_id = u.user_id and x.applied_at is not null
                    and coalesce(x.stage, 'applied') <> 'dropped' and coalesce(x.stage, 'applied') <> u.to_stage)))) +
        (select count(*)::int from cards c where c.user_id = $1 and c.applied_at is not null and c.stage in ('assessment', 'interview', 'offer')
            and c.due_on is not null and c.due_on <= ${today} + ${DUE_SOON_DAYS}) as n`;
    const letters = await letterQuestions(userId, await zoneOf(userId));
    try {
      return letters + ((await one<{ n: number }>(sql("(now() at time zone (select timezone from profiles where user_id = $1))::date"), [userId]))?.n ?? 0);
    } catch {
      return letters + ((await one<{ n: number }>(sql("current_date"), [userId]))?.n ?? 0);   // a time zone the database does not know
    }
  }

  async function history(userId: string, cardId: number): Promise<HistoryLine[]> {
    return q<HistoryLine>(
      `select id::int, from_stage, to_stage, source, status, summary, email_subject, email_date::text, created_at::text, (undone_at is not null) as undone, auto, unsure
         from card_updates where user_id = $1 and card_id = $2 and status <> 'dismissed' order by id`, [userId, cardId]);
  }

  // ------------------------------------------------------------------------------------------------ writing

  /** Move a job to a stage (a change the user or the user's own words made: it is recorded as confirmed). */
  async function setStage(userId: string, cardId: number, to: Stage, o: { source?: Source; summary?: string | null; dueOn?: string | null } = {}) {
    const prev = await mine(userId, cardId);
    if (!prev) return null;
    if (prev.stage === to) return { changed: false, id: null as number | null };
    // the next step belongs to the old stage; a date stays only when the new stage brings its own
    await q("update cards set stage = $3, stage_at = now(), snooze_until = null, next_step = null, due_on = $4::date where id = $1 and user_id = $2", [cardId, userId, to, o.dueOn ?? null]);
    const row = await one<{ id: number }>(
      `insert into card_updates (card_id, user_id, from_stage, from_stage_at, to_stage, source, status, summary, due_on, decided_at, from_next_step, from_due_on, from_saved)
       values ($1, $2, $3, $4, $5, $6, 'confirmed', $7, $8, now(), $9, $10::date, true) returning id::int`,
      [cardId, userId, prev.stage, prev.stage_at, to, o.source ?? "user", o.summary ?? null, o.dueOn ?? null, prev.next_step, prev.due_on]);
    return { changed: true, id: row?.id ?? null };
  }

  /** The job was applied to (the user ticked it, the extension saw the success page, or the user answered the daily question).
   *  fromClick: the date is the day the user opened the apply page. Does nothing for a job already applied to. */
  async function markApplied(userId: string, cardId: number, source: Source, fromClick = false) {
    const c = await one<{ applied_at: string | null; decision: string | null; decided_at: string | null }>("select applied_at::text, decision, decided_at::text from cards where id = $1 and user_id = $2", [cardId, userId]);
    if (!c) return null;
    if (c.applied_at) return { changed: false };
    // a job applied to straight from the saved list becomes a wanted one of today
    const stamp = new Date().toISOString();
    await q(`update cards set applied_at = case when $3 then coalesce(apply_clicked, now()) else now() end, apply_clicked = coalesce(apply_clicked, now()),
                              decision = case when decision = 'saved' then 'want' else decision end, decided_at = case when decision = 'saved' then $4::timestamptz else decided_at end,
                              stage = 'applied', stage_at = case when $3 then coalesce(apply_clicked, now()) else now() end, ask_dismissed_at = null, unapplied = null
              where id = $1 and user_id = $2`, [cardId, userId, fromClick, stamp]);
    // from_decision / from_decided_at: only for a saved job (it became a wanted one just now), so the Undo can put it back; to_decided_at is the
    // date this mark wrote, so that it is put back only while the job is still the one this mark made (not after the user decided again)
    const wasSaved = c.decision === "saved";
    await q(`insert into card_updates (card_id, user_id, from_stage, to_stage, source, status, decided_at, from_decision, from_decided_at, to_decided_at)
             values ($1, $2, null, 'applied', $3, 'confirmed', now(), $4, $5::timestamptz, $6::timestamptz)`,
      [cardId, userId, source, wasSaved ? c.decision : null, wasSaved ? c.decided_at : null, wasSaved ? stamp : null]);
    await onApplied?.(userId, cardId);
    return { changed: true };
  }

  /** "I did not apply after all": the job goes back to the to-apply list (the click on "apply" is forgotten too, so it no longer says "opened the apply page"). */
  async function unapply(userId: string, cardId: number) {
    // What the job was is kept on the card so "mark applied again" puts it all back. Suggestions waiting for the user are kept too:
    // the page and the navigation number only count suggestions of applied jobs, so they are hidden until the job is applied again.
    const r = await one<{ id: number }>(
      `update cards set unapplied = jsonb_build_object('applied_at', applied_at, 'apply_clicked', apply_clicked, 'stage', stage, 'stage_at', stage_at,
                                                        'due_on', due_on, 'snooze_until', snooze_until),
              applied_at = null, apply_clicked = null, stage = null, stage_at = null, due_on = null, snooze_until = null, ask_dismissed_at = now()
        where id = $1 and user_id = $2 and applied_at is not null returning id::int`, [cardId, userId]);
    if (!r) return false;
    // a job made from a letter has no posting: there is nothing to tailor or to apply to, so it is put away and not listed as "ready to apply"
    await q("update cards set decision = 'skip', decided_at = null where id = $1 and user_id = $2 and source = 'mail'", [cardId, userId]);
    // a job that was saved before "I applied" (which made it a wanted one) goes back to saved: "not applied after all" must not leave it wanted
    // (a wanted job gets a tailor task, and the page says the AI is on it). Only while it is still the wanted one that mark made.
    // (the latest mark of this job only: an older one must not change what a later mark of a wanted job left)
    // ...and only while the card still has the date that mark wrote: a job the user decided on again since (and then marked applied again) is theirs now
    const mark = await one<{ id: number; from_decision: string | null; from_decided_at: string | null; to_decided_at: string | null }>(
      `select id::int, from_decision, from_decided_at::text, to_decided_at::text from card_updates
        where card_id = $1 and user_id = $2 and from_stage is null and to_stage = 'applied' and status = 'confirmed' and undone_at is null order by id desc limit 1`, [cardId, userId]);
    if (mark?.from_decision) {
      await q(`update cards set decision = $3, decided_at = $4::timestamptz where id = $1 and user_id = $2 and decision = 'want' and ($5::timestamptz is null or decided_at = $5::timestamptz)`,
        [cardId, userId, mark.from_decision, mark.from_decided_at, mark.to_decided_at]);
    }
    return true;
  }

  /** The 5-second "Undo" after "I applied" (Zane, 2026-12-20, night-run question 4): the job is as it was before the click. Not "I did not apply
   *  after all" (unapply keeps a snapshot and the record): nothing is kept, the record of this very click is deleted, and the click on
   *  "apply" that the mark itself made (the same moment as the date) is forgotten. Only while this click is still the latest change;
   *  otherwise (the job moved on, or it was marked some other way) it falls back to unapply. */
  async function undoMark(userId: string, cardId: number) {
    const last = await one<{ id: number; source: Source; from_stage: Stage | null; from_decision: string | null; from_decided_at: string | null; to_decided_at: string | null }>(
      `select id::int, source, from_stage, from_decision, from_decided_at::text, to_decided_at::text from card_updates
        where card_id = $1 and user_id = $2 and status = 'confirmed' and undone_at is null order by id desc limit 1`, [cardId, userId]);
    if (!last || last.source !== "user" || last.from_stage !== null) return unapply(userId, cardId);
    const r = await one<{ id: number }>(
      `update cards set apply_clicked = case when apply_clicked = applied_at then null else apply_clicked end,
              applied_at = null, stage = null, stage_at = null, due_on = null, snooze_until = null, unapplied = null, ask_dismissed_at = null,
              decision = case when $3::text = 'saved' and decision = 'want' and ($5::timestamptz is null or decided_at = $5::timestamptz) then 'saved' else decision end,
              decided_at = case when $3::text = 'saved' and decision = 'want' and ($5::timestamptz is null or decided_at = $5::timestamptz) then $4::timestamptz else decided_at end
        where id = $1 and user_id = $2 and applied_at is not null and (stage is null or stage = 'applied') returning id::int`,
      [cardId, userId, last.from_decision, last.from_decided_at, last.to_decided_at]);
    if (!r) return unapply(userId, cardId);
    await q("delete from card_updates where id = $1", [last.id]);
    return true;
  }

  /** Take back "I did not apply": applied again as it was (same day, stage, dates). A job with nothing kept is marked applied now. */
  async function reapply(userId: string, cardId: number) {
    const r = await one<{ id: number }>(
      `update cards set applied_at = (unapplied->>'applied_at')::timestamptz, apply_clicked = (unapplied->>'apply_clicked')::timestamptz,
              stage = coalesce(unapplied->>'stage', 'applied'), stage_at = (unapplied->>'stage_at')::timestamptz,
              due_on = (unapplied->>'due_on')::date, snooze_until = (unapplied->>'snooze_until')::date, ask_dismissed_at = null, unapplied = null
        where id = $1 and user_id = $2 and applied_at is null and unapplied is not null returning id::int`, [cardId, userId]);
    if (r) {
      await q("update cards set decision = 'want' where id = $1 and user_id = $2 and source = 'mail' and decision = 'skip'", [cardId, userId]);   // (see unapply)
      // applied again: a job that went back to saved (see unapply) is a wanted one again, as marking it applied makes it
      // (with the date the first mark wrote, so that "I did not apply" again finds it as that mark left it)
      await q(`update cards set decision = 'want', decided_at = coalesce((select to_decided_at from card_updates where card_id = $1 and user_id = $2 and from_stage is null and to_stage = 'applied'
                  and status = 'confirmed' and undone_at is null order by id desc limit 1), now()) where id = $1 and user_id = $2 and decision = 'saved'`, [cardId, userId]);
      return { changed: true };
    }
    return markApplied(userId, cardId, "user");
  }

  /** The user's own words on a job: only the fields given are changed; "" or null clears one. Returns false for no such job, or a problem. */
  async function editCard(userId: string, cardId: number, f: { note?: unknown; next_step?: unknown; due_on?: unknown }): Promise<true | false | { problem: string }> {
    const sets: string[] = [];
    const params: unknown[] = [cardId, userId];
    const put = (col: string, v: unknown, cast = "") => { params.push(v); sets.push(`${col} = $${params.length}${cast}`); };
    for (const [col, max] of [["note", MAX.note], ["next_step", MAX.next]] as const) {
      const v = f[col];
      if (v === undefined) continue;
      if (v !== null && typeof v !== "string") return { problem: col };
      const t = v === null ? "" : v.replace(/\r\n/g, "\n").trim();
      if (t.length > max) return { problem: `${col}_too_long` };
      put(col, t || null);
    }
    if (f.due_on !== undefined) {
      if (f.due_on !== null && f.due_on !== "" && !isDate(f.due_on)) return { problem: "due_on" };
      put("due_on", f.due_on || null, "::date");
    }
    if (!sets.length) return !!(await mine(userId, cardId));
    return !!(await one(`update cards set ${sets.join(", ")} where id = $1 and user_id = $2 and applied_at is not null returning id`, params));
  }

  /** "Wait two more weeks": the no-news reminder stays quiet for 14 days. */
  async function snooze(userId: string, cardId: number, { today }: Clock) {
    const r = await one<{ d: string }>("update cards set snooze_until = $3::date + $4::int where id = $1 and user_id = $2 and applied_at is not null returning snooze_until::text as d",
      [cardId, userId, today, SNOOZE_DAYS]);
    return r?.d ?? null;
  }

  /** Take back one change (code: moved_on = the job has changed again since, first = it was the first record: use unapply). */
  async function undoUpdate(userId: string, updateId: number): Promise<{ ok: true; reopened?: true } | { ok: false; code: string }> {
    const u = await one<{ id: number; card_id: number | null; from_stage: Stage | null; from_stage_at: string | null; to_stage: Stage; source: Source; status: UpdateStatus; due_on: string | null; undone: boolean;
      from_next_step: string | null; from_due_on: string | null; from_saved: boolean; auto: boolean; unsure: boolean; summary: string | null; email_subject: string | null; email_date: string | null;
      candidates: number[]; run_id: string | null; email_key: string | null; why: string | null; why_stage: string | null;
      new_job: NewJob | null; from_decision: string | null; from_decided_at: string | null; to_decided_at: string | null }>(
      `select id::int, card_id::int, from_stage, from_stage_at::text, to_stage, source, status, due_on::text, (undone_at is not null) as undone, from_next_step, from_due_on::text, from_saved,
              auto, unsure, summary, email_subject, email_date::text, candidates::int[] as candidates, run_id, email_key, why, why_stage, new_job, from_decision, from_decided_at::text, to_decided_at::text
         from card_updates where id = $1 and user_id = $2`, [updateId, userId]);
    if (!u) return { ok: false, code: "not_found" };
    if (u.status === "proposed" || u.undone) return { ok: true };
    if (u.status === "dismissed") {
      // "not this one / change nothing" taken back: the question is waiting again, with its candidates, subject, day and sentence as they were
      await q("update card_updates set status = 'proposed', decided_at = null where id = $1", [updateId]);
      return { ok: true, reopened: true };
    }
    if (!u.card_id) return { ok: false, code: "not_found" };
    if (u.new_job && !u.from_stage) {
      // a letter marked it as applied (or made it): not applied again. The record stays, so that the letter is not taken a second time
      if (!(await unmarkLetter(userId, { ...u, card_id: u.card_id }))) return { ok: false, code: "moved_on" };
      await q("update card_updates set undone_at = now() where id = $1", [updateId]);
      if (u.auto) return { ok: true };
      // the user's own pick: the question waits again
      await q(`insert into card_updates (user_id, to_stage, source, status, summary, email_subject, email_date, candidates, unsure, run_id, email_key, new_job)
               values ($1, 'applied', 'ai_email', 'proposed', $2, $3, $4::date, $5::bigint[], $6, $7, $8, $9::jsonb)`,
        [userId, u.summary, u.email_subject, u.email_date, u.candidates, u.unsure, u.run_id, u.email_key, JSON.stringify(u.new_job)]);
      return { ok: true, reopened: true };
    }
    if (!u.from_stage) return { ok: false, code: "first" };
    const cur = await mine(userId, u.card_id);
    if (!cur || cur.stage !== u.to_stage) return { ok: false, code: "moved_on" };
    // the next step and date the job had before come back too (records from before they were kept only take away the date the change brought)
    await q(`update cards set stage = $3, stage_at = $4::timestamptz,
                              next_step = case when $6 then $7 else next_step end,
                              due_on = case when $6 then $8::date when due_on = $5::date then null else due_on end
              where id = $1 and user_id = $2`,
      [u.card_id, userId, u.from_stage, u.from_stage_at, u.due_on, u.from_saved, u.from_next_step, u.from_due_on]);
    // the change stays in the record, struck out. An email change does not go back to waiting for an answer, and that email is
    // never imported again (submit looks for a record of it in any state)
    await q("update card_updates set undone_at = now() where id = $1", [updateId]);
    // A choice the user made on "pick one" (a company's job, or "make it rejected") goes back to waiting: the same question again, as a new
    // row (the taken-back choice stays in the history). An email change made by itself does not: that email is never read again.
    if (u.source === "ai_email" && !u.auto) {
      await q(`insert into card_updates (card_id, user_id, to_stage, source, status, summary, email_subject, email_date, due_on, candidates, unsure, run_id, email_key, why, why_stage)
               values ($1, $2, $3, 'ai_email', 'proposed', $4, $5, $6::date, $7::date, $8::bigint[], $9, $10, $11, $12, $13)`,
        [u.candidates.length ? null : u.card_id, userId, u.to_stage, u.summary, u.email_subject, u.email_date, u.due_on, u.candidates, u.unsure, u.run_id, u.email_key, u.why, u.why_stage]);
      return { ok: true, reopened: true };
    }
    return { ok: true };
  }

  /** Take back the last change of a job. */
  async function undoLast(userId: string, cardId: number) {
    const last = await one<{ id: number }>(
      "select id::int from card_updates where card_id = $1 and user_id = $2 and status = 'confirmed' and undone_at is null and from_stage is not null order by id desc limit 1", [cardId, userId]);
    return last ? undoUpdate(userId, last.id) : ({ ok: false, code: "nothing" } as const);
  }

  /** "Yes, that is right" on a suggestion. cardId: which job, when the suggestion was unsure (must be one of its candidates). */
  async function confirmUpdate(userId: string, updateId: number, cardId?: number, make = false): Promise<{ ok: true; changed: boolean; card: number; marked?: true } | { ok: false; code: string }> {
    const u = await one<{ card_id: number | null; to_stage: Stage; due_on: string | null; candidates: number[]; status: UpdateStatus; new_job: NewJob | null; email_date: string | null }>(
      "select card_id::int, to_stage, due_on::text, candidates::int[] as candidates, status, new_job, email_date::text from card_updates where id = $1 and user_id = $2", [updateId, userId]);
    if (!u) return { ok: false, code: "not_found" };
    if (u.status !== "proposed") return { ok: false, code: "already_done" };   // answered before (here or in another tab)
    if (u.new_job) {
      // a letter that confirms an application: one of the waiting jobs, or (`make`) a new followed one
      if (!make && !(cardId && u.candidates.includes(cardId))) return { ok: false, code: "pick_card" };
      const tz = await zoneOf(userId);
      const m = make ? await makeByLetter(userId, u.new_job, u.email_date, tz) : await markByLetter(userId, cardId!, u.email_date, tz);
      if (!m) return { ok: false, code: "not_found" };
      await q(`update card_updates set status = 'confirmed', card_id = $2, decided_at = now(), from_decision = $3, from_decided_at = $4::timestamptz, to_decided_at = $5::timestamptz where id = $1`,
        [updateId, m.card, m.from_decision, m.from_decided_at, m.to_decided_at]);
      return { ok: true, changed: true, card: m.card, marked: true };
    }
    const target = u.card_id ?? (cardId && u.candidates.includes(cardId) ? cardId : null);
    if (!target) return { ok: false, code: "pick_card" };
    const prev = await mine(userId, target);
    if (!prev) return { ok: false, code: "not_found" };
    if (!u.card_id && prev.stage === "dropped") return { ok: false, code: "pick_card" };
    if (prev.stage !== u.to_stage)
      await q("update cards set stage = $3, stage_at = now(), snooze_until = null, next_step = null, due_on = $4::date where id = $1 and user_id = $2", [target, userId, u.to_stage, u.due_on]);
    await q("update card_updates set status = 'confirmed', card_id = $2, from_stage = $3, from_stage_at = $4::timestamptz, decided_at = now(), from_next_step = $5, from_due_on = $6::date, from_saved = true where id = $1",
      [updateId, target, prev.stage, prev.stage_at, prev.next_step, prev.due_on]);
    return { ok: true, changed: prev.stage !== u.to_stage, card: target };
  }

  /** "No, that is wrong": nothing changes. */
  async function dismissUpdate(userId: string, updateId: number): Promise<boolean | "already_done"> {
    if (await one("update card_updates set status = 'dismissed', decided_at = now() where id = $1 and user_id = $2 and status = 'proposed' returning id", [updateId, userId])) return true;
    // it exists but is not waiting any more: answered before, here or in another tab
    return (await one("select 1 as k from card_updates where id = $1 and user_id = $2", [updateId, userId])) ? "already_done" : false;
  }

  // ------------------------------------------------------------------------------------------------ the daily question

  const ASKABLE = `c.user_id = $1 and c.decision = 'want' and c.applied_at is null and c.apply_clicked is not null and c.ask_dismissed_at is null
      and (c.apply_clicked at time zone $3)::date < $2::date and (c.apply_clicked at time zone $3)::date >= $2::date - ${ASK_DAYS}`;

  const askedToday = async (userId: string, day: string) =>
    !!(await one("select 1 as k from events where user_id = $1 and kind = 'track_ask_close' and data->>'day' = $2 limit 1", [userId, day]));

  /** The jobs to ask about today: opened before today (in the user's time zone), not applied, not answered "no". Once a day: nothing after it was closed or answered. */
  async function askToday(userId: string, { today, tz }: Clock) {
    if (await askedToday(userId, today)) return { day: today, closed: true, cards: [] as { id: number; company: string; title: string; clicked_on: string }[], more: 0 };
    const rows = await q<{ id: number; company: string; title: string; clicked_on: string }>(
      `select c.id::int, coalesce(j.company, c.custom->>'company', '') as company, coalesce(j.title, c.custom->>'title', '') as title,
              (c.apply_clicked at time zone $3)::date::text as clicked_on
         ${FROM} where ${ASKABLE} order by c.apply_clicked desc, c.id desc`, [userId, today, tz]);
    return { day: today, closed: false, cards: rows.slice(0, ASK_SHOW).map((r) => ({ ...r, company: clean(r.company) })), more: Math.max(0, rows.length - ASK_SHOW) };
  }

  /** Stop asking for today ("x", or after the user answered everything). Answered jobs are not asked again either way. */
  async function askClose(userId: string, { today }: Clock) {
    if (await askedToday(userId, today)) return;
    await q("insert into events (user_id, kind, data) values ($1, 'track_ask_close', $2::jsonb)", [userId, JSON.stringify({ day: today })]);
  }

  /** One answer. yes: applied, dated the day the apply page was opened. no: not asked again until the user clicks "apply" again. */
  async function askAnswer(userId: string, cardId: number, applied: boolean) {
    if (applied) return markApplied(userId, cardId, "daily_ask", true);
    const r = await one("update cards set ask_dismissed_at = now() where id = $1 and user_id = $2 and applied_at is null returning id", [cardId, userId]);
    return r ? { changed: true } : null;
  }

  /** "None of them": everything still asked is "did not apply", and the box closes for today. */
  async function askNone(userId: string, clock: Clock) {
    await q(`update cards c set ask_dismissed_at = now() where ${ASKABLE}`, [userId, clock.today, clock.tz]);
    await askClose(userId, clock);
  }

  /** Take back a "yes" of the daily question: only the applied record that answer made, and only while nothing changed after it. The click on
   *  "apply" stays (the job is asked about again, dated the same day). Returns false when it cannot be taken back. */
  async function askUndoYes(userId: string, cardId: number) {
    const last = await one<{ id: number; source: Source; from_stage: Stage | null; status: UpdateStatus; undone: boolean }>(
      `select id::int, source, from_stage, status, (undone_at is not null) as undone from card_updates
        where card_id = $1 and user_id = $2 and status = 'confirmed' and undone_at is null order by id desc limit 1`, [cardId, userId]);
    if (!last || last.source !== "daily_ask" || last.from_stage !== null) return false;
    const r = await one<{ id: number }>(
      `update cards set applied_at = null, stage = null, stage_at = null, due_on = null, snooze_until = null, unapplied = null, ask_dismissed_at = null
        where id = $1 and user_id = $2 and applied_at is not null returning id::int`, [cardId, userId]);
    if (!r) return false;
    await q("delete from card_updates where id = $1", [last.id]);
    return true;
  }

  /** Take back a "no" (the job is asked about again tomorrow). */
  async function askUndoNo(userId: string, cardId: number) {
    return !!(await one("update cards set ask_dismissed_at = null where id = $1 and user_id = $2 and applied_at is null returning id", [cardId, userId]));
  }

  // ------------------------------------------------------------------------------------------------ the user's AI

  /** `node oj.mjs applied list`: what the AI needs to match an email to a job. */
  async function appliedForAi(userId: string) {
    const rows = await q<{ card: number; company: string; title: string; ats: string | null; applied_on: string; stage: Stage; due_on: string | null; url: string | null; job_key: string | null }>(
      `select c.id::int as card, coalesce(j.company, c.custom->>'company', '') as company, coalesce(j.title, c.custom->>'title', '') as title, j.ats,
              c.applied_at::date::text as applied_on, coalesce(c.stage, 'applied') as stage, c.due_on::text, j.url, c.job_key
         ${FROM} where c.user_id = $1 and c.applied_at is not null order by c.applied_at desc, c.id desc`, [userId]);
    // application_id: the number read from the job's link or key when it is plain to see, "" when not (the AI matches an email's number to it)
    return rows.map(({ url, job_key, ...r }) => ({ ...r, company: clean(r.company), ats: r.ats ?? "other", application_id: applicationId(url, job_key) }));
  }
  /** The same list for the mail runner's jobs.json. */
  const appliedForMail = appliedForAi;

  /** `applied list` also gives "opened_not_applied": jobs the user wanted and opened the apply page of (the date is the day, in the user's
   *  time zone) but did not mark applied. The AI asks about them once; a "yes" goes in as track submit { card, to_stage: "applied", source: "ai_chat" }. */
  async function openedNotApplied(userId: string, { tz }: Clock) {
    const rows = await q<{ card: number; company: string; title: string; opened_on: string }>(
      `select c.id::int as card, coalesce(j.company, c.custom->>'company', '') as company, coalesce(j.title, c.custom->>'title', '') as title,
              (c.apply_clicked at time zone $2)::date::text as opened_on
         ${FROM} where c.user_id = $1 and c.decision = 'want' and c.applied_at is null and c.apply_clicked is not null and c.ask_dismissed_at is null
        order by c.apply_clicked desc, c.id desc`, [userId, tz]);
    return rows.map((r) => ({ ...r, company: clean(r.company) }));
  }

  /** Jobs applied to today in the user's time zone (the daily limit's "applied" count). A "yes" to the daily question is dated the day
   *  the apply page was opened, so it does not count today; the extension and the "submitted" tick date it now. */
  async function appliedToday(userId: string, { tz }: Clock) {
    return (await one<{ n: number }>(
      `select count(*)::int as n from cards c where c.user_id = $1 and card_counts(c.decision, c.prep, c.prep_error) and c.applied_at is not null
          and (c.applied_at at time zone $2)::date = (now() at time zone $2)::date`, [userId, tz]))?.n ?? 0;
  }

  /** One email suggestion for one job (DEC-013): the change is made at once and recorded (confirmed, auto), with "unsure" when the AI
   *  was not sure. It only waits for the user (proposed) when it cannot be made safely: the user set the stage themselves after the
   *  email's day, or it moves the job backwards (also out of "rejected" / "dropped"). The same email (job, stage, subject, day) is
   *  never taken twice, whatever happened to it. A date alone on the stage the job already has is set too. */
  async function applyEmail(userId: string, card: number, v: { to: Stage; summary: string; subject: string | null; date: string | null; due: string | null; sure: boolean; key?: string | null }, tz: string, runId: string | null) {
    const cur = await mine(userId, card);
    if (!cur) return "skip" as const;
    if (v.to === cur.stage && !(v.due && v.due !== cur.due_on)) return "same_stage" as const;
    if (await emailBeforeApplied(userId, card, v.date, tz)) return "propose" as const;   // older than the application: ask, never change by itself
    const dueOnly = v.to === cur.stage;
    if (!dueOnly && (isRegress(cur.stage, v.to) || (await userChangedAfter(userId, card, v.date, tz)))) return "propose" as const;
    if (dueOnly) await q("update cards set due_on = $3::date where id = $1 and user_id = $2", [card, userId, v.due]);
    else await q("update cards set stage = $3, stage_at = now(), snooze_until = null, next_step = null, due_on = $4::date where id = $1 and user_id = $2", [card, userId, v.to, v.due]);
    await q(`insert into card_updates (card_id, user_id, from_stage, from_stage_at, to_stage, source, status, summary, email_subject, email_date, due_on, decided_at, from_next_step, from_due_on, from_saved, unsure, auto, run_id, email_key)
             values ($1, $2, $3, $4::timestamptz, $5, 'ai_email', 'confirmed', $6, $7, $8::date, $9::date, now(), $10, $11::date, true, $12, true, $13, $14)`,
      [card, userId, cur.stage, cur.stage_at, v.to, v.summary, v.subject, v.date, v.due, cur.next_step, cur.due_on, !v.sure, runId, v.key ?? null]);
    return "auto" as const;
  }

  /** `node oj.mjs track submit`: check every item first; one bad item refuses all (nothing is kept). An email suggestion that names one
   *  job is made at once (see applyEmail); one that cannot tell which job waits for the user (proposed). What the user said in the
   *  chat is recorded at once (confirmed). Everything can be undone on the page. */
  async function submit(userId: string, raw: unknown, { today, tz = "UTC" }: Clock, opts: { runId?: string | null; keys?: boolean } = {}) {
    const runId = typeof opts.runId === "string" && /^[\w-]{1,60}$/.test(opts.runId) ? opts.runId : null;
    const list = Array.isArray(raw) ? raw : [];
    const problems: Problem[] = [];
    const bad = (index: number, where: string, problem: string, zh: string) => { problems.push({ index, where, problem, zh }); };
    if (!Array.isArray(raw) || !raw.length) return { ok: false as const, problems: [{ index: 0, where: "file", problem: "Give a JSON list with at least one item.", zh: "文件要是一个 JSON 列表，至少一条。" }] };
    if (list.length > MAX.items) return { ok: false as const, problems: [{ index: 0, where: "file", problem: `At most ${MAX.items} items at a time.`, zh: `一次最多 ${MAX.items} 条。` }] };
    const ids = new Set<number>();
    for (const it of list) if (it && typeof it === "object") {
      const o = it as Record<string, unknown>;
      for (const v of [o.card, ...(Array.isArray(o.candidates) ? o.candidates : [])]) if (Number.isSafeInteger(v) && (v as number) > 0) ids.add(v as number);
    }
    const found = await q<{ id: number; stage: Stage }>("select id::int, coalesce(stage, 'applied') as stage from cards where user_id = $1 and applied_at is not null and id = any($2::bigint[])", [userId, [...ids]]);
    const owned = new Set(found.map((r) => r.id));
    // jobs not marked applied yet that the user wanted or opened the apply page of: "I applied" said in the chat is allowed for these
    const openable = new Set((await q<{ id: number }>(
      "select id::int from cards where user_id = $1 and applied_at is null and (decision = 'want' or apply_clicked is not null) and id = any($2::bigint[])", [userId, [...ids]])).map((r) => r.id));
    // a job the user gave up on ("dropped") is not a candidate for an unsure suggestion
    const open = new Set(found.filter((r) => r.stage !== "dropped").map((r) => r.id));

    type Ok = { card: number | null; to: Stage; source: "ai_email" | "ai_chat"; summary: string; subject: string | null; date: string | null; due: string | null; cands: number[]; sure: boolean; key: string | null;
      /** an email about an application that is not marked as applied yet: the employer and the words that name the job, as the email has them (no job number) */
      letter: { company: string; words: string } | null };
    // the same email id on entries with different subjects: the AI copied it wrongly, none of them has an id then. (One email giving news
    // for several jobs is one entry for each, with the same subject: normal.)
    const subjectsOfId = new Map<string, Set<string>>();
    for (const it of list) if (it && typeof it === "object") {
      const o = it as Record<string, unknown>;
      if (emailKeyOf(o.email_id)) {
        const s = subjectsOfId.get(o.email_id as string) ?? new Set<string>();
        s.add(normSubject(typeof o.email_subject === "string" ? o.email_subject : ""));
        subjectsOfId.set(o.email_id as string, s);
      }
    }
    const good: { i: number; v: Ok }[] = [];
    list.forEach((it, i) => {
      if (!it || typeof it !== "object" || Array.isArray(it)) return bad(i, "item", "Each item must be an object.", "每一条要是一个对象。");
      const o = it as Record<string, unknown>;
      const before = problems.length;
      const to = o.to_stage;
      if (!isStage(to)) bad(i, "to_stage", `to_stage must be one of ${STAGES.join(", ")}.`, `状态（to_stage）只能是 ${STAGES.join("、")} 之一。`);
      if (o.source !== "ai_email" && o.source !== "ai_chat") bad(i, "source", "source must be \"ai_email\" or \"ai_chat\".", "来源（source）只能是 ai_email 或 ai_chat。");
      const text = (k: "summary" | "email_subject", max: number, zhName: string) => {
        const v = o[k];
        if (v === undefined || v === null) return null;
        if (typeof v !== "string") { bad(i, k, `${k} must be text.`, `${zhName}要是文字。`); return null; }
        const t = tidyText(v);
        const what: string[] = [], whatEn: string[] = [];
        if (EMAIL.test(t)) { what.push("邮箱地址"); whatEn.push("an email address"); }
        if (URL_LIKE.test(t)) { what.push("网址"); whatEn.push("a link"); }
        const long = t.length > max;
        // one sentence of reason for one text, however many things are wrong with it
        if (long || what.length)
          bad(i, k, [long ? `${k} is longer than ${max} characters: keep one sentence.` : "", whatEn.length ? `${k} contains ${whatEn.join(" and ")}: write only the conclusion (no sender, no email text, no links).` : ""].filter(Boolean).join(" "),
            [long ? `${zhName}超过 ${max} 个字` : "", what.length ? `${zhName}里有${what.join("和")}` : ""].filter(Boolean).join("，")
              + (what.length ? "：只写结论，不要放链接，也不要写发件人或邮件原文。" : "：只写一句结论。"));
        return t;
      };
      const summary = text("summary", MAX.summary, "一句话结论");
      const subject = text("email_subject", MAX.subject, "邮件标题");
      if (o.source === "ai_email" && !summary) bad(i, "summary", "An email suggestion needs a summary: one sentence on what the email says.", "邮件建议必须写一句话结论：邮件讲了什么。");
      if (o.source === "ai_email" && !subject) bad(i, "email_subject", "An email suggestion needs email_subject: the subject line of the email.", "邮件建议必须写邮件标题。");
      if (o.source === "ai_email" && (o.email_date === undefined || o.email_date === null)) bad(i, "email_date", "An email suggestion needs email_date: the day the email was sent.", "邮件建议必须写邮件日期：邮件是哪天发的。");
      for (const k of ["email_date", "due_on"] as const) {
        const v = o[k];
        if (v === undefined || v === null) continue;
        if (!isDate(v)) bad(i, k, `${k} must be a date like 2026-12-14.`, `${k === "email_date" ? "邮件日期" : "日期"}要是 2026-12-14 这样的日期。`);
        else if (k === "email_date" && v > dayAfter(today)) bad(i, k, "email_date is in the future.", "邮件日期在未来，不可能。");
      }
      if (o.sure !== undefined && typeof o.sure !== "boolean") bad(i, "sure", "sure must be true or false.", "拿不拿得准（sure）要是 true 或 false。");
      const cands = Array.isArray(o.candidates) ? o.candidates : [];
      if (o.candidates !== undefined && !Array.isArray(o.candidates)) bad(i, "candidates", "candidates must be a list of job numbers.", "候选岗位要是岗位编号的列表。");
      const card = o.card;
      let letter: Ok["letter"] = null;
      if (o.source === "ai_email" && o.company !== undefined && o.company !== null && (card === undefined || card === null) && !cands.length) {
        const name = (k: "company" | "job_title", max: number, zhName: string) => {
          const v = o[k];
          if (v === undefined || v === null) return "";
          const t = typeof v === "string" ? tidyText(v) : "";
          if (typeof v !== "string" || t.length > max || EMAIL.test(t) || /https?:\/\/|www\./i.test(t))
            bad(i, k, `${k} must be the name as the email writes it: at most ${max} characters, no address, no link.`, `${zhName}（${k}）照邮件里写的填，最多 ${max} 个字，不要有邮箱地址或链接。`);
          return t;
        };
        letter = { company: name("company", 120, "公司名"), words: name("job_title", 160, "岗位名") };
        if (!normCompany(letter.company)) bad(i, "company", "company is empty: leave the email out when it does not say which company it is about.", "公司名是空的：邮件没写是哪家公司，就不要交这一条。");
        if (to === "dropped") bad(i, "to_stage", "An email cannot make a job \"dropped\".", "邮件不能把岗位改成「不跟了」（dropped）。");
      } else if (cands.length) {
        if (o.source === "ai_chat") bad(i, "candidates", "What the user said in the chat must name one job: ask the user which one.", "用户在对话里说的必须对到一个岗位：先问用户是哪个。");
        else if (card !== undefined && card !== null) bad(i, "card", "Give either card or candidates, not both.", "岗位编号和候选岗位二选一。");
        else if (cands.length < 2 || cands.length > 10 || new Set(cands).size !== cands.length) bad(i, "candidates", "candidates: 2 to 10 different job numbers.", "候选岗位要 2 到 10 个不同的岗位编号。");
        else if (cands.some((c) => !owned.has(c as number))) bad(i, "candidates", "A candidate is not a job you applied to (see applied list).", "有候选岗位不是投过的岗位（看 applied list）。");
        else if (cands.some((c) => !open.has(c as number))) bad(i, "candidates", "A candidate is a job the user dropped (stage dropped): leave it out.", "有候选岗位用户已经「不跟了」（dropped）：不要列进来。");
      } else if (o.source === "ai_chat" && to === "applied" && Number.isSafeInteger(card) && openable.has(card as number)) {
        // fine: see "opened_not_applied" in applied list
      } else if (!Number.isSafeInteger(card) || !owned.has(card as number)) bad(i, "card", "card must be the number of a job the user applied to (node oj.mjs applied list).", "岗位编号要是用户投过的岗位的编号（node oj.mjs applied list）。");
      if (problems.length === before)
        good.push({ i, v: { letter, card: cands.length || letter ? null : (card as number), to: to as Stage, source: o.source as Ok["source"], summary: summary ?? "", subject, date: typeof o.email_date === "string" ? (o.email_date > today ? today : o.email_date) : null, due: (o.due_on as string) ?? null, cands: cands as number[], sure: o.sure !== false,
          // the fingerprint: from the id (a bad id or none = no fingerprint, the entry is taken all the same); the runner hands one in itself (opts.keys)
          key: o.source !== "ai_email" ? null : emailKeyOf(o.email_id) && (subjectsOfId.get(o.email_id as string)?.size ?? 0) <= 1 ? emailKeyOf(o.email_id)
            : opts.keys && typeof o.email_key === "string" && /^[0-9a-f]{32}$/.test(o.email_key) ? o.email_key : null } });
    });
    if (problems.length) return { ok: false as const, problems };

    const skipped: { index: number; reason: "same_stage" | "duplicate" | "no_job" }[] = [];
    let proposed = 0, recorded = 0, auto = 0;
    let proposedPick = 0;   // of `proposed`: the ones that name several jobs (the page: the job names and "none of these"); the rest name one job and ask "change it / keep it"
    const autoCards: number[] = [];   // jobs an email just changed by itself
    const applied: number[] = [];   // jobs the user's chat words just marked applied: the caller closes their tailor tasks
    // Letters that confirm an application come first: they make the job that other news of the same batch may be about.
    const marked: number[] = [], made: number[] = [];   // of autoCards: waiting jobs a letter marked as applied, and new followed jobs it made
    let proposedNew = 0;                                  // of `proposed`: letters whose application could not be placed
    const rows_ = new Set<number>();
    const isReceipt = (g: { v: Ok }) => !!g.v.letter && g.v.to === "applied";
    good.sort((a, b) => Number(isReceipt(b)) - Number(isReceipt(a)) || a.i - b.i);
    for (const { i, v } of good) {
      if (v.letter && v.to === "applied") {
        const r = await takeReceipt(userId, { ...v.letter, summary: v.summary, subject: v.subject, date: v.date, sure: v.sure, key: v.key }, tz, runId, rows_);
        if (r.did === "marked" || r.did === "made") {
          auto++; autoCards.push(r.card!); (r.did === "made" ? made : marked).push(r.card!);
          if (r.did === "marked") applied.push(r.card!);   // its tailor task is closed by the caller, as for "I applied" said in the chat
        } else if (r.did === "asked") { proposed++; proposedNew++; } else skipped.push({ index: i, reason: r.did });
        continue;
      }
      if (v.letter) {
        // news about an application the AI did not find in the list: the program looks for the job among the ones followed now
        const { applied: list } = await letterJobs(userId, tz);
        const p = placeLetter({ company: v.letter.company, words: v.letter.words }, list.filter((j) => open.has(j.card) || !owned.has(j.card)));
        if (p.kind === "none" || p.cards.length > 10) { skipped.push({ index: i, reason: "no_job" }); continue; }
        if (p.cards.length === 1) { v.card = p.cards[0]; if (p.kind !== "one" && !(p.blank && !p.loose)) v.sure = false; } else v.cands = p.cards;
      }
      if (v.card !== null) {
        const cur = await mine(userId, v.card);
        if (!cur && v.source === "ai_chat" && v.to === "applied") {   // the user said in the chat they applied: dated the day the apply page was opened
          const r = await markApplied(userId, v.card, "ai_chat", true);
          if (r?.changed) { recorded++; applied.push(v.card); } else skipped.push({ index: i, reason: "same_stage" });
          continue;
        }
        if (cur?.stage === v.to && v.source === "ai_chat") { skipped.push({ index: i, reason: "same_stage" }); continue; }
      }
      if (v.source === "ai_chat") {
        const r = await setStage(userId, v.card!, v.to, { source: "ai_chat", summary: v.summary || null, dueOn: v.due });
        if (r?.changed) recorded++; else skipped.push({ index: i, reason: "same_stage" });
        continue;
      }
      const cands = [...v.cands].sort((a, b) => a - b);
      // First: is this the same letter as one on record? Same = the subject is the same (no case, punctuation, dashes, spaces, "Re:"),
      // the day is at most one apart (a time zone, or the answer of an earlier day), the same stage, and the jobs overlap (the record's job
      // and candidates together share one with this letter's job and candidates; the AI may name them differently on the next read).
      // Then, in this order: (1) a question still waiting: a repeat, no new question, nothing changed (a new date goes onto that question);
      // (2) taken back or turned down by the user: a repeat for good; (3) a change that took effect: the record's job decides, not what the
      // AI says now; a new date on a job still in that stage sets the date only, otherwise a repeat; (4) none: a new letter.
      // When both the record and this letter have the email's fingerprint, that alone says whether it is the same letter (subject, day and step
      // are not looked at: the AI may read the step differently). When one side has none, the judgement above is used.
      const mine_ = [...(v.card !== null ? [v.card] : []), ...cands];
      // With both fingerprints equal, the days decide whether the AI took a thread's id for the email's: two days or more apart = another email;
      // the same day or this one a day earlier = the same email read again; this one a day later = the same email when the step is the same
      // (a changed date is news), but a different step on a record that took effect or was turned down is a question for the user (not
      // swallowed, not made by itself). The same fingerprint on no job of the record, from an earlier check, is a question too.
      type Rec = { id: number; to_stage: Stage; email_date: string | null; email_subject: string | null; due_on: string | null; status: UpdateStatus; undone: boolean; card_id: number | null; candidates: number[]; run_id: string | null; email_key: string | null };
      const recRows = await q<Rec>(
        `select id::int, to_stage, email_date::text, email_subject, due_on::text, status, (undone_at is not null) as undone, card_id::int, candidates::int[] as candidates, run_id, email_key
           from card_updates where user_id = $1 and source = 'ai_email'
            and (((card_id = any($3::bigint[]) or candidates && $3::bigint[])
                  and (($4::text is not null and email_key = $4::text) or ((email_key is null or $4::text is null) and email_date between $2::date - 1 and $2::date + 1)))
                 or ($4::text is not null and email_key = $4::text))
          order by id`,
        [userId, v.date, mine_, v.key]);
      // What was read before without leaving a record (the job was in that step already, the entry was skipped): which job this fingerprint was matched to,
      // as records of status "seen" (not shown anywhere). They take part in the same judgement as the records above.
      const seenRows = v.key ? await q<{ card_id: number; to_stage: Stage; email_date: string | null; run_id: string | null }>(
        "select card_id::int, to_stage, email_date::text, run_id from email_seen where user_id = $1 and email_key = $2", [userId, v.key]) : [];
      const rows: Rec[] = [...recRows, ...seenRows.map((s) => ({ id: -1, to_stage: s.to_stage, email_date: s.email_date, email_subject: null, due_on: null, status: "seen" as unknown as UpdateStatus,
        undone: false, card_id: s.card_id, candidates: [] as number[], run_id: s.run_id, email_key: v.key }))];
      const key = normSubject(v.subject);
      const revoked = (m: { status: UpdateStatus; undone: boolean }) => m.undone || m.status === "dismissed";
      const keyed = (m: Rec) => !!v.key && !!m.email_key;
      const overlaps = (m: Rec) => (m.card_id !== null && mine_.includes(m.card_id)) || m.candidates.some((x) => mine_.includes(x));
      const dayNo = (s: string | null) => (s ? Math.round(Date.parse(`${s}T00:00:00Z`) / 86400000) : 0);
      const diff = (m: Rec) => dayNo(v.date) - dayNo(m.email_date);   // > 0: this letter is the later one
      const waiting = (m: Rec) => m.status === "proposed" && !m.undone;
      const sameLetter = (m: Rec) => {
        if (!overlaps(m)) return false;
        if (!keyed(m)) return normSubject(m.email_subject) === key && m.to_stage === v.to;
        if (m.email_key !== v.key || Math.abs(diff(m)) > 1) return false;
        return diff(m) <= 0 || m.to_stage === v.to || waiting(m);
      };
      // a letter turned down or taken back, on the very same day, is the same letter whatever step the AI reads in it this time (no fingerprints)
      const sameDayRevoked = (m: Rec) => overlaps(m) && !keyed(m) && revoked(m) && normSubject(m.email_subject) === key && m.email_date === v.date;
      const alike = rows.filter(sameLetter);
      const pending = alike.filter(waiting);
      // a later reading of the same email moving the date (same step, a day later): the record's date changes; otherwise only a missing date is added
      const moved = (m: Rec) => keyed(m) && diff(m) === 1 && m.to_stage === v.to && !!m.due_on && !!v.due && m.due_on !== v.due;
      if (pending.length) {
        const last = pending[pending.length - 1];
        // a fingerprinted letter has one date: only a date the record lacks is added (same step); without it a different date is news for the record
        const fill = keyed(last) ? (!pending.some((m) => m.due_on) && last.to_stage === v.to) || moved(last) : last.due_on !== v.due;
        if (v.due && fill) await q("update card_updates set due_on = $2::date where id = $1", [last.id, v.due]);
        skipped.push({ index: i, reason: "duplicate" }); continue;
      }
      if (alike.some(revoked) || rows.some(sameDayRevoked)) { skipped.push({ index: i, reason: "duplicate" }); continue; }
      const live = alike.filter((m) => m.status === "confirmed" && !m.undone && m.card_id !== null);
      if (live.length) {
        const rec = [...live].reverse().find((m) => m.card_id === v.card) ?? live[live.length - 1];   // the newest record of that job
        const cur = await mine(userId, rec.card_id!);
        // only a date the record does not have (or a later reading moved), on a job that is still in that stage, is news; the date is set on the record's job
        const news = keyed(rec) ? (!live.some((m) => m.due_on) && rec.to_stage === v.to) || moved(rec) : !live.some((m) => m.due_on === v.due);
        if (v.due && news && cur?.stage === rec.to_stage && cur.stage === v.to) {
          const r = await applyEmail(userId, rec.card_id!, v, tz, runId);
          if (r === "auto") { auto++; autoCards.push(rec.card_id!); continue; }
        }
        skipped.push({ index: i, reason: "duplicate" }); continue;
      }
      // read before, on this job, with no record (it changed nothing): the same letter again changes nothing now either
      if (alike.some((m) => (m.status as string) === "seen" && !(runId && m.run_id === runId))) { skipped.push({ index: i, reason: "duplicate" }); continue; }
      // no record is "the same email" here. A later reading with another step of a record that took effect or was turned down, or the same
      // fingerprint on other jobs than the record's (from an earlier check): the user is asked, nothing is changed by itself.
      const lateRec = [...rows].reverse().find((m) => overlaps(m) && keyed(m) && m.email_key === v.key && diff(m) === 1 && m.to_stage !== v.to);
      const late = !!lateRec;
      const otherJobs = rows.some((m) => !overlaps(m) && keyed(m) && m.email_key === v.key && Math.abs(diff(m)) <= 1 && !(runId && m.run_id === runId));
      const askUser = late || otherJobs;
      // why the user is asked, for the page to say: the same email read as another step the next day (and the step it was read as before), or as other jobs
      const why = late ? "reread_stage" : otherJobs ? "reread_job" : null;
      if (v.card !== null && !askUser) {
        const r = await applyEmail(userId, v.card, v, tz, runId);
        if (r === "auto") { auto++; autoCards.push(v.card); continue; }
        if (r === "same_stage" || r === "skip") { skipped.push({ index: i, reason: "same_stage" }); continue; }
      }
      const prev = v.card !== null ? await mine(userId, v.card) : null;
      await q(`insert into card_updates (card_id, user_id, from_stage, from_stage_at, to_stage, source, status, summary, email_subject, email_date, due_on, candidates, unsure, run_id, email_key, why, why_stage)
               values ($1, $2, $3, $4::timestamptz, $5, 'ai_email', 'proposed', $6, $7, $8::date, $9::date, $10::bigint[], $11, $12, $13, $14, $15)`,
        [v.card, userId, prev?.stage ?? null, prev?.stage_at ?? null, v.to, v.summary, v.subject, v.date, v.due, cands, !v.sure, runId, v.key, why, lateRec?.to_stage ?? null]);
      proposed++;
      if (v.card === null) proposedPick++;
    }
    // every email that was read and matched to a job is remembered by its fingerprint, whatever came of it (a change, a question, nothing): see email_seen
    // (a repeat of something already on record needs no second note: that record, or an earlier note, knows the fingerprint)
    const seen = good.filter(({ i, v }) => v.source === "ai_email" && v.key && !skipped.some((s) => s.index === i && s.reason === "duplicate"));
    if (seen.length) {
      await q("delete from email_seen where at < now() - interval '60 days'");
      for (const { v } of seen) for (const job of new Set([...(v.card !== null ? [v.card] : []), ...v.cands])) await noteSeen(userId, v.key as string, job, v.to, v.date, runId);
    }
    return { ok: true as const, proposed, proposedPick, proposedConfirm: proposed - proposedPick - proposedNew, proposedNew, recorded, auto, autoCards, marked, made, skipped, applied };
  }

  /** Remember that the email with this fingerprint was matched to this job (and read as this step), also when it changed nothing. Only a job of the user's. */
  async function noteSeen(userId: string, key: string, card: number, to: Stage, date: string | null, runId: string | null) {
    if (!/^[0-9a-f]{32}$/.test(key) || !Number.isSafeInteger(card)) return;
    await q(`insert into email_seen (user_id, email_key, card_id, to_stage, email_date, run_id)
             select $1, $2, c.id, $4, $5::date, $6 from cards c where c.id = $3 and c.user_id = $1 on conflict do nothing`, [userId, key, card, to, date, runId]);
  }

  /** How many changes of one run of the daily email check can still be taken back (the job is still where the email put it). */
  async function undoableInRun(userId: string, runId: string) {
    return (await one<{ n: number }>(
      `select count(*)::int as n from card_updates u join cards c on c.id = u.card_id
        where u.user_id = $1 and u.run_id = $2 and u.status = 'confirmed' and u.auto and u.undone_at is null and coalesce(c.stage, 'applied') = u.to_stage`, [userId, runId]))?.n ?? 0;
  }

  /** Take back everything one run of the daily email check changed by itself. A job that changed again since is left as it is (skipped).
   *  What the run left for the user to choose stays as it is (kept = how many are still waiting): they are the user's to answer. That email
   *  is not taken again either way. */
  async function undoRun(userId: string, runId: string) {
    const rows = await q<{ id: number }>(
      "select id::int from card_updates where user_id = $1 and run_id = $2 and undone_at is null and source = 'ai_email' and status = 'confirmed' and auto order by id desc", [userId, runId]);
    let undone = 0, skipped = 0;
    for (const r of rows) {
      const res = await undoUpdate(userId, r.id);
      if (res.ok) undone++; else skipped++;
    }
    return { ok: true as const, undone, skipped, kept: await toPickInRun(userId, runId) };
  }
  /** How many questions of one run the user has answered (a job picked, or "not any of them"). One taken back waits again: not counted. */
  async function pickedInRun(userId: string, runId: string) {
    return (await one<{ n: number }>(
      `select count(*)::int as n from card_updates where user_id = $1 and run_id = $2 and source = 'ai_email' and undone_at is null
          and (status = 'dismissed' or (status = 'confirmed' and not auto))`, [userId, runId]))?.n ?? 0;
  }
  /** How many questions of one run still wait for the user's pick. */
  async function toPickInRun(userId: string, runId: string) {
    // the same questions the page shows and counts: one whose jobs are all at that step already is not one
    return (await letterQuestions(userId, await zoneOf(userId), runId)) + ((await one<{ n: number }>(
      `select count(*)::int as n from card_updates u left join cards c on c.id = u.card_id
        where u.user_id = $1 and u.run_id = $2 and u.source = 'ai_email' and u.status = 'proposed' and u.new_job is null
          and ((u.card_id is not null and c.applied_at is not null and u.to_stage <> coalesce(c.stage, 'applied'))
            or (u.card_id is null and exists (select 1 from cards x where x.id = any(u.candidates) and x.user_id = u.user_id and x.applied_at is not null
                  and coalesce(x.stage, 'applied') <> 'dropped' and coalesce(x.stage, 'applied') <> u.to_stage)))`, [userId, runId]))?.n ?? 0);
  }

  return { appliedList, countsOf, proposals, navCount, history, setStage, noteSeen, undoableInRun, undoRun, toPickInRun, pickedInRun, markApplied, unapply, undoMark, reapply, editCard, snooze, undoUpdate, undoLast, confirmUpdate, dismissUpdate,
    askToday, askClose, askAnswer, askNone, askUndoNo, askUndoYes, appliedForAi, appliedForMail, openedNotApplied, appliedToday, submit };
}
