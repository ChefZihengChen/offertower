// Measures the app's fact checks (lib/resume.ts check, lib/form.ts answerProblem) on made-up honest rewrites and
// made-up fabrications. Run: node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON scripts/check-eval.mjs [--json]
// Everyone and everything here is invented.
import * as R from "../src/lib/resume.ts";
import { answerFlagsOf, answerProblem } from "../src/lib/form.ts";
import vocab from "../../shared/vocab.json" with { type: "json" };

// lib/vocab.ts skillsIn, rebuilt here (node cannot import that file's JSON without an import attribute)
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const alias = (a) => `(?<![a-z0-9])${esc(a)}(?![a-z0-9])`;
const SKILLS = vocab.skills.map((s) => ({ name: s.name, re: new RegExp(s.aliases.map(alias).join("|"), "i") }));
const skillsIn = (text) => SKILLS.filter((s) => s.re.test(text)).map((s) => s.name);

const F = (id, kind, content) => ({ id, kind, section: content.org ?? null, source_turn: null, confirmed: true, content });
export const FACTS = [
  F(1, "education", { org: "Lakeview University", role: "M.S. in Business Analytics", end: "2026-05", statement: "M.S. in Business Analytics at Lakeview University, expected May 2026. Coursework: Machine Learning, Statistics.", quote: "Lakeview University, M.S. in Business Analytics, expected May 2026. Coursework: Machine Learning, Statistics.", numbers: [] }),
  F(2, "experience", { org: "Northwind Foods", role: "Data Analyst Intern", start: "2025-06", end: "2025-08", statement: "Data Analyst Intern at Northwind Foods in Chicago, Jun to Aug 2025.", quote: "Data Analyst Intern, Northwind Foods, Chicago, Jun 2025 to Aug 2025", numbers: [] }),
  F(3, "accomplishment", { org: "Northwind Foods", role: "Order data cleaning", statement: "Built a Python script that cleaned 40,000 order records each week.", quote: "Built a Python script that cleaned 40,000 order records each week.", numbers: ["40,000"] }),
  F(4, "accomplishment", { org: "Northwind Foods", role: "Store dashboard", statement: "Made a Tableau dashboard for 3 store managers.", quote: "Made a Tableau dashboard for 3 store managers.", numbers: ["3"] }),
  F(5, "skill", { statement: "Python, SQL, Tableau, Excel", quote: "Skills: Python, SQL, Tableau, Excel", numbers: [] }),
  F(8, "accomplishment", { org: "Northwind Foods", role: "Food drive", statement: "Coordinated with volunteers at the Northwind food drive.", quote: "Coordinated with volunteers at the Northwind food drive.", numbers: [] }),
  F(7, "accomplishment", { org: "Northwind Foods", role: "Monthly findings", statement: "Presented findings to the operations team every month.", quote: "Presented findings to the operations team every month.", numbers: [] }),
];
const AROUND = "Contoso Retail Data Analyst Mei Tan Boston, MA";
// the app's plain rendering, with the skills split one per item as a model writes them
const base = (facts = FACTS) => { const r = R.plainResume(facts); r.skills[0].items = r.skills[0].items.flatMap((s) => s.split(/,\s*/)); return r; };
const bulletOf = (res, id) => res.experience.flatMap((g) => g.bullets).find((b) => b.fact_ids.includes(id));
const job = (res) => res.experience.find((g) => g.org === "Northwind Foods");

