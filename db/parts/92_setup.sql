-- The onboarding page's own questions about the user's experience (web/src/lib/setup-run.ts), one row per user. Runs on every start, so it is safe to run again.
--   data   the questions written for this user, what they answered until it is recorded as facts (then the words are taken out: the facts keep the quote),
--          and which step failed with which code. Where the talk stands (what is asked, what is left) is not here but in profiles.onboarding.interview,
--          because the user's AI in a chat goes on from the same place.

create table if not exists public.setup_talk (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  data       jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
