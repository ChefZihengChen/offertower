-- The parts of the match score weigh differently since 2026-12-26 (web/src/lib/score-weights.ts): direction 30 -> 35, skills
-- 30 -> 20, level 20 -> 25. A card keeps the parts it was scored with, so its score is put right here from them, once: each of the
-- three is stretched to its new size, raw is added up again as lib/match.ts does, and the shown score is made from raw as in
-- 98_score_curve.sql. score_parts.v = 2 marks a card that is done (match.ts writes it with every new score), so running this at every
-- start changes nothing more. Direction and level come out exactly as match.ts would give them; skills within one point.
-- A card without parts (nothing to work from) and a card without a score keep what they have.

with old as (
  select id, round((score_parts->>'role')::numeric * 35 / 30) as role, round((score_parts->>'skills')::numeric * 20 / 30) as skills,
         round((score_parts->>'level')::numeric * 25 / 20) as level, (score_parts->>'place')::numeric as place, (score_parts->>'major')::numeric as major,
         case when jsonb_typeof(score_parts->'penalty') = 'number' then (score_parts->>'penalty')::numeric else 0 end as penalty,
         case when jsonb_typeof(score_parts->'age') = 'number' then (score_parts->>'age')::numeric else 0 end as age
    from public.cards
   where score is not null and jsonb_typeof(score_parts) = 'object' and not (score_parts ? 'v')
     and jsonb_typeof(score_parts->'role') = 'number' and jsonb_typeof(score_parts->'skills') = 'number' and jsonb_typeof(score_parts->'level') = 'number'
     and jsonb_typeof(score_parts->'place') = 'number' and jsonb_typeof(score_parts->'major') = 'number'
), new as (
  select *, least(100, greatest(0, round(least(100, greatest(0, role + skills + level + place + major - penalty))) - age)) as raw from old
)
update public.cards c
   set score = round(10 * sqrt(n.raw))::int,
       score_parts = c.score_parts || jsonb_build_object('role', n.role, 'skills', n.skills, 'level', n.level, 'raw', n.raw, 'v', 2)
  from new n where n.id = c.id;
