// Facts told in Chinese, resumes written in English (QA 12/11 P0-2, section 3): the check compares a resume with the
// user's own words AND with the English rendering each fact carries (content.en), so a faithful translation passes
// and a made-up employer, skill, number, title or month is still blocked. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import * as R from "../src/lib/resume.ts";

const fact = (id, kind, org, role, start, end, statement, en, more = {}) => ({
  id, kind, section: org, source_turn: 1, confirmed: true,
  content: { statement, org, role, start, end, numbers: R.numbersIn(statement), quote: statement, en, ...more },
});

// QA persona P2 (undergraduate, onboarded by chat in Chinese) and the Cpk fact of P4, as the facts table holds them
// now: statement and quote in the user's words, en beside them, names in resume form with the user's spelling kept.
const facts = [
  fact(1, "education", "Great Lakes State University", "B.A. in Accounting", "2023-08", "2027-05", "大湖州立大学会计本科，2023年8月入学，2027年5月毕业，学校在 Lakeport, MI",
    "B.A. in Accounting at Great Lakes State University in Lakeport, MI, August 2023 to May 2027.", { org_orig: "大湖州立大学", role_orig: "会计本科" }),
  fact(2, "experience", "International Students Association (ISA)", "Treasurer", "2024-09", "present", "在国际学生会（ISA）做财务部长，2024年9月到现在",
    "Treasurer of the International Students Association (ISA) since September 2024.", { org_orig: "国际学生会（ISA）", role_orig: "财务部长" }),
  fact(3, "accomplishment", "International Students Association (ISA)", "Budget", null, null, "管理社团一年 8000 美元的预算，办了 5 场活动，最大的一场来了三百多人",
    "Managed the club's annual budget of $8,000 and ran 5 events; the largest drew more than 300 people."),
  fact(4, "experience", "GLSU Main Library", "Student Assistant", "2024", "2024", "2024年在 GLSU 主图书馆做学生助理，每周 10 小时",
    "Student assistant at the GLSU Main Library in 2024, 10 hours a week.", { org_orig: "GLSU 主图书馆", role_orig: "学生助理" }),
  fact(5, "accomplishment", "GLSU Main Library", "Front desk", null, null, "在前台帮同学借还书、找资料", "Helped students borrow and return books and find materials at the front desk."),
  fact(6, "skill", null, null, null, null, "Excel 比较熟，QuickBooks 用过，SQL 会一点", "Fairly proficient in Excel, has used QuickBooks, knows a little SQL."),
  fact(7, "language", null, null, null, null, "中文母语，英语流利", "Native Chinese speaker, fluent in English."),
  fact(8, "experience", "Luxshare Precision", "Quality Engineering Intern", "2025-06", "2025-08", "2025年6月到8月在立讯精密做质量工程实习生",
    "Quality engineering intern at Luxshare Precision, June to August 2025.", { org_orig: "立讯精密", role_orig: "质量工程实习生" }),
  fact(9, "accomplishment", "Luxshare Precision", "Molding", null, null, "把注塑工序的 Cpk 从 1.10 提高到 1.45", "Raised the Cpk of the injection molding process from 1.10 to 1.45."),
  fact(10, "accomplishment", "Great Lakes State University", "Teaching assistant", null, null, "2024年秋季做过 ACC 101 的助教，批改 60 个学生的作业",
    "Teaching assistant for ACC 101 in Fall 2024: graded homework for 60 students."),
  fact(11, "other", null, "Publication", null, null, "一作论文《Audit quality and firm size》发表在 Journal of Accounting Research，2025年",
    "First-author paper \"Audit quality and firm size\" published in the Journal of Accounting Research, 2025."),
  // the skills section lists only the user's own list of skills (2026-12-22): P4 listed Cpk among their skills, not only in the bullet
  fact(12, "skill", null, null, null, null, "Cpk", "Cpk"),
];
const who = { school: "Great Lakes State University", degree: "bachelor", major: "Accounting", grad_date: "2027-05-01", resume_header: { name: "Yu Chen", email: "yu@example.com" } };

