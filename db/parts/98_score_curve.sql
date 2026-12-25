-- The match score is shown on a gentler scale since 2026-12-25 (web/src/lib/score-curve.ts: 10 × the square root of the raw
-- score). Cards saved before then hold the raw score in `score`: it is put on the shown scale here, once, and the raw one is
-- kept in score_parts.raw (which the job details show next to it). A card that already has score_parts.raw is left alone, so
-- this is safe to run again (every start runs it). The same formula as curveScore (scripts/score-curve.test.mjs checks both).

update public.cards
   set score = round(10 * sqrt(least(100, greatest(0, score))))::int,
       score_parts = (case when jsonb_typeof(score_parts) = 'object' then score_parts else '{}'::jsonb end) || jsonb_build_object('raw', score)
 where score is not null
   and (score_parts is null or jsonb_typeof(score_parts) <> 'object' or not (score_parts ? 'raw'));
