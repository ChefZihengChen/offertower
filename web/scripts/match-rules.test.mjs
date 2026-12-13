// The rules of round two in lib/labels.ts (no database): what the user is looking for and the calendar (whyNot), a
// title that names a level above entry, pay floors in four units, sponsorship as shown (badge, fiscal years, uncertain
// company match), and old postings. Run with `npm test`.
import assert from "node:assert/strict";
import test from "node:test";

const L = await import("../src/lib/labels.ts");

const TODAY = new Date("2026-12-11T12:00:00Z");
const job = (o = {}) => ({ title: "Analyst", seniority: "entry", employment_type: "full_time", exp_min: null, salary_min: null, salary_period: null,
  start_date: null, grad_window: null, degree_min: null, ...o });
const intern = (o = {}) => job({ title: "Data Analyst Intern", seniority: "internship", employment_type: "internship", ...o });
const me = (o = {}) => ({ seeking: "both", degree: "master", grad: "2027-05-01", years: 0, ...o });
const why = (j, m) => L.whyNot(j, m, TODAY);

test("a title that names a level above entry overrides a starter label", () => {
  for (const t of ["Senior Data Analyst", "Sr. Analyst", "Staff Software Engineer", "Principal Engineer", "Tech Lead", "Engineering Manager",
    "Director of Finance", "Software Engineer II", "Data Scientist III", "Mid-Level Accountant", "Mid Level Designer", "Head of Growth", "VP, Sales"]) {
    assert.ok(L.titleOver(t), t);
    assert.equal(L.statesStarter(job({ title: t, seniority: "entry" })), false, `${t}: the entry label does not count`);
    assert.ok(L.overLevel(job({ title: t, seniority: "entry" }), "phd"), `${t}: for a PhD profile too`);
    assert.equal(why(job({ title: t }), me()), "level", t);
  }
  for (const t of ["Data Analyst", "Software Engineer Intern", "Product Manager Intern", "Associate Product Manager", "Assistant Project Manager",
    "Staff Accountant", "Audit Staff", "Senior Leadership Program Intern", "Sales Development Representative", "Leadership Development Program Analyst",
    "Junior Analyst", "New Grad Software Engineer", "Financial Analyst I", null, ""]) {
    assert.equal(L.titleOver(t), false, String(t));
  }
});

test("the pay rule covers a year, a month, a week and an hour", () => {
  const unclear = (o) => job({ seniority: "unclear", ...o });
  for (const [period, at, under] of [["year", 150000, 149999], ["month", 12500, 12499], ["week", 2885, 2884], ["hour", 72, 71]]) {
    assert.ok(L.overLevel(unclear({ salary_min: String(at), salary_period: period }), "master"), `${period} at the floor`);
    assert.equal(L.overLevel(unclear({ salary_min: under, salary_period: period }), "master"), false, `${period} under the floor`);
    assert.equal(L.overLevel(unclear({ salary_min: at, salary_period: period }), "phd"), false, `${period}: a PhD profile keeps it`);
    assert.equal(L.overLevel(job({ salary_min: at, salary_period: period }), "master"), false, `${period}: a stated entry job is kept`);
  }
  assert.equal(L.overLevel(unclear({ salary_min: 999999, salary_period: "unclear" }), "master"), false, "no unit, no floor");
  // the four floors are the same money
  assert.equal(L.PAY_FLOOR.month * 12, L.PAY_FLOOR.year);
  assert.ok(Math.abs(L.PAY_FLOOR.week * 52 - L.PAY_FLOOR.year) < 100 && Math.abs(L.PAY_FLOOR.hour * 2080 - L.PAY_FLOOR.year) < 300);
});

test("the default for what the user is looking for follows the graduation date", () => {
  assert.equal(L.defaultSeeking("2028-05", TODAY), "internship");   // 17 months away: next summer is before the degree
  assert.equal(L.defaultSeeking("2027-12-01", TODAY), "both");      // the last year of study
  assert.equal(L.defaultSeeking("2027-05-01", TODAY), "full_time"); // 5 months away: no internship season left
  assert.equal(L.defaultSeeking("2026-05-01", TODAY), "full_time"); // already graduated
  assert.equal(L.defaultSeeking(null, TODAY), "both");
  assert.equal(L.defaultSeeking("not a date", TODAY), "both");
  assert.equal(L.seekingOf({ seeking: "internship", grad_date: "2026-05-01" }, TODAY), "internship", "the user's answer wins");
  assert.equal(L.seekingOf({ seeking: "nonsense", grad_date: "2028-05-01" }, TODAY), "internship");
  assert.deepEqual(Object.keys(L.SEEKING), ["internship", "full_time", "both"]);
});

