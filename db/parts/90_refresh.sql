-- When the job list was last refreshed on this computer (a single row, id = 1). Written by lib/refresh-state.ts.
create table if not exists public.refresh_state (
  id int primary key default 1 check (id = 1),
  last_started_at timestamptz, last_success_at timestamptz, status text,
  imported int not null default 0, closed int not null default 0,
  error_code text, error_tail text, updated_at timestamptz not null default now());
-- the last time today's sample cards were swapped for real jobs: how many real cards came in, and when (the page says so once)
alter table public.refresh_state add column if not exists swapped int not null default 0;
alter table public.refresh_state add column if not exists swapped_at timestamptz;
-- The optional extra jobs (public data from Stapply, lib/extra.ts). Only the web page changes these (POST /api/refresh/extra);
-- the AI's door (lib/agent.ts, oj.mjs) cannot.
alter table public.refresh_state add column if not exists extra_choice text;           -- null = never asked (nothing is downloaded) | 'on' | 'off'
alter table public.refresh_state add column if not exists extra_problem text;          -- failed | partial | stale | format: how the last read ended, null = fine
alter table public.refresh_state add column if not exists extra_data_at timestamptz;   -- generated_at of the data in use
alter table public.refresh_state add column if not exists extra_source_at timestamptz; -- generated_at of the newest data the source offered when last looked at
alter table public.refresh_state add column if not exists extra_ok_at timestamptz;     -- when the data was last put into the job library
alter table public.refresh_state add column if not exists extra_first_done_at timestamptz;  -- the first time it went in (since it was last switched on)
alter table public.refresh_state add column if not exists extra_first_added int;
alter table public.refresh_state add column if not exists extra_due_at timestamptz;    -- a refresh with it is due from this time on (just switched on, or a retry); null = none
alter table public.refresh_state add column if not exists extra_fails int not null default 0;  -- reads that failed one after the other: the retry waits longer each time
alter table public.refresh_state add column if not exists extra_base int;  -- big-company jobs the library already held when the user switched it on (kept ones), so "added" counts only new ones
