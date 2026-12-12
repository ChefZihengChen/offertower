// Made-up jobs and profiles for the matching tests (scripts/match-sql.test.mjs), for scripts/match-compare.mjs, and
// for trying the pages by hand when the real job data is not on this machine. Every company and posting below is
// invented; the keys start with "fixture:" so they can be told apart and removed.
//
//   node scripts/match-fixtures.mjs           put them into the local demo database (stop `npm run dev` first)
//   node scripts/match-fixtures.mjs --remove  take them out again
//
// The shape of jobs.locations used here ([{ city, state, country }]) is an assumption: the pipeline that writes the
// real rows is not in this copy.
import fs from "node:fs";
import path from "node:path";

const DAY = 86400000;
const iso = (d) => d.toISOString().slice(0, 10);

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIELDS = {
  data_analytics: { stems: ["Data Analyst", "Business Analyst", "Analytics Associate", "Business Intelligence Analyst", "Marketing Analyst"],
    skills: ["SQL", "Python", "Tableau", "Excel", "R", "Power BI", "Statistics", "A/B Testing", "Looker", "dbt", "Snowflake", "Data Visualization"],
    majors: ["Business Analytics", "Statistics", "Economics", "Data Science", "Mathematics"] },
  software_engineering: { stems: ["Software Engineer", "Backend Engineer", "Frontend Engineer", "Full Stack Engineer"],
    skills: ["Python", "Java", "JavaScript", "TypeScript", "React", "Go", "C++", "SQL", "AWS", "Docker", "Kubernetes", "Git", "REST APIs"],
    majors: ["Computer Science", "Computer Engineering", "Software Engineering"] },
  data_science_ml: { stems: ["Data Scientist", "Machine Learning Engineer", "Applied Scientist", "Research Scientist"],
    skills: ["Python", "PyTorch", "TensorFlow", "scikit-learn", "SQL", "Machine Learning", "Deep Learning", "NLP", "Statistics", "Spark", "R"],
    majors: ["Computer Science", "Statistics", "Data Science", "Mathematics"] },
  finance_accounting: { stems: ["Financial Analyst", "Finance Analyst", "Investment Banking Analyst", "Accountant", "Treasury Analyst"],
    skills: ["Excel", "SQL", "VBA", "Python", "Tableau", "Power BI", "R", "Statistics"],
    majors: ["Finance", "Accounting", "Economics", "Business Administration", "Statistics"] },
  product_management: { stems: ["Product Manager", "Product Analyst", "Product Operations Associate"],
    skills: ["SQL", "A/B Testing", "Excel", "Tableau", "Data Analysis", "Python"],
    majors: ["Business Administration", "Computer Science", "Business Analytics"] },
  operations: { stems: ["Operations Analyst", "Strategy Analyst", "Business Operations Associate"],
    skills: ["Excel", "SQL", "Tableau", "Data Analysis", "Google Sheets", "Python"],
    majors: ["Business Administration", "Economics", "Industrial Engineering"] },
};
const COMPANIES = ["Northwind Analytics", "Harborline Bank", "Cedar & Pine Software", "Bluepeak Robotics", "Lanternfish Labs", "Quillon Health",
  "Marrow Street Capital", "Tidewater Logistics", "Oakhollow Insurance", "Pinecrest Media", "Saffron Payments", "Glasswing Energy", "Kestrel Mobility",
  "Fernbrook Foods", "Juniper Ledger", "Brightwater Retail Group", "Copperfield Games", "Alderpoint Systems", "Mistral Biosciences", "Stonebridge Advisors",
  "Wrenfield Technologies", "Halcyon Freight", "Emberly Cloud", "Rookwood Financial", "Ninefold Studios", "Tamarack Data", "Vellum Education",
  "Irongate Semiconductors", "Larkspur Travel", "Orchard Row Markets"];
const US = [["New York", "NY"], ["San Francisco", "CA"], ["Seattle", "WA"], ["Boston", "MA"], ["Austin", "TX"], ["Chicago", "IL"], ["Los Angeles", "CA"], ["Jersey City", "NJ"]];
const ABROAD = [["Bengaluru", "India", "IN"], ["London", "United Kingdom", "GB"], ["Toronto", "Canada", "CA"], ["Singapore", "Singapore", "SG"], ["Dublin", "Ireland", "IE"]];