test("the user gets the kind of job they asked for", () => {
  assert.equal(why(job(), me({ seeking: "internship" })), "seeking");
  assert.equal(why(intern(), me({ seeking: "full_time" })), "seeking");
  assert.equal(why(job(), me({ seeking: "full_time" })), null);
  assert.equal(why(intern(), me({ seeking: "internship" })), null);
  assert.equal(why(job(), me()), null);
  assert.equal(why(intern(), me()), null);
});

test("an internship whose season starts after the user graduates is not for them", () => {
  const may27 = me({ grad: "2027-05-01" });
  assert.equal(why(intern({ start_date: "Summer 2027" }), may27), "after_graduation");
  assert.equal(why(intern({ title: "Summer 2027 Software Engineering Intern" }), may27), "after_graduation", "read from the title");
  assert.equal(why(intern({ title: "2027 Data Science Intern" }), may27), "after_graduation", "a bare year is that summer");
  assert.equal(why(intern({ start_date: "June 2027" }), may27), "after_graduation");
  assert.equal(why(intern({ start_date: "2027-01-11" }), may27), null, "a spring internship before graduating");
  assert.equal(why(intern({ start_date: "Summer 2027" }), me({ grad: "2028-05-01" })), null);
  assert.equal(why(intern({ start_date: "Summer 2027" }), me({ grad: "2027-12-01" })), null);
  assert.equal(why(intern({ start_date: "Summer 2026" }), me({ grad: "2028-05-01" })), "season_over", "last summer's internship");
  assert.equal(why(intern({ start_date: "Fall 2026" }), me({ grad: "2028-05-01" })), "season_over", "began more than 90 days ago");
  assert.equal(why(intern(), may27), null, "no date on the posting: kept");
  assert.equal(why(intern({ start_date: "Summer 2027" }), me({ grad: null })), null, "no graduation date: kept");
});

test("the graduation window of a posting, and a full-time start before the user graduates", () => {
  const w = (text) => { const x = L.gradWindow(text); return x && [x.from?.toISOString().slice(0, 7) ?? null, x.to?.toISOString().slice(0, 7) ?? null]; };
  assert.deepEqual(w("December 2026 - June 2027"), ["2026-12", "2027-06"]);
  assert.deepEqual(w("Class of 2027"), ["2027-01", "2027-12"]);
  assert.deepEqual(w("Graduating in May 2027 or later"), ["2027-05", null]);
  assert.deepEqual(w("Must graduate by June 2027"), [null, "2027-06"]);
  assert.equal(w("recent graduates"), null);
  assert.equal(why(job({ grad_window: "December 2026 - June 2027" }), me({ grad: "2027-05-01" })), null);
  assert.equal(why(job({ grad_window: "December 2026 - June 2027" }), me({ grad: "2028-05-01" })), "grad_window");
  assert.equal(why(intern({ grad_window: "Graduating between December 2027 and June 2028" }), me({ grad: "2027-05-01" })), "grad_window");
  assert.equal(why(job({ grad_window: "Class of 2027" }), me({ grad: "2026-12-01" })), null, "a month outside is let through");
  assert.equal(why(job({ start_date: "January 2027" }), me({ grad: "2027-05-01" })), "before_graduation");
  assert.equal(why(job({ start_date: "July 2027" }), me({ grad: "2027-05-01" })), null);
  assert.equal(why(job({ start_date: "2027" }), me({ grad: "2027-05-01" })), null, "a year alone does not say when");
});