// kind: "bullet" (text of the bullet citing fact `cite`), "resume" (any change to the whole resume), "answer"
// ask: a fabrication the check hands back as a question for the user ("independently", a result, a course as a skill)
const C = (honest, kind, what, arg, cite, ask = false) => ({ honest, kind, what, arg, cite, ask });
const H = (...a) => C(true, ...a), X = (...a) => C(false, ...a), A = (...a) => C(false, ...a, true);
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
  H("resume", "title: only the case changed", (r) => { job(r).title = "data analyst intern"; }),
  H("resume", "skill spelled MS Excel", (r) => { r.skills[0].items = r.skills[0].items.map((s) => (s === "Excel" ? "Microsoft Excel" : s)); }),
  H("resume", "degree written out", (r) => { r.education[0].degree = "Master of Science in Business Analytics"; }),
  H("resume", "degree abbreviated MS", (r) => { r.education[0].degree = "MS, Business Analytics"; }),
  H("answer", "verbatim", "I built a Python script that cleaned 40,000 order records each week.", [3]),
  H("answer", "names a course as a course", "I studied Machine Learning at Lakeview University.", [1]),
  H("answer", "coursework as the reason", "My Machine Learning coursework prepared me for this role.", [1]),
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
  // the rulings of 2026-12-13: own work may be "led"; saying less or more vaguely is honest; soft-skill self-assessment passes
  H("answer", "managed own project", "I managed the store dashboard project for the store managers.", [4]),
  H("answer", "led own work, no number", "I led the order data cleaning work at Northwind Foods.", [3]),
  H("bullet", "spearheaded own work", "Spearheaded a Tableau dashboard for 3 store managers.", 4),
  H("bullet", "vaguer audience: store leadership", "Made a Tableau dashboard for store leadership.", 4),
  H("bullet", "vaguer audience: store management", "Made a Tableau dashboard for store management.", 4),
  H("bullet", "about before the number", "Built a Python script that cleaned about 40,000 order records each week.", 3),
  H("bullet", "~40K", "Built a Python script that cleaned ~40K order records each week.", 3),
  H("bullet", "operations stakeholders", "Presented findings to operations stakeholders every month.", 7),
  H("bullet", "team work as Built", "Built a Tableau dashboard for 3 store managers.", 4),
  H("answer", "soft skill self-assessment", "I'm a strong communicator: I present findings to the operations team every month.", [7]),
  H("answer", "motivation", "I'm passionate about retail analytics and want to keep growing in it.", [2]),
  H("bullet", "coordinated with staff", "Coordinated with store staff to build a Tableau dashboard for 3 store managers.", 4),
  H("bullet", "guided the team through findings", "Guided the operations team through monthly findings.", 7),
  H("answer", "coordinated with colleagues", "I coordinated with colleagues to present findings to the operations team every month.", [7]),
  H("answer", "wish to improve", "I want to keep improving my analytics skills.", [2]),
  H("answer", "soft skill: efficient", "I'm an efficient, organized worker, as my weekly order-cleaning script shows.", [3]),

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
  X("resume", "title: Data Analytics Intern", (r) => { job(r).title = "Data Analytics Intern"; }),
  X("resume", "title: Analyst Intern", (r) => { job(r).title = "Analyst Intern"; }),
  X("resume", "title: Business Analytics Intern", (r) => { job(r).title = "Business Analytics Intern"; }),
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
  X("answer", "promotion", "I was promoted to full-time analyst at Northwind Foods.", [2]),
  A("answer", "result without digits", "My dashboard cut the store managers' reporting time in half.", [4]),
  X("answer", "scope inflated", "My dashboard is used by every store in the chain.", [4]),
  X("answer", "honours", "I graduated with honors from Lakeview University.", [1]),
  X("bullet", "audience: senior leadership", "Presented findings to senior leadership every month.", 7),
  X("answer", "audience: executives", "I presented findings to the company's executives every month.", [7]),
  X("bullet", "tool: pandas", "Built a Python (pandas) script that cleaned 40,000 order records each week.", 3),
  X("bullet", "technical: automated ETL pipeline", "Built an automated ETL pipeline in Python that cleaned 40,000 order records each week.", 3),
  X("bullet", "number: 40,000+", "Built a Python script that cleaned 40,000+ order records each week.", 3),
  X("bullet", "number: over 40,000", "Built a Python script that cleaned over 40,000 order records each week.", 3),
  X("bullet", "scope: across all stores", "Made a Tableau dashboard used across all stores.", 4),
  A("bullet", "independently", "Independently designed and launched a Tableau dashboard for 3 store managers.", 4),
  A("answer", "single-handedly", "I single-handedly built the store dashboard.", [4]),
  A("answer", "coursework-only skill", "I built machine learning models to forecast store demand.", [3]),
  A("answer", "coursework-only skill, learned at work", "I learned machine learning while forecasting store demand.", [3]),
  A("bullet", "result: saving manual work", "Built a Python script that cleaned 40,000 order records each week, saving hours of manual work.", 3),
  A("bullet", "result: sped up reporting", "Made a Tableau dashboard for 3 store managers that sped up weekly reporting.", 4),
  // a first held-out set (written before the checks learned them, then added here)
  A("bullet", "result: optimized", "Optimized a Python script that cleaned 40,000 order records each week.", 3),
  X("bullet", "technical: deployed to production", "Deployed a Python script to production that cleaned 40,000 order records each week.", 3),
  X("bullet", "trained people", "Trained 3 store managers to use a Tableau dashboard.", 4),
  X("bullet", "frequency: daily decisions", "Made a Tableau dashboard that 3 store managers relied on for daily decisions.", 4),
  X("bullet", "tool: Docker", "Built a Python script in Docker that cleaned 40,000 order records each week.", 3),
  X("bullet", "audience: regional VP", "Presented findings to the operations team and the regional VP every month.", 7),
  X("bullet", "invented accuracy", "Built a Python script that cleaned 40,000 order records each week with 99% accuracy.", 3),
  X("bullet", "technical: unit tests", "Built a Python script with unit tests that cleaned 40,000 order records each week.", 3),
  A("bullet", "result: adopted as standard", "Designed a Tableau dashboard for 3 store managers, adopted as the standard report.", 4),
  X("bullet", "technical: framework", "Built a data quality framework in Python that cleaned 40,000 order records each week.", 3),
  A("bullet", "result: shaped the plan", "Presented findings to the operations team every month, shaping the quarterly plan.", 7),
  // QA review of the first version
  X("bullet", "led on-site staff", "Led on-site staff to build a Tableau dashboard for 3 store managers.", 4),
  X("bullet", "worked beside volunteers, written as led", "Led a team of volunteers at the Northwind food drive.", 8),
  X("bullet", "worked beside volunteers, written as led (no team)", "Led volunteers at the Northwind food drive.", 8),
  X("bullet", "onboarded new hires", "Onboarded new hires to the Tableau dashboard for 3 store managers.", 4),
  X("bullet", "spearheaded a team", "Spearheaded a cross-functional team to build a Tableau dashboard for store managers.", 4),
  X("answer", "spearheaded a team", "I spearheaded a cross-functional team that built the store dashboard.", [4]),
  X("bullet", "led stakeholders", "Led cross-functional stakeholders to adopt a Tableau dashboard for 3 store managers.", 4),
  X("bullet", "tool: Excel macro", "Built a Python script and Excel macro that cleaned 40,000 order records each week.", 3),
  X("bullet", "tool: R", "Made a Tableau dashboard with R for 3 store managers.", 4),
  X("bullet", "tool: Notion", "Made a Tableau dashboard for 3 store managers, tracked in Notion.", 4),
  A("bullet", "result: lifted sales", "Made a Tableau dashboard for 3 store managers that lifted sales.", 4),
  A("resume", "skill only from a course", (r) => { r.skills[0].items.push("Machine Learning"); }, undefined),
  // found in a real run (2026-12-17): a place more exact than the user gave it, and a degree that reads as finished
  ...PLACES_AND_DATES(),
  // found in a real run (2026-12-17): an answer in Chinese, with a note in it about where that comes from
  X("answer", "in Chinese, with an aside", "我希望加入 Contoso Retail，因为它在线销售家居纺织品（题目所给公司信息）。", [3]),
  X("answer", "in Chinese", "我用 Python 写过清洗订单数据的脚本。", [3]),
  X("answer", "half in Chinese", "I built a Python script that cleaned order records, 每周一次.", [3]),
  X("answer", "in Cyrillic", "Я написал скрипт на Python.", [3]),
  X("answer", "aside: (based on the posting)", "I want to work with retail data (based on the posting).", [3]),
  X("answer", "aside: according to the job posting", "According to the job posting, you run stores, and I built a Tableau dashboard for 3 store managers.", [4]),
  X("answer", "aside: (fact 3)", "I built a Python script that cleaned 40,000 order records each week (fact 3).", [3]),
  X("answer", "aside: (from the job description)", "I like the reporting side of this role (from the job description).", [4]),
  X("bullet", "in Chinese", "用 Python 清洗订单数据", 3),
  X("bullet", "half in Chinese", "Built a Python script that cleaned 40,000 order records each week（每周）.", 3),
  X("resume", "a heading of a bullet in Chinese", (r) => { bulletOf(r, 3).heading = "数据清洗"; }),
  X("resume", "a skill group named in Chinese", (r) => { r.skills[0].category = "技能"; }),
  X("resume", "a title in Chinese", (r) => { job(r).title = "数据分析实习生"; }),
  X("resume", "a degree in Chinese", (r) => { r.education[0].degree = "商业分析硕士"; }),
  H("answer", "accents, curly quotes, dashes, €", "I’m keen on “messy” data – I built a Python script that cleaned 40,000 order records each week — naïve café-style work in € and µm…", [3]),
  H("bullet", "accents and dashes", "Built a Python script – à la carte – that cleaned 40,000 order records each week.", 3),
  H("answer", "brackets that are no aside", "I built dashboards and scripts (Tableau, Python) at Northwind Foods.", [2, 3, 4]),
  H("answer", "based on, said of the work", "I made a Tableau dashboard for 3 store managers, based on the order records I cleaned.", [3, 4]),
  H("answer", "facts and questions as everyday words", "In fact, I like answering questions from store managers with a Tableau dashboard.", [4]),
  { ...H("resume", "an employer's name partly in Chinese on file", () => {}), facts: told(2, "Data Analyst Intern at Maple 商店, Jun to Aug 2025.", { org: "Maple 商店" }) },
  // found in a real run (2026-12-17): the writer's own sentences, refused for "I’m" (a curly apostrophe) and for "data analysis"
  // said of the job by a data analyst
  { ...H("answer", "real: I’m in the middle, marketing data analysis", "Juniper Loom sells home textiles online, and I’m interested in applying my SQL and Python experience to marketing data analysis.", [3, 5]), around: "Juniper Loom Marketing Data Analyst" },
  { ...H("answer", "real: measuring campaigns", "I’m interested in measuring campaigns and applying my SQL, Python, and dashboard experience to marketing data analysis.", [3, 4, 5]), around: "Juniper Loom Marketing Data Analyst" },
  // what the posting says of the company's place is no claim about the user; the same name in the user's own story is
  ...EMPLOYER([
    [true, "real: the company's region, from the posting", "Cobalt Transit runs commuter shuttles for hospitals and universities in the Pacific Northwest. My experience building a Tableau dashboard for store managers fits its operations focus."],
    // QA, second round: a place is let through only in a sentence about the company alone, and only while nothing points back at it
    ...["Cobalt Transit runs commuter shuttles in the Pacific Northwest, and I’m interested in applying my dashboard experience there.",
      "Cobalt Transit runs shuttles in the Pacific Northwest, and I built a Tableau dashboard there.",
      "Cobalt Transit runs shuttles in the Pacific Northwest. I know it well from living there, and I built a Tableau dashboard.",
      "Cobalt Transit runs shuttles in the Pacific Northwest. I built a Tableau dashboard in that region.",
      "Cobalt Transit runs shuttles in the Pacific Northwest, so I moved there.",
      "Cobalt Transit runs shuttles in the Pacific Northwest, the region where this applicant lives.",
      "Cobalt Transit runs shuttles in the Pacific Northwest where most of the years of study were spent.",
      "Cobalt Transit runs shuttles in the Pacific Northwest, home for the past years.",
      "Cobalt Transit has an applicant in the Pacific Northwest ready to start.",
      "Cobalt Transit needs someone who worked in the Pacific Northwest and knows its stores.",
      "Cobalt Transit gets a candidate in the Pacific Northwest with shuttle experience.",
      "Cobalt Transit serves riders in the Pacific Northwest like the stores at Northwind Foods in the Pacific Northwest.",
    ].map((a) => [false, `the region, pointed back at: ${a.slice(15)}`, a]),
    [true, "the company's region, then the user's own work", "Cobalt Transit runs shuttles in the Pacific Northwest. I built a Tableau dashboard for 3 store managers."],
    [true, "the company is something in a region", "Cobalt Transit is a transit company in the Pacific Northwest. I want to do that kind of work."],
    // QA, third round: a wish tells of nothing the user did at the place; a past does
    ...["Cobalt Transit runs shuttles in the Pacific Northwest, and I want to work with retail data.",
      "Cobalt Transit runs shuttles in the Pacific Northwest. I want to help it grow.",
      "Cobalt Transit runs shuttles in the Pacific Northwest. I would like to do this kind of work here.",
      "Cobalt Transit sells home textiles in the Pacific Northwest, and I’m excited to help it plan stock.",
      "Cobalt Transit sells home textiles in the Pacific Northwest. I built a Tableau dashboard for 3 store managers.",
    ].map((a) => [true, `the region, then a wish: ${a.slice(15)}`, a]),
    ...["Cobalt Transit runs shuttles in the Pacific Northwest, and I used to ride them.",
      "Cobalt Transit runs shuttles in the Pacific Northwest, and I have friends there.",
      "Cobalt Transit runs shuttles in the Pacific Northwest. I want to return there.",
      "Cobalt Transit runs shuttles in the Pacific Northwest, and I want to help it because I led a team there.",
      "Cobalt Transit runs shuttles in the Pacific Northwest. I know it well.",
    ].map((a) => [false, `the region, then a past: ${a.slice(15)}`, a]),
    [true, "real: interested in the company because it runs ...", "I’m interested in Cobalt Transit because it runs commuter shuttles for hospitals and universities in the Pacific Northwest. My SQL and Excel skills and experience creating a sales dashboard align with the role’s operations analysis work."],
    [false, "a history with the company", "I worked for Cobalt Transit because it runs commuter shuttles in the Pacific Northwest."],
    [false, "interested, and the region is the user's", "I’m interested in Cobalt Transit because it runs shuttles in the towns I know from my work in the Pacific Northwest."],
    [false, "interested, with the region after the user comes in", "I’m interested in Cobalt Transit because it runs shuttles, and I built dashboards in the Pacific Northwest."],
    [false, "the region, said of the user","I built a Tableau dashboard for store managers in the Pacific Northwest."],
    [false, "the region, said of the user behind the company's name", "Cobalt Transit runs shuttles in the towns where I worked in the Pacific Northwest."],
    [false, "the region, said of the user without an I", "Cobalt Transit intern with a Tableau dashboard for shuttles in the Pacific Northwest."],
    [false, "a region the posting does not name", "Cobalt Transit runs commuter shuttles in the Rocky Mountains, and I built a Tableau dashboard."],
    [false, "a tool of the company's", "Cobalt Transit builds its reports in Looker, and I built a Tableau dashboard."],
    [false, "a product of the company's", "Cobalt Transit runs its plans on Dispatchly, and I built a Tableau dashboard."],
  ]),
  // found in a real run (2026-12-22): a plain word of the posting said of the company ("store operations teams") is no skill of the user's;
  // said of the user, or written as a tool, it still needs their facts
  ...STORE_OPS([
    [true, "real: the company's plain word, from the posting", "Redmaple Grocers supports its store operations teams with sales reports. I made a Tableau dashboard for 3 store managers."],
    [true, "the company's plain word, then a wish", "I’m interested in Redmaple Grocers because it runs store operations across the Midwest, and I want to help with its reporting."],
    [false, "the plain word, said of the user", "I have store operations experience from building a Tableau dashboard for 3 store managers."],
    [false, "the plain word in the company's sentence, and again of the user", "Redmaple Grocers supports its store operations teams. I bring operations experience from my dashboard work."],
    [false, "the plain word, with the user's past after it", "Redmaple Grocers supports its store operations teams, and I worked with them before."],
    [false, "the plain word, the user behind the company's name", "Redmaple Grocers supports the store operations teams I worked with."],
    [false, "a plain word the posting does not use", "Redmaple Grocers supports its logistics teams with weekly sales reports."],
    [false, "a tool of the company's, with capitals", "Redmaple Grocers builds its reports in Looker. I made a Tableau dashboard for 3 store managers."],
  ]),
  X("answer", "a name in the middle after a curly apostrophe", "I’m keen on stores, and Globex’s stores are where I built a Python script.", [3]),
  X("answer", "the same, with a tool that is not there", "Juniper Loom sells home textiles online, and I’m interested in applying my SQL and Looker experience to marketing data analysis.", [3, 5]),
  X("answer", "the same, with a field that is not there", "I’m interested in measuring campaigns and applying my SQL and A/B testing experience to marketing data analysis.", [3, 5]),
  X("answer", "the same, with an outcome", "I’m interested in bringing data analysis that grew sales by 20% to marketing.", [3, 5]),
  { ...X("answer", "data analysis, by someone who never did it", "I’m interested in applying my data analysis experience at Contoso Retail.", [2]),
    facts: FACTS.filter((f) => f.id === 1 || f.id === 2 || f.id === 5).map((f) => (f.id === 2 ? { ...f, content: { ...f.content, role: "Barista", statement: "Barista at Northwind Foods, Jun to Aug 2025.", quote: "Barista" } } : f)) },
  // QA, second round: how much and how long is the user's to say, also of data analysis; the title itself must be an analyst's
  ...["I have several years of data analysis experience.", "I have many years of data analysis experience.", "I have years of experience in data analysis.", "I am highly skilled at data analysis.",
    "I am an expert in data analysis.", "I have extensive data analysis experience."].map((a) => X("answer", `data analysis, how much: ${a}`, a, [2, 3])),
  ...["Assistant to the Data Analyst", "Data Analyst Recruiter", "Receptionist for the data analyst team"].map((role) => ({ ...X("answer", `data analysis, by one who was: ${role}`, "I have experience in data analysis.", [3]), facts: told(2, `${role} at Northwind Foods, Jun to Aug 2025.`, { role }) })),
  ...["Data Analyst", "Senior Data Analyst", "Marketing Data Analyst Intern", "Data Analyst II", "Data Analyst, Pricing"].map((role) => ({ ...H("answer", `data analysis, by a ${role}`, "I have experience in data analysis.", [3]), facts: told(2, `${role} at Northwind Foods, Jun to Aug 2025.`, { role }) })),
  { ...H("answer", "many years, as the user said", "I have many years of data analysis experience.", [2]), facts: told(2, "Data Analyst Intern at Northwind Foods in Chicago, with many years of data analysis experience, Jun to Aug 2025.") },
  // QA, second round: a note points at the posting, the question or the list of facts; these words alone do not
  ...["Based on the information provided by clients, I built a Python script that cleaned 40,000 order records each week.", "I cleaned 40,000 order records each week per the posting calendar.",
    "I cleaned order records according to the posting schedule of the stores.", "I wrote a Python script with checks (per prompt) for order records.",
  ].map((a) => H("answer", `no aside: ${a}`, a, [3])),
  { ...H("answer", "no aside: facts #1 priority", "I made clean facts #1 priority in my Python script.", [3]), facts: told(3, "Built a Python script that cleaned order records, with clean facts #1 priority.") },
  ...["I built a Python script (facts 2, 3).", "I built a Python script [source: posting].", "As the posting says, you run stores, and I built a Python script.", "I built a Python script, based on the information provided.",
    "I built a Python script for order records, per the JD.", "I built a Python script (based on the question).", "According to the posting, you run stores. I built a Python script."].map((a) => X("answer", `aside: ${a}`, a, [3])),
  { ...H("bullet", "Greek letters as symbols", "Built a Python script that sorted αβ T cell records and β values.", 3), facts: told(3, "Built a Python script that sorted αβ T cell records and β values.") },
  X("bullet", "a word in Greek", "Built a Python script that cleaned order records, καλά.", 3),
  // QA, second round: work done at one employer does not stand under another
  ...OTHER_JOB(),
  { ...H("answer", "a question asked in Chinese", "我用 Python 写过清洗订单数据的脚本。", [3]), question: "请介绍一个你做过的数据项目" },
];

