// The place box's suggestions (GET /api/places?q=): cities that have open jobs in the table (with how many), states and
// "remote". Plain JavaScript over an injected `db` (query(sql, params) -> rows) so the tests run the same code.
import { aliasCity, isBayArea, normKey, STATE_NAMES, stateName, ZH_CITIES } from "./place-core.mjs";

export const MAX_SUGGESTIONS = 8;
const esc = (s) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

/**
 * Up to 8 { value, label, kind: "city" | "state" | "remote", count }. value is what /search?place= takes: "Chicago, IL",
 * "CA" or "remote". Order: an exact state code or name first; then cities whose name starts with what was typed,
 * then states, "remote", then cities with a word that starts with it; by number of jobs within each group.
 * An empty q gives the cities with the most jobs.
 */
export async function placeSuggestions(db, qRaw, locale = "en") {
  const q = String(qRaw ?? "").trim().slice(0, 60);
  const lq = q.toLowerCase();
  const nq = normKey(q);
  // short forms ("sf", "NYC", "la") are the city they stand for; a typed state code ("CA") also brings the cities of that state
  const alias = q ? aliasCity(q) : null;
  const zhTargets = q ? [...new Set([...Object.entries(ZH_CITIES).filter(([zh]) => zh.startsWith(q)).map(([, v]) => v), ...(alias ? [alias] : [])])] : [];
  const typedState = /^[A-Za-z]{2}$/.test(q) && STATE_NAMES[q.toUpperCase()] ? q.toUpperCase() : "";
  const cityRows = await db.query(
    `select c as value, count(*)::int as count from public.jobs j, unnest(j.cities) c
      where j.status = 'open' and ($1 = '' or lower(c) like $2 escape '\\' or lower(c) like $3 escape '\\' or c = any($4::text[])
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
    const bay = isBayArea(q);
    const hit = Object.entries(STATE_NAMES).filter(([code, [en, zh]]) =>
      code.toLowerCase() === lq || en.toLowerCase().startsWith(lq) || zh.startsWith(q) || (nq && normKey(en).startsWith(nq)) || (bay && code === "CA")).map(([c]) => c);
    if (hit.length) {
      const counts = new Map((await db.query(
        `select s as code, count(*)::int as n from public.jobs j, unnest(j.states) s where j.status = 'open' and s = any($1::text[]) group by s`, [hit]))
        .map((r) => [r.code, Number(r.n)]));
      for (const code of hit) {
        const n = counts.get(code) ?? 0;
        if (!n) continue;
        const exact = (bay && code === "CA") || code.toLowerCase() === lq || STATE_NAMES[code][0].toLowerCase() === lq || STATE_NAMES[code][1] === q;
        items.push({ value: code, label: stateName(code, locale), kind: "state", count: n, rank: exact ? 0 : 2 });
      }
    }
    if ("remote".startsWith(lq) || "远程".startsWith(q)) {
      const [{ n }] = await db.query("select count(*)::int as n from public.jobs where status = 'open' and workplace = 'remote'");
      if (Number(n)) items.push({ value: "remote", label: locale === "zh" ? "远程" : "Remote", kind: "remote", count: Number(n), rank: "remote" === lq || q === "远程" ? 0 : 2 });
    }
  }
  items.sort((a, b) => a.rank - b.rank || b.count - a.count || a.label.localeCompare(b.label));
  return items.slice(0, MAX_SUGGESTIONS).map(({ value, label, kind, count }) => ({ value, label, kind, count }));
}
