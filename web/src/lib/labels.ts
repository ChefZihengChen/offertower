// Labels for the values the pipeline and the app write, in both interface languages.
import type { Locale } from "./i18n";

type L = { zh: string; en: string };
export const lab = (locale: Locale, m: Record<string, L>, key: string | null | undefined) =>
  key && m[key] ? m[key][locale] : "";

// The labels in this table name no years and never say "recent": the public record ends a year or more before today.
// Where the job's own record is at hand, show sponsorView(job) (below) instead: it names the fiscal years covered.
export const SPONSOR: Record<string, L & { tone: "good" | "ok" | "plain" | "bad"; hint: L }> = {
  jd_yes: { zh: "JD 写明可担保", en: "JD says it sponsors", tone: "good",
    hint: { zh: "岗位描述里明确写了公司提供或考虑提供工作签证担保。", en: "The posting says the company sponsors, or will consider sponsoring, work visas." } },
  history_strong: { zh: "H-1B 批准记录多", en: "Many H-1B approvals on record", tone: "good",
    hint: { zh: "公开数据里，这家公司在有记录的最近两个财年 H-1B 批准合计 10 份以上（是哪两年见逐年数字，可能已经是几年前）。JD 没写，不代表这个岗位一定担保。", en: "10 or more H-1B approvals in the two latest fiscal years the public record covers (see the figures by year; they may be some years back). The posting does not say, so this job may still not sponsor." } },
  history_some: { zh: "有 H-1B 批准记录", en: "H-1B approvals on record", tone: "ok",
    hint: { zh: "公开数据里，这家公司在有记录的最近两个财年有 H-1B 批准，不到 10 份（是哪两年见逐年数字，可能已经是几年前）。JD 没写，不代表这个岗位一定担保。", en: "1 to 9 H-1B approvals in the two latest fiscal years the public record covers (see the figures by year; they may be some years back). The posting does not say, so this job may still not sponsor." } },
  history_old: { zh: "早年有 H-1B 批准记录", en: "Older H-1B approvals on record", tone: "plain",
    hint: { zh: "这家公司有 H-1B 批准记录，但不在公开数据最近的两个财年里。", en: "H-1B approvals on record, but not in the two latest fiscal years the public record covers." } },
  possible_match: { zh: "可能有担保记录，请核对公司名", en: "Possible match, check the name", tone: "plain",
    hint: { zh: "公开数据里有一家名字相近的公司申报过 H-1B，但我们不能确定就是这家。请先核对申报名；排序时我们把这个岗位当作没查到记录。", en: "H-1B filings exist under a similar company name, but we cannot confirm it is this company. Check the filed name first; we order this job as if no record was found." } },
  no_record: { zh: "没查到担保记录", en: "No sponsorship record found", tone: "plain",
    hint: { zh: "在公开数据里没找到这家公司的 H-1B 记录。它可能用别的法律名称申报，也可能从没担保过。不等于不担保。", en: "No H-1B record found in public data. The company may file under another legal name, or may never have sponsored. Not the same as \"does not sponsor\"." } },
  jd_no: { zh: "JD 写明不担保", en: "JD says no sponsorship", tone: "bad",
    hint: { zh: "岗位描述写明不提供签证担保。OPT 期间可以工作，但之后公司不会为你办 H-1B。", en: "The posting says it does not sponsor visas. You could work on OPT, but the company will not file an H-1B later." } },
  citizens_only: { zh: "限公民或需安全许可", en: "Citizens or clearance only", tone: "bad",
    hint: { zh: "只招美国公民（或绿卡），或需要安全许可、出口管制下的美国人身份。国际学生基本不能申请。", en: "US citizens (or permanent residents) only, or a security clearance or US person status is required. International students can rarely apply." } },
};

// ---------------------------------------------------------------- sponsorship as shown for one job
// The status the pipeline wrote is not shown as it is. Three things come first:
//   1. a job limited to citizens or US persons, or needing a security clearance (jobs.citizenship_only, jobs.clearance),
//      is "citizens_only" whatever the company's filing history says;
//   2. a history status counts only when the company name was matched to the filing record for certain
//      (sponsor_detail.match in TRUSTED_MATCH); any other match is "possible_match": neutral, and ordered as unknown;
//   3. the label names the fiscal years the record covers, never "recent".
export type SponsorJob = {
  sponsor_status?: string | null; clearance?: string | null; citizenship_only?: boolean | null;
  sponsor_detail?: {
    match?: string; employer?: string; export_license?: boolean; opt?: boolean; opt_quote?: string | null; last_year?: number | string | null;
    approvals_by_year?: Record<string, { initial_approval?: number; continuing_approval?: number }>;
    recent_years?: { uscis_years?: string[]; uscis_recent?: string[]; lca_years?: string[]; lca_recent?: string[] };
  } | null;
};

/** How the company name was tied to the filing record, when that is certain. "alias" is what a pasted job gets from
 *  the hand-kept alias list (lib/sponsor.ts); everything else (stripped, prefix, similar, none, missing) is not. */
export const TRUSTED_MATCH = ["manual", "exact", "dba", "verified", "alias"];
const HISTORY = ["history_strong", "history_some", "history_old"];
/** jobs.clearance values that close a job to people without US citizenship. */
export const CLEARANCE_CLOSED = ["required", "ability_to_obtain"];

export const citizensOnly = (j: SponsorJob) =>
  j.sponsor_status === "citizens_only" || j.citizenship_only === true || CLEARANCE_CLOSED.includes(j.clearance ?? "");

/** The status to show and to order by: a key of SPONSOR, or null when the job has none. */
export function sponsorKey(j: SponsorJob): string | null {
  if (citizensOnly(j)) return "citizens_only";
  const st = j.sponsor_status;
  if (!st || !SPONSOR[st]) return null;
  if (HISTORY.includes(st) && !TRUSTED_MATCH.includes(j.sponsor_detail?.match ?? "")) return "possible_match";
  return st;
}

/** Order for a user who needs sponsorship: 0 = the posting says yes or the record is certain and in the latest years
 *  on file, 1 = older record, a yes with an export-control caution, or no record but the posting welcomes OPT/CPT,
 *  2 = unknown (no record, possible match), 3 = the posting says no, or citizens only (shown only when the user asked
 *  to see them: profiles.show_no_sponsor). */
export function sponsorTier(j: SponsorJob) {
  const k = sponsorKey(j);
  if (k === "jd_no" || k === "citizens_only") return 3;
  if (k === "jd_yes" || k === "history_strong" || k === "history_some") return j.sponsor_detail?.export_license ? 1 : 0;
  if (k === "history_old") return 1;
  return optWelcome(j) ? 1 : 2;
}

const yearsOf = (xs: unknown): number[] =>
  [...new Set((Array.isArray(xs) ? xs : []).map((x) => Number(/\d{4}/.exec(String(x))?.[0])).filter((n) => n > 1990 && n < 2100))].sort((a, b) => a - b);

