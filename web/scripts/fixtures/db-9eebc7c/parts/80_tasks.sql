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