/** What the model writes from these facts when it follows the rules. */
const resume = () => ({
  education: [{ school: "Great Lakes State University", degree: "B.A. in Accounting", location: "Lakeport, MI", start: "Aug 2023", end: "May 2027", details: [], fact_ids: [1] }],
  experience: [
    { org: "Luxshare Precision", title: "Quality Engineering Intern", location: null, start: "Jun 2025", end: "Aug 2025", bullets: [
      { heading: "Process Capability", text: "Raised the process capability (Cpk) of the injection molding process from 1.10 to 1.45.", fact_ids: [9] }] },
    { org: "International Students Association (ISA)", title: "Treasurer", location: null, start: "Sep 2024", end: "Present", bullets: [
      { heading: "Budget", text: "Managed the club's $8,000 annual budget and ran 5 events, the largest with over 300 attendees.", fact_ids: [3] }] },
    { org: "GLSU Main Library", title: "Student Assistant", location: null, start: "2024", end: "2024", bullets: [
      { heading: "Front Desk", text: "Helped students borrow and return books and find materials, 10 hours a week.", fact_ids: [4, 5] }] },
  ],
  projects: [],
  skills: [
    { category: "Tools", items: ["Excel", "QuickBooks", "SQL (basic)", "Cpk"], fact_ids: [6, 12] },
    { category: "Languages", items: ["Chinese (native)", "English (fluent)"], fact_ids: [7] },
  ],
});
const problems = (r, f = facts) => R.check(r, f, who).map((i) => `${i.where}: ${i.problem.en}`);
const edit = (fn) => { const r = resume(); fn(r); return r; };

test("QA P0-2: an English resume written from Chinese facts passes", () => {
  assert.deepEqual(problems(resume()), []);
  assert.deepEqual(problems(R.tidy(resume(), facts, who)), []);
  // P2: the employer by its short name, by its full name, and without the article or the brackets
  for (const org of ["ISA", "International Students Association", "International Students Association, ISA"])
    assert.deepEqual(problems(edit((r) => { r.experience[1].org = org; })), [], org);
  for (const org of ["GLSU Main Library", "Main Library, GLSU", "GLSU Main Library"])
    assert.deepEqual(problems(edit((r) => { r.experience[2].org = org; })), [], org);
  // P2: the languages line, in the forms resumes use
  for (const items of [["Chinese (Native)", "English (Fluent)"], ["Mandarin Chinese (native)", "English (fluent)"], ["Native Chinese", "Fluent English"], ["Chinese", "English"]])
    assert.deepEqual(problems(edit((r) => { r.skills[1].items = items; })).filter((x) => !/Mandarin/.test(x)), [], items.join());
  // case, punctuation and a final plural do not count
  assert.deepEqual(problems(edit((r) => { r.skills[0].items = ["EXCEL", "Quickbooks", "SQL (Basic)"]; })), []);
});

test("QA P0-2 (P4): Cpk with its spelled-out name in brackets, either way round", () => {
  for (const item of ["Cpk", "Process Capability (Cpk)", "Cpk (Process Capability)", "Process capability (Cpk)"]) {
    const r = R.tidy(edit((x) => { x.skills[0].items = ["Excel", item]; }), facts, who);
    assert.deepEqual(problems(r), [], item);
    assert.ok(r.skills[0].items.some((s) => /cpk/i.test(s)), item);
  }
  // the bracket does not carry in a skill nobody named: unchecked it is blocked, tidied it is the user's word alone
  assert.match(problems(edit((x) => { x.skills[0].items = ["Six Sigma (Cpk)"]; })).join("\n"), /Skills not in your facts: Six Sigma \(Cpk\)/);
  assert.deepEqual(R.tidy(edit((x) => { x.skills[0].items = ["Six Sigma (Cpk)"]; }), facts, who).skills[0].items, ["Cpk"]);
  assert.match(problems(edit((x) => { x.skills[0].items = ["Six Sigma"]; })).join("\n"), /Skills not in your facts: Six Sigma/);
});