/** Fiscal years as text: [2022, 2023] is "FY2022-23" / "2022–23 财年"; years apart are listed one by one. */
export function fiscalYears(locale: Locale, years: (string | number)[]) {
  const ys = yearsOf(years);
  if (!ys.length) return "";
  const runs: [number, number][] = [];
  for (const y of ys) {
    const last = runs[runs.length - 1];
    if (last && y === last[1] + 1) last[1] = y; else runs.push([y, y]);
  }
  const two = (n: number) => String(n).slice(2);
  return locale === "en"
    ? runs.map(([a, b]) => (a === b ? `FY${a}` : `FY${a}-${two(b)}`)).join(", ")
    : `${runs.map(([a, b]) => (a === b ? `${a}` : `${a}–${two(b)}`)).join("、")} 财年`;
}

/** The fiscal years behind a history status: the two latest years the record covers (recent_years, written by the
 *  pipeline); for an older record, or a row without recent_years, the latest years that have approvals. */
export function recordYears(j: SponsorJob): { years: number[]; lca: boolean } {
  const d = j.sponsor_detail;
  const by = Object.entries(d?.approvals_by_year ?? {})
    .filter(([, v]) => (v?.initial_approval ?? 0) + (v?.continuing_approval ?? 0) > 0).map(([y]) => y);
  if (j.sponsor_status === "history_old") {
    const all = yearsOf([...by, ...(d?.last_year ? [d.last_year] : [])]);
    return { years: all.slice(-1), lca: false };
  }
  const uscis = yearsOf(d?.recent_years?.uscis_recent);
  if (uscis.length) return { years: uscis, lca: false };
  const lca = yearsOf(d?.recent_years?.lca_recent);
  if (lca.length && !by.length) return { years: lca, lca: true };
  return { years: yearsOf(by).slice(-2), lca: false };
}

export type SponsorView = { key: string; tone: "good" | "ok" | "plain" | "bad"; label: L; hint: L; positive: boolean };

/** What the badge says for this job, in both languages. `positive` is true only for a status that may be given to the
 *  user as a reason to apply. */
export function sponsorView(j: SponsorJob): SponsorView | null {
  const key = sponsorKey(j);
  if (!key) return null;
  const s = SPONSOR[key];
  const base = { key, tone: s.tone, label: { zh: s.zh, en: s.en }, hint: s.hint };
  if (key === "possible_match") {
    const name = (j.sponsor_detail?.employer ?? "").trim();
    return { ...base, positive: false, label: name
      ? { zh: `可能是同一家：申报名为 ${name}，请核对`, en: `Possible match: filed as ${name}, check` }
      : base.label };
  }
  if (!HISTORY.includes(key)) return { ...base, positive: key === "jd_yes" && !j.sponsor_detail?.export_license };
  const { years, lca } = recordYears(j);
  const positive = key !== "history_old" && !j.sponsor_detail?.export_license;
  if (!years.length) return { ...base, positive };
  const zhY = fiscalYears("zh", years), enY = fiscalYears("en", years);
  const what = lca ? { zh: "H-1B 劳工申请（LCA）", en: "H-1B labor filings (LCA)" } : { zh: "H-1B 批准", en: "H-1B approvals" };
  const label = key === "history_strong" ? { zh: `${what.zh}记录多（${zhY}）`, en: `Many ${what.en} on record, ${enY}` }
    : key === "history_some" ? { zh: `有 ${what.zh}记录（${zhY}）`, en: `${what.en} on record, ${enY}` }
    : { zh: `早年有 ${what.zh}记录（最近一次在 ${zhY}）`, en: `Older ${what.en} on record, last in ${enY}` };
  const tail = { zh: "这不是今年的数字；JD 没写，不代表这个岗位一定担保。", en: "These are not this year's figures, and the posting does not say, so this job may still not sponsor." };
  const hint = key === "history_strong" ? { zh: `公开数据里，这家公司在 ${zhY} 的${what.zh}合计 10 份以上，这是有记录的最近年份。${tail.zh}`, en: `10 or more ${what.en} in ${enY}, the latest years the public record covers. ${tail.en}` }
    : key === "history_some" ? { zh: `公开数据里，这家公司在 ${zhY} 有 ${what.zh}，不到 10 份，这是有记录的最近年份。${tail.zh}`, en: `1 to 9 ${what.en} in ${enY}, the latest years the public record covers. ${tail.en}` }
    : { zh: `这家公司最近一次有 ${what.zh}记录是在 ${zhY}，之后的公开数据里没有。`, en: `The last ${what.en} on record are from ${enY}; the public record shows none after that.` };
  return { ...base, label, hint, positive };
}
/** A second tag next to the sponsorship badge: the posting says students on OPT or CPT are welcome. Not shown on a job
 *  limited to citizens or needing a clearance. It says nothing about an H-1B later. */
export const OPT_TAG = { zh: "JD 写明欢迎 OPT/CPT", en: "Posting welcomes OPT/CPT",
  hint: { zh: "岗位描述里写了欢迎持 OPT 或 CPT 的学生申请。这只说明可以用 OPT/CPT 入职，不代表之后会担保 H-1B。", en: "The posting says students on OPT or CPT are welcome. It does not mean the company will sponsor an H-1B later." } };
export const optWelcome = (j: SponsorJob) => !!j.sponsor_detail?.opt && !citizensOnly(j);
export const SPONSOR_ORDER = ["jd_yes", "history_strong", "history_some", "history_old", "possible_match", "no_record", "jd_no", "citizens_only"];

export const TONE_CLASS = {
  good: "bg-emerald-50 text-emerald-800 ring-emerald-600/20",
  ok: "bg-lime-50 text-lime-800 ring-lime-600/20",
  plain: "bg-slate-100 text-slate-700 ring-slate-500/20",
  bad: "bg-rose-50 text-rose-800 ring-rose-600/20",
};

export const FUNCTION: Record<string, L> = {
  software_engineering: { zh: "软件工程", en: "Software engineering" },
  data_analytics: { zh: "数据分析", en: "Data analytics" },
  data_science_ml: { zh: "数据科学 / 机器学习", en: "Data science / ML" },
  research_science: { zh: "研究科学", en: "Research science" },
  product_management: { zh: "产品经理", en: "Product management" },
  design: { zh: "设计", en: "Design" },
  user_research: { zh: "用户研究", en: "User research" },
  marketing: { zh: "市场营销", en: "Marketing" },
  sales: { zh: "销售", en: "Sales" },
  customer_success: { zh: "客户成功 / 客户经理", en: "Customer success" },
  solutions_engineering: { zh: "解决方案 / 售前", en: "Solutions engineering" },
  operations: { zh: "运营与战略", en: "Operations & strategy" },
  program_project_management: { zh: "项目管理", en: "Program / project management" },
  finance_accounting: { zh: "金融 / 会计", en: "Finance / accounting" },
  consulting: { zh: "咨询", en: "Consulting" },
  people_hr: { zh: "人力 / 招聘", en: "People / HR" },
  legal_compliance: { zh: "法务 / 合规", en: "Legal / compliance" },
  hardware_engineering: { zh: "硬件 / 机械 / 电气工程", en: "Hardware / mechanical / electrical" },
  civil_engineering: { zh: "土木 / 结构工程", en: "Civil / structural engineering" },
  supply_chain_logistics: { zh: "供应链 / 物流", en: "Supply chain / logistics" },
  healthcare_clinical: { zh: "医疗临床", en: "Healthcare / clinical" },
  life_sciences: { zh: "生命科学", en: "Life sciences" },
  it_security: { zh: "IT / 网络安全", en: "IT / security" },
  communications_content: { zh: "传播 / 内容", en: "Communications / content" },
  education_training: { zh: "教育 / 培训", en: "Education / training" },
  other: { zh: "其他", en: "Other" },
};