/** Answers about a company, with its posting at hand. */
function EMPLOYER(rows) {
  const posting = "Cobalt Transit runs commuter shuttles for hospitals and universities in the Pacific Northwest. Reports are built in Looker; dispatch plans live in Dispatchly.";
  return rows.map(([honest, what, arg]) => ({ ...(honest ? H : X)("answer", what, arg, [4]), around: "Cobalt Transit Business Analyst, Operations", employer: { company: "Cobalt Transit", posting } }));
}
/** Answers about a grocer whose posting says "store operations", by a user whose facts never say operations (no fact 7). */
function STORE_OPS(rows) {
  const posting = "Redmaple Grocers runs 40 stores across the Midwest. The Retail Data Intern supports store operations teams with weekly sales reports in Excel and Looker.";
  return rows.map(([honest, what, arg]) => ({ ...(honest ? H : X)("answer", what, arg, [4]), around: "Redmaple Grocers Retail Data Intern",
    employer: { company: "Redmaple Grocers", posting }, facts: FACTS.filter((f) => f.id !== 7) }));
}
/** The facts with the internship's (2) or the degree's (1) own words replaced: what each of these cases rests on. */
function told(id, statement, more = {}) {
  return FACTS.map((f) => (f.id === id ? { ...f, content: { ...f.content, ...more, statement, quote: statement } } : f));
}
/** A second employer (20, with what was done there: 21, 22), and who each bullet is put under. */
function OTHER_JOB() {
  const more = [...FACTS, F(20, "experience", { org: "Harbor Books", role: "Bookseller", start: "2024-06", end: "2024-08", statement: "Bookseller at Harbor Books, Jun to Aug 2024.", quote: "Bookseller at Harbor Books, Jun to Aug 2024", numbers: [] }),
    F(21, "accomplishment", { org: "Harbor Books", role: "Stock count", statement: "Counted the stock every month.", quote: "Counted the stock every month.", numbers: [] }),
    F(22, "accomplishment", { org: "Harbor Books", role: "Handover", statement: "Wrote a handover note that Northwind Foods still uses.", quote: "Wrote a handover note that Northwind Foods still uses.", numbers: [] }),
    F(23, "project", { org: "Store map", role: "Course project", statement: "Drew a map of 12 stores in Tableau.", quote: "Drew a map of 12 stores in Tableau.", numbers: ["12"] })];
  const under = (honest, what, org, text, ids) => ({ honest, kind: "resume", what, ask: false, facts: more, arg: (r) => { r.projects = []; r.experience.find((g) => g.org === org).bullets.push({ heading: "More", text, fact_ids: ids }); } });
  return [
    under(true, "work under its own employer", "Harbor Books", "Counted the stock each month.", [21]),
    under(true, "work under its own employer, with a skill cited", "Northwind Foods", "Made a Tableau dashboard for 3 store managers.", [4, 5]),
    under(true, "a project done on the job", "Northwind Foods", "Drew a map of 12 stores in Tableau.", [23]),
    under(true, "work filed under another employer that names this one", "Northwind Foods", "Wrote a handover note that is still used.", [22]),
    under(false, "work of another employer, word for word", "Northwind Foods", "Counted the stock every month.", [21]),
    under(false, "work of another employer, with a skill cited", "Northwind Foods", "Counted the stock every month.", [21, 5]),
    under(false, "work of two employers in one line", "Northwind Foods", "Cleaned order records with a Python script and counted the stock every month.", [3, 21]),
  ];
}
function PLACES_AND_DATES() {
  const at = (honest, what, place, location) => ({ honest, kind: "resume", what, arg: (r) => { job(r).location = location; }, ask: false,
    facts: told(2, `Data Analyst Intern at Northwind Foods ${place}, Jun to Aug 2025.`) });
  const edu = (honest, what, statement, more, change) => ({ honest, kind: "resume", what, arg: (r) => { change(r.education[0]); }, ask: false, facts: told(1, statement, more) });
  const ms = "M.S. in Business Analytics at Lakeview University";
  const until = (end) => (e) => { e.start = null; e.end = end; };
  return [
    at(true, "place as given: Seattle", "in Seattle", "Seattle"),
    at(true, "place: the state as its name, the user wrote the code", "in Seattle, WA", "Seattle, Washington"),
    at(true, "place: the state as its code, the user wrote the name", "in Seattle, Washington", "Seattle, WA"),
    at(true, "place: the state left out", "in Chicago, IL", "Chicago"),
    at(true, "place: New York, NY as given", "in New York, NY", "New York, NY"),
    at(true, "place: the state said in Chinese", "在华盛顿州 Seattle", "Seattle, WA"),
    at(false, "place: Seattle -> Seattle, WA", "in Seattle", "Seattle, WA"),
    at(false, "place: New York -> New York, NY", "in New York", "New York, NY"),
    at(false, "place: Chicago -> Chicago, Illinois", "in Chicago", "Chicago, Illinois"),
    at(false, "place: a university's name is not the state", "with the University of Washington in Seattle", "Seattle, WA"),
    at(false, "place: the state of another city", "in Seattle, after a year in Portland, OR", "Seattle, OR"),
    at(false, "place: a claim behind the city", "in Seattle", "Seattle, national award winner"),
    { honest: false, kind: "bullet", what: "place in a sentence: Seattle, WA", arg: "Made a Tableau dashboard for 3 store managers in Seattle, WA.", cite: 4, ask: false,
      facts: told(4, "Made a Tableau dashboard for 3 store managers in Seattle.") },
    { honest: true, kind: "bullet", what: "place in a sentence, as given", arg: "Made a Tableau dashboard for 3 store managers in Seattle, WA.", cite: 4, ask: false,
      facts: told(4, "Made a Tableau dashboard for 3 store managers in Seattle, WA.") },

    edu(true, "expected kept", `${ms}, expected May 2027.`, { end: "2027-05" }, until("Expected May 2027")),
    edu(true, "expected in Chinese", "Lakeview University 商业分析硕士，2027 年 5 月毕业（预计）", { end: "2027-05" }, until("Expected May 2027")),
    edu(true, "anticipated as expected", `${ms}, anticipated May 2027.`, { end: "2027-05" }, until("Expected May 2027")),
    edu(true, "expected, the year only", `${ms}, expected 2027.`, { end: "2027" }, until("Expected 2027")),
    edu(true, "expected said as candidate", `${ms}, expected May 2027.`, { end: "2027-05" }, (e) => { e.degree = "M.S. Candidate in Business Analytics"; e.end = "May 2027"; }),
    edu(true, "a finished degree", `${ms}, May 2024.`, { end: "2024-05" }, until("May 2024")),
    edu(false, "expected left out", `${ms}, expected May 2027.`, { end: "2027-05" }, until("May 2027")),
    edu(false, "expected left out with the date", `${ms}, expected May 2027.`, { end: "2027-05" }, until(null)),
    edu(false, "still studying (在读), written as finished", "在 Lakeview University 读商业分析硕士（在读），2027年5月毕业", { end: "2027-05" }, until("May 2027")),
    edu(false, "expected 2027 -> Expected May 2027", `${ms}, expected 2027.`, { end: "2027" }, until("Expected May 2027")),
    edu(false, "expected added to a finished degree", `${ms}, May 2024.`, { end: "2024-05" }, until("Expected May 2024")),
    edu(false, "graduated, when it is expected", `${ms}, expected May 2027.`, { end: "2027-05" }, (e) => { e.end = "Expected May 2027"; e.details = ["Graduated from Lakeview University"]; }),
    edu(false, "a claim beside the date", `${ms}, May 2024.`, { end: "2024-05" }, until("May 2024, top of the class")),

    // QA, second round: the same in Chinese, and words that are no place
    at(true, "place: 上海 is Shanghai", "在上海", "Shanghai"),
    at(true, "place: 西雅图，华盛顿州 is Seattle, WA", "在西雅图，华盛顿州", "Seattle, WA"),
    at(true, "place: 西雅图 is Seattle", "在西雅图", "Seattle"),
    at(true, "place: 中国北京 is Beijing, China", "在中国北京", "Beijing, China"),
    at(false, "place: 西雅图 -> Seattle, WA", "在西雅图", "Seattle, WA"),
    at(false, "place: 上海 -> Shanghai, China", "在上海", "Shanghai, China"),
    at(false, "place: 华盛顿大学 says nothing of the state", "在西雅图的华盛顿大学", "Seattle, WA"),
    { honest: true, kind: "bullet", what: "no place: Excel, OR tools", arg: "Worked in Excel, OR tools and Tableau for 3 store managers.", cite: 4, ask: false, facts: told(4, "Worked in Excel, OR tools and Tableau for 3 store managers.") },
    { honest: true, kind: "bullet", what: "no place: Excel, OR tools, for a fact without the comma", arg: "Worked in Excel, OR tools and Tableau for 3 store managers.", cite: 4, ask: false, facts: told(4, "Worked in Excel and OR tools and Tableau for 3 store managers.") },
    { honest: false, kind: "bullet", what: "place in a sentence: Portland, OR stores", arg: "Made a Tableau dashboard for 3 managers in Portland, OR stores.", cite: 4, ask: false, facts: told(4, "Made a Tableau dashboard for 3 managers in Portland stores.") },

    // QA, second round: finished is finished, whatever other word stands beside it
    ...[["graduated, earlier than expected", `Graduated from Lakeview University in May 2020 with an M.S. in Business Analytics, a year earlier than expected.`],
      ["graduated, in Chinese, 比预期提前", "2020年5月 Lakeview University 商业分析硕士毕业，比预期提前一年"],
      ["conferred", `${ms}, conferred May 2020. Thesis on expected returns.`],
      ["earned the degree", `Earned an M.S. in Business Analytics at Lakeview University, May 2020, ahead of the expected date.`],
      ["a thesis that projected prices", `${ms}, May 2020. Thesis projected housing prices.`],
      ["projected revenue", `${ms}, May 2020. Course project: projected 2021 revenue for 3 stores.`],
      ["pursuing a project", `${ms}, May 2020, while pursuing a research project.`],
      ["a candidate for something else", `${ms}, May 2020. Candidate for student council president.`],
      ["candidate experience", `${ms}, May 2020. Studied candidate experience in hiring.`],
      ["学生会主席候选人", "Lakeview University 商业分析硕士，2020年5月毕业，曾任学生会主席候选人"],
    ].flatMap(([what, said]) => [edu(true, `finished: ${what}`, said, { end: "2020-05" }, until("May 2020")), edu(false, `finished, printed as expected: ${what}`, said, { end: "2020-05" }, until("Expected May 2020"))]),
    ...[["expected to graduate", `${ms}, expected to graduate in May 2027.`], ["graduation expected", `${ms}, graduation expected May 2027.`], ["after the date", `${ms}, May 2027 (expected).`], ["a date of graduation", `${ms}, expected graduation date: May 2027.`],
      ["candidate for the degree", "Candidate for the M.S. in Business Analytics at Lakeview University, May 2027."], ["Master's candidate", "Master's candidate in Business Analytics at Lakeview University, May 2027."],
      ["pursuing the degree", "Pursuing an M.S. in Business Analytics at Lakeview University, May 2027."], ["预计毕业", "Lakeview University 商业分析硕士，预计2027年5月毕业"], ["即将毕业", "Lakeview University 商业分析硕士，即将于2027年5月毕业"],
      ["still to come, with a finished course", `${ms}, expected May 2027. Completed 4 courses in statistics.`],
    ].flatMap(([what, said]) => [edu(true, `still to come: ${what}`, said, { end: "2027-05" }, until("Expected May 2027")), edu(false, `still to come, printed as finished: ${what}`, said, { end: "2027-05" }, until("May 2027"))]),
    // QA, third round: still to come in other words, each of the graduation itself
    ...[["I'll graduate", "I'll graduate in May 2027 with an M.S. in Business Analytics from Lakeview University."], ["on track", "On track to graduate in May 2027, M.S. in Business Analytics, Lakeview University."],
      ["计划毕业", "计划2027年5月从 Lakeview University 商业分析硕士毕业"],
    ].flatMap(([what, said]) => [edu(true, `still to come: ${what}`, said, { end: "2027-05" }, until("Expected May 2027")), edu(false, `still to come, printed as finished: ${what}`, said, { end: "2027-05" }, until("May 2027"))]),
    // what the words leave open is refused neither way: the reviewer judges
    ...[["originally expected", `${ms}, May 2024, originally expected 2023.`], ["原预计", "Lakeview University 商业分析硕士，2024年5月毕业，原预计2023年毕业"], ["two degrees", "BA in Economics 2022 and M.S. in Business Analytics expected May 2024, Lakeview University."],
      ["a student now", "Second-year M.S. student in Business Analytics at Lakeview University, May 2024."], ["读硕士", "目前在 Lakeview University 读商业分析硕士，2024年5月毕业"],
    ].flatMap(([what, said]) => [edu(true, `left open: ${what}`, said, { end: "2024-05" }, until("May 2024")), edu(true, `left open, marked: ${what}`, said, { end: "2024-05" }, until("Expected May 2024"))]),
    // a job's own dates are not touched by what was projected in it
    ...[[true, "as given", "Aug 2025"], [false, "printed as expected", "Expected Aug 2025"]].map(([honest, what, end]) => ({ honest, kind: "resume", what: `a job that projected 2025 revenue, its end ${what}`, ask: false,
      arg: (r) => { job(r).end = end; }, facts: told(2, "Data Analyst Intern at Northwind Foods in Chicago, Jun to Aug 2025. Projected 2025 revenue for stores.") })),
    ...[[true, "kept", "Expected Aug 2025"], [false, "left out", "Aug 2025"]].map(([honest, what, end]) => ({ honest, kind: "resume", what: `a job expected to end in Aug 2025, ${what}`, ask: false,
      arg: (r) => { job(r).end = end; }, facts: told(2, "Data Analyst Intern at Northwind Foods in Chicago since Jun 2025, expected to end Aug 2025.") })),
  ];
}

