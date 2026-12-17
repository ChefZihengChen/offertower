-- Work package R2-F: application forms and packs (round 2, 2026-12-11). Applied after schema.sql and the parts before
-- it; safe to run twice; additive only (new columns, one new table, two triggers).

-- ---------------------------------------------------------------------------------------------- stale packs (QA P1-7)
-- A pack is written from the user's facts and profile as they were at that moment. When they change afterwards the
-- pack does not: a corrected date or a deleted fact stays on the old resume. One column on the profile records when
-- the things a pack is made from last changed; a pack started before that moment is stale, and the apply pages say
-- so with a button to prepare it again (src/lib/cards.ts STALE_PACK). Since packs.made_from below nothing asks for this
-- moment any more (it cannot tell "written again after the change" from "started before it"); it is still kept.
alter table public.profiles add column if not exists pack_inputs_at timestamptz;

-- What a pack was made from: a digest of the facts (the user's words and fields) and of the profile fields that stand on a
-- resume, as they were when the pack was written. The pack is stale when the digest is another one now, and only then: the
-- English the app keeps beside a fact, where a fact was read from and the times are not in it, nor are the visa answers (the
-- page reads those from the profile every time, app/apply/form-pack.ts). It stays with the pack, so a "tailor again" that is taken back changes nothing. null: a pack from before this
-- column, stale only when a fact was changed after the pack was written: that much is certain, anything else about it is not.
alter table public.packs add column if not exists made_from text;
create or replace function public.facts_text(p_user uuid) returns text language sql stable set search_path = public as $$
  select coalesce(string_agg(jsonb_build_array(f.id, f.kind, f.content->>'statement', nullif(f.content->>'org', ''), nullif(f.content->>'role', ''),
                                               nullif(f.content->>'start', ''), nullif(f.content->>'end', ''))::text, E'\n' order by f.id), '')
    from facts f where f.user_id = p_user
$$;
create or replace function public.pack_inputs(p_user uuid) returns text language sql stable set search_path = public as $$
  select md5(facts_text(p_user) || E'\n' || jsonb_build_array(p.resume_header, nullif(p.school, ''), nullif(p.degree, ''), nullif(p.major, ''), p.grad_date)::text)
    from profiles p where p.user_id = p_user
$$;
-- The base resume is made from the facts alone (its header is printed from the profile as it is), and kept the same way
-- (src/lib/base.ts STALE_BASE).
alter table public.base_resumes add column if not exists made_from text;
create or replace function public.base_inputs(p_user uuid) returns text language sql stable set search_path = public as $$ select md5(facts_text(p_user)) $$;

-- facts: any insert or delete, and an update that changes what the fact says (not one that only touches updated_at, or the
-- English the app keeps beside it)
create or replace function public.stamp_pack_inputs_fact() returns trigger language plpgsql as $$
declare uid uuid;
begin
  if tg_op = 'UPDATE' then
    if (new.content - array['en', 'org_orig', 'role_orig', 'quote', 'was', 'numbers']) is not distinct from (old.content - array['en', 'org_orig', 'role_orig', 'quote', 'was', 'numbers'])
       and new.kind is not distinct from old.kind and new.section is not distinct from old.section and new.user_id = old.user_id then
      return null;
    end if;
  end if;
  if tg_op = 'DELETE' then uid := old.user_id; else uid := new.user_id; end if;
  update public.profiles set pack_inputs_at = now() where user_id = uid;
  return null;
end $$;
drop trigger if exists facts_stamp_pack_inputs on public.facts;
create trigger facts_stamp_pack_inputs after insert or update or delete on public.facts
  for each row execute function public.stamp_pack_inputs_fact();

-- the profile: the resume header (it is printed on the resume) and the fields the form answers are read from
create or replace function public.stamp_pack_inputs_profile() returns trigger language plpgsql as $$
begin
  if new.resume_header is distinct from old.resume_header or new.visa_status is distinct from old.visa_status
     or new.needs_sponsor is distinct from old.needs_sponsor or new.school is distinct from old.school
     or new.degree is distinct from old.degree or new.major is distinct from old.major
     or new.grad_date is distinct from old.grad_date then
    new.pack_inputs_at := now();
  end if;
  return new;
end $$;
drop trigger if exists profiles_stamp_pack_inputs on public.profiles;
create trigger profiles_stamp_pack_inputs before update on public.profiles
  for each row execute function public.stamp_pack_inputs_profile();

-- ------------------------------------------------------------------- answers to a form's open questions (QA P0-4, P1-4)
-- The questions of a job's own form that no fixed rule answers are answered by the model in a call of their own
-- (src/app/apply/form-pack.ts), each written answer with the ids of the facts it rests on and checked against them.
-- They are kept apart from the pack: the call may fail or be run again without touching the resume, and running it
-- again does not use an application. One row per card.
--   state: running | done | failed.  error: a short code the page turns into a sentence (timeout, cut_off,
--   ai_limit:..., failed).  answers: [{"id","answer","fact_ids":[...],"problem":{"zh","en"}}], problem set when the
--   answer says something its facts do not (it is then shown to the user as a draft and never filled in).
create table if not exists public.form_drafts (
  card_id     bigint primary key references public.cards(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  state       text not null default 'running',
  error       text,
  answers     jsonb not null default '[]'::jsonb,
  cost_usd    numeric not null default 0,
  started_at  timestamptz not null default now(),
  done_at     timestamptz
);
create index if not exists form_drafts_user on public.form_drafts(user_id);