// Directions that are near each other, both ways. "close": much of the work is the same and people move between them
// (a product designer and a product manager, a data analyst and a data scientist). "overlap": some of the work and skills are
// shared (a data analyst and a financial analyst). Any pair not listed, and "other" or no direction, is unrelated.
const NEAR: [string, string, "close" | "overlap"][] = [
  ["software_engineering", "data_science_ml", "close"], ["software_engineering", "solutions_engineering", "close"],
  ["software_engineering", "it_security", "close"], ["software_engineering", "hardware_engineering", "overlap"],
  ["software_engineering", "product_management", "overlap"], ["software_engineering", "design", "overlap"],
  ["data_analytics", "data_science_ml", "close"], ["data_analytics", "finance_accounting", "overlap"],
  ["data_analytics", "operations", "overlap"], ["data_analytics", "marketing", "overlap"], ["data_analytics", "product_management", "overlap"],
  ["data_analytics", "research_science", "overlap"], ["data_analytics", "consulting", "overlap"], ["data_analytics", "user_research", "overlap"],
  ["data_science_ml", "research_science", "close"],
  ["product_management", "design", "close"], ["product_management", "user_research", "close"],
  ["product_management", "program_project_management", "close"], ["product_management", "operations", "overlap"],
  ["product_management", "marketing", "overlap"], ["product_management", "consulting", "overlap"],
  ["design", "user_research", "close"], ["design", "communications_content", "overlap"], ["design", "marketing", "overlap"],
  ["user_research", "research_science", "overlap"], ["user_research", "marketing", "overlap"],
  ["marketing", "communications_content", "close"], ["marketing", "sales", "overlap"], ["marketing", "customer_success", "overlap"],
  ["sales", "customer_success", "close"], ["sales", "solutions_engineering", "close"],
  ["customer_success", "solutions_engineering", "overlap"], ["customer_success", "operations", "overlap"],
  ["solutions_engineering", "it_security", "overlap"],
  ["operations", "program_project_management", "close"], ["operations", "supply_chain_logistics", "close"],
  ["operations", "consulting", "close"], ["operations", "finance_accounting", "overlap"], ["operations", "people_hr", "overlap"],
  ["program_project_management", "consulting", "overlap"],
  ["finance_accounting", "consulting", "close"], ["finance_accounting", "legal_compliance", "overlap"],
  ["people_hr", "education_training", "overlap"],
  ["hardware_engineering", "civil_engineering", "overlap"], ["hardware_engineering", "supply_chain_logistics", "overlap"],
  ["healthcare_clinical", "life_sciences", "close"], ["life_sciences", "research_science", "close"],
  ["it_security", "legal_compliance", "overlap"],
  ["communications_content", "education_training", "overlap"],
];
const NEAR_MAP = new Map(NEAR.flatMap(([a, b, how]) => [[`${a}|${b}`, how], [`${b}|${a}`, how]] as [string, "close" | "overlap"][]));

/** How near a job's direction is to one the user chose: "same", "close", "overlap" or null (unrelated, or not known). */
export function directionNear(fn: string | null | undefined, target: string): "same" | "close" | "overlap" | null {
  if (!fn || fn === "other") return null;
  if (fn === target) return "same";
  return NEAR_MAP.get(`${fn}|${target}`) ?? null;
}

export const SENIORITY: Record<string, L> = {
  internship: { zh: "实习", en: "Internship" },
  entry: { zh: "应届 / 入门", en: "Entry level" },
  junior: { zh: "初级（1–2 年）", en: "Junior (1-2 yrs)" },
  mid: { zh: "中级（3–5 年）", en: "Mid (3-5 yrs)" },
  senior: { zh: "资深", en: "Senior" },
  unclear: { zh: "未写明", en: "Not stated" },
};

export const EMPLOYMENT: Record<string, L> = {
  full_time: { zh: "全职", en: "Full-time" },
  part_time: { zh: "兼职", en: "Part-time" },
  contract: { zh: "合同工", en: "Contract" },
  internship: { zh: "实习", en: "Internship" },
  temporary: { zh: "临时", en: "Temporary" },
  unclear: { zh: "未写明", en: "Not stated" },
};

// (the English words in the Chinese pages too: that is what the postings and the forms say)
export const WORKPLACE: Record<string, L> = {
  onsite: { zh: "On-site", en: "On-site" },
  hybrid: { zh: "Hybrid", en: "Hybrid" },
  remote: { zh: "Remote", en: "Remote" },
  unclear: { zh: "", en: "" },
};

export const DEGREE: Record<string, L> = {
  none: { zh: "不要求", en: "None" },
  high_school: { zh: "高中", en: "High school" },
  associate: { zh: "副学士", en: "Associate" },
  bachelor: { zh: "本科", en: "Bachelor's" },
  master: { zh: "硕士", en: "Master's" },
  phd: { zh: "博士", en: "PhD" },
  unclear: { zh: "未写明", en: "Not stated" },
  other: { zh: "其他", en: "Other" },
};

export const VISA: Record<string, L> = {
  f1_student: { zh: "F-1 在读", en: "F-1 student" },
  f1_opt: { zh: "OPT", en: "OPT" },
  f1_stem_opt: { zh: "STEM OPT", en: "STEM OPT" },
  h1b: { zh: "H-1B", en: "H-1B" },
  h4_ead: { zh: "H-4 EAD", en: "H-4 EAD" },
  green_card: { zh: "绿卡", en: "Green card" },
  citizen: { zh: "美国公民", en: "US citizen" },
  other: { zh: "其他", en: "Other" },
};

/** Beside "authorized to work: Yes" for someone on F-1: what it rests on and who to ask. The same words as the answer's
 *  note on the apply page (lib/tailor.ts). No legal advice. */
export const F1_WORK_NOTE: L = { zh: "你说你的 CPT 或 OPT 已经批下来了，所以填 Yes；拿不准请问学校的国际学生办公室（DSO）。",
  en: "You said your CPT or OPT is approved, so this is Yes. If unsure, ask your school's international student office (DSO)." };
