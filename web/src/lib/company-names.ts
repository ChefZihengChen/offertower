// The search page's company box finds companies by name. First the ones whose name IS what the user typed (Meta, Google, Bank of
// America), or what it is short for (COMMON_NAMES); then the ones that contain it as whole words; the beginning of a name only
// when there is nothing else.
//
// Both sides are written the same way before they are compared: lower case, ".com" and punctuation gone, the legal ending
// (Inc, LLC, Ltd, Corp, Corporation, Co, Company) cut off. "Amazon.com", "Google LLC" and "Apple Inc." become amazon, google, apple.
// search (match.ts companyMatch) reads the names of open jobs once a minute, writes each one this way in JavaScript, and hands the
// query the exact spellings that match; the query itself only compares text. scripts/extra-db.test.mjs has the cases.

const SUFFIX = "inc|llc|ltd|corp|corporation|co|company";

/** The name as it is compared: see the top of this file. */
export function companyKey(name: string): string {
  return String(name ?? "").toLowerCase().replace(/\.com\b/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(new RegExp(`( (${SUFFIX}))+$`), "");
}

/** What people call a company when it is not the whole name: typed word -> the names (as companyKey writes them) it stands for. */
const COMMON_NAMES: Record<string, string[]> = {
  meta: ["Meta Platforms"], facebook: ["Meta Platforms"], amazon: ["Amazon.com", "Amazon Web Services"], aws: ["Amazon Web Services", "Amazon.com"],
  cisco: ["Cisco Systems"], micron: ["Micron Technology"], citi: ["Citi", "Citigroup"], citibank: ["Citi", "Citibank", "Citigroup"],
  citigroup: ["Citi", "Citigroup"], hpe: ["Hewlett Packard Enterprise"], cadence: ["Cadence Design Systems"],
  bofa: ["Bank of America"], bankofamerica: ["Bank of America"], cvs: ["CVS Health"], dxc: ["DXC Technology"],
  thermofisher: ["Thermo Fisher Scientific"], "thermo fisher": ["Thermo Fisher Scientific"], pwc: ["PwC", "PricewaterhouseCoopers"],
  mgb: ["Mass General Brigham"], "mass general": ["Mass General Brigham"], "dana farber": ["Dana-Farber Cancer Institute"],
  cmu: ["Carnegie Mellon University"], "carnegie mellon": ["Carnegie Mellon University"], usc: ["University of Southern California"],
  "ut austin": ["University of Texas at Austin"], "penn state": ["Penn State University"], "ohio state": ["Ohio State University"],
  wustl: ["Washington University in St. Louis"], "washington university": ["Washington University in St. Louis"],
  uw: ["University of Washington"], upenn: ["University of Pennsylvania"], uchicago: ["University of Chicago"],
  tamu: ["Texas A&M University"], "texas a&m": ["Texas A&M University"], "applied materials": ["Applied Materials"],
  "analog devices": ["Analog Devices"], hewlett: ["Hewlett Packard Enterprise"], "red hat": ["Red Hat"],
  tiktok: ["TikTok", "ByteDance"], bytedance: ["TikTok", "ByteDance"], 字节跳动: ["TikTok", "ByteDance"], 字节: ["TikTok", "ByteDance"], 抖音: ["TikTok", "ByteDance"],
  // Chinese names of well known companies, written the way their jobs spell them (one firm each: nothing that could be two)
  谷歌: ["Google"], 亚马逊: ["Amazon.com", "Amazon Web Services"], 脸书: ["Meta Platforms", "Meta"], 微软: ["Microsoft"], 苹果: ["Apple"],
  英伟达: ["NVIDIA"], 特斯拉: ["Tesla"], 奈飞: ["Netflix"], 美国银行: ["Bank of America"],
  摩根大通: ["JPMorgan Chase", "JPMorganChase", "JP Morgan", "J.P. Morgan"], 摩根士丹利: ["Morgan Stanley"], 高盛: ["Goldman Sachs", "The Goldman Sachs Group"],
  花旗: ["Citi", "Citigroup", "Citibank"], 德勤: ["Deloitte"], 普华永道: ["PwC", "PricewaterhouseCoopers"], 安永: ["EY", "Ernst & Young"],
  毕马威: ["KPMG"], 麦肯锡: ["McKinsey & Company"],
};
// Every entry is a set of names for one company: the typed word and its names. Typing any of them finds all the others, so the
// table is the same read from either side ("Amazon Web Services" finds Amazon.com as "aws" does).
const SETS = Object.entries(COMMON_NAMES).map(([k, v]) => [companyKey(k), ...v.map(companyKey)]);
const COMMON = new Map<string, string[]>();
for (const set of SETS) for (const k of set) COMMON.set(k, [...(COMMON.get(k) ?? []), ...set.filter((x) => x !== k)]);

/** The company names (companyKey form) a company box text may be the name of: the text itself and what it is short for. */
export function typedCompanyKeys(kw: string): string[] {
  const k = companyKey(kw);
  if (!k) return [];
  return [...new Set([k, ...(COMMON.get(k) ?? []), ...(COMMON.get(k.replace(/ /g, "")) ?? [])])];
}
