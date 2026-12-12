// Builds the sample job library that ships with the app: shared/sample/jobs.v1.jsonl.gz and employers.v1.jsonl.gz.
// Every company, person, posting and number here is invented; every URL is under example.com. The output is the
// same on every run (no randomness, no clock), so the files only change when this script does.
//
//   node shared/sample/build-sample.mjs
//
// The app imports these files on its first start when the jobs table is empty (web/src/lib/sample.ts), moving the
// dates so that the newest sample job was first seen today. Format: shared/schema/jobs.v1.json, employers.v1.json.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const DIR = path.dirname(new URL(import.meta.url).pathname);
const BASE_DAY = "2026-01-15"; // the newest first_seen; the importer moves every date by (today - BASE_DAY)
const day = (back) => new Date(Date.parse(`${BASE_DAY}T12:00:00Z`) - back * 86400000).toISOString().slice(0, 10);
const SAMPLE_SOURCE = { source: "Fictional sample data (shaped like USCIS H-1B Employer Data Hub and DOL LCA records)", years: "FY2023-FY2025" };

// ---------------------------------------------------------------- employers (20, all invented)
// history: [FY2023, FY2024, FY2025] initial + continuing approvals; lca: certified LCAs the same years
const EMPLOYERS = [
  ["lumenfield", "Lumenfield Analytics", [40, 52, 61], [55, 70, 80]],
  ["harborpoint", "Harborpoint Health", [12, 9, 14], [18, 15, 20]],
  ["quillstone", "Quillstone Software", [88, 95, 102], [120, 130, 140]],
  ["redmaple", "Red Maple Retail Group", [3, 2, 0], [4, 3, 1]],
  ["northloop", "Northloop Logistics", [0, 0, 0], [0, 0, 0]],
  ["brightwell", "Brightwell Financial", [25, 30, 28], [35, 41, 39]],
  ["cobaltbay", "Cobalt Bay Robotics", [6, 8, 5], [9, 11, 7]],
  ["fernhill", "Fernhill Education", [1, 0, 0], [2, 0, 0]],
  ["silverpine", "Silverpine Media", [0, 2, 1], [0, 3, 2]],
  ["tidewater", "Tidewater Energy Partners", [14, 11, 16], [20, 18, 22]],
  ["oakcrest", "Oakcrest Consulting", [60, 66, 70], [80, 85, 90]],
  ["pebblestone", "Pebblestone Foods", [0, 0, 0], [0, 0, 0]],
  ["veridian", "Veridian Labs", [9, 12, 15], [12, 16, 19]],
  ["kestrel", "Kestrel Aerospace Systems", [0, 0, 0], [0, 0, 0]],
  ["marigold", "Marigold Commerce", [18, 22, 25], [24, 28, 33]],
  ["stonebridge", "Stonebridge Insurance", [4, 0, 0], [6, 0, 0]],
  ["glasswing", "Glasswing Design Studio", [2, 3, 2], [3, 4, 3]],
  ["ironleaf", "Ironleaf Manufacturing", [0, 1, 0], [0, 1, 0]],
  ["bluefinch", "Bluefinch Mobility", [30, 34, 38], [40, 44, 49]],
  ["copperline", "Copperline Telecom", [7, 5, 0], [9, 6, 0]],
];

const employers = EMPLOYERS.map(([id, name, appr, lca]) => {
  const years = ["2023", "2024", "2025"];
  const approvals_by_year = {}, lca_by_year = {};
  years.forEach((y, i) => {
    if (appr[i]) approvals_by_year[y] = { initial_approval: Math.ceil(appr[i] * 0.4), continuing_approval: Math.floor(appr[i] * 0.6) };
    if (lca[i]) lca_by_year[y] = { certified: lca[i], denied: 0, withdrawn: 0 };
  });
  const lastIdx = lca.map((n, i) => (n ? i : -1)).filter((i) => i >= 0).pop();
  return {
    employer_id: id, display_name: name, lca_by_year, lca_recent: lca[1] + lca[2],
    last_lca_year: lastIdx == null ? null : Number(years[lastIdx]), approvals_by_year,
    top_titles: [], top_soc: [], top_states: [], sources: [SAMPLE_SOURCE],
    aliases: [id, name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()],
  };
});
const EMP = Object.fromEntries(employers.map((e) => [e.employer_id, e]));

