-- Matching (round two, R2-M). Additions only; safe to run again.

-- What the user is looking for: internships, full-time jobs (new graduate / entry level), or both. Asked once in the
-- basics form and editable on /profile. Null = not asked yet: the app then works it out from the graduation date
-- (web/src/lib/labels.ts defaultSeeking), so accounts made before this column keep getting a feed.
alter table public.profiles add column if not exists seeking text;

-- For a user who needs sponsorship, jobs whose posting says it will not sponsor are left out of the daily feed. With
-- this on they come back, ordered after every other job (still useful on OPT). Citizens-only and clearance jobs stay out.
alter table public.profiles add column if not exists show_no_sponsor boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_seeking_check') then
    alter table public.profiles add constraint profiles_seeking_check
      check (seeking is null or seeking in ('internship', 'full_time', 'both'));
  end if;
end $$;