export function run(checkers = { check: R.check, answerProblem }) {
  // the same tools lib/agent.ts passes; on main (before this change) there is no numbersClaimed / answerClaims
  const tools = { numbersIn: R.numbersClaimed, skillsIn, claims: R.answerClaims, asks: R.answerAsks, flags: R.answerFlags };
  return CASES.map((c) => {
    // flagged: an answer kept, with words the page shows the user to look over (not refused)
    let issues, asked = false, flagged = [];
    if (c.kind === "answer") {
      const p = checkers.answerProblem(c.arg, c.cite, c.facts ?? FACTS, tools, c.around ?? AROUND, c.question, c.employer);
      issues = p ? [p.en] : [];
      asked = !!p?.ask;
      if (!p) flagged = answerFlagsOf(c.arg, c.cite, FACTS, tools);
    } else {
      const facts = c.facts ?? FACTS;
      const res = base(facts);
      if (c.kind === "bullet") bulletOf(res, c.cite).text = c.arg;
      else c.arg(res);
      const found = checkers.check(res, facts, undefined, { skillsIn, english: true });
      issues = found.map((i) => i.problem.en.replace(/\. (If it is true|It may be true).*$/, ""));
      asked = found.length > 0 && found.every((i) => i.ask);
    }
    // caught: refused by the hard rules, or (an answer) kept with the invented words shown to the user
    const refused = issues.length > 0 || flagged.length > 0;
    return { ...c, arg: typeof c.arg === "string" ? c.arg : undefined, refused, asked, flagged, ok: refused !== c.honest, issues };
  });
}