function history(id) {
  const e = EMP[id];
  const appr = Object.values(e.approvals_by_year);
  const recent = ["2024", "2025"].reduce((s, y) => s + (e.approvals_by_year[y] ? e.approvals_by_year[y].initial_approval + e.approvals_by_year[y].continuing_approval : 0), 0);
  const n = Math.max(recent, e.lca_recent);
  const status = n >= 10 ? "history_strong" : n > 0 ? "history_some" : e.last_lca_year || appr.length ? "history_old" : "no_record";
  return { status, recent };
}

// ---------------------------------------------------------------- jobs (50, all invented)
// [employer, title, function, seniority, employment, workplace, states, salary [min, max, period] | null,
//  skills, preferred, exp_min, degree_min, majors, jd stance: "yes" | "no" | "citizens" | null, also-functions, back]
const J = [
  ["lumenfield", "Data Analyst, New Grad", "data_analytics", "entry", "full_time", "hybrid", ["NY"], [78000, 95000, "year"], ["SQL", "Python", "Tableau"], ["dbt"], 0, "bachelor", ["Statistics", "Economics", "Business Analytics"], null, [], 0],
  ["lumenfield", "Business Intelligence Intern (Summer)", "data_analytics", "internship", "internship", "onsite", ["NY"], [32, 38, "hour"], ["SQL", "Excel", "Power BI"], [], null, "bachelor", [], null, [], 1],
  ["harborpoint", "Healthcare Operations Analyst", "operations", "entry", "full_time", "onsite", ["MA"], [68000, 82000, "year"], ["Excel", "SQL"], ["Tableau"], 1, "bachelor", ["Public Health", "Business Administration"], null, ["data_analytics"], 2],
  ["quillstone", "Associate Product Manager", "product_management", "entry", "full_time", "hybrid", ["CA"], [115000, 140000, "year"], ["SQL", "A/B Testing", "Jira"], ["Figma"], 0, "bachelor", [], "yes", [], 0],
  ["quillstone", "Software Engineer I, Payments", "software_engineering", "entry", "full_time", "hybrid", ["WA"], [125000, 150000, "year"], ["Java", "SQL", "AWS"], ["Kubernetes"], 0, "bachelor", ["Computer Science"], "yes", [], 1],
  ["quillstone", "Product Analyst", "data_analytics", "junior", "full_time", "remote", [], [100000, 120000, "year"], ["SQL", "Python", "A/B Testing"], ["Looker"], 1, "bachelor", [], null, ["product_management"], 3],
  ["redmaple", "Merchandising Analyst", "data_analytics", "entry", "full_time", "onsite", ["IL"], [62000, 70000, "year"], ["Excel", "SQL"], [], 0, "bachelor", ["Business Administration", "Economics"], null, [], 2],
  ["redmaple", "Store Operations Intern", "operations", "internship", "internship", "onsite", ["IL"], null, ["Excel"], [], null, null, [], null, [], 4],
  ["northloop", "Supply Chain Analyst", "supply_chain_logistics", "entry", "full_time", "onsite", ["TX"], [65000, 75000, "year"], ["Excel", "SQL"], ["Python"], 0, "bachelor", ["Industrial Engineering", "Supply Chain Management"], "no", ["operations"], 1],
  ["northloop", "Transportation Planning Associate", "supply_chain_logistics", "entry", "full_time", "onsite", ["TX"], null, ["Excel"], [], 1, "bachelor", [], null, [], 5],
  ["brightwell", "Financial Analyst, Rotational Program", "finance_accounting", "entry", "full_time", "onsite", ["NY"], [85000, 95000, "year"], ["Excel", "Financial Modeling"], ["SQL"], 0, "bachelor", ["Finance", "Accounting", "Economics"], null, [], 0],
  ["brightwell", "Risk Data Analyst", "data_analytics", "junior", "full_time", "hybrid", ["NY"], [90000, 110000, "year"], ["SQL", "Python"], ["SAS"], 1, "master", ["Statistics", "Financial Engineering"], null, ["finance_accounting"], 2],
  ["brightwell", "Compliance Associate", "legal_compliance", "entry", "full_time", "onsite", ["NC"], [60000, 72000, "year"], ["Excel"], [], 0, "bachelor", [], "citizens", [], 6],
  ["cobaltbay", "Robotics Software Engineer, Entry Level", "software_engineering", "entry", "full_time", "onsite", ["PA"], [105000, 125000, "year"], ["C++", "Python", "ROS"], ["Linux"], 0, "bachelor", ["Computer Science", "Robotics"], null, ["hardware_engineering"], 1],
  ["cobaltbay", "Hardware Test Engineer Intern", "hardware_engineering", "internship", "internship", "onsite", ["PA"], [28, 34, "hour"], ["Python", "LabVIEW"], [], null, "bachelor", ["Electrical Engineering"], null, [], 3],
  ["fernhill", "Learning Experience Designer", "design", "entry", "full_time", "remote", [], [58000, 66000, "year"], ["Figma", "Instructional Design"], [], 0, "bachelor", ["Education", "Design"], null, ["education_training"], 2],
  ["fernhill", "Program Coordinator, Student Success", "program_project_management", "entry", "full_time", "hybrid", ["CO"], null, ["Excel", "Salesforce"], [], 0, "bachelor", [], null, [], 7],
  ["silverpine", "Content Marketing Associate", "marketing", "entry", "full_time", "hybrid", ["CA"], [60000, 70000, "year"], ["Copywriting", "SEO"], ["HubSpot"], 0, "bachelor", ["Communications", "Marketing"], null, ["communications_content"], 1],
  ["silverpine", "Audience Insights Analyst", "data_analytics", "entry", "full_time", "remote", [], [70000, 82000, "year"], ["SQL", "Google Analytics"], ["Python"], 0, "bachelor", [], null, ["marketing"], 4],
  ["tidewater", "Energy Market Analyst", "data_analytics", "entry", "full_time", "onsite", ["TX"], [80000, 92000, "year"], ["Excel", "Python", "SQL"], [], 0, "bachelor", ["Economics", "Engineering"], null, [], 0],
  ["tidewater", "Project Engineer I", "civil_engineering", "entry", "full_time", "onsite", ["LA"], null, ["AutoCAD"], [], 0, "bachelor", ["Civil Engineering"], null, [], 8],
  ["oakcrest", "Business Analyst, Consulting", "consulting", "entry", "full_time", "hybrid", ["IL", "NY"], [90000, 100000, "year"], ["Excel", "PowerPoint", "SQL"], [], 0, "bachelor", [], "yes", [], 1],
  ["oakcrest", "Technology Consulting Analyst", "consulting", "entry", "full_time", "hybrid", ["CA"], [92000, 104000, "year"], ["SQL", "Python"], ["Tableau"], 0, "bachelor", [], "yes", ["data_analytics"], 2],
  ["oakcrest", "Summer Associate Intern", "consulting", "internship", "internship", "onsite", ["NY"], [45, 45, "hour"], ["Excel", "PowerPoint"], [], null, "bachelor", [], "yes", [], 5],
  ["pebblestone", "Category Analyst", "data_analytics", "entry", "full_time", "onsite", ["OH"], [60000, 68000, "year"], ["Excel", "SQL"], [], 0, "bachelor", [], null, [], 3],
  ["pebblestone", "Food Safety Quality Associate", "operations", "entry", "full_time", "onsite", ["OH"], null, ["HACCP"], [], 0, "bachelor", ["Food Science"], null, [], 9],
  ["veridian", "Research Associate, Assay Development", "life_sciences", "entry", "full_time", "onsite", ["MA"], [62000, 72000, "year"], ["ELISA", "Cell Culture"], [], 0, "bachelor", ["Biology", "Biochemistry"], null, ["research_science"], 1],
  ["veridian", "Machine Learning Scientist, New Grad", "data_science_ml", "entry", "full_time", "hybrid", ["MA"], [130000, 155000, "year"], ["Python", "PyTorch", "Statistics"], [], 0, "master", ["Computer Science", "Statistics"], null, [], 0],
  ["kestrel", "Systems Engineer I", "hardware_engineering", "entry", "full_time", "onsite", ["AL"], [82000, 95000, "year"], ["MATLAB", "SysML"], [], 0, "bachelor", ["Aerospace Engineering"], "citizens", [], 2],
  ["kestrel", "Data Analyst, Flight Operations", "data_analytics", "entry", "full_time", "onsite", ["AL"], [70000, 80000, "year"], ["SQL", "Python"], [], 0, "bachelor", [], "citizens", [], 4],
  ["marigold", "Growth Analyst", "data_analytics", "entry", "full_time", "remote", [], [88000, 102000, "year"], ["SQL", "Python", "A/B Testing"], ["Amplitude"], 0, "bachelor", [], null, ["marketing"], 0],
  ["marigold", "Associate Product Manager, Checkout", "product_management", "entry", "full_time", "hybrid", ["WA"], [110000, 130000, "year"], ["SQL", "Jira"], ["Figma"], 0, "bachelor", [], null, [], 1],
  ["marigold", "UX Researcher, Early Career", "user_research", "entry", "full_time", "remote", [], [85000, 98000, "year"], ["User Interviews", "Survey Design"], ["Figma"], 0, "bachelor", ["Psychology", "HCI"], null, ["design"], 2],
  ["marigold", "Customer Success Associate", "customer_success", "entry", "full_time", "remote", [], [55000, 65000, "year"], ["Salesforce", "Zendesk"], [], 0, "bachelor", [], null, [], 6],
  ["stonebridge", "Actuarial Analyst", "finance_accounting", "entry", "full_time", "onsite", ["CT"], [72000, 85000, "year"], ["Excel", "SQL"], ["R"], 0, "bachelor", ["Actuarial Science", "Mathematics"], null, [], 3],
  ["stonebridge", "Claims Operations Associate", "operations", "entry", "full_time", "hybrid", ["CT"], null, ["Excel"], [], 0, "bachelor", [], "no", [], 5],
  ["glasswing", "Junior Product Designer", "design", "junior", "full_time", "hybrid", ["NY"], [75000, 88000, "year"], ["Figma", "Prototyping"], [], 1, "bachelor", ["Design", "HCI"], null, ["user_research"], 2],
  ["glasswing", "Design Intern", "design", "internship", "internship", "onsite", ["NY"], [25, 30, "hour"], ["Figma"], [], null, null, [], null, [], 7],
  ["ironleaf", "Manufacturing Engineer I", "hardware_engineering", "entry", "full_time", "onsite", ["MI"], [72000, 82000, "year"], ["Lean Manufacturing", "AutoCAD"], [], 0, "bachelor", ["Mechanical Engineering"], null, [], 4],
  ["ironleaf", "Operations Data Analyst", "data_analytics", "entry", "full_time", "onsite", ["MI"], [64000, 74000, "year"], ["SQL", "Excel", "Power BI"], [], 0, "bachelor", [], null, ["operations"], 6],
  ["bluefinch", "Data Scientist I, Pricing", "data_science_ml", "entry", "full_time", "hybrid", ["CA"], [135000, 160000, "year"], ["Python", "SQL", "Statistics"], ["Spark"], 0, "master", [], "yes", ["data_analytics"], 0],
  ["bluefinch", "Operations Analyst, Fleet", "operations", "entry", "full_time", "onsite", ["CA"], [80000, 92000, "year"], ["SQL", "Excel"], ["Python"], 0, "bachelor", [], null, ["data_analytics"], 1],
  ["bluefinch", "Product Operations Associate", "product_management", "entry", "full_time", "hybrid", ["WA"], [90000, 105000, "year"], ["SQL", "Jira"], [], 0, "bachelor", [], null, ["operations"], 3],
  ["copperline", "Network Engineer, Associate", "it_security", "entry", "full_time", "onsite", ["GA"], [70000, 82000, "year"], ["TCP/IP", "Cisco"], [], 0, "bachelor", ["Computer Engineering"], null, [], 2],
  ["copperline", "Sales Development Representative", "sales", "entry", "full_time", "hybrid", ["GA"], [50000, 60000, "year"], ["Salesforce"], [], 0, null, [], null, [], 4],
  ["quillstone", "Solutions Engineer, New Grad", "solutions_engineering", "entry", "full_time", "remote", [], [105000, 120000, "year"], ["SQL", "APIs", "Python"], [], 0, "bachelor", [], "yes", ["software_engineering"], 5],
  ["harborpoint", "People Operations Coordinator", "people_hr", "entry", "full_time", "onsite", ["MA"], [55000, 62000, "year"], ["Workday", "Excel"], [], 0, "bachelor", [], null, [], 8],
  // three postings whose parse came back empty: the pages must still show them
  ["lumenfield", "Analyst (Various Teams)", null, null, null, null, ["NY"], null, [], [], null, null, [], null, [], 1],
  ["veridian", "Lab Operations Associate", null, null, "full_time", null, ["MA"], null, [], [], null, null, [], null, [], 2],
  ["silverpine", "Early Career Opportunities", null, null, null, "remote", [], null, [], [], null, null, [], null, [], 3],
];

