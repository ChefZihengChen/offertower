-- Work the user hands to their own AI (Claude Code, Codex, Antigravity): the web page makes a task, the AI reads it
-- with `node oj.mjs task get <id>` and hands back its result with `node oj.mjs task submit <id> <file>`. The server
-- checks the result (lib/agent.ts) before anything is kept; a result that fails stays out and the task stays open.
--   base    the base resume from all the facts
--   tailor  the resume and written answers for one card the user wants
create table if not exists public.tasks (
  id          bigserial primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  kind        text not null check (kind in ('base', 'tailor')),
  card_id     bigint references public.cards(id) on delete cascade,
  status      text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  tries       integer not null default 0,
  last_error  jsonb,              -- what the check said about the last result that was refused
  created_at  timestamptz not null default now(),
  done_at     timestamptz
);
create unique index if not exists tasks_one_open on public.tasks(user_id, kind, coalesce(card_id, 0)) where status = 'open';
create index if not exists tasks_user on public.tasks(user_id, status, id);

-- When the user's AI last read this task (`task get`) or had a result refused: the page says "your AI is working on it"
-- from it, and "your AI seems to have stopped" when nothing came in for 15 minutes after it.
alter table public.tasks add column if not exists fetched_at timestamptz;

-- The web page doing a tailor task by itself with the user's own AI tool (web/src/lib/tailor-run.ts). All null on a task
-- nobody asked the page to do, which is what every task made before these columns is: upgrading starts nothing.
--   auto_state  queued (waits for a free place) | running | paused (the user stopped it) | failed
--   auto_step   prepare (the page reads the form) | write | review | fix
--   auto_error  why it failed: a short code (lib/tailor-run-core.ts FAIL_CODES)
--   auto_at     since when it has been in this state; the queue goes by it
--   auto_draft  the draft so far, its round and what was wrong with it, so "continue" goes on from there; emptied when the task ends
--   auto_run    the number of the run the task belongs to. It goes up every time a run starts, is paused or is cancelled, and
--               everything a run writes names its number, so an answer that comes in late changes nothing.
alter table public.tasks add column if not exists auto_state text check (auto_state in ('queued', 'running', 'paused', 'failed'));
alter table public.tasks add column if not exists auto_step text check (auto_step in ('prepare', 'write', 'review', 'fix'));
alter table public.tasks add column if not exists auto_error text;
alter table public.tasks add column if not exists auto_at timestamptz;
alter table public.tasks add column if not exists auto_draft jsonb;
alter table public.tasks add column if not exists auto_run integer not null default 0;
create index if not exists tasks_auto on public.tasks(auto_state, auto_at, id) where auto_state is not null and status = 'open';

-- Changes to the user's rows that must happen once, not on every start (all of these files run on every start).
create table if not exists public.data_changes (
  key      text primary key,
  done_at  timestamptz not null default now()
);

-- Once: "want" used to be both "I like this one" and "prepare it". The jobs marked so, not applied to and never tailored by
-- an AI, go to the saved list: they hold no place in the daily goal and nothing starts by itself. Jobs the user marks in a
-- chat later (`oj.mjs want`) stay wanted, which is why this must not run again.
do $$
begin
  insert into public.data_changes (key) values ('untailored_want_to_saved') on conflict do nothing;
  if not found then return; end if;
  with moved as (
    update public.cards c set decision = 'saved', saved_at = coalesce(c.decided_at, c.created_at), decided_at = null
     where c.decision = 'want' and c.applied_at is null
       and not exists (select 1 from public.packs p where p.card_id = c.id and p.mode = 'agent')
       and not exists (select 1 from public.tasks t where t.card_id = c.id and t.status = 'open' and t.auto_state is not null)
    returning c.id)
  update public.tasks t set status = 'cancelled', done_at = now() from moved where t.card_id = moved.id and t.status = 'open';
end $$;

-- Once: the quote of a fact the user corrected does not back a resume any more (web/src/app/api/facts/route.ts keeps it as
-- quote_before from then on). Facts edited before that are told by "confirmed" (set when the user adds or edits one) and a quote
-- that is not the statement; whether the statement itself was changed is not on file, so all of them are taken for corrected.
do $$
begin
  insert into public.data_changes (key) values ('corrected_facts_quote_before') on conflict do nothing;
  if not found then return; end if;
  update public.facts set content = (content - 'quote') || jsonb_build_object('quote_before', content->'quote')
   where confirmed and coalesce(content->>'quote', '') <> '' and content->>'quote' is distinct from content->>'statement' and not content ? 'quote_before';
end $$;