/** The red hint on an F-1 student's work-authorization question until they say the CPT or OPT is approved (DEC-016). */
export const F1_WORK_ASK: L = { zh: "你是 F-1 在读，还没确认 CPT 或 OPT 已批，请自己答这一题", en: "You are on F-1 and have not confirmed that your CPT or OPT is approved: please answer this one yourself" };
/** The same reason worded by the student's own answer: "not_yet" says what they said; "unsure" keeps the line above; no answer adds where to answer. */
export function f1WorkAsk(f1: string | null | undefined, locale: "zh" | "en"): string {
  if (f1 === "not_yet") return locale === "zh" ? "你说 CPT 或 OPT 还没批，这一题请自己答；有疑问问学校的国际学生办公室"
    : "You said your CPT or OPT is not approved yet, so please answer this one yourself. If unsure, ask your school's international student office.";
  if (f1 === "unsure") return F1_WORK_ASK[locale];
  return locale === "zh" ? `${F1_WORK_ASK.zh}；可以在档案页回答，或者告诉你的 AI` : `${F1_WORK_ASK.en}. You can answer it on the profile page, or tell your AI.`;
}

export const SKIP_REASONS: Record<string, L> = {
  direction: { zh: "方向不对", en: "Wrong direction" },
  location: { zh: "地点不对", en: "Wrong location" },
  too_senior: { zh: "要求太高", en: "Asks for too much" },
  sponsorship: { zh: "担保不确定", en: "Sponsorship unclear" },
  company: { zh: "公司不喜欢", en: "Not this company" },
};

// target places offered in onboarding: two-letter states, plus remote and anywhere
export const PLACES: Record<string, L> = {
  anywhere: { zh: "不限", en: "Anywhere" },
  remote: { zh: "Remote", en: "Remote" },
  CA: { zh: "California (CA)", en: "California (CA)" },
  NY: { zh: "New York (NY)", en: "New York (NY)" },
  WA: { zh: "Washington (WA)", en: "Washington (WA)" },
  TX: { zh: "Texas (TX)", en: "Texas (TX)" },
  MA: { zh: "Massachusetts (MA)", en: "Massachusetts (MA)" },
  IL: { zh: "Illinois (IL)", en: "Illinois (IL)" },
  NJ: { zh: "New Jersey (NJ)", en: "New Jersey (NJ)" },
  PA: { zh: "Pennsylvania (PA)", en: "Pennsylvania (PA)" },
  GA: { zh: "Georgia (GA)", en: "Georgia (GA)" },
  NC: { zh: "North Carolina (NC)", en: "North Carolina (NC)" },
  VA: { zh: "Virginia (VA)", en: "Virginia (VA)" },
  DC: { zh: "Washington, DC", en: "Washington, DC" },
  CO: { zh: "Colorado (CO)", en: "Colorado (CO)" },
  FL: { zh: "Florida (FL)", en: "Florida (FL)" },
  MI: { zh: "Michigan (MI)", en: "Michigan (MI)" },
  OH: { zh: "Ohio (OH)", en: "Ohio (OH)" },
  MN: { zh: "Minnesota (MN)", en: "Minnesota (MN)" },
  AZ: { zh: "Arizona (AZ)", en: "Arizona (AZ)" },
  OR: { zh: "Oregon (OR)", en: "Oregon (OR)" },
  UT: { zh: "Utah (UT)", en: "Utah (UT)" },
  MD: { zh: "Maryland (MD)", en: "Maryland (MD)" },
};

export function pay(locale: Locale, min?: number | string | null, max?: number | string | null, period?: string | null) {
  const a = min == null ? null : Number(min);
  const b = max == null ? null : Number(max);
  if (!a && !b) return "";
  const f = (n: number) => (period === "hour" ? `$${n % 1 ? n.toFixed(2) : n}` : n >= 1000 ? `$${Math.round(n / 1000)}k` : `$${n}`);
  const unit = { hour: { zh: "/小时", en: "/hr" }, month: { zh: "/月", en: "/mo" }, week: { zh: "/周", en: "/wk" }, year: { zh: "/年", en: "/yr" } }[period ?? ""];
  const ends = [...new Set([a, b].filter((n): n is number => !!n))];
  return ends.map(f).join("–") + (unit ? unit[locale] : "");
}

export function daysAgo(locale: Locale, date: string | Date | null | undefined) {
  if (!date) return "";
  const d = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 86400000));
  if (d === 0) return locale === "en" ? "Found today" : "今天发现";
  return locale === "en" ? `Posted ${d} day${d > 1 ? "s" : ""} ago` : `${d} 天前发布`;
}

/** Plain names for the time zones most users live in (lib/required.ts US_ZONES); every other zone shows its own name. */
export const ZONES: Record<string, L> = {
  "America/New_York": { zh: "美国东部时间（纽约）", en: "US Eastern (New York)" },
  "America/Chicago": { zh: "美国中部时间（芝加哥）", en: "US Central (Chicago)" },
  "America/Denver": { zh: "美国山地时间（丹佛）", en: "US Mountain (Denver)" },
  "America/Phoenix": { zh: "亚利桑那时间（凤凰城，不用夏令时）", en: "Arizona (Phoenix, no daylight saving)" },
  "America/Los_Angeles": { zh: "美国太平洋时间（洛杉矶）", en: "US Pacific (Los Angeles)" },
  "America/Anchorage": { zh: "阿拉斯加时间（安克雷奇）", en: "Alaska (Anchorage)" },
  "Pacific/Honolulu": { zh: "夏威夷时间（檀香山）", en: "Hawaii (Honolulu)" },
};
export const zoneName = (locale: Locale, tz: string) => ZONES[tz]?.[locale] ?? tz.replaceAll("_", " ");

// ---------------------------------------------------------------- level rules for matching (used by lib/match.ts)
// Kept in this file because it has no imports at run time: scripts/match.test.mjs loads it with plain Node.

export type LevelJob = {
  seniority?: string | null; employment_type?: string | null; exp_min?: number | string | null;
  salary_min?: number | string | null; salary_period?: string | null; title?: string | null;
};

/** The level a posting states: internship, entry, junior, mid, senior, or "unclear" when it says nothing. */
export const levelOf = (j: LevelJob) => (j.employment_type === "internship" ? "internship" : j.seniority || "unclear");

// A title that names a level above entry overrides a starter label (the label comes from a model reading the text and
// is sometimes wrong; the title is the employer's own word). The patterns are plain strings with \b so that the same
// ones run in JavaScript here and in Postgres (lib/match.ts turns \b into \y): keep them to what both understand.
//   - always: senior, sr, staff, principal, director, head of, VP, mid-level, II / III / IV;
//   - "manager" and "lead" too, unless the title also says it is a starter job ("Associate Product Manager",
//     "Product Manager Intern", "Assistant Project Manager");
//   - never when the title says intern, internship, co-op or apprentice;
//   - "staff" is the entry grade in accounting and nursing ("Staff Accountant", "Audit Staff"): those are let through.
export const TITLE_STRONG = "\\b(senior|sr|staff|principal|director|head of|vp|vice president|mid[- ]?level|mid[- ]senior|ii|iii|iv)\\b";
export const TITLE_WEAK = "\\b(manager|lead)\\b";
export const TITLE_INTERN = "\\b(intern|interns|internship|internships|co-?op|apprentice|apprenticeship)\\b";
export const TITLE_STARTER = "\\b(intern|interns|internship|internships|co-?op|apprentice|apprenticeship|trainee|new grad|new grads|new graduate|new graduates|graduate|university|campus|student|students|entry[- ]level|early career|early careers|associate|assistant|junior|jr|rotational)\\b";
export const TITLE_STAFF_OK = "\\b(staff (accountant|auditor|nurse|associate|assistant|consultant)|(audit|tax|assurance|accounting) staff)\\b";
const re = (s: string, flags = "i") => new RegExp(s, flags);