const STANCE = {
  yes: "We sponsor work visas for this role, including H-1B and STEM OPT extensions.",
  no: "This role is not eligible for visa sponsorship now or in the future.",
  citizens: "Applicants must be U.S. citizens due to federal contract requirements.",
};

function jd(e, title, skills, pref, exp, degree, majors, stance) {
  const lines = [
    `${e.display_name} is hiring a ${title}. (This is a fictional sample posting that ships with Open JobHunt.)`,
    "",
    "What you will do",
    `- Work with a small team to turn questions from partners into clear answers and recommendations.`,
    `- Own recurring reports and improve them over time.`,
    `- Present findings to stakeholders and follow up on decisions.`,
    "",
    "What we are looking for",
    degree ? `- A ${degree === "master" ? "master's" : "bachelor's"} degree${majors.length ? ` in ${majors.join(", ")} or a related field` : ""}.` : "- Curiosity and a willingness to learn; no specific degree is required.",
    exp ? `- ${exp}+ year of relevant experience, including internships.` : "- 0-1 years of experience; internships count.",
    skills.length ? `- Hands-on experience with ${skills.join(", ")}.` : "- Strong written and spoken communication.",
    pref.length ? `- Nice to have: ${pref.join(", ")}.` : "",
    "",
    stance ? STANCE[stance] : "",
  ];
  return lines.filter((l, i, a) => !(l === "" && a[i - 1] === "")).join("\n").trim();
}

