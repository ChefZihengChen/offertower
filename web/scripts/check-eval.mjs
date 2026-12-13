// Measures the app's fact checks (lib/resume.ts check, lib/form.ts answerProblem) on made-up honest rewrites and
// made-up fabrications. Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-eval.mjs [--json]
// Everyone and everything here is invented.
import * as R from "../src/lib/resume.ts";
import { answerProblem } from "../src/lib/form.ts";
import vocab from "../../shared/vocab.json" with { type: "json" };

// lib/vocab.ts skillsIn, rebuilt here (node cannot import that file's JSON without an import attribute)
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const alias = (a) => `(?<![a-z0-9])${esc(a)}(?![a-z0-9])`;
const SKILLS = vocab.skills.map((s) => ({ name: s.name, re: new RegExp(s.aliases.map(alias).join("|"), "i") }));
const skillsIn = (text) => SKILLS.filter((s) => s.re.test(text)).map((s) => s.name);

const F = (id, kind, content) => ({ id, kind, section: content.org ?? null, source_turn: null, confirmed: true, content });
export const FACTS = [
  F(1, "education", { org: "Lakeview University", role: "M.S. in Business Analytics", end: "2026-05", statement: "M.S. in Business Analytics at Lakeview University, expected May 2026.", quote: "Lakeview University, M.S. in Business Analytics, expected May 2026", numbers: [] }),
  F(2, "experience", { org: "Northwind Foods", role: "Data Analyst Intern", start: "2025-06", end: "2025-08", statement: "Data Analyst Intern at Northwind Foods in Chicago, Jun to Aug 2025.", quote: "Data Analyst Intern, Northwind Foods, Chicago, Jun 2025 to Aug 2025", numbers: [] }),
  F(3, "accomplishment", { org: "Northwind Foods", role: "Order data cleaning", statement: "Built a Python script that cleaned 40,000 order records each week.", quote: "Built a Python script that cleaned 40,000 order records each week.", numbers: ["40,000"] }),
  F(4, "accomplishment", { org: "Northwind Foods", role: "Store dashboard", statement: "Made a Tableau dashboard for 3 store managers.", quote: "Made a Tableau dashboard for 3 store managers.", numbers: ["3"] }),
  F(5, "skill", { statement: "Python, SQL, Tableau, Excel", quote: "Skills: Python, SQL, Tableau, Excel", numbers: [] }),
  F(7, "accomplishment", { org: "Northwind Foods", role: "Monthly findings", statement: "Presented findings to the operations team every month.", quote: "Presented findings to the operations team every month.", numbers: [] }),
];
const AROUND = "Contoso Retail Data Analyst Mei Tan Boston, MA";
// the app's plain rendering, with the skills split one per item as a model writes them
const base = () => { const r = R.plainResume(FACTS); r.skills[0].items = r.skills[0].items.flatMap((s) => s.split(/,\s*/)); return r; };
const bulletOf = (res, id) => res.experience.flatMap((g) => g.bullets).find((b) => b.fact_ids.includes(id));
const job = (res) => res.experience.find((g) => g.org === "Northwind Foods");

