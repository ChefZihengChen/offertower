-- When the job list was last refreshed on this computer (a single row, id = 1). Written by lib/refresh-state.ts.
create table if not exists public.refresh_state (
  id int primary key default 1 check (id = 1),
  last_started_at timestamptz, last_success_at timestamptz, status text,
  imported int not null default 0, closed int not null default 0,
  error_code text, error_tail text, updated_at timestamptz not null default now());
