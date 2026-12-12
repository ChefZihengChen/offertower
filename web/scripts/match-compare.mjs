// The day's ten cards for three profiles, as round one picked them and as lib/match.ts picks them now: the scores, how
// many cards share a score, and how many of the ten break a rule of round two. Prints plain text.
//
//   node scripts/match-compare.mjs            on the made-up jobs of scripts/match-fixtures.mjs (in memory)
//   node scripts/match-compare.mjs --local    on the jobs in the local demo database, web/.devdata/pg (stop
//                                             `npm run dev` first); use this where the real job data is loaded
//
// "Before" is round one's filter, score and order, copied here as they were (lib/match.ts before 2026-12-11).
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { fixtureJobs, fixtureProfiles, insertJobs } from "./match-fixtures.mjs";
import { loadMatch } from "./match-load.mjs";

const local = process.argv.includes("--local");
const root = path.resolve(import.meta.dirname, "..");
const sqlDir = path.resolve(root, "..", "db");
const pg = local ? await PGlite.create(path.join(root, ".devdata", "pg"), { extensions: { pg_trgm } }) : await PGlite.create({ extensions: { pg_trgm } });
const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
const TODAY = new Date();
if (!local) {
  for (const f of ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(sqlDir, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))]) {
    await pg.exec(fs.readFileSync(path.join(sqlDir, f), "utf8"));
  }
  await insertJobs(rows, fixtureJobs(TODAY));
}
const { M, V, L } = await loadMatch(rows);
const NO_FB = { companies: new Set(), functions: new Map(), states: new Map(), tooSenior: 0, sponsorUnclear: 0 };

// ---------------------------------------------------------------- round one, as it was
const OLD_COLS = M.JOB_COLS.replace(", clearance, citizenship_only", "") + ", clearance, citizenship_only"; // the two extra columns only feed the checks below
const OLD_OVER = `(coalesce(j.employment_type, '') <> 'internship' and coalesce(j.seniority, 'unclear') not in ('internship', 'entry', 'junior')
  and ((j.salary_period = 'year' and j.salary_min >= 150000) or (j.salary_period = 'hour' and j.salary_min >= 72)))`;
async function oldCandidates(p) {
  const places = p.target_places ?? [];
  return rows(
    `select ${OLD_COLS} from jobs j
      where j.status = 'open' and j.jd_text is not null and btrim(j.jd_text) <> ''
        and ($7::boolean or coalesce(${OLD_OVER}, false) = false)
        and (j.seniority is null or j.seniority not in ('mid', 'senior'))
        and (j.exp_min is null or j.exp_min <= 2)
        and not exists (select 1 from cards c where c.user_id = $1 and c.job_key = j.job_key)
        and ($2::boolean is not true or (coalesce(j.sponsor_status, '') not in ('jd_no', 'citizens_only') and coalesce(j.citizenship_only, false) = false))
        and (cardinality($3::text[]) = 0 or j.function = any($3::text[]) or j.function_also && $3::text[])
        and ($4::boolean or j.states && $5::text[] or ($6::boolean and j.workplace = 'remote'))
      order by j.first_seen desc limit 4000`,
    [p.user_id, p.needs_sponsor === true, p.target_roles ?? [], !places.length || places.includes("anywhere"), places.filter((s) => s.length === 2), places.includes("remote"), p.degree === "phd"]);
}
function oldScore(job, p, skills) {
  const targets = p.target_roles ?? [];
  const role = !targets.length ? 15 : job.function && targets.includes(job.function) ? 30 : 0;
  const jobSkills = [...new Set([...(job.skills ?? []), ...(job.skills_preferred ?? [])])];
  const matched = jobSkills.filter((s) => skills.has(s));
  const skillPts = jobSkills.length ? [0, 12, 20, 30][Math.min(3, matched.length)] : 10;
  const level = L.levelPoints(M.stageOf(p, TODAY), L.levelOf(job));
  const places = p.target_places ?? [];
  const place = (job.states ?? []).some((s) => places.includes(s)) || (places.includes("remote") && job.workplace === "remote") ? 10 : 7;
  const major = !p.major ? 5 : !(job.majors ?? []).length ? 5 : job.majors.some((m) => V.sameMajor(m, p.major)) ? 10 : 0;
  const st = job.sponsor_status ?? "no_record";
  const tier = p.needs_sponsor ? (["jd_yes", "history_strong", "history_some"].includes(st) ? 0 : st === "history_old" ? 1 : 2) : 0;
  return { job, score: Math.round(Math.max(0, Math.min(100, role + skillPts + level + place + major))), tier };
}
function oldPick(scored) {
  const fresh = (j) => TODAY.getTime() - new Date(j.first_seen).getTime() <= 7 * 86400000;
  const ok = scored.filter((s) => s.score >= 45);
  ok.sort((a, b) => a.tier - b.tier || b.score - a.score || Number(fresh(b.job)) - Number(fresh(a.job)));
  const per = new Map(), out = [];
  for (const s of ok) {
    const n = per.get(s.job.company) ?? 0;
    if (n >= 2) continue;
    per.set(s.job.company, n + 1);
    out.push(s);
    if (out.length >= 10) break;
  }
  return out;
}