/** The title names a level above entry. */
export function titleOver(title: string | null | undefined) {
  const t = title ?? "";
  if (!t || re(TITLE_INTERN).test(t)) return false;
  if (re(TITLE_STRONG).test(t.replace(re(TITLE_STAFF_OK, "gi"), " "))) return true;
  return re(TITLE_WEAK).test(t) && !re(TITLE_STARTER).test(t);
}

/** The levels that say in so many words that the job is for someone starting out. */
export const STARTER_LEVELS = ["internship", "entry", "junior"];
export const statesStarter = (j: LevelJob) => STARTER_LEVELS.includes(levelOf(j)) && !titleOver(j.title);

// Level points, out of 25 (score-weights.ts). A posting that states no level ("unclear") is usually a job for experienced people whose
// text simply does not say so: it must rank below every stated starter level, for students and graduates alike.
// 4 still lets such a job reach MIN_SCORE when the direction is the user's (35 + 0 + 4 + 7 + 5 = 51).
const LEVEL_POINTS: Record<string, Record<string, number>> = {
  student: { internship: 25, entry: 10, junior: 5, unclear: 4 },
  graduate: { entry: 25, junior: 18, internship: 8, unclear: 4 },
};
export const levelPoints = (stage: string, level: string) => (LEVEL_POINTS[stage] ?? LEVEL_POINTS.student)[level] ?? 0;

/** Minimum pay from which a posting that states no starter level is taken to be for experienced people. */
/** The same floor in every unit a posting is paid in: $150,000 a year is $12,500 a month, $2,885 a week (52 weeks) and
 *  $72 an hour (2,080 hours). A posting whose unit is "unclear" or missing has no floor. */
export const PAY_FLOOR: Record<string, number> = { year: 150000, month: 12500, week: 2885, hour: 72 };
export function paysLikeExperienced(j: LevelJob) {
  const floor = PAY_FLOOR[j.salary_period ?? ""];
  return !!floor && Number(j.salary_min ?? 0) >= floor;
}

/** A job that must not be shown to this profile: its title names a level above entry (for everyone), or it does not
 *  state a starter level and its lowest pay is at the floor or above. Only a PhD profile keeps the second kind (a new
 *  PhD is hired at that pay); a profile with no degree given is treated like a bachelor's or master's. */
export const overLevel = (j: LevelJob, degree: string | null | undefined) =>
  titleOver(j.title) || (degree !== "phd" && !statesStarter(j) && paysLikeExperienced(j));

// ---------------------------------------------------------------- what the user is looking for, and the calendar
/** How far the user lets the app and their AI go when applying (profiles.onboarding.apply_auth; read it with lib/apply-auth.ts).
 *  Not a kind of person: what we may do for them. Each level has a name, one plain line (what the AI and the extension do, what the
 *  user does), a shorter line for the first-use step, and the three rows of the "what each one does" fold-out. Neither level
 *  ever clicks Submit. */
export const APPLY_AUTH: Record<"materials" | "fill", L & { line: L; short: L; does: L; doesNot: L; uses: L }> = {
  materials: { zh: "只生成材料", en: "Prepare materials only",
    line: { zh: "你的 AI 写好定制简历和申请表答案。表由你自己填、自己提交。", en: "Your AI writes the tailored resume and form answers. You fill in and submit the form yourself." },
    short: { zh: "写好简历和答案，表你自己填", en: "We write the resume and answers; you fill in the form" },
    does: { zh: "按岗位改简历、写文字题、把每题的答案列出来给你复制", en: "Tailors the resume, writes the text answers and lists every answer for you to copy" },
    doesNot: { zh: "不打开也不填公司的申请表，不把任何资料交给插件", en: "Does not open or fill the company's form, and hands nothing to the extension" },
    uses: { zh: "给你的 AI：经历、学校、专业、求职条件、签证身份和是否要担保。改单份简历时不给它邮箱和电话。存好的自愿题答案不拿给 AI 看，只在网页上列给你。",
            en: "To your AI: experience, school, major, what you look for, visa status and whether you need sponsorship. It gets no email or phone when tailoring one resume. The voluntary answers on file are not shown to the AI, only to you on the page." } },
  fill: { zh: "生成材料并填表", en: "Prepare materials and fill forms",
    line: { zh: "除了写材料，插件还替你打开申请表、传简历、填答案。你核对后自己点 Submit。", en: "On top of the materials, the extension opens the form, uploads your resume and fills in the answers. You check it and click Submit." },
    short: { zh: "插件再替你填好表，你核对后自己点 Submit", en: "The extension also fills in the form; you check it and click Submit" },
    does: { zh: "「只生成材料」的全部，加上在 Greenhouse、Ashby、Lever 的申请表上填写。插件能填的全部排队，一次开 5 张，投完一张开下一张", en: "Everything in \"Prepare materials only\", plus filling in forms on Greenhouse, Ashby and Lever: every job it can fill is lined up, 5 forms open at a time, the next opens when one is done" },
    doesNot: { zh: "不点 Submit，不勾同意条款，不签名，不碰验证码，不注册账号", en: "Never clicks Submit, ticks an agreement, signs, touches a captcha or registers an account" },
    uses: { zh: "「只生成材料」的全部，加上交给插件并填进公司表里的：姓名、邮箱、电话、所在地、链接、简历 PDF、工作许可和担保、自愿题的答案。",
            en: "Everything in \"Prepare materials only\", plus what is handed to the extension and typed into the company's form: name, email, phone, location, links, resume PDF, work authorization and sponsorship, and your voluntary answers." } },
};
/** Filling a form uploads the resume first, and some hiring systems receive it before the user clicks Submit. */
export const APPLY_AUTH_UPLOAD_NOTE: L = { zh: "填表时会先上传简历，有些招聘系统在你点 Submit 之前就会收到这个文件。", en: "Filling in a form uploads your resume first; some hiring systems receive that file before you click Submit." };

/** Email tracking, not built yet: what the user wants once it is (profiles.onboarding.email_alerts). */
export const EMAIL_ALERT: Record<string, L> = {
  yes: { zh: "做好后告诉我", en: "Tell me when it is ready" },
  no: { zh: "不用", en: "No, thanks" },
  later: { zh: "以后再说", en: "Decide later" },
};