/** The jobs. Dates are counted back from `today`, so ages stay what the cases say on whatever day this runs. */
export function fixtureJobs(today = new Date()) {
  const r = rng(20261211);
  const pick = (xs) => xs[Math.floor(r() * xs.length)];
  const weighted = (pairs) => { let x = r() * pairs.reduce((s, p) => s + p[1], 0); for (const [v, w] of pairs) { if ((x -= w) < 0) return v; } return pairs[0][0]; };
  const some = (xs, n) => { const pool = [...xs], out = []; while (out.length < n && pool.length) out.push(pool.splice(Math.floor(r() * pool.length), 1)[0]); return out; };
  const seen = (days) => iso(new Date(today.getTime() - days * DAY));
  const y = today.getUTCFullYear();
  const history = (company, status, match) => ({
    match, employer: `${company.toUpperCase().replace(/[^A-Z0-9 ]/g, "")} INC`,
    recent_years: { uscis_years: ["2019", "2020", "2021", "2022", "2023"], uscis_recent: ["2022", "2023"], lca_years: ["2022", "2023"], lca_recent: ["2022", "2023"] },
    approvals_by_year: status === "history_old" ? { 2019: { initial_approval: 2, continuing_approval: 1 }, 2020: { initial_approval: 1 } }
      : status === "history_strong" ? { 2021: { initial_approval: 9, continuing_approval: 4 }, 2022: { initial_approval: 14, continuing_approval: 6 }, 2023: { initial_approval: 11, continuing_approval: 9 } }
      : { 2022: { initial_approval: 2 }, 2023: { initial_approval: 1, continuing_approval: 2 } },
    last_year: status === "history_old" ? 2020 : 2023,
  });
  const base = (key, o) => ({
    job_key: `fixture:${key}`, group_key: `fixture:${key}`, job_keys: [`fixture:${key}`], url: `https://example.com/jobs/${key}`, ats: "greenhouse",
    status: "open", posted: null, parse_source: "rules", workplace: "onsite", exp_min: null, exp_max: null, degree_min: "bachelor", majors: [], skills: [],
    skills_preferred: [], languages: [], salary_min: null, salary_max: null, salary_period: null, salary_currency: "USD", start_date: null, grad_window: null,
    deadline: null, clearance: "none", citizenship_only: false, sponsor_jd: "not_mentioned", sponsor_quote: null, sponsor_status: "no_record", sponsor_detail: { match: "none" },
    ...o,
    summary: o.summary ?? `${o.title} at ${o.company}.`,
    jd_text: o.jd_text ?? `${o.company} is hiring a ${o.title}. (Made-up posting for tests.)\nWhat you will do: work with the team on ${(o.skills ?? []).join(", ") || "day-to-day projects"}.`,
  });
  const usPlace = ([city, st], remote = false) => ({ board_location: remote ? `Remote - ${city}, ${st}` : `${city}, ${st}`, states: [st], locations: [{ city, state: st, country: "US" }], workplace: remote ? "remote" : pick(["onsite", "hybrid", "onsite"]) });

  const jobs = [];
  // ---- the bulk: 260 postings spread over six directions, every level, place, age and sponsorship status
  for (let i = 0; i < 260; i++) {
    const fn = pick(Object.keys(FIELDS)), F = FIELDS[fn], stem = pick(F.stems), company = pick(COMPANIES);
    const kind = weighted([["intern", 30], ["entry", 30], ["junior", 8], ["unclear", 12], ["senior", 8], ["mislabelled", 12]]);
    const o = { company, function: fn, first_seen: seen(weighted([[() => Math.floor(r() * 8), 30], [() => 8 + Math.floor(r() * 23), 30], [() => 31 + Math.floor(r() * 90), 25], [() => 121 + Math.floor(r() * 280), 10], [() => pick([844, 2651]), 5]])()) };
    if (kind === "intern") {
      const season = weighted([["plain", 3], ["summer", 4], ["spring", 1], ["coop", 1], ["last", 1]]);
      Object.assign(o, { seniority: "internship", employment_type: "internship", salary_min: 24 + Math.floor(r() * 30), salary_period: "hour" });
      o.salary_max = o.salary_min + 8;
      if (season === "plain") o.title = `${stem} Intern`;
      if (season === "summer") Object.assign(o, { title: `Summer ${y + 1} ${stem} Intern`, start_date: `Summer ${y + 1}` });
      if (season === "spring") Object.assign(o, { title: `${stem} Intern (Spring ${y + 1})`, start_date: `January ${y + 1}` });
      if (season === "coop") Object.assign(o, { title: `${stem} Co-op`, start_date: `Fall ${y + 1}` });
      if (season === "last") Object.assign(o, { title: `${stem} Intern, Summer ${y}`, start_date: `June ${y}` });
    } else if (kind === "entry") {
      Object.assign(o, { title: pick([stem, `${stem}, New Grad`, `Associate ${stem}`, `${stem} I`, `Junior ${stem}`, `${stem} (University Graduate)`]), seniority: "entry", employment_type: "full_time",
        exp_min: pick([null, null, 0, 0, 1]), salary_min: 62000 + Math.floor(r() * 60) * 1000, salary_period: "year",
        grad_window: weighted([[null, 6], [`December ${y} - June ${y + 1}`, 2], [`Class of ${y + 2}`, 1]]) });
      o.salary_max = o.salary_min + 20000;
      if (r() < 0.08) Object.assign(o, { salary_min: 5500 + Math.floor(r() * 30) * 100, salary_max: null, salary_period: "month" });
    } else if (kind === "junior") {
      Object.assign(o, { title: stem, seniority: "junior", employment_type: "full_time", exp_min: pick([1, 2, 2]), salary_min: 80000 + Math.floor(r() * 40) * 1000, salary_period: "year" });
    } else if (kind === "unclear") {
      Object.assign(o, { title: stem, seniority: pick(["unclear", null]), employment_type: "full_time", exp_min: pick([null, null, 2]) });
      const payKind = weighted([["none", 4], ["low", 3], ["high", 3], ["high_month", 1], ["high_week", 1]]);
      if (payKind === "low") Object.assign(o, { salary_min: 70000 + Math.floor(r() * 50) * 1000, salary_period: "year" });
      if (payKind === "high") Object.assign(o, { salary_min: 155000 + Math.floor(r() * 60) * 1000, salary_period: "year" });
      if (payKind === "high_month") Object.assign(o, { salary_min: 13500, salary_period: "month" });
      if (payKind === "high_week") Object.assign(o, { salary_min: 3100, salary_period: "week" });
    } else if (kind === "senior") {
      Object.assign(o, { title: pick([`Senior ${stem}`, `Staff ${stem}`, `${stem} III`, `Lead ${stem}`]), seniority: pick(["mid", "senior"]), employment_type: "full_time", exp_min: pick([3, 5, 8]) });
    } else {
      // the label says entry (or nothing), the title says otherwise
      Object.assign(o, { title: pick([`Senior ${stem}`, `${stem} II`, `Lead ${stem}`, `Staff ${stem}`, `Principal ${stem}`, `Mid-Level ${stem}`, `Sr. ${stem}`, `${stem} III`]),
        seniority: pick(["entry", "entry", "unclear", "junior"]), employment_type: "full_time", exp_min: pick([null, 1, 2]) });
    }
    const where = weighted([["us", 68], ["remote_us", 8], ["remote", 8], ["abroad", 16]]);
    if (where === "us") Object.assign(o, usPlace(pick(US)));
    if (where === "remote_us") Object.assign(o, usPlace(pick(US), true));
    if (where === "remote") Object.assign(o, { board_location: "Remote, United States", states: [], locations: [{ country: "US" }], workplace: "remote" });
    if (where === "abroad") {
      const [city, country, code] = pick(ABROAD);
      Object.assign(o, { board_location: `${city}, ${country}`, states: [], locations: r() < 0.7 ? [{ city, country: code }] : [], workplace: pick(["onsite", "hybrid", "remote"]) });
    }
    const required = some(F.skills, 2 + Math.floor(r() * 5));
    Object.assign(o, { skills: required, skills_preferred: some(F.skills.filter((s) => !required.includes(s)), Math.floor(r() * 4)),
      majors: r() < 0.5 ? [] : some(F.majors, 1 + Math.floor(r() * 3)), degree_min: weighted([["bachelor", 7], ["master", 2], [null, 2], ["phd", fn === "data_science_ml" ? 2 : 0]]) });
    if (o.degree_min === "phd" && kind === "intern") o.title = o.title.replace("Intern", "PhD Intern");
    const status = weighted([["history_strong", 25], ["history_some", 20], ["history_old", 8], ["no_record", 25], ["jd_yes", 7], ["jd_no", 7], ["citizens_only", 3]]);
    o.sponsor_status = status;
    if (status.startsWith("history")) o.sponsor_detail = history(company, status, weighted([["exact", 50], ["manual", 10], ["dba", 5], ["verified", 5], ["stripped", 15], ["prefix", 15]]));
    if (status === "jd_yes") Object.assign(o, { sponsor_jd: "sponsors", sponsor_quote: "We sponsor work visas for this role." });
    if (status === "jd_no") Object.assign(o, { sponsor_jd: "will_not_sponsor", sponsor_quote: "We are unable to sponsor work visas for this role." });
    // what the QA run found: a job that needs citizenship or a clearance, with a company record that says "sponsors"
    const closedTo = r();
    if (closedTo < 0.04) o.citizenship_only = true;
    else if (closedTo < 0.07) o.clearance = pick(["required", "ability_to_obtain"]);
    else if (closedTo < 0.09 && o.sponsor_detail?.approvals_by_year) o.sponsor_detail.export_license = true;
    jobs.push(base(`gen-${String(i).padStart(3, "0")}`, o));
  }

  // ---- named cases, one per rule (used by the tests by key)
  const ny = usPlace(US[0]), sf = { ...usPlace(US[1]), workplace: "hybrid" };
  const strong = (company, match = "exact") => ({ sponsor_status: "history_strong", sponsor_detail: history(company, "history_strong", match) });
  const analyst = { function: "data_analytics", seniority: "entry", employment_type: "full_time", skills: ["SQL", "Python", "Tableau", "Excel"], skills_preferred: ["A/B Testing"], exp_min: 0, ...ny, workplace: "onsite" };
  const internDa = { function: "data_analytics", seniority: "internship", employment_type: "internship", skills: ["SQL", "Python", "Excel"], ...sf };
  const fin = { function: "finance_accounting", skills: ["Excel", "SQL"], ...ny, workplace: "onsite" };
  const cases = [
    ["fresh-fit", { ...analyst, company: "Northwind Analytics", title: "Data Analyst, New Grad", majors: ["Business Analytics", "Statistics"], first_seen: seen(2), ...strong("Northwind Analytics"), salary_min: 82000, salary_max: 98000, salary_period: "year" }],
    ["citizens-strong", { ...analyst, company: "Irongate Semiconductors", title: "Data Analyst, Export Programs", first_seen: seen(3), ...strong("Irongate Semiconductors"), citizenship_only: true }],
    ["clearance", { ...analyst, company: "Alderpoint Systems", title: "Business Analyst (Secret Clearance)", first_seen: seen(4), sponsor_status: "history_some", sponsor_detail: history("Alderpoint Systems", "history_some", "exact"), clearance: "required" }],
    ["prefix", { ...analyst, company: "Rookwood Financial", title: "Business Intelligence Analyst", first_seen: seen(5), ...strong("Rookwood Holdings", "prefix") }],
    ["stripped", { ...analyst, company: "Emberly Cloud", title: "Analytics Associate", first_seen: seen(6), sponsor_status: "history_some", sponsor_detail: history("Emberly", "history_some", "stripped") }],
    ["jd-no", { ...analyst, company: "Fernbrook Foods", title: "Data Analyst", first_seen: seen(3), sponsor_status: "jd_no", sponsor_jd: "will_not_sponsor", sponsor_quote: "No visa sponsorship is available for this position." }],
    ["old-844", { ...analyst, company: "Tamarack Data", title: "Data Analyst", majors: ["Business Analytics"], first_seen: seen(844), ...strong("Tamarack Data") }],
    ["old-2651", { ...analyst, company: "Juniper Ledger", title: "Business Analyst", majors: ["Business Analytics"], first_seen: seen(2651), ...strong("Juniper Ledger") }],
    ["senior-entry", { ...analyst, company: "Saffron Payments", title: "Senior Data Analyst", first_seen: seen(1), ...strong("Saffron Payments") }],
    ["level-ii", { ...analyst, company: "Saffron Payments", title: "Data Analyst II", first_seen: seen(1) }],
    ["india", { ...analyst, company: "Wrenfield Technologies", title: "Data Analyst", first_seen: seen(1), board_location: "Bengaluru, India", states: [], locations: [{ city: "Bengaluru", country: "IN" }] }],
    ["london-text", { ...analyst, company: "Wrenfield Technologies", title: "Business Analyst", first_seen: seen(1), board_location: "London, United Kingdom", states: [], locations: [] }],
    ["us-and-abroad", { ...analyst, company: "Kestrel Mobility", title: "Operations Data Analyst", first_seen: seen(2), board_location: "New York, NY; Toronto, Canada", states: ["NY"], locations: [{ city: "New York", state: "NY", country: "US" }, { city: "Toronto", country: "CA" }] }],
    ["no-place", { ...analyst, company: "Lanternfish Labs", title: "Data Analyst", first_seen: seen(2), board_location: "", states: [], locations: [] }],
    ["remote-ny", { ...analyst, company: "Pinecrest Media", title: "Marketing Analyst", first_seen: seen(2), workplace: "remote", board_location: "Remote - New York, NY" }],
    ["remote-only", { ...analyst, company: "Pinecrest Media", title: "Data Analyst (Remote)", first_seen: seen(2), workplace: "remote", board_location: "Remote, United States", states: [], locations: [{ country: "US" }] }],
    ["other-majors", { ...analyst, company: "Bluepeak Robotics", title: "Data Analyst, Manufacturing", majors: ["Mechanical Engineering", "Industrial Engineering"], first_seen: seen(2) }],
    ["wide-major", { ...analyst, company: "Stonebridge Advisors", title: "Business Analyst", majors: ["Business"], first_seen: seen(2) }],
    ["exp-2", { ...analyst, company: "Oakhollow Insurance", title: "Data Analyst", exp_min: 2, first_seen: seen(2) }],
    ["month-pay", { ...analyst, company: "Marrow Street Capital", title: "Quantitative Data Analyst", seniority: "unclear", exp_min: null, salary_min: 13000, salary_period: "month", first_seen: seen(2) }],
    ["week-pay", { ...analyst, company: "Marrow Street Capital", title: "Data Analyst, Contract", seniority: "unclear", exp_min: null, salary_min: 2500, salary_period: "week", first_seen: seen(2) }],
    ["closed", { ...analyst, company: "Glasswing Energy", title: "Data Analyst", status: "closed", first_seen: seen(9) }],
    ["no-text", { ...analyst, company: "Glasswing Energy", title: "Energy Data Analyst", jd_text: " ", first_seen: seen(2) }],
    ["intern-summer", { ...internDa, company: "Cedar & Pine Software", title: `Summer ${y + 1} Data Analyst Intern`, start_date: `Summer ${y + 1}`, first_seen: seen(3), ...strong("Cedar & Pine Software") }],
    ["intern-spring", { ...internDa, company: "Cedar & Pine Software", title: "Data Analyst Intern", start_date: `January ${y + 1}`, first_seen: seen(3) }],
    ["intern-phd", { ...internDa, function: "data_science_ml", company: "Mistral Biosciences", title: "PhD Research Intern, Machine Learning", degree_min: "phd", skills: ["Python", "PyTorch", "Statistics"], first_seen: seen(3) }],
    ["intern-undergrad", { ...internDa, function: "data_science_ml", company: "Mistral Biosciences", title: "Undergraduate Data Science Intern", skills: ["Python", "R", "Statistics"], first_seen: seen(3) }],
    ["fin-intern", { ...fin, company: "Harborline Bank", title: "Finance Intern", seniority: "internship", employment_type: "internship", first_seen: seen(2) }],
    ["fin-summer-analyst", { ...fin, company: "Marrow Street Capital", title: `${y + 1} Summer Analyst, Treasury`, seniority: "internship", employment_type: "internship", start_date: `Summer ${y + 1}`, first_seen: seen(4) }],
    ["fin-analyst-intern", { ...fin, company: "Rookwood Financial", title: "Financial Analyst Intern", seniority: "internship", employment_type: "internship", first_seen: seen(6) }],
    ["fin-intl-tax", { ...fin, company: "Stonebridge Advisors", title: "International Tax Manager", seniority: "senior", employment_type: "full_time", exp_min: 6, first_seen: seen(2) }],
    ["fin-senior-intern-label", { ...fin, company: "Harborline Bank", title: "Senior Finance Manager", seniority: "entry", employment_type: "full_time", first_seen: seen(2) }],
    ["fin-intern-london", { ...fin, company: "Harborline Bank", title: "Finance Intern", seniority: "internship", employment_type: "internship", first_seen: seen(2), board_location: "London, United Kingdom", states: [], locations: [{ city: "London", country: "GB" }] }],
    ["fin-entry", { ...fin, company: "Juniper Ledger", title: "Financial Analyst", seniority: "entry", employment_type: "full_time", exp_min: 0, first_seen: seen(2) }],
  ];
  for (const [key, o] of cases) jobs.push(base(`case-${key}`, o));
  return jobs;
}

