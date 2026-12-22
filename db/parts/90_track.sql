-- Following the jobs the user applied to (docs/specs/投递跟进.md). Safe to run again on an existing database.
--   cards.stage        applied | assessment | interview | offer | rejected | dropped; null while the job is not applied to
--   cards.stage_at     when the stage last changed
--   cards.note, next_step   the user's own words; due_on: the assessment deadline / interview day / offer reply date
--   cards.snooze_until "wait two more weeks": the "no news" reminder stays quiet until this day
--   cards.ask_dismissed_at  the user said "I did not apply" in the daily question: not asked again until the next click on "apply"
-- card_updates is one row per stage change or suggestion. DEC-007: it keeps one sentence of conclusion and the
-- email's subject line; never an email body, a sender address or any mailbox access.
alter table public.cards add column if not exists stage text check (stage in ('applied', 'assessment', 'interview', 'offer', 'rejected', 'dropped'));
alter table public.cards add column if not exists stage_at timestamptz;
alter table public.cards add column if not exists note text check (length(note) <= 2000);
alter table public.cards add column if not exists next_step text check (length(next_step) <= 500);
alter table public.cards add column if not exists due_on date;
alter table public.cards add column if not exists snooze_until date;
alter table public.cards add column if not exists ask_dismissed_at timestamptz;
-- "I did not apply after all" keeps what the job was (applied day, stage, dates) so taking that back puts it all back
alter table public.cards add column if not exists unapplied jsonb;

-- jobs applied to before this existed count as "applied" from the day the user ticked it
update public.cards set stage = 'applied', stage_at = applied_at where applied_at is not null and stage is null;

create index if not exists cards_user_stage on public.cards(user_id, stage) where applied_at is not null;
create index if not exists cards_user_due on public.cards(user_id, due_on) where due_on is not null;

create table if not exists public.card_updates (
  id            bigserial primary key,
  card_id       bigint references public.cards(id) on delete cascade,   -- null while a suggestion could be any of `candidates`
  user_id       uuid not null references auth.users(id) on delete cascade,
  from_stage    text,
  from_stage_at timestamptz,      -- what the card had before: "undo" puts it back
  to_stage      text not null check (to_stage in ('applied', 'assessment', 'interview', 'offer', 'rejected', 'dropped')),
  source        text not null check (source in ('user', 'ai_email', 'ai_chat', 'extension', 'daily_ask')),
  status        text not null default 'confirmed' check (status in ('confirmed', 'proposed', 'dismissed')),
  summary       text check (length(summary) <= 300),          -- one sentence: what the AI concluded, in its own words
  email_subject text check (length(email_subject) <= 200),    -- the subject line of the email it rests on
  email_date    date,
  due_on        date,             -- a date the suggestion carries (interview day ...), set on the card when confirmed
  candidates    bigint[] not null default '{}',   -- when the job is unsure: the cards it could be
  undone_at     timestamptz,
  created_at    timestamptz not null default now(),
  decided_at    timestamptz
);
-- the next step and date the card had before the change (from_saved: they were recorded): "undo" puts them back too
alter table public.card_updates add column if not exists from_next_step text;
alter table public.card_updates add column if not exists from_due_on date;
alter table public.card_updates add column if not exists from_saved boolean not null default false;
-- "I applied" on a saved job turns it into a wanted one: the decision it had before is kept here so the 5-second Undo puts it back
alter table public.card_updates add column if not exists from_decision text;
alter table public.card_updates add column if not exists from_decided_at timestamptz;
alter table public.card_updates add column if not exists to_decided_at timestamptz;   -- the date the mark wrote on the card: put back only while the card still has it
-- unsure: the AI marked an email change as "could be read another way" (it is made anyway; the page shows a small mark)
-- auto: an email change made by itself (DEC-013), not one the user confirmed on the page
alter table public.card_updates add column if not exists unsure boolean not null default false;
alter table public.card_updates add column if not exists auto boolean not null default false;
-- run_id: which run of the daily email check made it (its id is in status.json): "undo this run" takes back all of them
alter table public.card_updates add column if not exists run_id text check (length(run_id) <= 60);
create index if not exists card_updates_run on public.card_updates(run_id) where run_id is not null;
-- email_key: a fingerprint (sha256, first 32 hex characters) of the mail tool's id of the email it rests on, null when there was none. It tells
-- two emails with the same subject and day apart, and lets a re-read of the same email be recognised. The id itself is never kept.
alter table public.card_updates add column if not exists email_key text check (email_key is null or email_key ~ '^[0-9a-f]{32}$');
create index if not exists card_updates_email_key on public.card_updates(email_key) where email_key is not null;
-- why: why a question exists when it is a second reading of an email already on record: "reread_stage" (the same email now reads as another step on
-- the next day; why_stage = the step it was last read as) or "reread_job" (the same email now names other jobs). Null for every other question.
alter table public.card_updates add column if not exists why text check (why is null or why in ('reread_stage', 'reread_job'));
alter table public.card_updates add column if not exists why_stage text check (why_stage is null or why_stage in ('applied', 'assessment', 'interview', 'offer', 'rejected', 'dropped'));
-- new_job: {"company", "title"} as a letter that confirms an application names them. Only on rows made from such a letter (to_stage 'applied',
-- source 'ai_email'): the waiting job it marked as applied, the job it made (cards.source = 'mail'), or the question it left for the user. With it the
-- same letter, or a second one about the same application, is recognised, also after the user took it back (the job it made is gone then, card_id is null).
alter table public.card_updates add column if not exists new_job jsonb;
create index if not exists card_updates_card on public.card_updates(card_id, id);
create index if not exists card_updates_user_status on public.card_updates(user_id, status);

-- email_seen: which job an email (by its fingerprint) was matched to when it was read, also when that changed nothing (the job was in that step
-- already, the entry was skipped as a repeat). So the same email read again on another day and matched to ANOTHER job (or read as another step) is
-- asked about and not applied by itself. Only the fingerprint (32 hex characters, never the email's id), the job, the step and the email's day; no
-- subject, no text. Goes with the job (cascade); rows older than 60 days are removed when new ones are written. Safe to run again.
create table if not exists public.email_seen (
  user_id    uuid not null references auth.users(id) on delete cascade,
  email_key  text not null check (email_key ~ '^[0-9a-f]{32}$'),
  card_id    bigint not null references public.cards(id) on delete cascade,
  to_stage   text not null check (to_stage in ('applied', 'assessment', 'interview', 'offer', 'rejected', 'dropped')),
  email_date date,
  run_id     text check (run_id is null or length(run_id) <= 60),
  at         timestamptz not null default now(),
  primary key (user_id, email_key, card_id, to_stage)
);
create index if not exists email_seen_at on public.email_seen(at);