export const SEEKING: Record<string, L> = {
  internship: { zh: "实习", en: "Internships" },
  full_time: { zh: "全职（应届 / 入门级）", en: "Full-time (new graduate / entry level)" },
  both: { zh: "两种都看", en: "Both" },
};
export type Seeking = "internship" | "full_time" | "both";

const DAY = 86400000;
const asDate = (d: string | Date | null | undefined) => {
  if (!d) return null;
  const x = d instanceof Date ? d : new Date(/^\d{4}-\d{2}$/.test(d) ? `${d}-01` : d);
  return Number.isNaN(x.getTime()) ? null : x;
};

/** The answer we assume until the user gives one. More than 15 months before graduation: internships (the next
 *  summer comes before the degree). Within 6 months of graduating, or after: full-time (no internship season is
 *  left before the degree). In between, the last year of study: both. No graduation date: both. */
export function defaultSeeking(gradDate: string | null | undefined, today = new Date()): Seeking {
  const g = asDate(gradDate);
  if (!g) return "both";
  const months = (g.getTime() - today.getTime()) / (30.44 * DAY);
  return months > 15 ? "internship" : months < 6 ? "full_time" : "both";
}
export const seekingOf = (p: { seeking?: string | null; grad_date?: string | null }, today = new Date()): Seeking =>
  p.seeking === "internship" || p.seeking === "full_time" || p.seeking === "both" ? p.seeking : defaultSeeking(p.grad_date, today);

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const SEASONS: Record<string, [number, number]> = { winter: [0, 2], spring: [0, 4], summer: [5, 7], fall: [8, 11], autumn: [8, 11] };
type Span = { from: Date; to: Date; exact: boolean };
const span = (y: number, m0: number, m1: number, exact = true): Span => ({ from: new Date(Date.UTC(y, m0, 1)), to: new Date(Date.UTC(y, m1 + 1, 0)), exact });

/** Every date a free text names, as spans: "2027-06-01", "6/1/2027", "June 2027", "Summer 2027", "2027 Summer", and
 *  a year standing alone (the whole year, exact = false). Text without a year gives nothing. */
export function spansIn(text: string | null | undefined): Span[] {
  let s = ` ${(text ?? "").toLowerCase()} `;
  const out: Span[] = [];
  const take = (r: RegExp, f: (m: RegExpExecArray) => Span | null) => {
    s = s.replace(r, (...a) => { const x = f(a as unknown as RegExpExecArray); if (x) out.push(x); return x ? " " : a[0]; });
  };
  const ok = (y: number, m: number) => y >= 2000 && y < 2100 && m >= 0 && m < 12;
  take(/\b(20\d\d)-(\d{1,2})(?:-\d{1,2})?\b/g, (m) => (ok(+m[1], +m[2] - 1) ? span(+m[1], +m[2] - 1, +m[2] - 1) : null));
  take(/\b(\d{1,2})\/\d{1,2}\/(20\d\d)\b/g, (m) => (ok(+m[2], +m[1] - 1) ? span(+m[2], +m[1] - 1, +m[1] - 1) : null));
  take(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(?:\d{1,2}(?:st|nd|rd|th)?,?\s+)?(20\d\d)\b/g,
    (m) => span(+m[2], MONTHS.indexOf(m[1]), MONTHS.indexOf(m[1])));
  take(/\b(winter|spring|summer|fall|autumn)(?:\s+of)?,?\s+(20\d\d)\b/g, (m) => span(+m[2], ...SEASONS[m[1]]));
  take(/\b(20\d\d)\s+(winter|spring|summer|fall|autumn)\b/g, (m) => span(+m[1], ...SEASONS[m[2]]));
  take(/\b(20\d\d)\b/g, (m) => span(+m[1], 0, 11, false));
  return out;
}

export type CalendarJob = LevelJob & { start_date?: string | null; grad_window?: string | null; degree_min?: string | null };

/** When an internship's season starts: from start_date, else from the title ("Summer 2027 Intern"). A year standing
 *  alone is read as that summer (June), which is when an internship named only by its year runs. */
export function internStart(j: CalendarJob): Date | null {
  for (const text of [j.start_date, j.title]) {
    const xs = spansIn(text);
    if (!xs.length) continue;
    const first = xs.reduce((a, b) => (b.from < a.from ? b : a));
    return first.exact ? first.from : new Date(Date.UTC(first.from.getUTCFullYear(), 5, 1));
  }
  return null;
}

/** The graduation dates a posting accepts ("Dec 2026 - Jun 2027", "Class of 2027", "2027 or later"), or null when the
 *  text names no year. "or later" / "by" style words leave one side open. */
export function gradWindow(text: string | null | undefined): { from: Date | null; to: Date | null } | null {
  const xs = spansIn(text);
  if (!xs.length) return null;
  const t = (text ?? "").toLowerCase();
  const from = new Date(Math.min(...xs.map((x) => x.from.getTime())));
  const to = new Date(Math.max(...xs.map((x) => x.to.getTime())));
  const openEnd = /or later|or after|and later|onward|and beyond|\bafter\b|no earlier/.test(t);
  const openStart = /\bby\b|\bbefore\b|no later than|or earlier|or before|prior to/.test(t);
  return { from: openStart && !openEnd ? null : from, to: openEnd && !openStart ? null : to };
}

const DEGREE_RANK: Record<string, number> = { none: 0, high_school: 1, associate: 2, bachelor: 3, master: 4, phd: 5 };
const TITLE_PHD = "\\b(ph\\.?d|doctoral|doctorate)\\b";
const TITLE_BELOW_PHD = "\\b(undergraduate|undergrad|bachelor|bachelors|bachelor's|master|masters|master's|mba|bs/ms|ba/bs)\\b";

/** The user as matching sees them. years: full years of work experience outside study (experienceYears below). */
export type Seeker = { seeking: Seeking; degree: string | null; grad: string | null; years: number };

/** Why a job is not for this user, or null when it may be shown. One code per rule, so each can be tested and counted:
 *  seeking            the user asked for internships only, or full-time only, and this is the other kind
 *  level              the title names a level above entry; or mid / senior; or no starter level and experienced pay
 *  experience         a full-time job that asks for more years than the user has, or a junior (1-2 years) job for a
 *                     user with none
 *  degree             needs a higher degree than the user's; or an internship for PhD students shown to someone who is
 *                     not one; or an internship for bachelor's / master's students (the title says so, or the lowest
 *                     degree asked is an associate's or bachelor's and the title does not say PhD) shown to a PhD student
 *  season_over        an internship whose season began more than 90 days ago
 *  after_graduation   an internship whose season starts after the user graduates
 *  before_graduation  a full-time job with a start date more than 60 days before the user graduates
 *  grad_window        the posting accepts graduation dates the user's is outside of (31 days of slack) */
