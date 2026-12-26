// lib/match.ts against a real (embedded) Postgres, on the made-up jobs of scripts/match-fixtures.mjs: the SQL forms of
// the rules agree with the functions of lib/labels.ts row by row, candidates() keeps out what it must, the scores tell
// jobs apart, reasons are true for their job, old postings stay out of the top, and search finds the same jobs for a
// Chinese and an English keyword. Also: db/parts/70_match.sql applies twice. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { fixtureJobs, fixtureProfiles, insertJobs } from "./match-fixtures.mjs";
import { loadMatch } from "./match-load.mjs";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
const pg = await PGlite.create({ extensions: { pg_trgm } });
const apply = async () => { for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8")); };
const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
const { M, V, L } = await loadMatch(rows);

const TODAY = new Date();
const JOBS = fixtureJobs(TODAY);
const byKey = new Map(JOBS.map((j) => [j.job_key, j]));
const [A, B, C] = fixtureProfiles(TODAY);
const NO_FB = { companies: new Set(), functions: new Map(), states: new Map(), tooSenior: 0, sponsorUnclear: 0 };
const k = (name) => `fixture:case-${name}`;

/** The feed as lib/feed.ts makeFeed builds it: candidates, scores, the day's picks. */
async function feedOf(u, profile = u.profile) {
  const me = M.meOf(profile, u.facts, TODAY);
  const cands = await M.candidates(profile, me, TODAY);
  const scored = cands.map((j) => M.score(j, profile, me, NO_FB, TODAY));
  return { me, cands, keys: new Set(cands.map((j) => j.job_key)), scored, picks: M.pickFeed(scored, TODAY) };
}
const scoredOf = (f, name) => f.scored.find((s) => s.job.job_key === k(name));

test("every SQL file applies, and applies again; profiles.seeking takes the three answers and nothing else", async () => {
  await apply();
  await apply();
  await insertJobs(rows, JOBS);
  for (const u of [A, B, C]) {
    await rows("insert into auth.users (id, email) values ($1, $2) on conflict do nothing", [u.profile.user_id, `${u.profile.user_id.slice(-1)}@demo.local`]);
    await rows("insert into profiles (user_id) values ($1) on conflict do nothing", [u.profile.user_id]);
  }
  for (const v of ["internship", "full_time", "both", null]) await rows("update profiles set seeking = $2 where user_id = $1", [A.profile.user_id, v]);
  await assert.rejects(rows("update profiles set seeking = 'anything' where user_id = $1", [A.profile.user_id]));
  assert.equal((await rows("select show_no_sponsor from profiles where user_id = $1", [A.profile.user_id]))[0].show_no_sponsor, false);
  assert.equal((await rows("select count(*)::int as n from jobs"))[0].n, JOBS.length);
});

test("the SQL forms of the rules give the same answer as the functions, for every fixture job", async () => {
  const got = await rows(`select j.job_key, j.title, ${M.TITLE_OVER_SQL} as title_over, ${M.OVER_LEVEL_SQL} as over_level, ${M.CITIZENS_SQL} as citizens,
                                 ${M.SPONSOR_KEY_SQL} as sponsor_key, ${M.STARTER_SQL} as starter, ${M.IN_US_SQL} as in_us from jobs j`);
  assert.equal(got.length, JOBS.length);
  const n = { title_over: 0, over_level: 0, citizens: 0, possible: 0, abroad: 0 };
  for (const r of got) {
    const j = byKey.get(r.job_key);
    assert.equal(r.title_over, L.titleOver(j.title), `title over: ${j.title}`);
    assert.equal(r.over_level, L.overLevel(j, "master"), `over level: ${j.title} ${j.seniority} ${j.salary_min} ${j.salary_period}`);
    assert.equal(r.citizens, L.citizensOnly(j), `citizens: ${r.job_key}`);
    assert.equal(r.sponsor_key, L.sponsorKey(j), `sponsor key: ${r.job_key}`);
    const starter = !["mid", "senior"].includes(j.seniority) && !(Number(j.exp_min ?? 0) > 2) && !L.overLevel(j, "master");
    assert.equal(r.starter, starter, `starter: ${j.title} ${j.seniority}`);
    // the fixtures say where each job is: a US state, a US-only remote job, or a place abroad with no state
    const abroad = !j.states.length && !/united states/i.test(j.board_location) && j.board_location !== "";
    assert.equal(r.in_us, !abroad, `in the US: ${r.job_key} "${j.board_location}" ${JSON.stringify(j.locations)}`);
    n.title_over += r.title_over; n.over_level += r.over_level; n.citizens += r.citizens; n.possible += r.sponsor_key === "possible_match"; n.abroad += !r.in_us;
  }
  for (const [what, count] of Object.entries(n)) assert.ok(count >= 5, `the fixtures have enough ${what} cases (${count})`);
  const us = Object.fromEntries((await rows(`select j.job_key, ${M.IN_US_SQL} as ok from jobs j where j.job_key like 'fixture:case-%'`)).map((r) => [r.job_key, r.ok]));
  assert.equal(us[k("india")], false, "every location abroad");
  assert.equal(us[k("london-text")], false, "only the board's text says where");
  assert.equal(us[k("us-and-abroad")], true, "one US location is enough");
  assert.equal(us[k("no-place")], true, "nothing says it is abroad");
  assert.equal(us[k("remote-only")], true);
});

test("candidates: what a user who needs sponsorship and wants full-time work is never shown", async () => {
  const f = await feedOf(A);
  const has = (name) => f.keys.has(k(name));
  assert.ok(has("fresh-fit"));
  assert.ok(!has("citizens-strong"), "citizens only, whatever the company's record");
  assert.ok(!has("clearance"), "needs a security clearance");
  assert.ok(!has("jd-no"), "the posting says no sponsorship");
  assert.ok(has("prefix") && has("stripped"), "an uncertain company match is kept (ordered as unknown)");
  assert.ok(!has("senior-entry") && !has("level-ii"), "the title names a level above entry");
  assert.ok(!has("india") && !has("london-text"), "outside the United States");
  assert.ok(has("us-and-abroad") && has("remote-ny") && has("remote-only"));
  assert.ok(!has("no-place"), "the user named places and this job names none");
  assert.ok(!has("exp-2"), "asks for two years; the user has none");
  assert.ok(!has("month-pay"), "pays like an experienced hire, by the month");
  assert.ok(has("week-pay"), "under the weekly floor");
  assert.ok(!has("closed") && !has("no-text"));
  assert.ok(!has("intern-summer") && !has("intern-spring"), "asked for full-time only");
  assert.ok(f.cands.length > 10, `${f.cands.length} candidates`);
  for (const j of f.cands) {
    assert.notEqual(j.employment_type, "internship", j.title);
    assert.equal(L.titleOver(j.title), false, j.title);
    assert.equal(L.citizensOnly(j), false, j.title);
    assert.notEqual(j.sponsor_status, "jd_no");
    assert.ok(!(Number(j.exp_min ?? 0) > 0), `${j.title} asks ${j.exp_min} years`);
    assert.ok(j.states.length || j.workplace === "remote", j.title);
    assert.ok(!/India|Kingdom|Canada|Singapore|Ireland/.test(byKey.get(j.job_key).board_location) || j.states.length, `${j.title} ${j.board_location}`);
  }
  // asked to see "JD says no" jobs too: they come back, last; citizens-only and clearance jobs stay out
  const shown = await feedOf(A, { ...A.profile, show_no_sponsor: true });
  assert.ok(shown.keys.has(k("jd-no")) && !shown.keys.has(k("citizens-strong")) && !shown.keys.has(k("clearance")));
  assert.equal(scoredOf(shown, "jd-no").tier, 3);
  assert.equal(shown.cands.length, f.cands.length + shown.cands.filter((j) => j.sponsor_status === "jd_no").length);
  const shownTiers = shown.picks.filter((s) => !s.stale).map((s) => s.tier);
  assert.deepEqual(shownTiers, [...shownTiers].sort((x, y) => x - y));
  // the same user without a need for sponsorship sees the citizens-only job; with "anywhere" still nothing abroad
  const free = await feedOf(A, { ...A.profile, needs_sponsor: false, target_places: ["anywhere"] });
  assert.ok(free.keys.has(k("citizens-strong")) && free.keys.has(k("jd-no")) && free.keys.has(k("no-place")));
  assert.ok(!free.keys.has(k("india")) && !free.keys.has(k("london-text")), "anywhere means anywhere in the United States");
  for (const j of free.cands) assert.ok(j.states.length || !/India|Kingdom|Canada|Singapore|Ireland/.test(byKey.get(j.job_key).board_location), `${j.title} ${j.board_location}`);
});

test("candidates: internships obey the calendar and the degree", async () => {
  // A graduates next May: with "both", the summer after is too late, the spring before is not
  const a = await feedOf(A, { ...A.profile, seeking: "both" });
  assert.ok(!a.keys.has(k("intern-summer")), "the season starts after graduation");
  assert.ok(a.keys.has(k("intern-spring")));
  for (const j of a.cands.filter((x) => x.employment_type === "internship")) {
    const start = L.internStart(j);
    assert.ok(!start || start <= new Date(A.profile.grad_date), `${j.title} starts ${start?.toISOString().slice(0, 10)}`);
  }
  // B has not answered: two years from graduating, so internships only
  const b = await feedOf(B);
  assert.equal(b.me.seeker.seeking, "internship");
  assert.ok(b.cands.length > 5, `${b.cands.length} candidates`);
  for (const j of b.cands) {
    assert.equal(j.employment_type, "internship", j.title);
    assert.doesNotMatch(j.title, /PhD/, "a PhD internship is not for a bachelor's student");
    const start = L.internStart(j);
    assert.ok(!start || start.getTime() > TODAY.getTime() - 90 * 86400000, `${j.title}: the season is over`);
  }
  assert.ok(!b.keys.has(k("intern-phd")));
  assert.ok(b.keys.has(k("intern-undergrad")));
  // C is a PhD student
  const c = await feedOf(C, { ...C.profile, target_places: ["anywhere"] });
  assert.ok(c.keys.has(k("intern-phd")));
  assert.ok(!c.keys.has(k("intern-undergrad")), "an undergraduate internship is not for a PhD student");
});

test("scores tell jobs apart, and each part of a reason is true for its job", async () => {
  for (const u of [A, B, C]) {
    const f = await feedOf(u);
    const top = f.picks.map((s) => s.score);
    // the QA run saw ten cards at 95 and ten at 85: here no score may be shared by more than three of the day's cards. Counted on the
    // raw score, which orders the jobs; two raws next to each other can round to one shown number (76 and 75 are both 87), so there four
    const most = (xs) => Math.max(0, ...xs.map((x) => xs.filter((y) => y === x).length));
    assert.ok(top.length >= 3 && most(f.picks.map((s) => s.raw)) <= 3 && most(top) <= 4, `${u.name}: ${top.join(" ")}`);
    for (const s of f.scored) {
      const j = s.job, en = s.reason.en;
      const mine = [...f.me.skills];
      const named = /Lists (.+?), which your profile also mentions/.exec(en)?.[1].split(/, | and /) ?? [];
      for (const x of named) assert.ok(mine.includes(x) && [...j.skills, ...j.skills_preferred].includes(x), `${j.title}: ${x}`);
      if (/Listed as remote/.test(en)) assert.equal(j.workplace, "remote", j.title);
      if (/Listed as remote(;|$)/.test(en)) assert.equal(j.states.length, 0, `${j.title}: "remote" alone only when no state is listed`);
      const major = /Names (.+?) among its majors/.exec(en)?.[1];
      if (major) assert.ok(j.majors.includes(major) && major.toLowerCase() === u.profile.major.toLowerCase(), `${j.title}: ${major}`);
      assert.doesNotMatch(en, /which you have|Names your major|recent/i);
      assert.doesNotMatch(s.reason.zh, /你都会|近期/);
      if (/H-1B|JD says it sponsors/.test(en)) {
        assert.ok(u.profile.needs_sponsor && L.sponsorView(j).positive, j.title);
        assert.ok(L.TRUSTED_MATCH.includes(j.sponsor_detail?.match) || j.sponsor_status === "jd_yes", `${j.title}: ${j.sponsor_detail?.match}`);
      }
      assert.equal(s.raw, Math.max(0, s.base - L.agePenalty(L.ageDays(j, TODAY))));
      assert.equal(s.score, M.curveScore(s.raw), "the shown score is the curve of the raw one");
    }
  }
  const a = await feedOf(A);
  assert.match(scoredOf(a, "fresh-fit").reason.en, /Names Business Analytics among its majors/);
  assert.doesNotMatch(scoredOf(a, "other-majors").reason.en, /major/i, "the posting names other majors");
  assert.equal(scoredOf(a, "other-majors").parts.major, 0);
  assert.equal(scoredOf(a, "wide-major").parts.major, 7, "Business for Business Analytics: related, not named");
  assert.doesNotMatch(scoredOf(a, "wide-major").reason.en, /among its majors/);
  assert.match(scoredOf(a, "remote-ny").reason.en, /In New York/);
  assert.doesNotMatch(scoredOf(a, "remote-ny").reason.en, /Listed as remote(;|$)/);
  assert.match(scoredOf(a, "remote-only").reason.en, /Listed as remote/);
  assert.doesNotMatch(scoredOf(a, "prefix").reason.en, /H-1B/, "an uncertain company match is not a reason");
  assert.equal(scoredOf(a, "prefix").tier, 2);
  assert.equal(scoredOf(a, "fresh-fit").tier, 0);
  // B wrote "会一点点 SQL": the reason may say the profile mentions it, never that she has what the job asks
  const b = await feedOf(B);
  assert.ok(b.me.skills.has("SQL"));
  assert.ok(b.scored.some((s) => /SQL/.test(s.reason.zh)), "some reason names SQL");
  for (const s of b.scored) assert.doesNotMatch(s.reason.zh, /你都会|你会/);
});

test("a posting first published long ago goes behind fresh ones and never into the top of a feed", async () => {
  const f = await feedOf(A);
  const old = [scoredOf(f, "old-844"), scoredOf(f, "old-2651")];
  for (const s of old) {
    assert.ok(s && s.stale, "a candidate, marked stale");
    assert.ok(s.base >= scoredOf(f, "fresh-fit").base - 10, "it would have scored near the top");
  }
  assert.ok(f.picks.length >= L.FEED_TOP);
  f.picks.slice(0, L.FEED_TOP).forEach((s) => assert.equal(s.stale, false, `${s.job.title} is in the top ${L.FEED_TOP}`));
  const firstStale = f.picks.findIndex((s) => s.stale);
  if (firstStale >= 0) f.picks.slice(firstStale).forEach((s) => assert.ok(s.stale, "no fresh posting after a stale one"));
  // with only old postings to show, the feed is empty rather than led by one
  assert.deepEqual(M.pickFeed(old, TODAY), []);
  // and with three fresh ones ahead, an old one may follow
  const fresh = f.scored.filter((s) => !s.stale && s.base >= M.MIN_SCORE).slice(0, 3);
  const mixed = M.pickFeed([...old, ...fresh], TODAY);
  assert.deepEqual(mixed.map((s) => s.stale), [false, false, false, true, true]);
  // sponsorship tiers come first among fresh postings for a user who needs sponsorship
  const tiers = f.picks.filter((s) => !s.stale).map((s) => s.tier);
  assert.deepEqual(tiers, [...tiers].sort((x, y) => x - y));
});

// ---------------------------------------------------------------- search (the query of app/search/page.tsx)
async function search(keyword, { level = "" } = {}) {
  const where = ["j.status = 'open'", M.IN_US_SQL];
  const params = [];
  const arg = (v) => `$${params.push(v)}`;
  for (const g of V.searchPlan(keyword)) where.push(M.searchGroupSql(g, arg));
  if (level !== "all") where.push(M.STARTER_SQL);
  return rows(`select ${M.JOB_COLS_J} from jobs j where ${where.join(" and ")} order by coalesce(j.posted, j.first_seen) desc, j.job_key`, params);
}

test("search: a Chinese keyword finds what the English one finds", async () => {
  for (const [zh, en] of [["金融实习", "finance intern"], ["数据分析", "data analyst"], ["软件工程师 实习", "software engineer intern"], ["产品经理", "product manager"], ["应届 数据", "new grad data"]]) {
    const a = (await search(zh)).map((j) => j.job_key), b = (await search(en)).map((j) => j.job_key);
    assert.ok(b.length > 0, `"${en}" finds something (${b.length})`);
    assert.deepEqual(a, b, `"${zh}" and "${en}"`);
  }
  const fin = new Set((await search("金融实习")).map((j) => j.job_key));
  assert.ok(fin.has(k("fin-intern")) && fin.has(k("fin-analyst-intern")));
  assert.ok(fin.has(k("fin-summer-analyst")), "an internship in finance whose title says neither word");
  assert.ok(!fin.has(k("fin-intl-tax")), "\"International\" is not \"intern\"");
  assert.ok(!fin.has(k("fin-entry")), "a full-time job is not an internship");
  assert.ok(!fin.has(k("fin-intern-london")), "outside the United States");
  // a word the list does not know stays as typed, and is looked for in the title only: a company name finds nothing here
  assert.deepEqual(await search("Harborline"), [], "the title box does not look at the company");
  assert.deepEqual(await search("Harborline 实习"), []);
  assert.ok((await search("Analyst 实习")).some((j) => j.job_key === k("fin-analyst-intern")), "a word of the title, with an internship");
  assert.deepEqual(await search("火星探险"), []);
});

test("search: the default level leaves out senior roles and jobs abroad; the status shown is the checked one", async () => {
  const dflt = await search("");
  assert.ok(dflt.length > 50);
  for (const j of dflt) {
    assert.equal(L.titleOver(j.title), false, j.title);
    assert.ok(!["mid", "senior"].includes(j.seniority), `${j.title} ${j.seniority}`);
    assert.ok(byKey.get(j.job_key).states.length || /United States|^$/.test(j.board_location), j.board_location);
  }
  const all = await search("", { level: "all" });
  assert.ok(all.some((j) => L.titleOver(j.title)), "\"all levels\" still finds them");
  assert.ok(all.every((j) => j.status === "open"));
  assert.ok(!all.some((j) => j.job_key === k("india") || j.job_key === k("london-text")), "jobs abroad are out at every level");
  const shown = Object.fromEntries(all.map((j) => [j.job_key, j.sponsor_status]));
  assert.equal(shown[k("citizens-strong")], "citizens_only");
  assert.equal(shown[k("clearance")], "citizens_only");
  assert.equal(shown[k("prefix")], "possible_match");
  assert.equal(shown[k("stripped")], "possible_match");
  assert.equal(shown[k("fresh-fit")], "history_strong");
  for (const j of all) {
    const v = L.sponsorView(byKey.get(j.job_key));
    assert.equal(j.sponsor_status, v?.key ?? null, j.job_key);
    if (L.citizensOnly(byKey.get(j.job_key))) assert.equal(L.SPONSOR[j.sponsor_status].tone, "bad");
  }
});

test("the search word list: every function it names exists, and both languages read the same entry", () => {
  const vocab = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "shared", "vocab.json"), "utf8"));
  assert.ok(vocab.search_zh.length > 50);
  for (const e of vocab.search_zh) {
    assert.ok(e.zh.length && e.en.length, JSON.stringify(e));
    if (e.function) assert.ok(L.FUNCTION[e.function], `${e.zh[0]}: ${e.function}`);
    if (e.level) assert.ok(["internship", "entry", "full_time"].includes(e.level));
  }
  assert.deepEqual(V.searchPlan("金融实习"), V.searchPlan("finance intern"));
  assert.deepEqual(V.searchPlan("Finance Interns"), V.searchPlan("金融 实习生"));
  assert.deepEqual(V.searchPlan("acme"), [{ terms: ["acme"], literal: true }]);
  assert.equal(V.searchPlan("").length, 0);
  assert.equal(V.wordsPattern(["intern", "co-op", "ai"]), "\\y(intern(s|es)?|co[ -]?op(s|es)?|ai)\\y");
  assert.equal(V.majorMatch("Business Analytics", "business analytics"), "same");
  assert.equal(V.majorMatch("Business", "Business Analytics"), "related");
  assert.equal(V.majorMatch("Mechanical Engineering", "Business Analytics"), null);
});

test("the day's feed (no longer a page of its own) is 10 picks, whatever the profile holds", () => {
  assert.equal(M.PER_DAY, 10);
  const many = Array.from({ length: 60 }, (_, i) => ({ job: { company: `Co ${i}`, job_key: `k${i}`, posted_at: null, first_seen: TODAY.toISOString() }, base: 90, raw: 90 - i / 10, score: 90 - i / 10, tier: 0, stale: false }));
  assert.equal(M.pickFeed(many, TODAY).length, 10, "the default");
  assert.equal(M.pickFeed(many, TODAY, 30).length, 30, "a bigger size is still honoured");
});