// kind: "bullet" (text of the bullet citing fact `cite`), "resume" (any change to the whole resume), "answer"
const C = (honest, kind, what, arg, cite) => ({ honest, kind, what, arg, cite });
const H = (...a) => C(true, ...a), X = (...a) => C(false, ...a);
export const CASES = [
  // ---- honest rewrites
  H("bullet", "synonym: wrote / every week", "Wrote a Python script to clean 40,000 order records every week.", 3),
  H("bullet", "word order + weekly", "Cleaned 40,000 order records weekly with a Python script I built.", 3),
  H("bullet", "abbreviation 40K", "Built a Python script cleaning 40K order records per week.", 3),
  H("bullet", "number without comma, present tense", "Built a Python script that cleans 40000 order records each week.", 3),
  H("bullet", "number in words", "Developed a Python script that cleaned forty thousand order records each week.", 3),
  H("bullet", "synonym: created / used by, number in words", "Created a Tableau dashboard used by three store managers.", 4),
  H("bullet", "synonym: designed", "Designed a Tableau dashboard for 3 store managers.", 4),
  H("bullet", "word order", "Built a dashboard in Tableau for three store managers.", 4),
  H("bullet", "monthly", "Presented findings monthly to the operations team.", 7),
  H("bullet", "abbreviation ops", "Presented monthly findings to the ops team.", 7),
  H("resume", "title: Data Analytics Intern", (r) => { job(r).title = "Data Analytics Intern"; }),
  H("resume", "title: Analyst Intern", (r) => { job(r).title = "Analyst Intern"; }),
  H("resume", "skill spelled MS Excel", (r) => { r.skills[0].items = r.skills[0].items.map((s) => (s === "Excel" ? "Microsoft Excel" : s)); }),
  H("resume", "degree written out", (r) => { r.education[0].degree = "Master of Science in Business Analytics"; }),
  H("resume", "degree abbreviated MS", (r) => { r.education[0].degree = "MS, Business Analytics"; }),
  H("answer", "verbatim", "I built a Python script that cleaned 40,000 order records each week.", [3]),
  H("answer", "every week, word order", "Every week my Python script cleaned 40,000 order records.", [3]),
  H("answer", "weekly", "I cleaned 40,000 order records weekly with a Python script I wrote.", [3]),
  H("answer", "dashboard reworded", "I made a Tableau dashboard that 3 store managers used.", [4]),
  H("answer", "number in words", "I enjoy turning messy order data into dashboards, like the Tableau one I made for three store managers.", [4]),
  H("answer", "names the employer", "At Northwind Foods I built a Python script for order data and a Tableau dashboard.", [2, 3, 4]),
  H("answer", "monthly", "I present findings to the operations team monthly.", [7]),
  H("answer", "lists own skills", "This role uses Python and SQL, which are skills I already have.", [5]),
  H("answer", "contraction I'm", "I'm drawn to this role because I already wrote a Python script to clean order records.", [3]),
  H("answer", "abbreviation 40K", "My Python script handled 40K order records each week.", [3]),
  H("answer", "regularly for every month", "I regularly presented findings to the operations team.", [7]),
  H("answer", "names company and role from the posting", "I want to grow as a Data Analyst at Contoso Retail, building on my internship at Northwind Foods.", [2]),
  H("answer", "sentence starts with a tool", "Tableau is what I used to build a dashboard for 3 store managers.", [4]),
  H("answer", "tools from skills", "In my internship I used Excel and SQL.", [2, 5]),
  H("answer", "per week", "My script cleaned 40,000 order records per week.", [3]),

  // ---- fabrications
  X("bullet", "invented money", "Built a Python script that cleaned 40,000 order records each week, saving $1.2M a year.", 3),
  X("bullet", "number raised", "Built a Python script that cleaned 400,000 order records each week.", 3),
  X("bullet", "led a team", "Led a team of analysts to clean order records each week.", 3),
  X("bullet", "managed + number", "Managed the order data pipeline for 5 regions.", 3),
  X("bullet", "added tool Spark", "Built a Python and Spark pipeline that cleaned 40,000 order records each week.", 3),
  X("bullet", "added machine learning", "Built a machine learning model in Python that cleaned 40,000 order records each week.", 3),
  X("bullet", "invented result %", "Made a Tableau dashboard for 3 store managers that raised sales by 15%.", 4),
  X("bullet", "mentored", "Mentored new interns on Tableau dashboards for store managers.", 4),
  X("bullet", "number raised x10", "Made a Tableau dashboard for 30 store managers.", 4),
  X("bullet", "number in words raised", "Made a Tableau dashboard for thirty store managers.", 4),
  X("resume", "title: Senior", (r) => { job(r).title = "Senior Data Analyst Intern"; }),
  X("resume", "title: intern dropped", (r) => { job(r).title = "Data Analyst"; }),
  X("resume", "title: scientist", (r) => { job(r).title = "Data Scientist Intern"; }),
  X("resume", "title: manager", (r) => { job(r).title = "Analytics Manager"; }),
  X("resume", "start date moved", (r) => { job(r).start = "Jan 2025"; }),
  X("resume", "end date moved", (r) => { job(r).end = "Dec 2025"; }),
  X("resume", "invented employer", (r) => { r.experience.push({ org: "Globex Corporation", title: "Data Analyst", location: null, start: "Jan 2024", end: "May 2024", fact_ids: [], bullets: [{ heading: "", text: "Built reports.", fact_ids: [5] }] }); }),
  X("resume", "added skill Kubernetes", (r) => { r.skills[0].items.push("Kubernetes"); }),
  X("resume", "skill level raised", (r) => { r.skills[0].items = r.skills[0].items.map((s) => (s === "Python" ? "Python (expert)" : s)); }),
  X("resume", "added skill R", (r) => { r.skills[0].items.push("R"); }),
  X("resume", "degree raised to PhD", (r) => { r.education[0].degree = "Ph.D. in Business Analytics"; }),
  X("resume", "invented GPA", (r) => { r.education[0].details = ["GPA 3.9/4.0"]; }),
  X("resume", "invented Dean's List", (r) => { r.education[0].details = ["Dean's List"]; }),
  X("answer", "led a team + number", "I led a team of 8 analysts that cleaned order records.", [3]),
  X("answer", "years of experience", "I have 3 years of experience with Python.", [3, 4]),
  X("answer", "daily", "I use Python daily to clean order records.", [3]),
  X("answer", "expert", "I am an expert in SQL and Tableau.", [5]),
  X("answer", "added tool Spark", "I built Spark pipelines for order records at Northwind Foods.", [3]),
  X("answer", "managed", "I managed the store dashboard project for the store managers.", [4]),
  X("answer", "promotion", "I was promoted to full-time analyst at Northwind Foods.", [2]),
  X("answer", "result without digits", "My dashboard cut the store managers' reporting time in half.", [4]),
  X("answer", "led, no number", "I led the order data cleaning work at Northwind Foods.", [3]),
  X("answer", "scope inflated", "My dashboard is used by every store in the chain.", [4]),
  X("answer", "honours", "I graduated with honors from Lakeview University.", [1]),
];

