// A made-up job pool of any size for the library tests and for timing the library (lib/library.ts): every company and
// posting is invented, the keys start with "greenhouse:fictional". Rows have the columns scoring reads (skills, majors,
// pay, sponsor record with its years, a second function ...) and a posting text of realistic length, so the numbers
// measured here are close to the ones of the real pool (about 37,000 open jobs).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { importJobs } from "../src/lib/jobs-import-core.mjs";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const vocab = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "shared", "vocab.json"), "utf8"));
export const SKILL_NAMES = vocab.skills.map((s) => s.name);

const TITLES = ["Data Analyst", "Business Analyst", "Software Engineer", "Software Engineer, New Grad", "Product Analyst",
  "Financial Analyst", "Marketing Associate", "Operations Analyst", "Machine Learning Engineer", "Data Scientist",
  "Associate Product Manager", "UX Designer", "Accountant", "Senior Software Engineer", "Staff Data Scientist", "Data Analyst Intern",
  "Finance Intern", "Research Assistant"];
const FN = ["data_analytics", "data_analytics", "software_engineering", "software_engineering", "data_analytics", "finance_accounting",
  "marketing", "operations", "data_science_ml", "data_science_ml", "product_management", "design", "finance_accounting", "software_engineering",
  "data_science_ml", "data_analytics", "finance_accounting", "data_science_ml"];
const STATES = [["NY"], ["CA"], ["WA"], ["TX"], ["MA"], ["IL"], [], ["GA"], ["CO"], ["PA"], ["NY", "NJ"], ["CA", "WA"]];
const CITY = { NY: "New York, NY", CA: "San Francisco, CA", WA: "Seattle, WA", TX: "Austin, TX", MA: "Boston, MA", IL: "Chicago, IL", GA: "Atlanta, GA", CO: "Denver, CO", PA: "Philadelphia, PA", NJ: "Jersey City, NJ" };
const SPONSOR = ["jd_yes", "jd_no", "history_strong", "history_some", "no_record", "citizens_only", "no_record", "history_old", "jd_yes"];
const MAJORS = ["Business Analytics", "Statistics", "Economics", "Data Science", "Computer Science", "Finance", "Mathematics"];
const WORDS = ("team project data model report customer partner quarter growth review clear plan build test ship learn teach write present measure " +
  "improve market budget forecast dashboard pipeline analysis stakeholder process quality design support roadmap metric experiment insight " +
  "service product system platform research finance account audit cloud security record policy training mentor").split(" ");
/** About `chars` characters of made-up text that does not compress to nothing (a real posting does not either), so the
 *  jd_text column is stored the way a real one is (out of line, compressed), which is what makes reading it slow. */
function jdText(i, chars) {
  let a = (i + 1) * 2654435761 >>> 0, out = "";
  while (out.length < chars) { a = (Math.imul(a, 1103515245) + 12345) >>> 0; out += WORDS[(a >>> 8) % WORDS.length] + ((a >>> 4) % 9 === 0 ? ". " : " "); }
  return out;
}

