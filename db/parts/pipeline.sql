-- What the job-library pipeline (coming in a later release) records about its runs, and how old jobs are cleaned up.
-- Like schema.sql: run after it, safe to run again.

-- ---------------------------------------------------------------- one row per run of the daily refresh
-- Inserted with status 'running' when a run starts, updated once when it ends. A row left on 'running' means the run
-- was killed before it could report.
create table if not exists public.pipeline_runs (
  id           bigserial primary key,
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  status       text not null default 'running',     -- running | ok | partial | aborted | failed (pipeline/README.md)
  counts       jsonb not null default '{}'::jsonb,  -- employers, postings, candidates, open_before, todo, backlog, boards_failed,
                                                    -- fetched, no_text, parsed, parse_failed, usd, loaded, loaded_parsed, dropped,
                                                    -- kept_parsed, moved, closed, closed_dropped, reopened, no_record, written,
                                                    -- load_failed, stripped, deleted: each explained in pipeline/README.md
  failures     jsonb not null default '[]'::jsonb,  -- [{kind: board|parse|load|guard|step, key, error}], first 500
  error        text                                 -- why the run was aborted or failed, in one line
);
create index if not exists pipeline_runs_started on public.pipeline_runs(started_at desc);

-- jobs.status gains a third value. The column has no check constraint (schema.sql: plain text), so nothing to alter.
comment on column public.jobs.status is
  'open | closed | dropped. dropped: read and parsed, but not a job for the product (not in the US, a talent pool, a gig); kept without text so the daily run does not read and parse it again. Pages must show only open jobs.';

-- ---------------------------------------------------------------- cards follow their job when its key changes
-- cards.job_key -> jobs.job_key was "on delete set null" only. The loader now keeps a job's job_key for good, but if
-- a key is ever changed (by hand, or by a future loader) every card on it must follow instead of failing the update.
-- The constraint was declared inline in schema.sql, so Postgres named it cards_job_key_fkey; it is looked up by what
-- it does, not by name, and replaced only when it does not cascade yet.
do $$
declare c record; has_cascade boolean := false;
begin
  for c in
    select con.conname, con.confupdtype
      from pg_constraint con
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any (con.conkey)
     where con.contype = 'f' and con.conrelid = 'public.cards'::regclass and con.confrelid = 'public.jobs'::regclass
       and array_length(con.conkey, 1) = 1 and a.attname = 'job_key'
  loop
    if c.confupdtype = 'c' then
      has_cascade := true;
    else
      execute format('alter table public.cards drop constraint %I', c.conname);
    end if;
  end loop;
  if not has_cascade then
    alter table public.cards add constraint cards_job_key_fkey foreign key (job_key)
      references public.jobs(job_key) on update cascade on delete set null;
  end if;
end $$;

-- ---------------------------------------------------------------- retention: closed jobs stop taking space
-- Called at the end of every daily run (POST /rest/v1/rpc/jobs_retention with the secret key).
--   1. closed for strip_days or more, and no card that is wanted, saved or still waiting in a feed: the text, the parse
--      and jd_hash are emptied. The empty jd_hash is the signal: if the job comes back, the daily run reads and
--      parses it again (pipeline/common.py job_done) instead of reopening a row without a JD.
--   2. closed for delete_days or more and no card at all: the row is deleted.
--   3. closed with a wanted or saved card: everything stays (the user may regenerate the materials).
-- A waiting card is live on the same test the site uses (web/src/lib/cards.ts: expires_on is null or not passed).
-- Rows the pipeline dropped and later closed already have no text and no jd_hash; rule 2 removes them.
create or replace function public.jobs_retention(strip_days int default 3, delete_days int default 14)
returns jsonb language plpgsql set search_path = public as $$
declare s int; d int;
begin
  update jobs j set jd_text = null, parsed = null, jd_hash = null
   where j.status = 'closed' and j.closed_on <= current_date - strip_days
     and (j.jd_hash is not null or j.jd_text is not null or j.parsed is not null)
     and not exists (select 1 from cards c where c.job_key = j.job_key
       and (c.decision in ('want', 'saved')
            or (c.decision = 'pending' and coalesce(c.expires_on, current_date) >= current_date)));
  get diagnostics s = row_count;
  delete from jobs j
   where j.status = 'closed' and j.closed_on <= current_date - delete_days
     and not exists (select 1 from cards c where c.job_key = j.job_key);
  get diagnostics d = row_count;
  return jsonb_build_object('stripped', s, 'deleted', d);
end $$;
