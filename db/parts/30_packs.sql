-- The daily limit, pasted jobs without duplicates, and packs for closed jobs. Applied after schema.sql; safe to run
-- again.
--
-- Everything here that checks and then writes is one function. Each of them locks the user's profile row first: the
-- user's wants and undos run one after another, and no two of them can deadlock. "Today" is the database session's
-- day, which the app sets to this computer's time zone (web/src/lib/db.ts).

-- A pasted job is recognised by the hash of its text (sha256 of the text in lower case with white space collapsed),
-- so pasting the same posting twice gives the same card.
alter table public.cards add column if not exists custom_hash text;
create unique index if not exists cards_user_custom on public.cards(user_id, custom_hash) where custom_hash is not null;

-- decision = 'saved': the user put the job in their saved list. It holds no place in the day's limit and never expires.
-- saved_at stays when a saved job is sent to be tailored, so taking that back puts it in the saved list again.
alter table public.cards add column if not exists saved_at timestamptz;

-- Does this card hold a place in its day's limit? Not when its job turned out to be closed (that place was given back).
drop function if exists public.card_counts(text, boolean, text, text);
create or replace function public.card_counts(decision text, prep text, prep_error text)
returns boolean language sql immutable as $$
  select decision = 'want' and not (prep = 'failed' and coalesce(prep_error, '') = 'job_closed')
$$;

-- "Want" a card, atomically: the count of the day's places and the decision are one step.
--   p_card: an existing card (the feed). Otherwise p_job_key (search, a pasted link to a job we have) or
--   p_custom + p_custom_hash (a pasted posting): the card is found or made.
-- Returns {"outcome": ok | already | full | closed | not_found, "card_id", "start_prep"}; start_prep says the caller
-- must start the pack (this call set prep to running).
-- p_force: the user was asked "add this one too?" at their own goal and said yes: the day's count does not stop it.
drop function if exists public.want_card(uuid, bigint, text, jsonb, text, text);
create or replace function public.want_card(p_user uuid, p_card bigint, p_job_key text, p_custom jsonb, p_custom_hash text, p_source text, p_force boolean default false)
returns jsonb language plpgsql set search_path = public as $$
declare
  prof   record;
  c      record;
  j      record;
  jkey   text;
  own    int;
  begin_prep boolean;
  new_id bigint;
begin
  select coalesce(p.daily_limit, 10) as lim into prof from profiles p where p.user_id = p_user for update;
  if not found then return jsonb_build_object('outcome', 'not_found'); end if;

  if p_card is not null then
    select * into c from cards k where k.id = p_card and k.user_id = p_user for update;
    if not found then return jsonb_build_object('outcome', 'not_found'); end if;
  elsif p_job_key is not null then
    select * into c from cards k where k.user_id = p_user and k.job_key = p_job_key for update;
  elsif p_custom is not null and p_custom_hash is not null then
    select * into c from cards k where k.user_id = p_user and k.custom_hash = p_custom_hash for update;
  else
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if c.id is not null and c.decision = 'want' then
    return jsonb_build_object('outcome', 'already', 'card_id', c.id, 'start_prep', false);
  end if;

  -- a closed job: one whose text is gone can never get a pack; from a search or a link, any closed job is refused
  jkey := coalesce(c.job_key, p_job_key);
  if jkey is not null then
    select jb.status, coalesce(jb.jd_text, '') <> '' as has_text into j from jobs jb where jb.job_key = jkey;
    if not found then return jsonb_build_object('outcome', 'not_found'); end if;
    if not j.has_text or (p_card is null and j.status <> 'open') then
      return jsonb_build_object('outcome', 'closed', 'card_id', c.id);
    end if;
  end if;

  select count(*) into own from cards k
   where k.user_id = p_user and card_counts(k.decision, k.prep, k.prep_error) and k.decided_at is not null
     and k.decided_at::date = current_date;
  if own >= prof.lim and not coalesce(p_force, false) then
    return jsonb_build_object('outcome', 'full', 'card_id', c.id);
  end if;

  if c.id is not null then
    -- a pack that is ready is kept; one that never ran, failed, or has been "running" too long to be alive starts again
    begin_prep := c.prep in ('none', 'failed') or (c.prep = 'running' and (c.prep_started is null or c.prep_started < now() - interval '10 minutes'));
    update cards set decision = 'want', decided_at = now(), skip_reasons = '{}',
           prep = case when begin_prep then 'running' else prep end,
           prep_error = case when begin_prep then null else prep_error end,
           prep_started = case when begin_prep then now() else prep_started end
     where id = c.id;
    return jsonb_build_object('outcome', 'ok', 'card_id', c.id, 'start_prep', begin_prep);
  end if;

  if p_job_key is not null then
    -- "on conflict": the daily feed may put the same job on a card at this very moment
    insert into cards (user_id, job_key, source, decision, decided_at, prep, prep_started)
    values (p_user, p_job_key, p_source, 'want', now(), 'running', now())
    on conflict (user_id, job_key) do update set decision = 'want', decided_at = now(), skip_reasons = '{}',
      prep = 'running', prep_error = null, prep_started = now()
    returning id into new_id;
  else
    insert into cards (user_id, custom, custom_hash, source, decision, decided_at, prep, prep_started)
    values (p_user, p_custom, p_custom_hash, p_source, 'want', now(), 'running', now())
    returning id into new_id;
  end if;
  return jsonb_build_object('outcome', 'ok', 'card_id', new_id, 'start_prep', true);
