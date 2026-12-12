import "server-only";
import { json, one, q } from "./db";

// A made-up sample student (every name below is invented), so the feed, the swipe deck, the pack and the PDF can be
// tried without going through onboarding: the test tools (/dev/tools, lib/testing.ts) fill the local profile with it.

const FACTS: { kind: string; org: string | null; role: string | null; start: string | null; end: string | null; statement: string; numbers?: string[] }[] = [
  { kind: "education", org: "Lakeview University", role: "M.S. in Business Analytics", start: "2025-09", end: "2027-05", statement: "M.S. in Business Analytics at Lakeview University, Sep 2025 to May 2027." },
  { kind: "education", org: "Eastbridge University", role: "B.A. in Economics", start: "2021-09", end: "2025-06", statement: "B.A. in Economics at Eastbridge University, Sep 2021 to Jun 2025." },
  { kind: "experience", org: "Brightline Retail", role: "Data Analyst Intern", start: "2024-06", end: "2024-09", statement: "Data Analyst Intern at Brightline Retail in Shanghai, Jun to Sep 2024." },
  { kind: "accomplishment", org: "Brightline Retail", role: "Sales dashboard", start: null, end: null, statement: "Built a weekly sales dashboard in Tableau and SQL that 6 regional managers used to review store performance.", numbers: ["6"] },
  { kind: "accomplishment", org: "Brightline Retail", role: "Promotion analysis", start: null, end: null, statement: "Analyzed 2 years of promotion data in Python and found 3 discount types that lost money; the team dropped them the next quarter.", numbers: ["2", "3"] },
  { kind: "experience", org: "Lakeview University Career Center", role: "Student Research Assistant", start: "2025-10", end: "present", statement: "Student Research Assistant at the Lakeview University Career Center since Oct 2025." },
  { kind: "accomplishment", org: "Lakeview University Career Center", role: "Internship survey", start: null, end: null, statement: "Designed and ran a survey of 420 students on how they search for internships, and wrote the report the center director presented to the dean.", numbers: ["420"] },
  { kind: "project", org: "Customer churn model", role: "Course project", start: "2026-01", end: "2026-04", statement: "Built a customer churn model in Python with scikit-learn on a 50,000-row telecom dataset, reaching 0.81 AUC.", numbers: ["50,000", "0.81"] },
  { kind: "skill", org: null, role: null, start: null, end: null, statement: "Python, SQL, Tableau, Excel, scikit-learn, A/B Testing" },
  { kind: "language", org: null, role: null, start: null, end: null, statement: "Mandarin (native), English (fluent)" },
];

/** Give the local profile the sample student's answers and facts (the test tools, /dev/tools). Facts are added only when the account has none, so pressing it twice does not double them. */
export async function fillSampleProfile(id: string) {
  await q(`insert into profiles (user_id) values ($1) on conflict do nothing`, [id]);
  await q(`update profiles set display_name = 'Lin Zhou', needs_sponsor = true, visa_status = 'f1_student', school = 'Lakeview University',
           degree = 'master', major = 'Business Analytics', grad_date = '2027-05-01', seeking = 'full_time',
           target_roles = $2::text[], target_places = $3::text[],
           resume_header = $4::jsonb, onboarding = $5::jsonb, onboarded_at = coalesce(onboarded_at, now()), updated_at = now() where user_id = $1`,
    [id, ["data_analytics", "product_management", "operations"], ["CA", "NY", "WA", "remote"],
     json({ name: "Lin Zhou", email: "lin.zhou@demo.local", phone: "(555) 010-0000", linkedin: "linkedin.com/in/sample", location: "Boston, MA" }),
     json({ path: "sample", done: true })]);
  const has = await one<{ n: number }>("select count(*)::int as n from facts where user_id = $1", [id]);
  if (has?.n) return;
  const turn = await one<{ id: number }>(
    "insert into onboarding_turns (user_id, role, kind, content, stage) values ($1, 'user', 'resume', $2, 'done') returning id::int",
    [id, "(sample account: a made-up student, every fact below is invented)"]);
  for (const f of FACTS) {
    await q("insert into facts (user_id, kind, section, content, source_turn, confirmed) values ($1, $2, $3, $4::jsonb, $5, true)",
      [id, f.kind, f.org, json({ ...f, numbers: f.numbers ?? [], quote: f.statement }), turn!.id]);
  }
}