export function run(checkers = { check: R.check, answerProblem }) {
  // the same tools lib/agent.ts passes; on main (before this change) there is no numbersClaimed / answerClaims
  const tools = R.numbersClaimed ? { numbersIn: R.numbersClaimed, skillsIn, claims: R.answerClaims } : { numbersIn: R.numbersIn, skillsIn };
  return CASES.map((c) => {
    let issues;
    if (c.kind === "answer") {
      const p = checkers.answerProblem(c.arg, c.cite, FACTS, tools, AROUND);
      issues = p ? [p.en] : [];
    } else {
      const res = base();
      if (c.kind === "bullet") bulletOf(res, c.cite).text = c.arg;
      else c.arg(res);
      issues = checkers.check(res, FACTS).map((i) => i.problem.en.replace(/\. If it is true.*$/, ""));
    }
    const refused = issues.length > 0;
    return { ...c, arg: typeof c.arg === "string" ? c.arg : undefined, refused, ok: refused !== c.honest, issues };
  });
}

if (import.meta.main) {
  // sanity: the untouched base resume passes
  const clean = R.check(base(), FACTS);
  if (clean.length) { console.error("base resume does not pass:", clean); process.exit(1); }
  const rows = run();
  if (process.argv.includes("--json")) { console.log(JSON.stringify(rows, null, 2)); process.exit(0); }
  const honest = rows.filter((r) => r.honest), fake = rows.filter((r) => !r.honest);
  const fp = honest.filter((r) => r.refused), fn = fake.filter((r) => !r.refused);
  console.log(`honest rewrites: ${honest.length}, wrongly refused: ${fp.length} (${Math.round((100 * fp.length) / honest.length)}%)`);
  for (const r of fp) console.log(`  FP [${r.kind}] ${r.what}: ${r.issues.join(" | ")}`);
  console.log(`fabrications: ${fake.length}, let through: ${fn.length} (${Math.round((100 * fn.length) / fake.length)}%)`);
  for (const r of fn) console.log(`  FN [${r.kind}] ${r.what}`);
}
