-- The four floors for every AI action (docs/specs/AI底线.md, web/src/lib/guard/README.md). Runs on every start, so
-- everything here is safe to run again.
--
--   ai_log       what the user's AI did: append-only, every row carries the SHA-256 of the row before it and its own.
--                It holds no personal information and no content: every text column is a short code (the CHECKs
--                below refuse anything else), and what was written is only a keyed fingerprint.
--   ai_undo      what to put back for each logged write (the old values live here, apart from the log)
--   ai_settings  the one row of settings: whether API billing is allowed, when the user agreed, to which version of
--                the notice, and how many API-billed materials a day
--
-- Nothing points at ai_log with ON DELETE CASCADE, and ai_log points at nothing, so deleting a user or a card can
-- never make a log row disappear.

create table if not exists public.ai_log (
  seq        bigint primary key,
  at         text not null,                      -- ISO time, kept as text so the hash does not depend on formatting
  event      text not null check (event ~ '^[a-z_]{1,24}$'),
  run_id     text check (run_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  actor      text not null check (actor ~ '^[a-z_]{1,24}$'),
  action     text not null check (action ~ '^[a-z0-9_.:/ -]{1,48}$'),
  subject    text check (subject ~ '^[a-z_]{1,16}(:[0-9]{1,12})?$'),
  tool       text check (tool ~ '^[A-Za-z0-9_.:-]{1,40}$'),
  status     text check (status ~ '^[a-z0-9_.:-]{1,40}$'),
  tokens     integer check (tokens >= 0),
  billing    text check (billing in ('subscription', 'api', 'unknown')),
  host       text check (host ~ '^[a-z0-9.-]{1,100}$'),
  digest     text check (digest ~ '^[0-9a-f]{64}$'),
  note       text check (note ~ '^[a-z0-9_.:=,-]{1,80}$'),
  epoch      integer,
  prev_hash  text not null check (prev_hash ~ '^[0-9a-f]{64}$'),
  hash       text not null unique check (hash ~ '^[0-9a-f]{64}$'),
  constraint ai_log_one_successor unique (prev_hash)   -- two rows cannot follow the same row: the chain cannot fork
);

create or replace function public.ai_log_refuse() returns trigger language plpgsql as $$
begin
  raise exception 'ai_log is append-only: % is refused', tg_op using errcode = 'insufficient_privilege';
end $$;

drop trigger if exists ai_log_no_change on public.ai_log;
create trigger ai_log_no_change before update or delete on public.ai_log
  for each row execute function public.ai_log_refuse();
drop trigger if exists ai_log_no_truncate on public.ai_log;
create trigger ai_log_no_truncate before truncate on public.ai_log
  for each statement execute function public.ai_log_refuse();

-- a new row must be the next number and carry the hash of the row before it (the first carries 64 zeros)
create or replace function public.ai_log_link() returns trigger language plpgsql as $$
declare last_seq bigint; last_hash text;
begin
  select seq, hash into last_seq, last_hash from public.ai_log order by seq desc limit 1;
  if new.seq <> coalesce(last_seq, 0) + 1 or new.prev_hash <> coalesce(last_hash, repeat('0', 64)) then
    raise exception 'ai_log row does not follow the last row' using errcode = 'check_violation';
  end if;
  return new;
end $$;
drop trigger if exists ai_log_chain on public.ai_log;
create trigger ai_log_chain before insert on public.ai_log
  for each row execute function public.ai_log_link();

create table if not exists public.ai_undo (
  id              bigserial primary key,
  log_seq         bigint not null references public.ai_log(seq),       -- the commit entry this puts back (no cascade)
  user_id         uuid references auth.users(id) on delete cascade,    -- deleting the user deletes the old values, never the log
  day             text not null,                                       -- the user's local date: "undo everything of today"
  card_id         bigint,                                              -- the job it is about (an applied job cannot be put back)
  label           text,
  ops             jsonb not null,                                      -- [{table, pk, kind, old, new_digest}]
  result          jsonb,                                               -- what the undo did and what it left alone
  undone_log_seq  bigint references public.ai_log(seq),
  undone_at       timestamptz,
  created_at      timestamptz not null default now()
);
-- Old values and the way back are kept for a limited time only (the guard clears them: 30 days after the AI's write, and the
-- way back from an undo 12 seconds after it): `purged_at` says when the old values were cleared.
alter table public.ai_undo add column if not exists purged_at timestamptz;
create index if not exists ai_undo_log on public.ai_undo(log_seq);
-- What a write touched, as codes and counts only (no content): { tables: [{ table, added, changed, removed, columns? }], jobIds: [card numbers] }.
-- Kept after the old values are cleared, so that the log page can still say "added 3 facts", "changed school".
alter table public.ai_undo add column if not exists summary jsonb;
-- When the write's transaction began (the database's own clock): a row is deleted by a take-back only when it was created at or after this.
alter table public.ai_undo add column if not exists tx_at timestamptz;