export function whyNot(j: CalendarJob, me: Seeker, today = new Date()): string | null {
  const level = levelOf(j);
  const intern = level === "internship";
  if (me.seeking === "internship" && !intern) return "seeking";
  if (me.seeking === "full_time" && intern) return "seeking";
  if (level === "mid" || level === "senior" || overLevel(j, me.degree)) return "level";
  if (!intern) {
    if (Number(j.exp_min ?? 0) > Math.ceil(me.years)) return "experience";
    if (level === "junior" && me.years <= 0) return "experience";
  }

  const mine = DEGREE_RANK[me.degree ?? ""];
  const asked = DEGREE_RANK[j.degree_min ?? ""];
  const title = j.title ?? "";
  const forPhd = re(TITLE_PHD).test(title);
  if (asked === 5 && me.degree !== "phd") return "degree";
  if (mine !== undefined && asked !== undefined && asked > mine) return "degree";
  if (intern) {
    const belowPhd = re(TITLE_BELOW_PHD).test(title);
    if (me.degree !== "phd" && forPhd && !belowPhd) return "degree";
    // degree_min "bachelor" on an internship reads "pursuing a bachelor's (or master's)"; "master" is left alone,
    // because "master's or PhD students" is written the same way
    if (me.degree === "phd" && !forPhd && (belowPhd || asked === 2 || asked === 3)) return "degree";
  }

  const grad = asDate(me.grad);
  if (intern) {
    const start = internStart(j);
    if (start && start.getTime() < today.getTime() - 90 * DAY) return "season_over";
    if (start && grad && start.getTime() > grad.getTime()) return "after_graduation";
  } else if (grad) {
    const xs = spansIn(j.start_date).filter((x) => x.exact);
    const start = xs.length ? Math.min(...xs.map((x) => x.from.getTime())) : null;
    if (start !== null && start > today.getTime() - 90 * DAY && start < grad.getTime() - 60 * DAY) return "before_graduation";
  }
  const w = grad ? gradWindow(j.grad_window) : null;
  if (w && grad) {
    if (w.from && grad.getTime() < w.from.getTime() - 31 * DAY) return "grad_window";
    if (w.to && grad.getTime() > w.to.getTime() + 31 * DAY) return "grad_window";
  }
  return null;
}

/** Full years of work the user has outside study, from the facts they confirmed: experience entries with dates, not
 *  counting internships and student jobs (employers do not count those against "years of experience"). */
export function experienceYears(facts: { kind: string; content: { role?: string | null; start?: string | null; end?: string | null } }[], today = new Date()) {
  let months = 0;
  for (const f of facts) {
    if (f.kind !== "experience") continue;
    if (/\b(intern|internship|co-?op|student|teaching assistant|research assistant|volunteer|part[- ]time|campus)\b|实习|助教|助研|兼职|志愿/i.test(f.content.role ?? "")) continue;
    const a = asDate(f.content.start);
    const b = /present|now|current|至今|现在/i.test(f.content.end ?? "") ? today : asDate(f.content.end);
    if (!a || !b || b <= a) continue;
    months += (b.getTime() - a.getTime()) / (30.44 * DAY);
  }
  return Math.round((months / 12) * 10) / 10;
}

// ---------------------------------------------------------------- old postings
/** A posting first published more than this many days ago goes behind every fresher one and never into the first
 *  FEED_TOP places of a feed. 120 days: a campus posting put up in August or September is still a real opening in
 *  December (about four months), which is the longest a live starter posting normally runs; past that it is nearly
 *  always an evergreen requisition or one nobody took down (the QA run saw 844 and 2,651 days). */
export const STALE_DAYS = 120;
export const FEED_TOP = 3;
/** A job from outside data with no posting date is not "new": the date we first saw it is only the day the data was downloaded.
 *  It counts as STALE_DAYS old, so it takes the age points of an old posting without ever being called stale, and comes after dated ones. */
export function ageDays(j: { posted?: string | null; first_seen?: string | null; source?: string | null }, today = new Date()) {
  if (j.source && !asDate(j.posted)) return STALE_DAYS;
  const d = asDate(j.posted) ?? asDate(j.first_seen);
  return d ? Math.max(0, Math.floor((today.getTime() - d.getTime()) / DAY)) : 0;
}
export const isStale = (j: { posted?: string | null; first_seen?: string | null }, today = new Date()) => ageDays(j, today) > STALE_DAYS;
/** Points taken off for age, so that two otherwise equal jobs are told apart by how new they are. */
export const agePenalty = (days: number) => (days <= 7 ? 0 : days <= 14 ? 1 : days <= 30 ? 2 : days <= 60 ? 4 : days <= STALE_DAYS ? 6 : 10);

/** What the match reason may say about the level, or null. Only a posting that says "entry" is called entry level,
 *  and "no years required" only when it asks for none. */
export function levelReason(j: LevelJob, stage: string): L | null {
  const level = levelOf(j);
  if (level === "internship") return stage === "student" ? { zh: "实习岗，适合在读", en: "An internship, which fits while you study" } : null;
  if (level !== "entry") return null;
  return Number(j.exp_min ?? 0) > 0
    ? { zh: "岗位写明是应届 / 入门级", en: "Stated as entry level" }
    : { zh: "应届 / 入门级，不要求多年经验", en: "Entry level, no years of experience required" };
}

