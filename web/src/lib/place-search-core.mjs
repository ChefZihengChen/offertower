// The place box's suggestions (GET /api/places?q=): cities that have open jobs in the table (with how many), states,
// regions (the SF Bay Area) and "remote". Plain JavaScript over an injected `db` (query(sql, params) -> rows) so the tests
// run the same code.
import { aliasCity, normKey, ZH_CITIES } from "./place-core.mjs";
import { placeParam, readPlaceText } from "./place-input-core.mjs";
import { regionTyped, regionWhere, regionLabel, regionZh } from "./place-region-core.mjs";
import { STATE_NAMES, stateLabel, stateZh } from "./place-text.mjs";

export const MAX_SUGGESTIONS = 8;
const esc = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Up to 8 { value, label, kind: "city" | "state" | "region" | "remote", count, hint? }. value is what /search?place=
 * takes: "Chicago, IL", "NJ", "bay-area" or "remote". States are written in English, "New Jersey (NJ)", in both
 * languages; in the Chinese interface `hint` carries the Chinese name for a small grey note ("新泽西").
 * Order: a short form's city ("la" is Los Angeles) and a region asked for by name first; an exact state next; then
 * the cities of a typed state code, cities whose name starts with what was typed, a region beside the city it contains
 * ("sf"), states, "remote", then cities with a word that starts with it; by number of jobs within each group.
 * An empty q gives the cities with the most jobs.
 */
export async function placeSuggestions(db, qRaw, locale = "en", { inUsSql = "true" } = {}) {
  // inUsSql: the search's own "open job in the United States" condition on the alias j (lib/match.ts IN_US_SQL), so every
  // number here is the number of results of the search at all levels
  let q = String(qRaw ?? "").trim().slice(0, 60);
  // what Enter would search (the same reading as the page's: place-input-core.mjs). "New Jersey (NJ)", as the box shows
  // a picked state, is that state; "Austin TX" and "chicago, illinois" are "Austin, TX" and "Chicago, IL". The place it
  // names is the first suggestion, so the first suggestion is the place Enter searches.
  const typed = readPlaceText(q);
  // A typed state name is matched as typed ("Delaware" brings Delaware, OH, not the cities that start with "DE"); the
  // state's code only brings the cities of that state.
  if (typed.kind === "state") q = q.replace(/\s*\(([A-Za-z]{2})\)$/, "") || q;
  else if (typed.kind === "city" && !typed.alias) q = typed.value;
  else if (typed.kind === "remote" && /,|\(/.test(q)) q = "remote";                 // "Remote, CA"
  else if (typed.kind === "region" && /,|\(/.test(q)) q = regionLabel(typed.value);   // "Bay Area, CA"
  else if (typed.kind === "none" && typed.loose) q = typed.loose;   // "Burlington MA": a city the table lacks, written as the jobs have it
  const lq = q.toLowerCase();
  const nq = normKey(q);
  const zh = locale === "zh";
  // short forms ("sf", "NYC", "la") are the city they stand for; a typed state code ("CA") also brings the cities of that state
  const alias = q ? aliasCity(q) : null;
  const zhTargets = q ? [...new Set([...Object.entries(ZH_CITIES).filter(([name]) => name.startsWith(q)).map(([, v]) => v), ...(alias ? [alias] : [])])] : [];
  const typedState = typed.kind === "state" ? typed.value : /^[A-Za-z]{2}$/.test(q) && STATE_NAMES[q.toUpperCase()] ? q.toUpperCase() : "";
  const cityRows = await db.query(
    `select c as value, count(*)::int as count from public.jobs j, unnest(j.cities) c
      where j.status = 'open' and ${inUsSql} and ($1 = '' or lower(c) like $2 escape '\\' or lower(c) like $3 escape '\\' or c = any($4::text[])
            or ($5 <> '' and c like '%, ' || $5))
      group by c order by count(*) desc, c limit 60`,
    [lq, `${esc(lq)}%`, `% ${esc(lq)}%`, zhTargets, typedState]);
  const items = [];
  for (const r of cityRows) {
    const v = String(r.value), name = v.toLowerCase();
    const prefix = !q || name.startsWith(lq) || zhTargets.includes(v);
    const inState = typedState && v.endsWith(`, ${typedState}`);
    // an alias first of all ("la" is Los Angeles before Louisiana); in the typed state before cities that merely start alike
    const rank = v === alias ? -1 : inState ? 1 : prefix ? (typedState ? 1.5 : 1) : 3;
    items.push({ value: v, label: v, kind: "city", count: Number(r.count), rank });
  }
  if (q) {
    const hit = Object.entries(STATE_NAMES).filter(([code, [en, zhName]]) =>
      code.toLowerCase() === lq || en.toLowerCase().startsWith(lq) || zhName.startsWith(q) || (nq && normKey(en).startsWith(nq))).map(([c]) => c);
    if (typedState && !hit.includes(typedState)) hit.push(typedState);
    if (hit.length) {
      const counts = new Map((await db.query(
        `select s as code, count(*)::int as n from public.jobs j, unnest(j.states) s where j.status = 'open' and ${inUsSql} and s = any($1::text[]) group by s`, [hit]))
        .map((r) => [r.code, Number(r.n)]));
      for (const code of hit) {
        const n = counts.get(code) ?? 0;
        if (!n && code !== typedState) continue;   // the state typed is listed first even with no job (the box says so), others only with jobs
        const exact = code.toLowerCase() === lq || STATE_NAMES[code][0].toLowerCase() === lq || STATE_NAMES[code][1] === q;
        items.push({ value: placeParam(code), label: stateLabel(code), kind: "state", count: n, rank: exact ? 0 : 2, ...(zh ? { hint: stateZh(code) } : {}) });
      }
    }
    const reg = regionTyped(q);
    if (reg) {
      // the same condition the search uses (place-region-core.mjs), so the number here is the number of results there
      const params = [];
      const where = regionWhere(reg.id, "j", (v) => `$${params.push(v)}`);
      const [{ n }] = await db.query(`select count(*)::int as n from public.jobs j where j.status = 'open' and ${inUsSql} and ${where}`, params);
      if (Number(n)) items.push({ value: reg.id, label: regionLabel(reg.id), kind: "region", count: Number(n), rank: reg.explicit ? -2 : 1.2, ...(zh ? { hint: regionZh(reg.id) } : {}) });
    }
    if ("remote".startsWith(lq) || "远程".startsWith(q)) {
      const [{ n }] = await db.query(`select count(*)::int as n from public.jobs j where j.status = 'open' and ${inUsSql} and j.workplace = 'remote'`);
      if (Number(n)) items.push({ value: "remote", label: zh ? "远程" : "Remote", kind: "remote", count: Number(n), rank: "remote" === lq || q === "远程" ? 0 : 2 });
    }
  }
  // "Washington, DC" is both a city and a state here: one line (the city, which has the jobs written that way)
  const dc = items.findIndex((x) => x.kind === "city" && x.value === "Washington, DC");
  const dcState = items.findIndex((x) => x.kind === "state" && x.value === "DC");
  if (dc >= 0 && dcState >= 0) items.splice(typed.value === "DC" ? dc : dcState, 1);
  const first = items.find((x) => typed.value && x.value === (typed.kind === "state" ? placeParam(typed.value) : typed.value));
  if (first) first.rank = -10;
  items.sort((a, b) => a.rank - b.rank || b.count - a.count || a.label.localeCompare(b.label));
  return items.slice(0, MAX_SUGGESTIONS).map(({ value, label, kind, count, hint }) => ({ value, label, kind, count, ...(hint ? { hint } : {}) }));
}
