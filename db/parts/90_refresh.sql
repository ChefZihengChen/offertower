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
alter table public.refresh_state add column if not exists extra_choice text;           -- null = never asked (counts as on) | 'on' | 'off' (only 'off' is off)
alter table public.refresh_state add column if not exists extra_problem text;          -- failed | partial | stale | format: how the last read ended, null = fine
alter table public.refresh_state add column if not exists extra_data_at timestamptz;   -- generated_at of the data in use
alter table public.refresh_state add column if not exists extra_source_at timestamptz; -- generated_at of the newest data the source offered when last looked at
alter table public.refresh_state add column if not exists extra_ok_at timestamptz;     -- when the data was last put into the job library
alter table public.refresh_state add column if not exists extra_first_done_at timestamptz;  -- the first time it went in (since it was last switched on)
alter table public.refresh_state add column if not exists extra_first_added int;
alter table public.refresh_state add column if not exists extra_due_at timestamptz;    -- a refresh with it is due from this time on (just switched on, or a retry); null = none
alter table public.refresh_state add column if not exists extra_fails int not null default 0;  -- reads that failed one after the other: the retry waits longer each time
alter table public.refresh_state add column if not exists extra_base int;  -- big-company jobs the library already held when the user switched it on (kept ones), so "added" counts only new ones
-- The big-company jobs download by themselves (default on; extra_choice null counts as on, only 'off' is off). A web page that is open
-- asks, the first time each day, whether there is something to download; what it does with the answer is kept here.
alter table public.refresh_state add column if not exists extra_prompt_day text;           -- the user's local day (YYYY-MM-DD) on which the pop-up was shown / the download started by itself
alter table public.refresh_state add column if not exists extra_skip_until timestamptz;    -- "not today": no download and no import of these jobs until the end of the user's day
alter table public.refresh_state add column if not exists extra_quiet boolean not null default false;   -- "no pop-up each day": start without asking
alter table public.refresh_state add column if not exists extra_retry_day text;            -- the day extra_retries counts
alter table public.refresh_state add column if not exists extra_retries int not null default 0;  -- downloads started again by themselves today (at most 2)
alter table public.refresh_state add column if not exists extra_pending_at timestamptz;    -- the date of data that is downloaded but not in the library yet
alter table public.refresh_state add column if not exists extra_added int;                 -- jobs the last import added
alter table public.refresh_state add column if not exists extra_in_day text;                -- the user's day (YYYY-MM-DD) on which jobs of this kind last went into the library; extra_added counts that day only
alter table public.refresh_state add column if not exists extra_bytes double precision;    -- bytes the last download really fetched
alter table public.refresh_state add column if not exists extra_busy_day text;             -- the day a download was started and has not ended yet; still set when the program starts means it was cut short
