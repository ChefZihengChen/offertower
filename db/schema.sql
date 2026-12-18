-- The app's database: an embedded Postgres (PGlite) on the user's own computer, in web/.devdata/pg. web/src/lib/db.ts
-- runs db/local_auth.sql, this file and db/parts/*.sql in that order on every start; all are safe to run again.
-- There is one local user; every per-user query still filters on its id.
--
-- Shared data, written only by the pipeline:
--   employers        one row per employer as the H-1B data names it, with its filing history
--   employer_aliases company names seen on job boards -> employer
--   jobs             one row per open or recently closed job (one group of postings): board fields, the JD, the
--                    fields parsed out of it (by Claude, or by rules until Claude has read it), sponsorship status
-- Per user:
--   profiles         who the user is and what they want: sponsorship, visa status, school, graduation, targets
--   onboarding_turns the onboarding conversation, one row per message (an uploaded resume is one user turn)
--   facts            what onboarding learned, one row per fact, each tied to the turn (and sentence) it came from
--   base_resumes     the base resume built from the facts, one row per version
--   feeds            one row per user per day: the daily batch of up to 10 jobs
--   cards            one row per user per job: from the feed, a search or a pasted link; what the user decided,
--                    whether the materials are ready, whether they clicked through to apply
--   packs            the tailored resume and the application answers for one card
--   events           what users did (opened, swiped, copied, downloaded, clicked apply), append only
--   ai_calls         every Claude call: purpose, tokens, dollars

create extension if not exists pg_trgm;

-- ---------------------------------------------------------------- shared data

create table if not exists public.employers (
  employer_id      text primary key,                 -- normalized name, e.g. "openai"
  display_name     text not null,                    -- the most common spelling in the filings
  lca_by_year      jsonb not null default '{}'::jsonb,  -- {"2025": {"certified": 412, "denied": 3, "withdrawn": 9}, ...} fiscal years, H-1B only
  lca_recent       integer not null default 0,       -- certified H-1B LCAs in the last two fiscal years in the data
  last_lca_year    integer,                          -- latest fiscal year with a certified H-1B LCA
  approvals_by_year jsonb not null default '{}'::jsonb, -- USCIS initial / continuing approvals and denials by fiscal year
  top_titles       jsonb not null default '[]'::jsonb,
  top_soc          jsonb not null default '[]'::jsonb,
  top_states       jsonb not null default '[]'::jsonb,
  sources          jsonb not null default '[]'::jsonb,  -- [{"source": "USCIS", "years": "FY2021-FY2023", "file": "..."}]
  updated_at       timestamptz not null default now()
);
create index if not exists employers_name_trgm on public.employers using gin (display_name gin_trgm_ops);

create table if not exists public.employer_aliases (
  alias        text primary key,                     -- normalized board company name
  employer_id  text references public.employers(employer_id) on delete cascade,  -- null: checked, no match
  method       text not null,                        -- exact | stripped | manual | none
  updated_at   timestamptz not null default now()
);

create table if not exists public.jobs (
  job_key            text primary key,               -- greenhouse:openai:123: the first posting of the group
  group_key          text not null unique,           -- company + normalized title: the same job posted in many places is one row
  job_keys           text[] not null default '{}',   -- every posting of the group
  company            text not null,                  -- as the job board names it
  employer_id        text references public.employers(employer_id) on delete set null,
  title              text not null,
  url                text not null,
  ats                text not null,
  board_location     text not null default '',
  status             text not null default 'open',   -- open | closed
  first_seen         date not null,
  closed_on          date,
  posted             date,
  jd_text            text,                           -- the posting as plain text (cut at 16,000 characters): tailoring reads it
  jd_hash            text,                           -- sha256 of the JD text
  -- parsed from the JD; parse_source says by what. The whole Claude parse is in `parsed`.
  parse_source       text,                           -- claude | rules
  parsed             jsonb,
  parse_version      text,
  parsed_at          timestamptz,
  summary            text,                           -- one sentence: what the job is (Claude only)
  function           text,                           -- software_engineering | data_analytics | product_management | ...
  seniority          text,                           -- internship | entry | junior | mid | senior | unclear
  employment_type    text,                           -- full_time | part_time | contract | internship | temporary | unclear
  workplace          text,                           -- onsite | hybrid | remote | unclear
  locations          jsonb not null default '[]'::jsonb,
  states             text[] not null default '{}',   -- two-letter US states, for filtering
  exp_min            numeric,                        -- years of experience required, null if not stated
  exp_max            numeric,
  degree_min         text,
  majors             text[] not null default '{}',
  skills             text[] not null default '{}',   -- required hard skills and tools
  skills_preferred   text[] not null default '{}',
  competencies       text[] not null default '{}',
  languages          text[] not null default '{}',   -- required languages other than English
  salary_min         numeric,
  salary_max         numeric,
  salary_period      text,                           -- year | hour | month | week | unclear
  salary_currency    text,
  start_date         text,
  grad_window        text,
  deadline           text,
  clearance          text,                           -- none | required | ability_to_obtain
  citizenship_only   boolean,
  -- sponsorship: what the JD says, the employer's record, and the status shown to users
  sponsor_jd         text,                           -- sponsors | will_not_sponsor | not_mentioned
  sponsor_quote      text,
  sponsor_status     text,                           -- pipeline/sponsor.py: jd_yes | jd_no | citizens_only | history_strong | history_some | history_old | no_record
  sponsor_detail     jsonb,
  updated_at         timestamptz not null default now()
);
alter table public.jobs add column if not exists jd_text text;
alter table public.jobs add column if not exists parse_source text;
alter table public.jobs add column if not exists deadline text;
-- a second function the job also fits (format v1, shared/schema/jobs.v1.json); the app no longer reads `parsed`
alter table public.jobs add column if not exists function_also text[] not null default '{}';
-- jobs stored before the column existed keep their second function (from the parse blob), once
update public.jobs set function_also = array(select jsonb_array_elements_text(parsed->'function_also'))
 where function_also = '{}' and jsonb_typeof(parsed->'function_also') = 'array' and jsonb_array_length(parsed->'function_also') > 0;
-- where the job came from: null = read by this program itself, 'stapply' = the public data Stapply publishes (optional,
-- the user switches it on); source_date = the date of that data.
alter table public.jobs add column if not exists source text;
alter table public.jobs add column if not exists source_date date;
create index if not exists jobs_source on public.jobs(source) where source is not null;
create index if not exists jobs_open      on public.jobs(status, first_seen desc);
-- search and the job lists show open jobs newest first: walk this index and stop at the page, not sort them all
create index if not exists jobs_open_recent on public.jobs((coalesce(posted, first_seen)) desc, job_key) where status = 'open';
-- the same list for the search page when the date of a job from outside data is unknown: those come after every dated one
create index if not exists jobs_open_sorted on public.jobs((case when source is not null and posted is null then date '0001-01-01' else coalesce(posted, first_seen) end) desc, job_key) where status = 'open';
create index if not exists jobs_function  on public.jobs(function) where status = 'open';
create index if not exists jobs_sponsor   on public.jobs(sponsor_status) where status = 'open';
create index if not exists jobs_employer  on public.jobs(employer_id);
create index if not exists jobs_states    on public.jobs using gin (states);
-- the cities read from board_location ("Chicago, IL"), filled by the app (web/src/lib/place-core.mjs)
alter table public.jobs add column if not exists cities text[] not null default '{}';
create index if not exists jobs_cities    on public.jobs using gin (cities);
create index if not exists jobs_title_trgm on public.jobs using gin (title gin_trgm_ops);
create index if not exists jobs_company_trgm on public.jobs using gin (company gin_trgm_ops);

-- ---------------------------------------------------------------- per user

create table if not exists public.profiles (
  user_id        uuid primary key references auth.users(id) on delete cascade,
  display_name   text,
  needs_sponsor  boolean,         -- will need H-1B sponsorship (asked first, PRD F4)
  visa_status    text,            -- f1_student | f1_opt | f1_stem_opt | h1b | h4_ead | green_card | citizen | other
  school         text,
  degree         text,            -- bachelor | master | phd | other
  major          text,
  grad_date      date,            -- expected or actual graduation (first of the month)
  target_roles   text[] not null default '{}',   -- function keys from the list in web/src/lib/labels.ts
  target_places  text[] not null default '{}',   -- two-letter states, or "remote", or "anywhere"
  locale         text not null default 'zh',     -- zh | en: the interface language
  timezone       text not null default 'America/New_York',
  pref_view      text,            -- list | swipe: the user's own choice on "today"; null follows the device
  resume_header  jsonb not null default '{}'::jsonb,  -- {"name","email","phone","linkedin","location","website"}: the user fills it
  onboarding     jsonb not null default '{}'::jsonb,  -- {"path": "resume"|"chat", "stage": "...", "done": bool}
  onboarded_at   timestamptz,     -- when the required answers were complete: the daily feed starts after this
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
alter table public.profiles add column if not exists locale text not null default 'zh';
alter table public.profiles add column if not exists timezone text not null default 'America/New_York';
alter table public.profiles add column if not exists pref_view text;
alter table public.profiles add column if not exists resume_header jsonb not null default '{}'::jsonb;
-- a different daily limit for this user (10 by default). Only the test tools set it for now.
alter table public.profiles add column if not exists daily_limit int;
alter table public.profiles add column if not exists onboarded_at timestamptz;
alter table public.profiles drop column if exists opt_end;

create table if not exists public.onboarding_turns (
  id          bigserial primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        text not null,      -- assistant | user
  kind        text not null default 'chat',  -- chat | resume (an uploaded or pasted resume)
  content     text not null,
  stage       text,
  created_at  timestamptz not null default now()
);
alter table public.onboarding_turns add column if not exists kind text not null default 'chat';
create index if not exists onboarding_turns_user on public.onboarding_turns(user_id, id);

create table if not exists public.facts (
  id          bigserial primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  kind        text not null,      -- education | experience | accomplishment | project | skill | award | language | other
  section     text,               -- which school / employer / project it belongs to
  content     jsonb not null,     -- {"statement","org","role","start","end","numbers":[...],"quote"}: quote is the source sentence
  source_turn bigint references public.onboarding_turns(id) on delete set null,
  confirmed   boolean not null default false,  -- the user edited or confirmed it: the model may not change it
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.facts add column if not exists updated_at timestamptz not null default now();
create index if not exists facts_user on public.facts(user_id);

create table if not exists public.base_resumes (
  id          bigserial primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  version     integer not null,
  content     jsonb not null,     -- sections and entries; every bullet lists the fact ids it rests on; "issues" from the check
  created_at  timestamptz not null default now(),
  unique (user_id, version)
);

create table if not exists public.feeds (
  id           bigserial primary key,
  user_id      uuid not null references auth.users(id) on delete cascade,
  day          date not null,     -- the user's local date
  n            integer not null default 0,
  created_at   timestamptz not null default now(),
  unique (user_id, day)
);

create table if not exists public.cards (
  id            bigserial primary key,
  user_id       uuid not null references auth.users(id) on delete cascade,
  job_key       text references public.jobs(job_key) on delete set null,  -- null for a pasted job that is not in the job table
  custom        jsonb,            -- a pasted job: {"company","title","url","jd_text","location","sponsor_status","sponsor_detail"}
  feed_id       bigint references public.feeds(id) on delete set null,
  source        text not null,    -- feed | search | paste
  rank          integer,          -- order inside the day's feed (1 = first)
  score         integer,          -- 0-100, estimated; null when the profile lacks what it needs
  score_parts   jsonb,            -- {"role": 30, "skills": 12, ...} and the matched terms the reason is built from
  reason        jsonb,            -- {"zh": "...", "en": "..."}
  decision      text not null default 'pending',  -- pending | saved | want | skip
  skip_reasons  text[] not null default '{}',     -- direction | location | too_senior | sponsorship | company
  decided_at    timestamptz,
  prep          text not null default 'none',     -- none | running | ready | failed
  prep_error    text,
  prep_started  timestamptz,
  prep_done     timestamptz,
  apply_clicked timestamptz,      -- first click on "apply"
  applied_at    timestamptz,      -- the user ticked "applied": leaves the to-apply list
  expires_on    date,             -- an undecided feed card disappears after this day
  created_at    timestamptz not null default now()
);
alter table public.cards add column if not exists rank integer;
create unique index if not exists cards_user_job on public.cards(user_id, job_key);
create index if not exists cards_user_feed on public.cards(user_id, feed_id);
create index if not exists cards_user_decision on public.cards(user_id, decision, applied_at);

create table if not exists public.packs (
  id          bigserial primary key,
  card_id     bigint not null unique references public.cards(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  version     integer not null default 1,
  mode        text not null,      -- ai | no_ai (the local demo without an API key: bullets are the facts as written)
  resume      jsonb not null,     -- same shape as a base resume, every bullet with its fact ids
  issues      jsonb not null default '[]'::jsonb,   -- [{"where","problem"}]: any issue blocks the PDF
  answers     jsonb not null default '[]'::jsonb,   -- [{"key","label":{"zh","en"},"value","editable"}]
  keywords    jsonb not null default '[]'::jsonb,   -- [{"jd","resume"}]: JD terms mapped to the user's own words
  gaps        jsonb not null default '[]'::jsonb,
  cost_usd    numeric not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- the application form of the card's job, question by question, with what to put in each (src/lib/form.ts); null when
-- the form could not be read (a pasted link outside Greenhouse, Ashby and Lever): the pack then has the general answers only
alter table public.packs add column if not exists form jsonb;

create table if not exists public.events (
  id          bigserial primary key,
  user_id     uuid references auth.users(id) on delete cascade,
  card_id     bigint references public.cards(id) on delete set null,
  kind        text not null,      -- open_today | open_email | view_switch | swipe | undo | open_card | copy | download | apply_click | applied | ...
  view        text,               -- list | swipe
  device      text,               -- mobile | desktop
  data        jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index if not exists events_user_time on public.events(user_id, created_at);
create index if not exists events_kind_time on public.events(kind, created_at);

create table if not exists public.ai_calls (
  id             bigserial primary key,
  user_id        uuid references auth.users(id) on delete set null,
  purpose        text not null,   -- onboarding | resume_import | base_resume | tailor
  model          text not null,
  input_tokens   integer not null default 0,
  output_tokens  integer not null default 0,
  cache_read     integer not null default 0,
  cache_write    integer not null default 0,
  cost_usd       numeric not null default 0,
  ok             boolean not null default true,
  error          text,
  created_at     timestamptz not null default now()
);
create index if not exists ai_calls_time on public.ai_calls(created_at);

-- the tracking board of the first draft is out of v1 (PRD: no tracking board)
drop table if exists public.applications;

-- a profile row for every new user
create or replace function public.new_user_profile() returns trigger
language plpgsql set search_path = public as $$
begin
  insert into public.profiles (user_id) values (new.id) on conflict do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.new_user_profile();