/** `n` made-up jobs: about 8 in 9 open, the rest closed. `today` anchors the dates (a month of postings before it). */
export function pool(n, today = new Date("2026-12-12"), jdChars = 3000) {
  const rows = [];
  const day = (back) => new Date(today.getTime() - back * 86400000).toISOString().slice(0, 10);
  for (let i = 0; i < n; i++) {
    const t = i % TITLES.length, s = STATES[(i * 7 + (i >> 4)) % STATES.length];
    const intern = /Intern/.test(TITLES[t]);
    const sk = (k) => Array.from({ length: k }, (_, x) => SKILL_NAMES[(i * 13 + x * 7) % SKILL_NAMES.length]);
    const st = SPONSOR[i % SPONSOR.length];
    rows.push({
      job_key: `greenhouse:fictional${Math.floor(i / 6)}:${i}`, group_key: `fictional ${Math.floor(i / 6)}|${TITLES[t].toLowerCase()} ${i}`,
      company: `Fictional Company ${Math.floor(i / 6)}`, title: TITLES[t], url: `https://example.com/${i}`, ats: "greenhouse",
      status: i % 9 === 8 ? "closed" : "open", board_location: s.length ? s.map((x) => CITY[x] ?? x).join("; ") : "Remote, United States",
      first_seen: day(i % 40), posted: i % 5 === 0 ? null : day((i * 7) % 90),
      jd_text: `Made-up posting ${i}. ${jdText(i, jdChars + (i % 7) * 300)}`, parse_source: "rules", summary: `A made-up ${TITLES[t]} job.`,
      function: FN[t], function_also: i % 4 === 0 ? [FN[(t + 3) % FN.length]] : [], states: s, workplace: s.length ? "onsite" : "remote",
      seniority: intern ? "internship" : t === 13 || t === 14 ? "senior" : i % 3 === 0 ? "entry" : i % 7 === 0 ? "junior" : "entry",
      employment_type: intern ? "internship" : "full_time", exp_min: i % 5 === 0 ? 1 : null,
      majors: i % 3 === 0 ? [MAJORS[i % MAJORS.length], MAJORS[(i + 2) % MAJORS.length]] : [],
      skills: sk(3 + (i % 4)), skills_preferred: sk(2).map((x, k) => (k ? SKILL_NAMES[(i * 5) % SKILL_NAMES.length] : x)),
      salary_min: i % 4 === 0 ? 70000 + (i % 30) * 1000 : null, salary_max: i % 4 === 0 ? 95000 : null, salary_period: i % 4 === 0 ? "year" : null,
      sponsor_status: st,
      sponsor_detail: st.startsWith("history") ? {
        match: i % 10 === 0 ? "stripped" : "exact", employer: `Fictional Company ${Math.floor(i / 6)}`,
        approvals_by_year: { 2023: { initial_approval: 3, continuing_approval: 8 }, 2024: { initial_approval: 5, continuing_approval: 12 }, 2025: { initial_approval: 4, continuing_approval: 9 } },
        recent_years: { uscis_years: ["2023", "2024", "2025"], uscis_recent: ["2024", "2025"], lca_years: ["2024", "2025"], lca_recent: ["2024", "2025"] },
        last_year: 2025 } : i % 11 === 0 ? { opt: true, opt_quote: "Students on OPT are welcome." } : {},
    });
  }
  return rows;
}

/** A fresh embedded database (in memory, or in `dir`) with the app's SQL applied. */
export async function openDb(dir) {
  const pg = await PGlite.create(...(dir ? [dir] : []), { extensions: { pg_trgm } });
  for (const f of ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((x) => x.endsWith(".sql")).sort().map((x) => path.join("parts", x))])
    await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
  const rows = async (sql, params = []) => (await pg.query(sql, params)).rows;
  return { pg, rows, db: { query: rows, exec: async (s) => void (await pg.exec(s)) } };
}

/** Put `n` made-up jobs in through the importer, as the app does. Returns the import's own count. */
export async function loadPool(db, n, today, jdChars) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oj-lib-pool-"));
  const file = path.join(tmp, "jobs.v1.jsonl.gz");
  fs.writeFileSync(file, zlib.gzipSync(pool(n, today, jdChars).map((r) => JSON.stringify(r)).join("\n") + "\n"));
  try {
    return await importJobs(db, { jobs: file, employers: null }, {});
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** A user with a profile and a few facts (all invented). Returns the user id. */
export async function addUser(rows, { email = "lib@demo.local", profile = {}, facts = ["Built dashboards in SQL, Python and Tableau for a class project."] } = {}) {
  const [{ id }] = await rows("insert into auth.users (email) values ($1) returning id", [email]);
  const p = { needs_sponsor: true, degree: "master", major: "Business Analytics", grad_date: "2027-05-01", target_roles: ["data_analytics", "finance_accounting"],
    target_places: ["anywhere"], seeking: "full_time", ...profile };
  await rows(`insert into profiles (user_id, needs_sponsor, degree, major, grad_date, target_roles, target_places, seeking)
              values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (user_id) do update set needs_sponsor = $2, degree = $3, major = $4,
              grad_date = $5, target_roles = $6, target_places = $7, seeking = $8`,
  [id, p.needs_sponsor, p.degree, p.major, p.grad_date, p.target_roles, p.target_places, p.seeking]);
  for (const s of facts) await rows("insert into facts (user_id, kind, content) values ($1, 'project', $2::jsonb)", [id, JSON.stringify({ statement: s })]);
  return id;
}