-- Did the user do anything on this job? A take-back may delete a job the AI added, together with what the app made for it by itself
-- (the resume pack, the form draft, the task), only while this is still null. It is set by the database itself, whatever page or route
-- wrote the change, when a column of the job's progress or decision changes outside an AI write (lib/guard sets oj.ai = 'on' while an
-- AI command writes). The retry buttons and the resume editor set it by hand (their changes are not in these columns).
alter table public.cards add column if not exists user_touched_at timestamptz;
create or replace function public.oj_cards_touch() returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('oj.ai', true), '') <> 'on' and (
       new.decision is distinct from old.decision or new.decided_at is distinct from old.decided_at or new.skip_reasons is distinct from old.skip_reasons
    or new.apply_clicked is distinct from old.apply_clicked or new.applied_at is distinct from old.applied_at
    or new.stage is distinct from old.stage or new.stage_at is distinct from old.stage_at or new.note is distinct from old.note
    or new.next_step is distinct from old.next_step or new.due_on is distinct from old.due_on or new.snooze_until is distinct from old.snooze_until
    or new.unapplied is distinct from old.unapplied or new.ask_dismissed_at is distinct from old.ask_dismissed_at) then
    new.user_touched_at := now();
  end if;
  return new;
end $$;
drop trigger if exists oj_cards_touch on public.cards;
create trigger oj_cards_touch before update on public.cards for each row execute function public.oj_cards_touch();
create index if not exists ai_undo_user_day on public.ai_undo(user_id, day) where undone_at is null;

create table if not exists public.ai_settings (
  id               boolean primary key default true check (id),
  api_enabled      boolean not null default false,
  api_consented_at timestamptz,
  api_doc_version  text,
  api_daily_cap    integer not null default 10 check (api_daily_cap between 1 and 50),
  updated_at       timestamptz not null default now()
);
-- Which data folder the log's backup file (ai-log.jsonl) has been made in: a hash of the folder's path. When the file
-- is gone and this says it was there, it is reported, not made again by itself. `log_backup_restarted_at`: when the user
-- last started a new backup after that.
alter table public.ai_settings add column if not exists log_file_dir text;
alter table public.ai_settings add column if not exists log_backup_restarted_at timestamptz;
-- What "stop all AI" cut short: [{kind, card, at}], kept (also over a resume) until that work is started again or the
-- user dismisses it, so the page can offer "continue these". Kinds and job numbers only, no content.
alter table public.ai_settings add column if not exists interrupted jsonb not null default '[]'::jsonb;

insert into public.ai_settings (id) values (true) on conflict do nothing;

-- What the log's chain does not hold about a run (the log is codes only and cannot be changed): the version of the code it ran
-- under and, when it did not finish, the step and the tool's error words with personal information taken out first
-- (web/src/lib/guard/fail-note.ts). A table of its own, by run number: nothing of the chain's structure changes.
create table if not exists public.ai_run_note (
  run_id      text primary key check (run_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  version     text check (version ~ '^[A-Za-z0-9._+-]{1,40}$'),
  step        text check (step ~ '^[a-z_]{1,16}$'),
  error_state text check (error_state in ('saved', 'none', 'withheld', 'unchecked')),
  error       text check (char_length(error) <= 600),
  removed     text check (removed ~ '^[a-z_,]{0,120}$'),
  at          timestamptz not null default now()
);