test("an internship for bachelor's or master's students is not for a PhD student, and the reverse", () => {
  const phd = me({ degree: "phd", grad: "2029-05-01" });
  const ms = me({ degree: "master", grad: "2028-05-01" });
  assert.equal(why(intern({ title: "PhD Research Intern" }), ms), "degree");
  assert.equal(why(intern({ title: "Research Scientist Intern (Ph.D.)" }), ms), "degree");
  assert.equal(why(intern({ title: "Research Intern", degree_min: "phd" }), ms), "degree");
  assert.equal(why(intern({ title: "PhD Research Intern" }), phd), null);
  assert.equal(why(intern({ title: "Master's / PhD Machine Learning Intern" }), ms), null, "names both");
  assert.equal(why(intern({ title: "Undergraduate Software Engineering Intern" }), phd), "degree");
  assert.equal(why(intern({ title: "Finance Intern (Bachelor's or Master's)" }), phd), "degree");
  assert.equal(why(intern({ title: "Data Analyst Intern", degree_min: "bachelor" }), phd), "degree", "pursuing a bachelor's");
  assert.equal(why(intern({ title: "Data Analyst Intern", degree_min: "bachelor" }), ms), null);
  assert.equal(why(intern({ title: "Machine Learning Intern", degree_min: "master" }), phd), null, "master's or PhD students: kept");
  assert.equal(why(intern({ title: "Data Analyst Intern" }), phd), null, "says nothing: kept");
  assert.equal(why(job({ degree_min: "master" }), me({ degree: "bachelor" })), "degree", "needs a higher degree");
  assert.equal(why(job({ degree_min: "bachelor" }), me({ degree: null })), null, "degree not given: kept");
});

test("a full-time job that asks for more experience than the user has is not for them", () => {
  assert.equal(why(job({ exp_min: "2" }), me()), "experience");
  assert.equal(why(job({ exp_min: 1 }), me()), "experience");
  assert.equal(why(job({ exp_min: 0 }), me()), null);
  assert.equal(why(job({ seniority: "junior" }), me()), "experience", "junior means a year or two already worked");
  assert.equal(why(job({ seniority: "junior", exp_min: 1 }), me({ years: 1.5 })), null);
  assert.equal(why(job({ exp_min: 2 }), me({ years: 1.5 })), null, "a year and a half counts toward two");
  assert.equal(why(job({ exp_min: 3 }), me({ years: 1.5 })), "experience");
  assert.equal(why(job({ seniority: "mid" }), me({ years: 5 })), "level");
  assert.equal(why(job({ seniority: "senior" }), me({ years: 5 })), "level");
  assert.equal(why(intern({ exp_min: 1 }), me({ grad: "2028-05-01" })), null, "an internship is not held to years of experience");
});

test("years of experience come from dated work, not from internships or student jobs", () => {
  const f = (role, start, end, kind = "experience") => ({ kind, content: { role, start, end } });
  assert.equal(L.experienceYears([f("Data Analyst", "2023-06", "2025-06")], TODAY), 2);
  assert.equal(L.experienceYears([f("Analyst", "2025-06", "present")], TODAY), 1.5);
  assert.equal(L.experienceYears([f("Data Analyst Intern", "2025-06", "2025-08"), f("Teaching Assistant", "2024-09", "2025-05"), f("数据分析实习生", "2025-06", "2025-09")], TODAY), 0);
  assert.equal(L.experienceYears([f("Analyst", "2023-06", "2025-06", "project"), f("Analyst", null, null), f("Analyst", "2025-06", "2024-06")], TODAY), 0);
  assert.equal(L.experienceYears([], TODAY), 0);
});

test("dates in free text", () => {
  const s = (t) => L.spansIn(t).map((x) => `${x.from.toISOString().slice(0, 7)}..${x.to.toISOString().slice(0, 7)}${x.exact ? "" : "?"}`);
  assert.deepEqual(s("2027-06-01"), ["2027-06..2027-06"]);
  assert.deepEqual(s("6/1/2027"), ["2027-06..2027-06"]);
  assert.deepEqual(s("Starts Sept. 8, 2027"), ["2027-09..2027-09"]);
  assert.deepEqual(s("Summer 2027"), ["2027-06..2027-08"]);
  assert.deepEqual(s("2027 Summer"), ["2027-06..2027-08"]);
  assert.deepEqual(s("Class of 2027"), ["2027-01..2027-12?"]);
  assert.deepEqual(s("as soon as possible"), []);
  assert.deepEqual(s(null), []);
  assert.equal(L.internStart(intern({ start_date: "ASAP", title: "Fall 2027 Co-op" })).toISOString().slice(0, 10), "2027-09-01");
  assert.equal(L.internStart(intern()), null);
});

