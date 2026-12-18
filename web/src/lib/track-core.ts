// Following the jobs the user applied to (docs/specs/投递跟进.md): the stage of each job, the reminders, the
// suggestions the user's AI hands in (the user confirms them on the web page), the daily "did you apply?" question.
// No server imports and the database passed in, so the tests run it on a plain PGlite (lib/track.ts binds the real one).
//
// DEC-007: a suggestion keeps one sentence of conclusion and the email's subject line. Never an email body, a sender
// address or any mailbox access: the checks below refuse text that carries an email address, and the columns are short.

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
export type TrackItem = JobLine & {
  url: string | null; applied_at: string; stage_at: string; note: string | null; next_step: string | null; due_on: string | null;
  snooze_until: string | null; same_company: number; pending: number; reminder: Reminder;
};
export type Proposal = {
  id: number; source: Source; to_stage: Stage; summary: string | null; email_subject: string | null; email_date: string | null; due_on: string | null;
  created_at: string; card: JobLine | null; candidates: JobLine[]; regress: boolean;
};
export type HistoryLine = {
  id: number; from_stage: Stage | null; to_stage: Stage; source: Source; status: UpdateStatus; summary: string | null;
  email_subject: string | null; email_date: string | null; created_at: string; undone: boolean;
};

const LINE = `c.id::int as id, coalesce(j.company, c.custom->>'company', '') as company, coalesce(j.title, c.custom->>'title', '') as title,
  j.ats as ats, coalesce(c.stage, 'applied') as stage`;
const FROM = `from cards c left join jobs j on j.job_key = c.job_key`;
const clean = (s: string) => s.replace(/\s+-\s+(Website|LinkedIn|Indeed|Careers?)\b.*$/i, "").trim();
const lineOf = (r: JobLine): JobLine => ({ ...r, company: clean(r.company) });

