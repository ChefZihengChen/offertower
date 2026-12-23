import { FUNCTION } from "../../lib/labels.ts";

// The direction box of the job library: what is typed ("数据", "swe", "ml", "产品") is matched to the directions, in Chinese or
// English, by the beginning of a word of the name or by a common short form. Pure: the box and its test use it.

/** Common short forms and words that are not in the names themselves, by direction. Lower case. */
const ALSO: Record<string, string[]> = {
  software_engineering: ["swe", "sde", "software", "developer", "engineer", "programming", "coding", "frontend", "front end", "backend", "back end", "full stack", "fullstack", "web", "mobile", "开发", "程序", "码农", "前端", "后端", "全栈", "工程师"],
  data_analytics: ["da", "bi", "analyst", "analysis", "business analyst", "data analyst", "分析", "数据", "商业分析"],
  data_science_ml: ["ds", "ml", "ai", "machine learning", "deep learning", "data scientist", "算法", "人工智能", "数据"],
  research_science: ["research", "scientist", "phd", "研究"],
  product_management: ["pm", "apm", "product", "产品"],
  design: ["ux", "ui", "designer", "product design", "visual", "设计", "交互"],
  user_research: ["uxr", "ux research", "用研", "用户"],
  marketing: ["growth", "brand", "seo", "marketer", "市场", "营销", "增长", "品牌"],
  sales: ["account executive", "ae", "sdr", "bd", "business development", "销售", "商务"],
  customer_success: ["csm", "account manager", "support", "客户"],
  solutions_engineering: ["solutions", "presales", "pre-sales", "se", "售前", "解决方案"],
  operations: ["ops", "strategy", "bizops", "business operations", "运营", "战略"],
  program_project_management: ["tpm", "program manager", "project manager", "pmo", "项目"],
  finance_accounting: ["finance", "accounting", "accountant", "audit", "tax", "fp&a", "investment", "banking", "金融", "会计", "财务", "审计", "投行"],
  consulting: ["consultant", "advisory", "咨询"],
  people_hr: ["hr", "recruiting", "recruiter", "talent", "people", "人力", "招聘", "人事"],
  legal_compliance: ["legal", "lawyer", "compliance", "法务", "合规", "律师"],
  hardware_engineering: ["hardware", "mechanical", "electrical", "ee", "me", "embedded", "硬件", "机械", "电气", "嵌入式"],
  civil_engineering: ["civil", "structural", "construction", "土木", "结构", "建筑"],
  supply_chain_logistics: ["supply chain", "logistics", "procurement", "供应链", "物流", "采购"],
  healthcare_clinical: ["healthcare", "clinical", "nurse", "medical", "医疗", "临床", "护士"],
  life_sciences: ["biology", "biotech", "chemistry", "pharma", "lab", "生物", "化学", "制药"],
  it_security: ["it", "security", "cybersecurity", "network", "sysadmin", "安全", "网络"],
  communications_content: ["communications", "content", "writer", "pr", "journalism", "传播", "内容", "文案", "公关"],
  education_training: ["teacher", "education", "training", "tutor", "教育", "培训", "老师"],
};

/** The directions a user can pick (every one but "other"), in the list's order. */
export const DIR_KEYS = Object.keys(FUNCTION).filter((k) => k !== "other");

/** The keys of the directions that fit what is typed, best first: a name that starts with it, then a word of a name, then a
 *  short form. Nothing typed: every direction. */
export function dirSuggestions(typed: string): string[] {
  const q = typed.trim().toLowerCase().replace(/\s+/g, " ");
  if (!q) return DIR_KEYS;
  const rank = (k: string): number => {
    const zh = FUNCTION[k].zh.toLowerCase(), en = FUNCTION[k].en.toLowerCase();
    if (zh.startsWith(q) || en.startsWith(q)) return 0;
    const words = [...en.split(/[\s/&,-]+/), ...zh.split(/[\s/、]+/)].filter(Boolean);
    if (words.some((w) => w.startsWith(q)) || (/[^\x00-\x7f]/.test(q) && zh.includes(q))) return 1;
    const also = ALSO[k] ?? [];
    if (also.some((a) => a === q)) return 2;
    if (q.length >= 2 && also.some((a) => a.startsWith(q))) return 3;
    return -1;
  };
  return DIR_KEYS.map((k) => [k, rank(k)] as const).filter(([, r]) => r >= 0).sort((a, b) => a[1] - b[1]).map(([k]) => k);
}