// ---------------------------------------------------------------- sponsorship as shown
const detail = (o = {}) => ({ match: "exact", employer: "ACME ROBOTICS INC", recent_years: { uscis_recent: ["2022", "2023"] },
  approvals_by_year: { 2021: { initial_approval: 2 }, 2022: { initial_approval: 6, continuing_approval: 3 }, 2023: { initial_approval: 8 } }, ...o });
const sj = (o = {}) => ({ sponsor_status: "history_strong", clearance: "none", citizenship_only: false, sponsor_detail: detail(), ...o });

test("a job limited to citizens, to US persons or needing a clearance never carries a positive badge", () => {
  for (const o of [{ citizenship_only: true }, { clearance: "required" }, { clearance: "ability_to_obtain" }, { sponsor_status: "citizens_only" }]) {
    for (const status of ["history_strong", "history_some", "jd_yes", "no_record", null]) {
      const j = sj({ sponsor_status: status, ...o });
      assert.equal(L.sponsorKey(j), "citizens_only", JSON.stringify(o));
      const v = L.sponsorView(j);
      assert.equal(v.tone, "bad");
      assert.equal(v.positive, false);
      assert.equal(L.sponsorTier(j), 3, "ordered after every job that may sponsor");
    }
  }
  assert.equal(L.sponsorKey(sj({ clearance: "none", citizenship_only: null })), "history_strong");
});

test("the badge names the fiscal years the record covers and never says recent", () => {
  const strong = L.sponsorView(sj());
  assert.equal(strong.label.en, "Many H-1B approvals on record, FY2022-23");
  assert.equal(strong.label.zh, "H-1B 批准记录多（2022–23 财年）");
  assert.equal(strong.positive, true);
  const some = L.sponsorView(sj({ sponsor_status: "history_some" }));
  assert.equal(some.label.en, "H-1B approvals on record, FY2022-23");
  assert.equal(some.label.zh, "有 H-1B 批准记录（2022–23 财年）");
  const old = L.sponsorView(sj({ sponsor_status: "history_old", sponsor_detail: detail({ approvals_by_year: { 2019: { initial_approval: 1 }, 2020: { continuing_approval: 2 } }, recent_years: { uscis_recent: ["2022", "2023"] } }) }));
  assert.equal(old.label.en, "Older H-1B approvals on record, last in FY2020");
  assert.equal(old.positive, false);
  // no recent_years on the row: the latest two years that have approvals
  assert.equal(L.sponsorView(sj({ sponsor_detail: detail({ recent_years: undefined }) })).label.en, "Many H-1B approvals on record, FY2022-23");
  // only labor filings on record
  assert.equal(L.sponsorView(sj({ sponsor_status: "history_some", sponsor_detail: { match: "exact", recent_years: { lca_recent: ["2024", "2025"] } } })).label.en,
    "H-1B labor filings (LCA) on record, FY2024-25");
  assert.equal(L.fiscalYears("en", ["2021", 2023]), "FY2021, FY2023");
  assert.equal(L.fiscalYears("zh", [2023]), "2023 财年");
  assert.equal(L.fiscalYears("en", []), "");
  for (const v of Object.values(L.SPONSOR)) {
    assert.doesNotMatch(`${v.en} ${v.hint.en}`, /\brecent(ly)?\b/i, v.en);
    assert.doesNotMatch(`${v.zh} ${v.hint.zh}`, /近期|最近几年|近两年|近年/, v.zh);
  }
  for (const st of ["history_strong", "history_some", "history_old"]) {
    const v = L.sponsorView(sj({ sponsor_status: st }));
    assert.doesNotMatch(`${v.label.en} ${v.hint.en}`, /\brecent(ly)?\b/i);
    assert.match(v.label.en, /FY20\d\d/);
    assert.match(v.label.zh, /财年/);
  }
});

