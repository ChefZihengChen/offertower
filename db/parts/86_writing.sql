-- How the user wants resumes and written answers written (docs/specs/写法要求.md). One list per user and area ('resume' |
-- 'answers'). Runs on every start, so everything here is safe to run again.
--
-- The built-in default items are not stored: an item of the default list that nobody touched has no row. A row is made when
-- the user (or their AI) changes or removes a default item (key = the default item's number, text = the new words, null = the
-- default's own words) or adds an item of their own (key null). A removed item is kept with removed = true, so that "undo"
-- puts it back in its place; it counts for nothing else.
--   pos      order in the list: a default item's own place (0, 1, 2 ...); an added one comes after the others (100 and up)
--   said     the user's own words when their AI saved it (what they asked for), never the AI's
--   by       who changed it last: 'user' (the web page) or 'ai' (a command of `node oj.mjs`)
--   version  goes up by one with every change: a save that carries an older number is turned away, not written over

create table if not exists public.writing_prefs (
  id         bigserial primary key,
  user_id    uuid not null references auth.users(id) on delete cascade,
  area       text not null check (area in ('resume', 'answers')),
  key        text check (key is null or key ~ '^[a-z][0-9]{1,3}$'),
  pos        integer not null default 100,
  text       text check (text is null or char_length(text) <= 200),
  removed    boolean not null default false,
  said       text check (said is null or char_length(said) <= 600),
  by         text not null default 'user' check (by in ('user', 'ai')),
  version    integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists writing_prefs_key on public.writing_prefs(user_id, area, key) where key is not null;
create index if not exists writing_prefs_user on public.writing_prefs(user_id, area, pos);
