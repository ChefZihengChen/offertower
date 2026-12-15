// When real jobs replace the fictional samples, today's feed must not keep showing samples until tomorrow. This is the
// database part (no server, so scripts/feed-sample.test.mjs can run it on an embedded Postgres): drop the cards of
// today's feed that are still undecided and point at a sample job, and fill their places again with the picks that
// pickFn(need) returns. Cards the user already acted on (want, skip, in preparation) are never touched, and a day whose
// feed has no sample card is left exactly as it is (the feed stays stable for the day).

/**
 * db: { query(sql, params) -> rows }. opts: { userId, day (YYYY-MM-DD), size (cards a day), expires (YYYY-MM-DD),
 * pickFn(need): Promise<{ job_key, score, score_parts, reason }[]> }. Picks are ranked after the cards that stay.
 * Returns { removed, added }.
 */
export async function replaceSampleCards(db, { userId, day, size, expires, pickFn }) {
  const [{ real }] = await db.query("select exists (select 1 from public.jobs where ats <> 'sample') as real");
  if (!real) return { removed: 0, added: 0 }; // no real jobs yet: the samples are all there is
  const feed = (await db.query("select id::int as id from public.feeds where user_id = $1 and day = $2::date", [userId, day]))[0];
  // an undecided card of a feed that points at a sample job (any day: an old one would show on "today" as well)
  const gone = await db.query(
    `delete from public.cards c using public.jobs j
      where c.user_id = $1 and c.job_key = j.job_key and j.ats = 'sample' and c.source = 'feed' and c.decision = 'pending'
        and c.prep = 'none' and c.applied_at is null
      returning c.feed_id::int as feed_id`, [userId]);
  if (!gone.length) return { removed: 0, added: 0 };
  // samples nothing points at any more go (the import keeps the ones a card pointed at)
  await db.query(`delete from public.jobs j where j.ats = 'sample' and not exists (select 1 from public.cards c where c.job_key = j.job_key)`);
  // every feed that lost a card tells the truth about its size (an older day's too)
  const ids = [...new Set(gone.map((g) => g.feed_id).filter((x) => x != null))];
  if (ids.length) await db.query("update public.feeds f set n = (select count(*)::int from public.cards where feed_id = f.id) where f.id = any($1::bigint[])", [ids]);
  const removedToday = feed ? gone.filter((g) => g.feed_id === feed.id).length : 0;
  if (!feed || !removedToday) return { removed: gone.length, added: 0 };
  const [{ n, top }] = await db.query("select count(*)::int as n, coalesce(max(rank), 0)::int as top from public.cards where feed_id = $1", [feed.id]);
  const need = Math.max(0, size - n);
  const picks = need ? (await pickFn(need)).slice(0, need) : [];
  let added = 0;
  if (picks.length) {
    const rows = picks.map((p, i) => ({ job_key: p.job_key, rank: top + i + 1, score: p.score ?? null, score_parts: p.score_parts ?? null, reason: p.reason ?? null }));
    const made = await db.query(
      `insert into public.cards (user_id, job_key, feed_id, source, rank, score, score_parts, reason, expires_on)
       select $1::uuid, x.job_key, $2::bigint, 'feed', x.rank, x.score, x.score_parts, x.reason, $3::date
         from jsonb_to_recordset($4::jsonb) as x(job_key text, rank integer, score integer, score_parts jsonb, reason jsonb)
       on conflict (user_id, job_key) do nothing returning 1`, [userId, feed.id, expires, JSON.stringify(rows)]);
    added = made.length;
  }
  await db.query("update public.feeds set n = (select count(*)::int from public.cards where feed_id = $1) where id = $1", [feed.id]);
  return { removed: gone.length, added };
}