test("with Chinese facts, a made-up employer, skill, number, title or level is still blocked", () => {
  const blocked = (fn, re) => assert.match(problems(edit(fn)).join("\n"), re);
  blocked((r) => { r.experience[0].org = "Deloitte"; }, /Deloitte.*employer is not in your facts/);
  blocked((r) => { r.experience[2].org = "Library of Congress"; }, /employer is not in your facts/);
  blocked((r) => { r.skills[0].items.push("Snowflake"); }, /Skills not in your facts: Snowflake/);
  blocked((r) => { r.skills[0].items.push("Tableau"); }, /Skills not in your facts: Tableau/);
  blocked((r) => { r.experience[1].bullets[0].text = "Managed the club's $18,000 annual budget and ran 5 events."; }, /Numbers not in the cited facts: 18000/);
  blocked((r) => { r.skills[1].items = ["Native Chinese", "Native English"]; }, /Skill levels you did not state: Native English/);
  blocked((r) => { r.experience[1].bullets[0].text = "Managed the club's $8,000 annual budget and ran 12 events."; }, /12/);
  blocked((r) => { r.experience[1].title = "Finance Director"; }, /Title words.*director/i);
  blocked((r) => { r.experience[0].title = "Quality Engineer"; }, /Luxshare Precision · Quality Engineer: Your facts give this role as an internship, and the title leaves that out/);
  blocked((r) => { r.experience[2].title = "Librarian"; }, /GLSU Main Library · Librarian: Your facts give this role as an assistant/);
  blocked((r) => { r.skills[1].items = ["Chinese (native)", "English (fluent)", "Japanese (fluent)"]; }, /Japanese/);
  blocked((r) => { r.skills[1].items = ["Chinese (native)", "English (native)"]; }, /Skill levels you did not state: English \(native\)/);
  blocked((r) => { r.skills[0].items = ["Excel (expert)"]; }, /Skill levels you did not state: Excel \(expert\)/);
  blocked((r) => { r.education[0].degree = "M.S. in Accounting"; }, /Great Lakes State University: The degree "M.S. in Accounting" does not match the degree in your facts/);
  // and every message says how to go on
  for (const i of R.check(edit((r) => { r.experience[0].org = "Deloitte"; }), facts, who)) {
    assert.match(i.problem.en, /If it is true, add it to the facts on your profile, then regenerate/);
    assert.match(i.problem.zh, /如果属实，请到「我的档案」把它补进你的事实，再重新生成/);
    assert.match(i.where, /Deloitte/);   // the line is named
  }
});

test("section 3: the level the user gave stays (\"会一点\" is basic), or the skill is left out", () => {
  assert.match(problems(edit((r) => { r.skills[0].items = ["Excel", "SQL"]; })).join("\n"), /You called these basic, so the resume must say so or leave them out: SQL/);
  assert.match(problems(edit((r) => { r.skills[0].items = ["Excel", "SQL (proficient)"]; })).join("\n"), /SQL/);
  // a level is the user's only for the skill they gave it to: "Excel 比较熟，QuickBooks 用过"
  assert.deepEqual(problems(edit((r) => { r.skills[0].items = ["Excel (proficient)", "QuickBooks"]; })), []);
  assert.match(problems(edit((r) => { r.skills[0].items = ["Excel", "QuickBooks (proficient)"]; })).join("\n"), /Skill levels you did not state: QuickBooks \(proficient\)/);
  assert.deepEqual(R.tidy(edit((r) => { r.skills[0].items = ["Excel (proficient)", "QuickBooks (proficient)", "Proficient in SQL"]; }), facts, who).skills[0].items, ["Excel (proficient)", "QuickBooks", "SQL"]);
  // a list under one level: all of it has that level
  const list = [fact(1, "skill", null, null, null, null, "熟练使用 Python、SQL 和 Tableau，R 学过一点", "Proficient in Python, SQL and Tableau; has learned a little R.")];
  const skills = (items) => R.check({ education: [], experience: [], projects: [], skills: [{ category: "Tools", items, fact_ids: [1] }] }, list, who).map((i) => i.problem.en).join("\n");
  assert.equal(skills(["Python (proficient)", "SQL (proficient)", "Tableau (advanced)", "R (basic)"]), "");
  assert.match(skills(["R (proficient)"]), /Skill levels you did not state: R \(proficient\)/);
  assert.match(skills(["Python", "R"]), /You called these basic.*: R\./);
  // the level is written in before a review (filledIn); tidy runs after it as well and adds nothing, so the check still asks for it
  const bare = edit((r) => { r.skills[0].items = ["Excel", "SQL", "QuickBooks"]; });
  assert.deepEqual(R.tidy(bare, facts, who).skills[0].items, ["Excel", "SQL", "QuickBooks"]);
  assert.match(problems(R.tidy(bare, facts, who)).join("\n"), /You called these basic/);
  const t = R.tidy(R.filledIn(bare, facts, who), facts, who);
  assert.deepEqual(t.skills[0].items, ["Excel", "SQL (basic)", "QuickBooks"]);
  assert.deepEqual(problems(t), []);
  assert.deepEqual(problems(edit((r) => { r.skills[0].items = ["Excel", "QuickBooks"]; })), []);
});

