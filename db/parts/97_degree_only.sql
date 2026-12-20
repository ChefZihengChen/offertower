-- Postings that say in plain words they are only for undergraduates ("currently pursuing a Bachelor's degree",
-- "undergraduate students only", "rising senior"). The match score takes points off such a job for a master's or PhD
-- student (web/src/lib/match.ts). The patterns are the ones of web/src/lib/degree-only.ts (scripts/degree-only.test.mjs
-- checks both give the same answer). Like schema.sql: safe to run again.

create or replace function public.ugrad_only(t text) returns boolean language sql immutable as $$
  select case when t is null then false else
    replace(t, chr(8217), '''') ~* '\y(?:pursuing|enrolled in|working (?:on|toward|towards)|completing) (?:a|an|their|your|his or her) (?:undergraduate|bachelor''?s?)\y|\yundergraduates? (?:students? )?only\y|\yonly (?:open |available )?(?:to |for )?(?:current )?undergraduate|\yrising (?:sophomore|junior|senior)s?\y'
    -- "graduate students are not eligible" / "not open to graduate students" say who is NOT wanted: taken out before the other degrees are looked for
    -- ("MS Excel" / "MS Office" are programs, not a master's); the same lists as UGRAD_ONLY_STRIP and UGRAD_ONLY_NEG in degree-only.ts
    and regexp_replace(replace(t, chr(8217), ''''),
      '\y(?:graduate|grad|master''?s|phd|doctoral)(?: (?:students?|candidates?|applicants?))?(?:,? (?:and|or) (?:graduate|grad|master''?s|phd|doctoral)(?: (?:students?|candidates?|applicants?))?)* (?:(?:are|is|will be|would be) not (?:eligible|considered|accepted)|will not be (?:considered|accepted)|(?:are|is) ineligible)|\ynot (?:open|available) to (?:graduate|grad|master''?s|phd|doctoral)(?: (?:students?|candidates?|applicants?))?(?:,? (?:and|or) (?:graduate|grad|master''?s|phd|doctoral)(?: (?:students?|candidates?|applicants?))?)*',
      ' ', 'gi')
      !~* '\ymaster''?s?\y|\ymba\y|\yph\.?d\y|\ydoctora|\ygraduates?\y|\ygrad students?\y|\yadvanced degree|\ypost-?grad|\ym\.?s\.?\y(?! (?:excel|office|word|powerpoint|access|project|outlook|teams|sql|windows|dynamics|visio|sharepoint))'
  end
$$;

alter table public.jobs add column if not exists ugrad_only boolean;

create or replace function public.jobs_set_ugrad_only() returns trigger language plpgsql as $$
begin
  new.ugrad_only := public.ugrad_only(new.jd_text);
  return new;
end $$;

drop trigger if exists jobs_ugrad_only on public.jobs;
create trigger jobs_ugrad_only before insert or update of jd_text on public.jobs
  for each row execute function public.jobs_set_ugrad_only();

-- the jobs that were here before this column: read once (a row with no text is false, so this finds nothing the next time)
update public.jobs set ugrad_only = public.ugrad_only(jd_text) where ugrad_only is null;