// ---------------------------------------------------------------- the report
const abroad = new Set((await rows(`select j.job_key from jobs j where not ${M.IN_US_SQL}`)).map((r) => r.job_key));
function describe(label, cands, matches, picks, me) {
  const scores = picks.map((s) => s.score);
  const shared = Math.max(0, ...scores.map((x) => scores.filter((y) => y === x).length));
  const count = (f) => picks.filter((s) => f(s.job)).length;
  console.log(`  ${label}: ${cands} candidates, ${matches} at ${M.MIN_SCORE} or more, ${picks.length} cards`);
  console.log(`    scores of the cards   ${scores.join(" ") || "(none)"}`);
  console.log(`    distinct scores       ${new Set(scores).size} of ${scores.length}; most cards sharing one score: ${shared}`);
  console.log(`    of the cards: ${count((j) => abroad.has(j.job_key))} outside the US, ${count((j) => L.titleOver(j.title))} senior by title, ` +
    `${count((j) => L.isStale(j, TODAY))} older than ${L.STALE_DAYS} days (in the first ${L.FEED_TOP}: ${picks.slice(0, L.FEED_TOP).filter((s) => L.isStale(s.job, TODAY)).length}), ` +
    `${count((j) => L.citizensOnly(j))} citizens / clearance only, ${count((j) => L.sponsorKey(j) === "possible_match")} uncertain company match, ` +
    `${count((j) => !!L.whyNot(j, me.seeker, TODAY))} against what the user looks for or the calendar`);
}

const total = (await rows("select count(*)::int as n, count(*) filter (where status = 'open')::int as open from jobs"))[0];
console.log(`${local ? "Local demo database" : "Made-up fixture jobs (scripts/match-fixtures.mjs)"}: ${total.n} jobs, ${total.open} open. Today is ${TODAY.toISOString().slice(0, 10)}.\n`);
for (const u of fixtureProfiles(TODAY)) {
  const p = u.profile;
  const me = M.meOf(p, u.facts, TODAY);
  console.log(u.name);
  const oc = await oldCandidates(p);
  const os = oc.map((j) => oldScore(j, p, me.skills));
  describe("before", oc.length, os.filter((s) => s.score >= 45).length, oldPick(os), me);
  const nc = await M.candidates(p, me, TODAY);
  const ns = nc.map((j) => M.score(j, p, me, NO_FB, TODAY));
  describe("after ", nc.length, ns.filter((s) => s.base >= M.MIN_SCORE).length, M.pickFeed(ns, TODAY), me);
  // why the jobs round one would have considered are no longer considered (the first rule that applies)
  const kept = new Set(nc.map((j) => j.job_key));
  const why = {};
  for (const j of oc.filter((x) => !kept.has(x.job_key))) {
    const r = abroad.has(j.job_key) ? "outside the US" : p.needs_sponsor && L.citizensOnly(j) ? "clearance" : L.whyNot(j, me.seeker, TODAY) ?? "other";
    why[r] = (why[r] ?? 0) + 1;
  }
  console.log(`    no longer considered: ${Object.entries(why).sort((a, b) => b[1] - a[1]).map(([r, n]) => `${n} ${r}`).join(", ") || "none"}`);
  console.log("");
}
await pg.close();
