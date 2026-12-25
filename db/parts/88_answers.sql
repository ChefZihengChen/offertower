-- The user's own answers to the questions that every application form asks again (docs/specs/申请表答案记忆.md, phase one).
-- One row per user and kind of question (key: "salary", "start_date", "relocate" ... the list is in web/src/lib/answers.ts). Only what
-- the user (or their AI, on the user's own words) set is stored: a kind with no row is answered the way the app does by default.
-- Runs on every start, so everything here is safe to run again.
--   answer      what goes into the form: "Yes" / "No", or the user's own words (at most 200 characters); salary: the figure as text
--   data        salary only: { mode: "default" | "fixed" | "self", min, max, period: "year" | "hour" } (the default strategy, or a number, or "always mine"),
--               or the user's own rule { mode: "range", at, adjust, floor, fallback, min, max, period } (web/src/lib/salary-rule.ts)
--   expires_on  after this day the answer is no longer filled in: the user is asked to confirm it again (start date, back to school)
--   removed     a deleted answer is kept so that "undo" puts it back; it counts for nothing else
--   said        the user's own words when their AI saved it (what they asked for), never the AI's
--   by          who changed it last: 'user' (the web page) or 'ai' (a command of `node oj.mjs`)
--   version     goes up by one with every change: a save that carries an older number is turned away, not written over

create table if not exists public.answer_memory (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  key        text not null check (key ~ '^[a-z][a-z_]{1,30}$'),
  answer     text check (answer is null or char_length(answer) <= 200),
  data       jsonb,
  expires_on date,
  removed    boolean not null default false,
  said       text check (said is null or char_length(said) <= 600),
  by         text not null default 'user' check (by in ('user', 'ai')),
  version    integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists answer_memory_key on public.answer_memory(user_id, key);