/** Three made-up users, as the matching code needs them (profile fields and the facts their skills are read from). */
export function fixtureProfiles(today = new Date()) {
  const y = today.getUTCFullYear();
  const fact = (kind, statement, role = null, start = null, end = null) => ({ kind, content: { statement, quote: statement, role, start, end } });
  return [
    { name: "A: master's in Business Analytics, graduates next May, needs sponsorship, wants full-time data / product / operations in CA, NY, WA or remote",
      profile: { user_id: "00000000-0000-4000-8000-00000000000a", needs_sponsor: true, degree: "master", major: "Business Analytics", grad_date: `${y + 1}-05-01`, seeking: "full_time",
        target_roles: ["data_analytics", "product_management", "operations"], target_places: ["CA", "NY", "WA", "remote"] },
      facts: [fact("skill", "Python, SQL, Tableau, Excel, scikit-learn, A/B Testing"), fact("experience", "Data Analyst Intern at Brightline Retail", "Data Analyst Intern", `${y - 2}-06`, `${y - 2}-09`)] },
    { name: "B: second-year bachelor's in Computer Science, graduates in 2028, needs sponsorship, has not said what she is looking for (so: internships), software or ML, anywhere",
      profile: { user_id: "00000000-0000-4000-8000-00000000000b", needs_sponsor: true, degree: "bachelor", major: "Computer Science", grad_date: `${y + 2}-05-01`, seeking: null,
        target_roles: ["software_engineering", "data_science_ml"], target_places: ["anywhere"] },
      facts: [fact("skill", "Java, Python, Git; 会一点点 SQL"), fact("project", "Built a course-planning web app in React and TypeScript with two classmates.")] },
    { name: "C: PhD in Statistics, graduates next December, does not need sponsorship, internship or full-time in data science or finance, in NY, MA or IL",
      profile: { user_id: "00000000-0000-4000-8000-00000000000c", needs_sponsor: false, degree: "phd", major: "Statistics", grad_date: `${y + 1}-12-01`, seeking: "both",
        target_roles: ["data_science_ml", "finance_accounting"], target_places: ["NY", "MA", "IL"] },
      facts: [fact("skill", "R, Python, PyTorch, Statistics, Machine Learning"), fact("experience", "Teaching Assistant, Regression Analysis", "Teaching Assistant", `${y - 2}-09`, "present")] },
  ];
}