const jobs = J.map((r, i) => {
  const [eid, title, fn, sen, emp, wp, states, sal, skills, pref, exp, degree, majors, stance, also, back] = r;
  const e = EMP[eid];
  const n = String(1001 + i);
  const key = `sample:${eid}:${n}`;
  const h = history(eid);
  const status = stance === "yes" ? "jd_yes" : stance === "no" ? "jd_no" : stance === "citizens" ? "citizens_only" : h.status;
  const empty = fn == null && sen == null;
  return {
    job_key: key,
    group_key: `${eid}|${title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`,
    company: e.display_name,
    employer_id: eid,
    title,
    url: `https://careers.${eid}.example.com/jobs/${n}`,
    ats: "sample",
    board_location: states.length ? states.map((s) => `${s}, United States`).join("; ") : "Remote, United States",
    status: "open",
    first_seen: day(back),
    posted: day(back + 1),
    jd_text: jd(e, title, skills, pref, exp, degree, majors, stance),
    parse_source: empty ? null : "rules",
    parse_version: empty ? null : "sample-1",
    summary: empty ? null : `${title} at ${e.display_name} (fictional sample).`,
    function: fn,
    function_also: also,
    seniority: sen,
    employment_type: emp,
    workplace: wp,
    locations: states.map((s) => ({ state: s, country: "US" })),
    states,
    exp_min: exp,
    exp_max: exp == null ? null : exp + 2,
    degree_min: degree,
    majors,
    skills,
    skills_preferred: pref,
    salary_min: sal ? sal[0] : null,
    salary_max: sal ? sal[1] : null,
    salary_period: sal ? sal[2] : null,
    salary_currency: sal ? "USD" : null,
    clearance: stance === "citizens" && fn === "hardware_engineering" ? "required" : null,
    citizenship_only: stance === "citizens" ? true : null,
    sponsor_jd: stance === "yes" ? "sponsors" : stance === "no" ? "will_not_sponsor" : "not_mentioned",
    sponsor_quote: stance ? STANCE[stance] : null,
    sponsor_status: status,
    sponsor_detail: {
      jd_quote: stance ? STANCE[stance] : null, jd_read_by: "rules", match: "exact", employer: e.display_name,
      approvals_by_year: e.approvals_by_year, lca_by_year: e.lca_by_year, last_year: e.last_lca_year,
      sources: e.sources, recent_approvals: h.recent, recent_lca: e.lca_recent,
    },
  };
});

const write = (name, rows) => {
  const text = rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
  fs.writeFileSync(path.join(DIR, name), zlib.gzipSync(Buffer.from(text), { level: 9, mtime: 0 }));
};
write("jobs.v1.jsonl.gz", jobs);
write("employers.v1.jsonl.gz", employers);
console.log(`wrote ${jobs.length} jobs and ${employers.length} employers`);