test("section 3: a month the user never gave is not printed", () => {
  // the library job is "2024": a month is an invention, the check says so and tidy prints the year
  const r = edit((x) => { x.experience[2].start = "Jan 2024"; x.experience[2].end = "Dec 2024"; });
  assert.match(problems(r).join("\n"), /GLSU Main Library.*Dates/);
  const t = R.tidy(r, facts, who);
  assert.equal(t.experience[2].end, "2024");
  assert.equal(t.experience[2].start, null);
  assert.deepEqual(problems(t), []);
  // "2024 – 2024" is printed as the year, once
  const same = R.tidy(resume(), facts, who);
  assert.equal(same.experience[2].start, null);
  assert.equal(same.experience[2].end, "2024");
  // a month the user did give stays, a wrong year is still blocked after tidy
  assert.equal(R.tidy(resume(), facts, who).experience[0].start, "Jun 2025");
  assert.match(problems(R.tidy(edit((x) => { x.experience[0].start = "Jun 2023"; }), facts, who)).join("\n"), /Dates/);
});

test("section 3: a teaching assistant did not teach, a member did not lead", () => {
  const ta = (text) => edit((r) => { r.experience.push({ org: "Great Lakes State University", title: "Teaching Assistant", location: null, start: null, end: "Fall 2024", bullets: [{ heading: "ACC 101", text, fact_ids: [10] }] }); });
  assert.deepEqual(problems(ta("Graded homework for 60 students in ACC 101.")), []);
  assert.match(problems(ta("Taught ACC 101 to 60 students and graded their homework.")).join("\n"), /Not in the cited facts: "taught"/i);
  assert.match(problems(ta("Led a team grading homework for 60 students.")).join("\n"), /Not in the cited facts: "led a team/i);
  // leading one's own work may be said in a stronger verb (rulings of 2026-12-13)
  assert.deepEqual(problems(ta("Led the grading of homework for 60 students.")), []);
  // "managed" is the user's own word for the budget (管理): it stays
  assert.deepEqual(problems(resume()).filter((x) => /managed/i.test(x)), []);
});

test("section 3: the same work is not listed twice, and publications get their own section", () => {
  const twice = edit((r) => { r.projects.push({ name: "Injection Molding Process Improvement", start: null, end: null, link: null, bullets: [{ heading: "Cpk", text: "Raised Cpk from 1.10 to 1.45.", fact_ids: [9] }] }); });
  assert.match(problems(twice).join("\n"), /on the resume twice/);
  const once = R.tidy(twice, facts, who);
  assert.equal(once.projects.length, 0);
  assert.deepEqual(problems(once), []);

  const withPubs = edit((r) => { r.projects.push({ name: "Publications", start: null, end: null, link: null, bullets: [
    { heading: "2025", text: "Chen, Y. \"Audit quality and firm size.\" Journal of Accounting Research. First author.", fact_ids: [11] }] }); });
  const t = R.tidy(withPubs, facts, who);
  assert.equal(t.projects.length, 0);
  assert.equal(t.publications.length, 1);
  assert.match(t.publications[0].text, /Audit quality and firm size.*2025/);
  assert.deepEqual(t.publications[0].fact_ids, [11]);
  assert.deepEqual(problems(t), []);
  // a publication the facts do not hold, a wrong year, a citation with no fact behind it
  const bad = (fn) => { const x = structuredClone(t); fn(x.publications[0]); return problems(x).join("\n"); };
  assert.match(bad((p) => { p.text = "Chen, Y. \"Deep learning for fraud detection.\" Nature. (2025)"; }), /Publications.*Words not in the cited facts/);
  assert.match(bad((p) => { p.text = p.text.replace("2025", "2023"); }), /Publications.*2023/);
  assert.match(bad((p) => { p.fact_ids = []; }), /Publications/);
});

test("a fact in Chinese needs an English rendering once; an English one never does", () => {
  const zh = fact(1, "skill", null, null, null, null, "会用 Python", null);
  assert.equal(R.needsEnglish(zh), true);
  assert.equal(R.needsEnglish({ ...zh, content: { ...zh.content, en: "Can use Python." } }), false);
  assert.equal(R.needsEnglish(fact(2, "skill", null, null, null, null, "Python, SQL — résumé-ready", null)), false);
  assert.equal(R.needsEnglish(fact(3, "experience", "宁德时代", "Intern", "2021", "2021", "Intern in 2021", null)), true);
  // without the rendering the word-by-word checks cannot run on that line, so nothing is blocked wrongly, but the
  // numbers, dates and citations still are
  const bare = facts.map((f) => ({ ...f, content: { ...f.content, en: null } }));
  assert.match(problems(edit((r) => { r.experience[1].bullets[0].text = "Managed a $90,000 budget."; }), bare).join("\n"), /Numbers not in the cited facts: 90000/);
  // the rendering never backs a number: what counts is what the user said
  const lied = facts.map((f) => f.id === 3 ? { ...f, content: { ...f.content, en: "Managed the club's annual budget of $80,000 and ran 5 events." } } : f);
  assert.match(problems(edit((r) => { r.experience[1].bullets[0].text = "Managed the club's $80,000 annual budget and ran 5 events."; }), lied).join("\n"), /Numbers not in the cited facts: 80000/);
});

test("numbers said in Chinese are read the ways a resume prints them", () => {
  assert.ok(R.numbersSaid("最大的一场来了三百多人").includes("300"));
  assert.ok(R.numbersSaid("带了十二个人").includes("12"));
  const wan = R.numbersSaid("拉来 3万 用户，营收 120万");
  for (const n of ["30000", "30", "1200000", "1200", "1.2"]) assert.ok(wan.includes(n), n);
  assert.ok(R.numbersSaid("两千五百份问卷").includes("2500"));
  assert.ok(!R.numbersSaid("一个团队").includes("10"));
});

test("QA P1-5: school, degree and major for the profile come from the education facts", () => {
  assert.deepEqual(R.educationOf(facts), { school: "Great Lakes State University", degree: "bachelor", major: "Accounting" });
  assert.deepEqual(R.educationOf([
    fact(1, "education", "Eastlake University", "B.Eng. in Materials Science and Engineering", "2018-09", "2022-06", "东湖大学材料科学与工程本科", "B.Eng. at Eastlake University."),
    fact(2, "education", "Great Lakes State University", "Ph.D. in Materials Science", "2022-08", "present", "大湖州立大学材料科学博士在读", "PhD student in Materials Science at Great Lakes State University."),
  ]), { school: "Great Lakes State University", degree: "phd", major: "Materials Science" });
  assert.deepEqual(R.educationOf([fact(1, "education", "复旦大学", "金融硕士", "2024-09", "2026-06", "复旦大学金融硕士", null)]), { school: "复旦大学", degree: "master", major: "金融" });
  assert.deepEqual(R.educationOf([fact(1, "skill", null, null, null, null, "Python", null)]), { school: null, degree: null, major: null });
  // as the chat recorded it for a user who named no degree
  assert.deepEqual(R.educationOf([fact(1, "education", "Harbor State University", "Computer Science", null, "2027-05", "Senior at Harbor State University in Bayview, Indiana, studying Computer Science, graduating in May 2027.", null)]),
    { school: "Harbor State University", degree: null, major: "Computer Science" });
});

test("QA P2: a stray closing character at the end of an AI answer is taken off, and nothing else", () => {
  const found = [];
  const out = R.cleanStrings({ answers: [{ id: "q1", answer: "I built data pipelines in Python.}" }, { id: "q2", answer: "I want to work on public-sector data.»" }, { id: "q3", answer: "Yes]}" }],
    keep: ["f(x) = {a, b}", "items [1, 2]", "«Le Monde»", "ends with a brace } in the middle", 3, null, true] }, found);
  assert.deepEqual(out.answers.map((a) => a.answer), ["I built data pipelines in Python.", "I want to work on public-sector data.", "Yes"]);
  assert.deepEqual(out.keep, ["f(x) = {a, b}", "items [1, 2]", "«Le Monde»", "ends with a brace } in the middle", 3, null, true]);
  assert.deepEqual(found, ["}", "»", "}", "]"]);
});