end $$;

-- Put a job in the saved list, in one step; the card is found or made as in want_card. Nothing is prepared and no place of
-- the day is used. A job the user already sent to be tailored, or applied to, stays what it is ("already").
-- Returns {"outcome": ok | already | closed | not_found, "card_id"}.
create or replace function public.save_card(p_user uuid, p_card bigint, p_job_key text, p_custom jsonb, p_custom_hash text, p_source text)
returns jsonb language plpgsql set search_path = public as $$
declare
  c      record;
  j      record;
  jkey   text;
  new_id bigint;
begin
  perform 1 from profiles p where p.user_id = p_user for update;
  if not found then return jsonb_build_object('outcome', 'not_found'); end if;
  if p_card is not null then
    select * into c from cards k where k.id = p_card and k.user_id = p_user for update;
    if not found then return jsonb_build_object('outcome', 'not_found'); end if;
  elsif p_job_key is not null then
    select * into c from cards k where k.user_id = p_user and k.job_key = p_job_key for update;
  elsif p_custom is not null and p_custom_hash is not null then
    select * into c from cards k where k.user_id = p_user and k.custom_hash = p_custom_hash for update;
  else
    return jsonb_build_object('outcome', 'not_found');
  end if;
  if c.id is not null and (c.decision in ('want', 'saved') or c.applied_at is not null) then
    return jsonb_build_object('outcome', 'already', 'card_id', c.id);
  end if;

  jkey := coalesce(c.job_key, p_job_key);
  if jkey is not null then
    select jb.status into j from jobs jb where jb.job_key = jkey;
    if not found then return jsonb_build_object('outcome', 'not_found'); end if;
    if j.status <> 'open' then return jsonb_build_object('outcome', 'closed', 'card_id', c.id); end if;
  end if;

  if c.id is not null then
    update cards set decision = 'saved', saved_at = now(), decided_at = now(), skip_reasons = '{}' where id = c.id;
    return jsonb_build_object('outcome', 'ok', 'card_id', c.id);
  end if;
  if p_job_key is not null then
    insert into cards (user_id, job_key, source, decision, saved_at, decided_at)
    values (p_user, p_job_key, p_source, 'saved', now(), now())
    on conflict (user_id, job_key) do update set decision = 'saved', saved_at = now(), decided_at = now(), skip_reasons = '{}'
    returning id into new_id;
  else
    insert into cards (user_id, custom, custom_hash, source, decision, saved_at, decided_at)
    values (p_user, p_custom, p_custom_hash, p_source, 'saved', now(), now())
    returning id into new_id;
  end if;
  return jsonb_build_object('outcome', 'ok', 'card_id', new_id);
end $$;

-- Give a card's place back. p_closed = false: the user undid the decision (the card is pending again, or back in the saved
-- list when it came from there; decided_at is then empty, which tells "put back" from "just saved").
-- p_closed = true: the job has closed and its text is gone, so no pack can be made (the card stays wanted and says so).
-- "refunded" is 1 when the card held one of today's places.
create or replace function public.release_card(p_user uuid, p_card bigint, p_closed boolean)
returns jsonb language plpgsql set search_path = public as $$
declare
  c      record;
  refund int := 0;
begin
  perform 1 from profiles p where p.user_id = p_user for update;
  if not found then return jsonb_build_object('outcome', 'not_found'); end if;
  select * into c from cards k where k.id = p_card and k.user_id = p_user for update;
  if not found then return jsonb_build_object('outcome', 'not_found'); end if;

  if card_counts(c.decision, c.prep, c.prep_error) and c.decided_at is not null and c.decided_at::date = current_date then
    refund := 1;
  end if;

  if p_closed then
    update cards set prep = 'failed', prep_error = 'job_closed', prep_done = now() where id = c.id;
  else
    update cards set decision = case when c.saved_at is not null then 'saved' else 'pending' end, decided_at = null, skip_reasons = '{}' where id = c.id;
  end if;
  return jsonb_build_object('outcome', 'ok', 'card_id', c.id, 'refunded', refund);
end $$;