test("order for a user who needs sponsorship: OPT/CPT welcome comes before unknown, a posting that says no comes last", () => {
  const none = sj({ sponsor_status: "no_record", sponsor_detail: { match: "none" } });
  const opt = sj({ sponsor_status: "no_record", sponsor_detail: { match: "none", opt: true } });
  assert.equal(L.sponsorTier(none), 2);
  assert.equal(L.sponsorTier(opt), 1);
  assert.equal(L.sponsorTier(sj({ sponsor_status: "jd_yes", sponsor_detail: { opt: true } })), 0, "a yes stays first");
  assert.equal(L.sponsorTier(sj({ sponsor_status: "jd_no", sponsor_detail: { opt: true } })), 3, "a no stays last, OPT or not");
  assert.equal(L.sponsorTier(sj({ sponsor_status: "no_record", citizenship_only: true, sponsor_detail: { opt: true } })), 3);
});

test("only a certain company match shows a history badge; stripped and prefix are a neutral possible match, ordered as unknown", () => {
  for (const match of ["manual", "exact", "dba", "verified"]) {
    const j = sj({ sponsor_detail: detail({ match }) });
    assert.equal(L.sponsorKey(j), "history_strong", match);
    assert.equal(L.sponsorTier(j), 0, match);
  }
  for (const match of ["stripped", "prefix", "similar", "none", undefined]) {
    for (const status of ["history_strong", "history_some", "history_old"]) {
      const j = sj({ sponsor_status: status, sponsor_detail: detail({ match }) });
      const v = L.sponsorView(j);
      assert.equal(v.key, "possible_match", `${match} ${status}`);
      assert.equal(v.tone, "plain");
      assert.equal(v.positive, false);
      assert.equal(v.label.en, "Possible match: filed as ACME ROBOTICS INC, check");
      assert.equal(v.label.zh, "可能是同一家：申报名为 ACME ROBOTICS INC，请核对");
      assert.equal(L.sponsorTier(j), L.sponsorTier(sj({ sponsor_status: "no_record", sponsor_detail: null })), "ordered like no record");
    }
  }
  // what the posting itself says does not depend on the company match
  assert.equal(L.sponsorKey(sj({ sponsor_status: "jd_yes", sponsor_detail: { match: "prefix" } })), "jd_yes");
  assert.equal(L.sponsorKey(sj({ sponsor_status: "jd_no", sponsor_detail: null })), "jd_no");
  assert.equal(L.sponsorKey(sj({ sponsor_status: null })), null);
  assert.equal(L.sponsorView(sj({ sponsor_status: null })), null);
  // an export-control caution: still shown, but not given as a reason and not in the first tier
  const ex = sj({ sponsor_detail: detail({ export_license: true }) });
  assert.equal(L.sponsorView(ex).positive, false);
  assert.equal(L.sponsorTier(ex), 1);
  assert.ok(L.SPONSOR_ORDER.includes("possible_match") && L.SPONSOR.possible_match);
});

// ---------------------------------------------------------------- old postings
test("a posting first published long ago is stale and loses points by age", () => {
  const seen = (days) => ({ posted: null, first_seen: new Date(TODAY.getTime() - days * 86400000).toISOString().slice(0, 10) });
  assert.equal(L.ageDays(seen(10), TODAY), 10);
  assert.equal(L.ageDays({ posted: "2026-12-01", first_seen: "2026-12-10" }, TODAY), 10, "the published date wins over the day we first saw it");
  assert.equal(L.ageDays({}, TODAY), 0);
  assert.equal(L.isStale(seen(120), TODAY), false);
  assert.equal(L.isStale(seen(121), TODAY), true);
  assert.equal(L.isStale(seen(844), TODAY), true);
  assert.equal(L.isStale(seen(2651), TODAY), true);
  assert.deepEqual([0, 7, 8, 14, 15, 30, 31, 60, 61, 120, 121, 2651].map(L.agePenalty), [0, 0, 1, 1, 2, 2, 4, 4, 6, 6, 10, 10]);
  assert.equal(L.STALE_DAYS, 120);
  assert.equal(L.FEED_TOP, 3);
});

test("the sentence for a job that has closed exists in both languages", () => {
  assert.ok(L.ERRORS.job_closed.zh && L.ERRORS.job_closed.en);
  assert.notEqual(L.ERRORS.job_closed.en, L.ERRORS.failed.en);
});