// ---------------------------------------------------------------- when a request fails
// The routes answer a failure with a fixed code ({ error: "code" }), never with the text of the error. The pages turn
// the code into one sentence here; a code without a sentence, or no answer at all, gets the general one.
export const ERRORS: Record<string, L> = {
  failed: { zh: "我们这边出了点问题，刚才的操作没有完成。请再试一次；如果一直不行，过几分钟再来。", en: "Something went wrong on our side and this did not go through. Please try again; if it keeps failing, come back in a few minutes." },
  network: { zh: "网络连不上，刚才的操作没有保存。请检查网络后再试一次。", en: "The network could not be reached, so this was not saved. Please check your connection and try again." },
  signin: { zh: "请求被拒绝了，请刷新页面再试。", en: "The request was refused. Refresh the page and try again." },
  // what only the user does on this page (lib/guard pageOnly): the page was open from before the app was last updated, or its cookie is gone
  web_page_only: { zh: "没做成：这一步只能在这个网页上点。请刷新页面，再点一次。", en: "Not done: this only works from this page. Reload the page and press again." },
  bad_request: { zh: "提交的内容不完整。请刷新页面后再试一次。", en: "What was sent is incomplete. Please reload the page and try again." },
  bad_timezone: { zh: "这个时区我们不认识。请从列表里选一个。", en: "We do not recognise this time zone. Please pick one from the list." },
  bad_apply_style: { zh: "投递授权没存上，请重新选一次。", en: "Your choice was not saved. Please pick again." },
  bad_f1_work: { zh: "CPT 或 OPT 这一题没存上，请重新选一次。", en: "Your CPT or OPT answer was not saved. Please pick again." },
  bad_apply_auth: { zh: "投递授权没存上，请重新选一次。", en: "Your choice was not saved. Please pick again." },
  fill_not_allowed: { zh: "你的授权是「只生成材料」，插件不会填表。想让插件填，请到「设置」里改投递授权。", en: "You allow materials only, so the extension does not fill forms. Change what you allow in Settings." },
  bad_voluntary: { zh: "自愿题的答案没存上，请重新选一次。", en: "Your answer was not saved. Please pick again." },
  user_only: { zh: "这一项只能你自己在网页上改。", en: "Only you can change this, on the web page." },
  bad_fetch_jobs: { zh: "抓岗位只能选「现在就抓」或「建完档再抓」。", en: "Fetching jobs must be one of: now, or after the profile is set up." },
  bad_email_alerts: { zh: "邮件跟踪只能选「做好后告诉我」「不用」或「以后再说」。", en: "Email tracking must be one of: tell me when it is ready, no, or decide later." },
  bad_resume_gpa: { zh: "简历上写不写 GPA 只能选是或否。", en: "Whether resumes show the GPA must be yes or no." },
  name_required: { zh: "请填写姓名。", en: "Please enter your name." },
  name_not_latin: { zh: "请填写要印在英文简历上的姓名，用拼音或英文名（例如 Lin Zhou）。简历是英文的，中文字印不出来。", en: "Please enter your name as it should appear on an English resume, in Latin letters (for example Lin Zhou). Other characters cannot be printed on the resume." },
  email_invalid: { zh: "邮箱地址看起来不对，请检查一下。", en: "This email address does not look right. Please check it." },
  phone_invalid: { zh: "电话号码不对。美国号码写 10 位，比如 617 555 0123；其他国家先选国家码。", en: "This phone number does not look right. A US number has 10 digits, for example 617 555 0123; for another country, pick its code first." },
  header_not_latin: { zh: "电话、LinkedIn、城市和网站请用英文字母和数字填写（例如 Boston, MA）。中文字印不到英文简历上。", en: "Please write the phone, LinkedIn, city and website in Latin letters and digits (for example Boston, MA). Other characters cannot be printed on the resume." },
  merge_gone: { zh: "合并后这条又改过了，不能再撤销。需要两条的话，请手动加一条。", en: "This fact was changed after the merge, so it cannot be undone. To have two again, add one by hand." },
  not_same: { zh: "这两条刚改过，看起来不是同一段学历了。刷新页面再看一眼。", en: "These two were just changed and no longer look like the same degree. Refresh the page and look again." },
  bad_place: { zh: "那段经历不在了，请刷新页面再选。", en: "That experience is no longer there. Refresh the page and choose again." },
  // 200 = MAX_FACTS in lib/required.ts (not imported: this file must stay free of run-time imports)
  facts_full: { zh: "档案里最多存 200 条事实，已经满了。请先在「我的档案」里删掉或合并几条，再添加新的。", en: "A profile holds at most 200 facts and yours is full. Please delete or merge a few in your profile before adding more." },
  // "do it from the web page" when the chat's task is not there any more: the AI handed the materials in, or the job moved on (the page is drawn again from the answer)
  not_chat: { zh: "你的 AI 刚交了材料，不用改由网页来做了。", en: "Your AI just handed in the materials, so there is no need to do it from the web page." },
  // any other 409 the page does not have words for: the state changed under it, the page shows the newer one
  conflict: { zh: "这个岗位的状态刚刚变了，页面已经更新成最新的，请看一眼再决定。", en: "This job's state just changed. The page now shows the latest; please have a look and decide again." },
  already_done: { zh: "你的 AI 刚交了材料，不用改由网页来做了。", en: "Your AI just handed in the materials, so there is no need to do it from the web page." },
  job_closed: { zh: "这个岗位刚刚下架了，不能再准备申请材料，也不占今天的名额。", en: "This job has just closed, so materials can no longer be prepared for it. It does not count against today's limit." },
  not_found: { zh: "这一条已经不在了。请刷新页面看最新的内容。", en: "This item no longer exists. Please reload the page to see the current list." },
  empty: { zh: "内容太短了。请多写一点再提交。", en: "This is too short. Please write a little more and submit again." },
  no_facts: { zh: "档案里还没有事实，写不出简历。请先让你的 AI 帮你建档（说“开始”），或在「我的档案」里加几条经历。", en: "Your profile has no facts yet, so a resume cannot be written. Ask your AI to help you start (say “start”), or add a few facts in your profile." },
  no_tool: { zh: "这台电脑上没找到 Claude Code 或 Codex。装好其中一个并登录，再点一次。", en: "Claude Code or Codex was not found on this computer. Install one, sign in, then press again." },
  sample_job: { zh: "这是样例岗位，不能定制。", en: "This is a sample job, so it cannot be tailored." },
  not_ready: { zh: "这个岗位还没有写好的材料。", en: "There are no finished materials for this job yet." },
  not_wanted: { zh: "这个岗位已经不在「等待投递」里了。请刷新页面看最新的内容。", en: "This job is no longer in Ready to apply. Please reload the page to see the current list." },
  busy: { zh: "这个岗位正在准备，请稍等一会儿。", en: "This job is being prepared. Please wait a moment." },
};
export const errorText = (locale: Locale, code: string | null | undefined) => (ERRORS[code ?? ""] ?? ERRORS.failed)[locale];
/** Like errorText for a reply: a 409 with a code that has no words of its own (the job's state changed under the page) is not "something went wrong". */
export const replyErrorText = (locale: Locale, r: { status: number; code: string | null | undefined }) => errorText(locale, r.status === 409 && !((r.code ?? "") in ERRORS) ? "conflict" : r.code);

export type Reply<T> = { ok: true; data: T } | { ok: false; status: number; code: string; data: Record<string, unknown> | null };

/** Added to a request so that it still arrives when the page is reloaded or left right after the press. The browser takes
 *  at most 64 KB this way: a longer body (a pasted posting) goes out the plain way. */
export const keepalive = (body: string) => new Blob([body]).size < 60_000;

/** POST JSON (or a form) from a page and always come back with an answer: a fetch that throws, a status that is not
 *  2xx and a body that is not JSON all become { ok: false, code }, so no caller can fail silently or show raw text.
 *  keep: for a press that must not be lost when the page is left before the answer (components/keep.ts). */
export async function send<T = Record<string, unknown>>(url: string, body?: unknown, method = "POST", keep = false): Promise<Reply<T>> {
  let r: Response;
  try {
    const text = body instanceof FormData ? null : JSON.stringify(body ?? {});
    r = await fetch(url, text === null ? { method, body: body as FormData }
      : { method, headers: { "Content-Type": "application/json" }, body: text, ...(keep && keepalive(text) ? { keepalive: true } : {}) });
  } catch {
    return { ok: false, status: 0, code: "network", data: null };
  }
  const data = (await r.json().catch(() => null)) as Record<string, unknown> | null;
  if (r.ok) return { ok: true, data: (data ?? {}) as T };
  const code = typeof data?.error === "string" && /^[a-z0-9_]{1,40}$/.test(data.error) ? data.error : r.status === 401 ? "signin" : "failed";
  return { ok: false, status: r.status, code, data };
}