export function trackWith({ q, one }: Db) {
  const mine = (userId: string, cardId: number) => one<{ stage: Stage; stage_at: string | null; next_step: string | null; due_on: string | null }>(
    "select coalesce(stage, 'applied') as stage, stage_at::text, next_step, due_on::text from cards where id = $1 and user_id = $2 and applied_at is not null", [cardId, userId]);

  // ------------------------------------------------------------------------------------------------ reading

  /** Jobs the user applied to, with reminders; sorted: reminders first, then the newest change. */
  async function appliedList(userId: string, { today, tz }: Clock): Promise<TrackItem[]> {
    const rows = await q<Omit<TrackItem, "reminder" | "same_company"> & { quiet_days: number; due_in: number | null }>(
      `select ${LINE}, coalesce(j.url, c.custom->>'url') as url, c.applied_at::text, coalesce(c.stage_at, c.applied_at)::text as stage_at,
              c.note, c.next_step, c.due_on::text, c.snooze_until::text,
              ($2::date - (coalesce(c.stage_at, c.applied_at) at time zone $3)::date)::int as quiet_days,
              (c.due_on - $2::date)::int as due_in,
              (select count(*)::int from card_updates u where u.card_id = c.id and u.status = 'proposed' and u.to_stage <> coalesce(c.stage, 'applied')) as pending
         ${FROM} where c.user_id = $1 and c.applied_at is not null`, [userId, today, tz]);
    const per = new Map<string, number>();
    for (const r of rows) { const k = clean(r.company).toLowerCase(); per.set(k, (per.get(k) ?? 0) + 1); }
    const items = rows.map(({ quiet_days, due_in, ...r }): TrackItem => ({
      ...r, company: clean(r.company), same_company: per.get(clean(r.company).toLowerCase()) ?? 1,
      reminder: reminderOf({ stage: r.stage, quietDays: quiet_days, snoozeUntil: r.snooze_until, dueIn: due_in }, today),
    }));
    const rank = (i: TrackItem) => (i.reminder ? (i.reminder.kind === "quiet" ? 1 : 0) : 2);
    return items.sort((a, b) => rank(a) - rank(b)
      || (a.reminder && b.reminder && a.reminder.kind !== "quiet" && b.reminder.kind !== "quiet" ? (a.due_on ?? "").localeCompare(b.due_on ?? "") : 0)
      || (a.reminder?.kind === "quiet" && b.reminder?.kind === "quiet" ? b.reminder.days - a.reminder.days : 0)
      || b.stage_at.localeCompare(a.stage_at) || b.id - a.id);
  }

  /** Counts for the filter buttons. remind: jobs with a reminder; active: not rejected or dropped. */
  function countsOf(items: TrackItem[]) {
    const by = Object.fromEntries(STAGES.map((s) => [s, items.filter((i) => i.stage === s).length])) as Record<Stage, number>;
    return { all: items.length, active: items.filter((i) => ACTIVE.includes(i.stage)).length, remind: items.filter((i) => i.reminder).length, ...by };
  }

  /** The suggestions waiting for the user. A suggestion that says what the job already is, is left out. */
  async function proposals(userId: string): Promise<Proposal[]> {
    const rows = await q<Omit<Proposal, "card" | "candidates" | "regress"> & { card_id: number | null; cand: number[] }>(
      `select u.id::int, u.source, u.to_stage, u.summary, u.email_subject, u.email_date::text, u.due_on::text, u.created_at::text, u.card_id::int,
              u.candidates::int[] as cand
         from card_updates u where u.user_id = $1 and u.status = 'proposed' order by u.id`, [userId]);
    if (!rows.length) return [];
    const ids = [...new Set(rows.flatMap((r) => [...(r.card_id ? [r.card_id] : []), ...r.cand]))];
    const lines = new Map((await q<JobLine>(`select ${LINE} ${FROM} where c.user_id = $1 and c.applied_at is not null and c.id = any($2::bigint[])`, [userId, ids]))
      .map((l) => [l.id, lineOf(l)]));
    const out: Proposal[] = [];
    for (const { card_id, cand, ...r } of rows) {
      if (card_id) {
        const card = lines.get(card_id);
        if (!card || card.stage === r.to_stage) continue;
        out.push({ ...r, card, candidates: [], regress: isRegress(card.stage, r.to_stage) });
      } else {
        const candidates = cand.map((i) => lines.get(i)).filter((l): l is JobLine => !!l && l.stage !== "dropped");
        if (candidates.length) out.push({ ...r, card: null, candidates, regress: false });
      }
    }
    return out;
  }

  /** The number on the navigation: suggestions to confirm plus dates that are close or past. Not the 14-day quiet ones. One query. */
  async function navCount(userId: string): Promise<number> {
    const sql = (today: string) => `select
        (select count(*)::int from card_updates u left join cards c on c.id = u.card_id
          where u.user_id = $1 and u.status = 'proposed'
            and ((u.card_id is not null and c.applied_at is not null and u.to_stage <> coalesce(c.stage, 'applied'))
              or (u.card_id is null and exists (select 1 from cards x where x.id = any(u.candidates) and x.user_id = u.user_id and x.applied_at is not null and coalesce(x.stage, 'applied') <> 'dropped')))) +
        (select count(*)::int from cards c where c.user_id = $1 and c.applied_at is not null and c.stage in ('assessment', 'interview', 'offer')
            and c.due_on is not null and c.due_on <= ${today} + ${DUE_SOON_DAYS}) as n`;
    try {
      return (await one<{ n: number }>(sql("(now() at time zone (select timezone from profiles where user_id = $1))::date"), [userId]))?.n ?? 0;
    } catch {
      return (await one<{ n: number }>(sql("current_date"), [userId]))?.n ?? 0;   // a time zone the database does not know
    }
  }

  async function history(userId: string, cardId: number): Promise<HistoryLine[]> {
    return q<HistoryLine>(
      `select id::int, from_stage, to_stage, source, status, summary, email_subject, email_date::text, created_at::text, (undone_at is not null) as undone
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
    const c = await one<{ applied_at: string | null }>("select applied_at::text from cards where id = $1 and user_id = $2", [cardId, userId]);
    if (!c) return null;
    if (c.applied_at) return { changed: false };
    // a job applied to straight from the saved list becomes a wanted one of today
    await q(`update cards set applied_at = case when $3 then coalesce(apply_clicked, now()) else now() end, apply_clicked = coalesce(apply_clicked, now()),
                              decision = case when decision = 'saved' then 'want' else decision end, decided_at = case when decision = 'saved' then now() else decided_at end,
                              stage = 'applied', stage_at = case when $3 then coalesce(apply_clicked, now()) else now() end, ask_dismissed_at = null, unapplied = null
              where id = $1 and user_id = $2`, [cardId, userId, fromClick]);
    await q(`insert into card_updates (card_id, user_id, from_stage, to_stage, source, status, decided_at) values ($1, $2, null, 'applied', $3, 'confirmed', now())`, [cardId, userId, source]);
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
    return !!r;
  }

  /** Take back "I did not apply": applied again as it was (same day, stage, dates). A job with nothing kept is marked applied now. */
  async function reapply(userId: string, cardId: number) {
    const r = await one<{ id: number }>(
      `update cards set applied_at = (unapplied->>'applied_at')::timestamptz, apply_clicked = (unapplied->>'apply_clicked')::timestamptz,
              stage = coalesce(unapplied->>'stage', 'applied'), stage_at = (unapplied->>'stage_at')::timestamptz,
              due_on = (unapplied->>'due_on')::date, snooze_until = (unapplied->>'snooze_until')::date, ask_dismissed_at = null, unapplied = null
        where id = $1 and user_id = $2 and applied_at is null and unapplied is not null returning id::int`, [cardId, userId]);
    if (r) return { changed: true };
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
  async function undoUpdate(userId: string, updateId: number): Promise<{ ok: true } | { ok: false; code: string }> {
    const u = await one<{ id: number; card_id: number | null; from_stage: Stage | null; from_stage_at: string | null; to_stage: Stage; source: Source; status: UpdateStatus; due_on: string | null; undone: boolean;
      from_next_step: string | null; from_due_on: string | null; from_saved: boolean }>(
      "select id::int, card_id::int, from_stage, from_stage_at::text, to_stage, source, status, due_on::text, (undone_at is not null) as undone, from_next_step, from_due_on::text, from_saved from card_updates where id = $1 and user_id = $2", [updateId, userId]);
    if (!u) return { ok: false, code: "not_found" };
    if (u.status === "proposed" || u.undone) return { ok: true };
    if (u.status === "dismissed") {
      await q("update card_updates set status = 'proposed', decided_at = null where id = $1", [updateId]);
      return { ok: true };
    }
    if (!u.card_id) return { ok: false, code: "not_found" };
    if (!u.from_stage) return { ok: false, code: "first" };
    const cur = await mine(userId, u.card_id);
    if (!cur || cur.stage !== u.to_stage) return { ok: false, code: "moved_on" };
    // the next step and date the job had before come back too (records from before they were kept only take away the date the change brought)
    await q(`update cards set stage = $3, stage_at = $4::timestamptz,
                              next_step = case when $6 then $7 else next_step end,
                              due_on = case when $6 then $8::date when due_on = $5::date then null else due_on end
              where id = $1 and user_id = $2`,
      [u.card_id, userId, u.from_stage, u.from_stage_at, u.due_on, u.from_saved, u.from_next_step, u.from_due_on]);
    // an email suggestion goes back to waiting for the user's answer; the other changes stay in the record, struck out
    if (u.source === "ai_email") await q("update card_updates set status = 'proposed', decided_at = null where id = $1", [updateId]);
    else await q("update card_updates set undone_at = now() where id = $1", [updateId]);
    return { ok: true };
  }

  /** Take back the last change of a job. */
  async function undoLast(userId: string, cardId: number) {
    const last = await one<{ id: number }>(
      "select id::int from card_updates where card_id = $1 and user_id = $2 and status = 'confirmed' and undone_at is null and from_stage is not null order by id desc limit 1", [cardId, userId]);
    return last ? undoUpdate(userId, last.id) : ({ ok: false, code: "nothing" } as const);
  }

  /** "Yes, that is right" on a suggestion. cardId: which job, when the suggestion was unsure (must be one of its candidates). */
  async function confirmUpdate(userId: string, updateId: number, cardId?: number): Promise<{ ok: true; changed: boolean; card: number } | { ok: false; code: string }> {
    const u = await one<{ card_id: number | null; to_stage: Stage; due_on: string | null; candidates: number[] }>(
      "select card_id::int, to_stage, due_on::text, candidates::int[] as candidates from card_updates where id = $1 and user_id = $2 and status = 'proposed'", [updateId, userId]);
    if (!u) return { ok: false, code: "not_found" };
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
  async function dismissUpdate(userId: string, updateId: number) {
    return !!(await one("update card_updates set status = 'dismissed', decided_at = now() where id = $1 and user_id = $2 and status = 'proposed' returning id", [updateId, userId]));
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
    const rows = await q<{ card: number; company: string; title: string; ats: string | null; applied_on: string; stage: Stage; due_on: string | null }>(
      `select c.id::int as card, coalesce(j.company, c.custom->>'company', '') as company, coalesce(j.title, c.custom->>'title', '') as title, j.ats,
              c.applied_at::date::text as applied_on, coalesce(c.stage, 'applied') as stage, c.due_on::text
         ${FROM} where c.user_id = $1 and c.applied_at is not null order by c.applied_at desc, c.id desc`, [userId]);
    return rows.map((r) => ({ ...r, company: clean(r.company), ats: r.ats ?? "other" }));
  }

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

  /** `node oj.mjs track submit`: check every item first; one bad item refuses all (nothing is kept). Email suggestions wait for the
   *  user (proposed); what the user said in the chat is recorded at once (confirmed) and can be undone on the page. */
  async function submit(userId: string, raw: unknown, { today }: Clock) {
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

    type Ok = { card: number | null; to: Stage; source: "ai_email" | "ai_chat"; summary: string; subject: string | null; date: string | null; due: string | null; cands: number[] };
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
        else if (k === "email_date" && v > today) bad(i, k, "email_date is in the future.", "邮件日期在未来，不可能。");
      }
      const cands = Array.isArray(o.candidates) ? o.candidates : [];
      if (o.candidates !== undefined && !Array.isArray(o.candidates)) bad(i, "candidates", "candidates must be a list of job numbers.", "候选岗位要是岗位编号的列表。");
      const card = o.card;
      if (cands.length) {
        if (o.source === "ai_chat") bad(i, "candidates", "What the user said in the chat must name one job: ask the user which one.", "用户在对话里说的必须对到一个岗位：先问用户是哪个。");
        else if (card !== undefined && card !== null) bad(i, "card", "Give either card or candidates, not both.", "岗位编号和候选岗位二选一。");
        else if (cands.length < 2 || cands.length > 10 || new Set(cands).size !== cands.length) bad(i, "candidates", "candidates: 2 to 10 different job numbers.", "候选岗位要 2 到 10 个不同的岗位编号。");
        else if (cands.some((c) => !owned.has(c as number))) bad(i, "candidates", "A candidate is not a job you applied to (see applied list).", "有候选岗位不是投过的岗位（看 applied list）。");
        else if (cands.some((c) => !open.has(c as number))) bad(i, "candidates", "A candidate is a job the user dropped (stage dropped): leave it out.", "有候选岗位用户已经「不跟了」（dropped）：不要列进来。");
      } else if (o.source === "ai_chat" && to === "applied" && Number.isSafeInteger(card) && openable.has(card as number)) {
        // fine: see "opened_not_applied" in applied list
      } else if (!Number.isSafeInteger(card) || !owned.has(card as number)) bad(i, "card", "card must be the number of a job the user applied to (node oj.mjs applied list).", "岗位编号要是用户投过的岗位的编号（node oj.mjs applied list）。");
      if (problems.length === before)
        good.push({ i, v: { card: cands.length ? null : (card as number), to: to as Stage, source: o.source as Ok["source"], summary: summary ?? "", subject, date: (o.email_date as string) ?? null, due: (o.due_on as string) ?? null, cands: cands as number[] } });
    });
    if (problems.length) return { ok: false as const, problems };

    const skipped: { index: number; reason: "same_stage" | "duplicate" }[] = [];
    let proposed = 0, recorded = 0;
    const applied: number[] = [];   // jobs the user's chat words just marked applied: the caller closes their tailor tasks
    for (const { i, v } of good) {
      if (v.card !== null) {
        const cur = await mine(userId, v.card);
        if (!cur && v.source === "ai_chat" && v.to === "applied") {   // the user said in the chat they applied: dated the day the apply page was opened
          const r = await markApplied(userId, v.card, "ai_chat", true);
          if (r?.changed) { recorded++; applied.push(v.card); } else skipped.push({ index: i, reason: "same_stage" });
          continue;
        }
        if (cur?.stage === v.to) { skipped.push({ index: i, reason: "same_stage" }); continue; }
      }
      if (v.source === "ai_chat") {
        const r = await setStage(userId, v.card!, v.to, { source: "ai_chat", summary: v.summary || null, dueOn: v.due });
        if (r?.changed) recorded++; else skipped.push({ index: i, reason: "same_stage" });
        continue;
      }
      const same = await one(
        `select 1 as k from card_updates where user_id = $1 and status = 'proposed' and to_stage = $2 and card_id is not distinct from $3::bigint and candidates = $4::bigint[] limit 1`,
        [userId, v.to, v.card, [...v.cands].sort((a, b) => a - b)]);
      if (same) { skipped.push({ index: i, reason: "duplicate" }); continue; }
      const prev = v.card !== null ? await mine(userId, v.card) : null;
      await q(`insert into card_updates (card_id, user_id, from_stage, from_stage_at, to_stage, source, status, summary, email_subject, email_date, due_on, candidates)
               values ($1, $2, $3, $4::timestamptz, $5, 'ai_email', 'proposed', $6, $7, $8::date, $9::date, $10::bigint[])`,
        [v.card, userId, prev?.stage ?? null, prev?.stage_at ?? null, v.to, v.summary, v.subject, v.date, v.due, [...v.cands].sort((a, b) => a - b)]);
      proposed++;
    }
    return { ok: true as const, proposed, recorded, skipped, applied };
  }

  return { appliedList, countsOf, proposals, navCount, history, setStage, markApplied, unapply, reapply, editCard, snooze, undoUpdate, undoLast, confirmUpdate, dismissUpdate,
    askToday, askClose, askAnswer, askNone, askUndoNo, askUndoYes, appliedForAi, openedNotApplied, appliedToday, submit };
}