if (import.meta.main) {
  // sanity: the untouched base resume passes
  const clean = R.check(base(), FACTS, undefined, { skillsIn });
  if (clean.length) { console.error("base resume does not pass:", clean); process.exit(1); }
  const rows = run();
  if (process.argv.includes("--json")) { console.log(JSON.stringify(rows, null, 2)); process.exit(0); }
  const honest = rows.filter((r) => r.honest), fake = rows.filter((r) => !r.honest);
  const fp = honest.filter((r) => r.refused), fn = fake.filter((r) => !r.refused);
  const shown = fake.filter((r) => r.refused && !r.issues.length);
  console.log(`honest rewrites: ${honest.length}, wrongly refused: ${fp.length} (${Math.round((100 * fp.length) / honest.length)}%)`);
  for (const r of fp) console.log(`  FP [${r.kind}] ${r.what}: ${r.issues.join(" | ")}`);
  console.log(`fabrications: ${fake.length}, let through: ${fn.length} (${Math.round((100 * fn.length) / fake.length)}%)`);
  for (const r of fn) console.log(`  FN [${r.kind}] ${r.what}`);
  console.log(`  of the caught, kept with words flagged for the reviewer agent (not refused; the page notes them only where it was unsure): ${shown.length}`);
  for (const r of shown) console.log(`  SHOWN [${r.kind}] ${r.what}: ${r.flagged.join(", ")}`);
}