/** Insert (or replace) job rows through `query(sql, params)`. */
export async function insertJobs(query, jobs) {
  for (let i = 0; i < jobs.length; i += 100) {
    const batch = jobs.slice(i, i + 100);
    const cols = Object.keys(batch[0]);
    await query(`insert into jobs (${cols.join(", ")}) select ${cols.join(", ")} from jsonb_populate_recordset(null::jobs, $1::jsonb)
                 on conflict (job_key) do update set ${cols.filter((c) => c !== "job_key").map((c) => `${c} = excluded.${c}`).join(", ")}`, [JSON.stringify(batch)]);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const { PGlite } = await import("@electric-sql/pglite");
  const { pg_trgm } = await import("@electric-sql/pglite/contrib/pg_trgm");
  const root = path.resolve(import.meta.dirname, "..");
  const sql = path.resolve(root, "..", "db");
  fs.mkdirSync(path.join(root, ".devdata"), { recursive: true });
  const db = await PGlite.create(path.join(root, ".devdata", "pg"), { extensions: { pg_trgm } });
  for (const f of ["local_auth.sql", "schema.sql"]) await db.exec(fs.readFileSync(path.join(sql, f), "utf8"));
  if (process.argv.includes("--remove")) {
    const r = await db.query("delete from jobs where job_key like 'fixture:%'");
    console.log(`removed ${r.affectedRows} fixture jobs`);
  } else {
    const jobs = fixtureJobs();
    await insertJobs((s, p) => db.query(s, p), jobs);
    console.log(`${jobs.length} fixture jobs are in web/.devdata/pg (made-up postings; remove with --remove)`);
  }
  await db.close();
}
